import { native, request } from './bridge';
import type { GenUIKind } from './genui';
import type { GenUIReviewResult } from './genui-review';

type State = Record<string, unknown>;
export interface SavedGenUI { source: string; state: State; revision: string; configurationKey: string }
interface Options { source: string; kind: GenUIKind; configurationKey: string; persistence: boolean; state: boolean }
interface Snapshot { initialState: State; lastGood: string; loaded: boolean; error: string; remote: SavedGenUI | null | undefined; review: GenUIReviewResult | null | undefined; reviewing: boolean; reviewError: string }
interface Backend {
  read(id: string): Promise<SavedGenUI | null>;
  write(value: { id: string; source: string; kind: GenUIKind; state: State; baseRevision: string | null; configurationKey: string }): Promise<SavedGenUI | null>;
  clear(): Promise<{ cleared: number }>;
  readReview?(id: string): Promise<GenUIReviewResult | null>;
  saveReview?(id: string, result: GenUIReviewResult): Promise<GenUIReviewResult>;
}

class GenUIView {
  private value: State;
  private snapshot: Snapshot;
  private options: Options;
  private revision: string | null = null;
  private epoch = 0;
  private readVersion = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private queue = Promise.resolve();
  private writes = 0;
  private editRevision = 0;
  private clearedSource?: string;
  private reviewRead?: Promise<void>;
  private reviewLoadedPersistent = false;
  private reviewAbort?: AbortController;
  private reviewWork?: Promise<void>;
  private measuredHeight?: number;
  private persistedFingerprint?: string;
  constructor(readonly id: string, readonly continuity: string | undefined, options: Options, private store: GenUIViews, initial: State = {}) {
    this.value = initial; this.options = options;
    this.snapshot = { initialState: initial, lastGood: '', loaded: !options.persistence, error: '', remote: undefined, review: undefined, reviewing: false, reviewError: '' };
  }
  get state() { return this.value; }
  get evictable() { return !this.listeners.size && !this.timer && !this.writes && !this.snapshot.error && !this.reviewAbort; }
  get frameHeight() { return this.measuredHeight; }
  measureFrame(height: number) { this.measuredHeight = height; }
  get pending() { return Promise.all([this.queue, this.reviewWork]); }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<Snapshot>) { this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener()); }

  async activate(options: Options) {
    const version = ++this.readVersion;
    this.configure(options);
    void this.loadReview();
    this.publish({ initialState: this.value, loaded: !options.persistence });
    if (!options.persistence) return;
    try {
      await this.queue; await this.store.ready;
      const saved = await this.store.backend.read(this.id);
      if (version !== this.readVersion) return;
      this.revision = saved?.revision ?? null;
      if (saved) {
        this.value = { ...saved.state, ...this.value };
        this.persistedFingerprint = this.fingerprint(saved.source, saved.state, saved.configurationKey);
      } else {
        this.persistedFingerprint = undefined;
      }
      this.publish({ initialState: this.value, lastGood: this.snapshot.lastGood || (saved?.configurationKey === this.options.configurationKey ? saved.source : ''), error: '' });
    } catch (error) { if (version === this.readVersion) this.publish({ error: String(error) }); }
    finally { if (version === this.readVersion) this.publish({ loaded: true }); }
  }
  private fingerprint(source: string, state: State, configurationKey: string) {
    return `${configurationKey}\n${source}\n${JSON.stringify(state)}`;
  }
  needsSave() {
    if (!this.options.persistence || !this.snapshot.loaded || this.clearedSource === this.options.source) return false;
    const source = this.snapshot.lastGood || this.options.source;
    return this.persistedFingerprint !== this.fingerprint(source, this.value, this.options.configurationKey);
  }
  loadReview() {
    if (!this.options.persistence) {
      if (this.snapshot.review === undefined) this.publish({ review: null });
      return Promise.resolve();
    }
    if (this.reviewLoadedPersistent) return Promise.resolve();
    return this.reviewRead ??= (this.store.backend.readReview?.(this.id) ?? Promise.resolve(null))
      .then(review => {
        this.reviewLoadedPersistent = true;
        if (this.snapshot.review === undefined || this.snapshot.review === null) this.publish({ review });
      })
      .catch(error => {
        this.reviewRead = undefined;
        this.publish({ review: null, reviewError: String(error) });
      });
  }
  configure(options: Options) {
    if (options.source !== this.options.source) this.editRevision++;
    if (options.configurationKey !== this.options.configurationKey) this.publish({ lastGood: '' });
    this.options = options;
  }
  release() { this.readVersion++; this.flush(); }
  update(state: State) {
    if (!this.options.state || JSON.stringify(state) === JSON.stringify(this.value)) return;
    this.clearedSource = undefined;
    this.editRevision++;
    this.value = { ...state };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; this.save(); }, 400);
  }
  rendered(source: string) { if (this.snapshot.lastGood !== source) this.publish({ lastGood: source }); }
  refresh() { this.publish({ initialState: { ...this.value } }); }
  review(revision: string, automatic: boolean, run: (signal: AbortSignal) => Promise<GenUIReviewResult>, reason: 'review' | 'repair' = 'review') {
    if (this.reviewAbort || automatic && reason === 'review' && this.snapshot.review?.sourceRevision === revision) return;
    if (automatic && !this.store.claimReview(this.id, revision, reason)) return;
    const controller = this.reviewAbort = new AbortController();
    this.publish({ reviewing: true, reviewError: '' });
    this.reviewWork = run(controller.signal).then(async result => {
      if (controller.signal.aborted) return;
      this.publish({ review: result });
      if (result.source) this.refresh();
      if (this.options.persistence) await this.store.backend.saveReview?.(this.id, result);
    }).catch(error => {
      if (!controller.signal.aborted) this.publish({ reviewError: String(error) });
    }).finally(() => {
      this.reviewAbort = undefined;
      this.reviewWork = undefined;
      this.publish({ reviewing: false });
    });
  }
  cancelReview() { this.reviewAbort?.abort(); }
  revertReview() {
    const previous = this.snapshot.review;
    if (!previous?.source) return;
    const result = { sourceRevision: previous.sourceRevision, source: null };
    this.publish({ review: result, lastGood: '', reviewError: '' });
    this.refresh();
    if (this.options.persistence) void this.store.backend.saveReview?.(this.id, result).catch(error => this.publish({ reviewError: String(error) }));
  }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; this.save(); }
    return this.queue;
  }
  save() {
    if (!this.needsSave()) return this.queue;
    const epoch = this.epoch, options = this.options, state = { ...this.value }, source = this.snapshot.lastGood || options.source, ready = this.store.ready;
    const targetFingerprint = this.fingerprint(source, state, options.configurationKey);
    this.writes++;
    this.queue = this.queue.then(async () => {
      if (epoch !== this.epoch) return;
      await ready;
      if (epoch !== this.epoch || !this.options.persistence) return;
      try {
        const saved = await this.store.backend.write({ id: this.id, source, kind: options.kind, state, baseRevision: this.revision, configurationKey: options.configurationKey });
        if (epoch === this.epoch && saved) { this.revision = saved.revision; this.persistedFingerprint = targetFingerprint; this.publish({ error: '' }); }
      } catch (error) { if (epoch === this.epoch) this.publish({ error: String(error) }); }
    }).finally(() => { this.writes--; });
    return this.queue;
  }
  async readLatest() {
    const epoch = this.epoch;
    try {
      await this.queue; await this.store.ready;
      const remote = await this.store.backend.read(this.id);
      if (epoch === this.epoch) this.publish({ remote });
    } catch (error) { if (epoch === this.epoch) this.publish({ error: String(error) }); }
  }
  async resolve(restore: boolean) {
    const saved = this.snapshot.remote;
    if (saved === undefined) return;
    this.cancelQueued();
    const epoch = this.epoch;
    await this.queue; await this.store.ready;
    if (epoch !== this.epoch) return;
    this.revision = saved?.revision ?? null;
    if (restore) {
      this.value = { ...saved?.state };
      this.persistedFingerprint = saved ? this.fingerprint(saved.source, saved.state, saved.configurationKey) : undefined;
    } else {
      this.persistedFingerprint = undefined;
    }
    this.publish({ remote: undefined, error: '', ...(restore ? { initialState: this.value } : {}) });
    if (!restore) return this.save();
  }
  cancelQueued() { this.epoch++; this.readVersion++; clearTimeout(this.timer); this.timer = undefined; return this.editRevision; }
  cleared(editRevision: number) {
    this.revision = null;
    this.persistedFingerprint = undefined;
    this.reviewRead = undefined;
    this.reviewLoadedPersistent = false;
    this.clearedSource = this.editRevision === editRevision ? this.options.source : undefined;
    if (this.editRevision === editRevision) this.value = {};
    this.publish({ initialState: { ...this.value }, lastGood: '', remote: undefined, error: '', loaded: true, review: null, reviewError: '' });
  }
  clearFailed(error: unknown) { this.publish({ loaded: true, error: String(error) }); }
}

export class GenUIViews {
  private views = new Map<string, GenUIView>();
  private reviewAttempts = new Set<string>();
  private clearing?: Promise<{ cleared: number }>;
  ready: Promise<unknown> = Promise.resolve();
  constructor(readonly backend: Backend) {}
  claimReview(id: string, revision: string, reason: 'review' | 'repair' = 'review') {
    const key = `${reason}\n${id}\n${revision}`;
    if (this.reviewAttempts.has(key)) return false;
    this.reviewAttempts.add(key);
    if (this.reviewAttempts.size > 2048) this.reviewAttempts.delete(this.reviewAttempts.values().next().value!);
    return true;
  }
  open(id: string, options: Options, continuity?: string) {
    let view = this.views.get(id);
    if (!view) {
      const previous = continuity ? [...this.views.values()].reverse().find(value => value.continuity === continuity) : undefined;
      view = new GenUIView(id, continuity, options, this, { ...previous?.state });
    }
    this.views.delete(id); this.views.set(id, view);
    // 保留可见、待写和保存失败的界面；其余输入缓存按最近使用顺序淘汰。
    for (const [key, candidate] of this.views) { if (this.views.size <= 128) break; if (candidate !== view && candidate.evictable) this.views.delete(key); }
    return view;
  }
  clear() {
    if (this.clearing) return this.clearing;
    const views = [...this.views.values()];
    const revisions = views.map(view => { view.cancelReview(); return view.cancelQueued(); });
    const pending = views.map(view => view.pending);
    // 已发出的写入先结束，再清空；之后的新编辑在清空完成后保存。
    const cleared = Promise.all(pending).then(() => this.backend.clear()).then(result => { views.forEach((view, index) => view.cleared(revisions[index])); return result; }).catch(error => { views.forEach(view => view.clearFailed(error)); throw error; });
    this.ready = cleared.catch(() => {});
    this.clearing = cleared.finally(() => { this.clearing = undefined; });
    return this.clearing;
  }
}

export const genUIViews = new GenUIViews({
  read: id => request('genui.get', { id }),
  write: value => request('genui.save', value),
  clear: () => request('genui.clear'),
  readReview: native ? id => request('genui.review.get', { id }) : undefined,
  saveReview: native ? (id, value) => request('genui.review.save', { id, ...value }) : undefined,
});
