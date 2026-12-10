import { Renderer, type ActionEvent, type OpenUIError, type ParseResult } from '@openuidev/react-lang';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { native, request } from '../lib/bridge';
import { convertFileSrc } from '@tauri-apps/api/core';
import { BookmarkPlus, Code2, Download, Maximize2, Pin, Sparkles, X } from 'lucide-react';
import { genUIRuntimeConfigurationKey, normalizeGenUIConfiguration } from '../lib/genui-config';
import { genUIActionMessage, genUIIteratePrompt, genUIRevision, hasGenUIMath, safeGenUIUrl, type GenUIBlock, type GenUIKind } from '../lib/genui';
import { computeLineDiff } from '../lib/genui-diff';
import { reviewGenUI } from '../lib/genui-review';
import { genUIViews } from '../lib/genui-state';
import type { Language } from '../lib/types';
import { createGenUILibrary, GenUIHostContext, GenUILanguage, GenUIMediaContext } from './genui-openui';
import GenUIDrawing from './GenUIDrawing';
import type { GenUIMedia } from '../lib/genui-media';
import { buildStandaloneGenUIExport, ensureGenUIKatexAsset, genUIHtmlDocument, genUITheme, initialGenUITheme, summarizeGenUIStream, type GenUIKatexAsset } from './genui-html';
import { ImagePreview } from './ZoomableImage';
import { useTargetMenu } from './LinkTargets';
import './genui.css';
import './genui-enhancements.css';

export interface PinnedGenUI {
  id: string;
  title: string;
  source: string;
  kind: GenUIKind;
  vector?: boolean;
  media?: GenUIMedia[];
  versions?: GenUIBlock[];
  sessionId?: string;
  sessionKey?: string;
  cwd: string;
  configuration: unknown;
  onSend: (text: string) => Promise<void>;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenArtifacts?: () => void;
}

interface PendingWrite {
  path: string;
  content: string;
  before: string;
  baseRevision: string | null;
  reason?: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

interface Props {
  source: string;
  kind?: GenUIKind;
  vector?: boolean;
  media?: GenUIMedia[];
  versions?: GenUIBlock[];
  id: string;
  sessionId?: string;
  sessionKey?: string;
  cwd: string;
  language: Language;
  configuration: unknown;
  onSend: (text: string) => Promise<void>;
  onOpenFile?: (path: string, line?: number) => void;
  onPin?: (item: PinnedGenUI) => void;
  onOpenArtifacts?: () => void;
  pinned?: boolean;
  isStreaming?: boolean;
  repairReason?: string;
  canReview?: boolean;
  autoRepair?: boolean;
  blockIndex?: number;
  getReviewSession?: () => Promise<string>;
}
const noMedia: GenUIMedia[] = [];

function ExpandDialog({ title, language, close, children }: { title: string; language: Language; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const zh = language === 'zh';
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="genui-expand-dialog"
      aria-label={title}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === ref.current) close(); }}
    >
      <div className="genui-expand-shell">
        <header>
          <strong>{title}</strong>
          <button type="button" className="icon-button" aria-label={zh ? '关闭宽屏预览' : 'Close expanded preview'} onClick={close}><X size={16} /></button>
        </header>
        <div className="genui-expand-body">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

export default function GenerativeUI({
  source: originalSource,
  kind: initialKind = 'openui',
  vector: initialVector = false,
  media = noMedia,
  versions,
  id,
  sessionId,
  sessionKey,
  cwd,
  language,
  configuration,
  onSend,
  onOpenFile,
  onPin,
  onOpenArtifacts,
  pinned = false,
  isStreaming = false,
  repairReason,
  canReview = false,
  autoRepair = false,
  blockIndex = 0,
  getReviewSession,
}: Props) {
  const zh = language === 'zh';
  const targetMenu = useTargetMenu();
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string }>();
  const [expanded, setExpanded] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [iterating, setIterating] = useState(false);
  const [iterateInput, setIterateInput] = useState('');
  const [actionNotice, setActionNotice] = useState<{ text: string; artifact?: boolean } | null>(null);
  const [pendingWrite, setPendingWrite] = useState<PendingWrite | null>(null);
  const [writingFile, setWritingFile] = useState(false);
  const config = normalizeGenUIConfiguration(configuration);
  const configKey = genUIRuntimeConfigurationKey(config);

  const versionList = useMemo(() => versions && versions.length > 0 ? versions : undefined, [versions]);
  const activeVersionIndex = versionList
    ? (selectedVersion !== null && selectedVersion >= 0 && selectedVersion < versionList.length ? selectedVersion : versionList.length - 1)
    : 0;
  const activeBlock = versionList?.[activeVersionIndex];
  const activeOriginalSource = activeBlock ? activeBlock.source : originalSource;
  const kind = activeBlock ? activeBlock.kind : initialKind;
  const vector = activeBlock ? Boolean(activeBlock.vector) : initialVector;

  const library = useMemo(() => kind === 'openui' ? createGenUILibrary(config) : undefined, [kind, configKey]);
  const ownerId = `${sessionKey ?? sessionId ?? cwd}:${id}`;
  const options = { source: activeOriginalSource, kind, configurationKey: configKey, persistence: config.enabled && config.features.persistence, state: config.features.state };
  const view = useMemo(() => genUIViews.open(ownerId, options, sessionId ? `${sessionId}:${id}` : undefined), [ownerId]);
  const { initialState, loaded, lastGood, error: storageError, remote: remoteSaved, review, reviewing, reviewError } = useSyncExternalStore(view.subscribe, view.getSnapshot);
  const originalRevision = useMemo(() => genUIRevision(activeOriginalSource), [activeOriginalSource]);
  const source = review?.sourceRevision === originalRevision && review.source != null ? review.source : activeOriginalSource;
  const container = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const current = useRef({ config, onOpenFile }); current.current = { config, onOpenFile };
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [runtimeErrors, setRuntimeErrors] = useState<string[]>([]), [verification, setVerification] = useState<string[]>([]);
  const [submissionError, setSubmissionError] = useState('');
  const [height, setHeight] = useState(view.frameHeight ?? 120);
  const [theme, setTheme] = useState<Record<string, string>>(() => initialGenUITheme(config.features.theme));
  const [documentUrl, setDocumentUrl] = useState('');
  const [katexAsset, setKatexAsset] = useState<GenUIKatexAsset>();
  const [retry, setRetry] = useState(0);
  const htmlErrorSource = useRef('');
  const frameReady = useRef(false);
  const autoReloaded = useRef(false);
  const frameLoadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const channel = useMemo(() => crypto.randomUUID(), [ownerId, configKey]);
  const parseErrors = useMemo(() => kind === 'openui' && !isStreaming && parseResult ? [
    ...parseResult.meta.errors.map(error => error.message),
    ...(!parseResult.root && !parseResult.rootExpression ? [zh ? '未找到可渲染的 root 组件。' : 'No renderable root component was found.'] : []),
    ...(parseResult.meta.unresolved.length ? [`${zh ? '引用未定义：' : 'Undefined references: '}${parseResult.meta.unresolved.join(', ')}`] : []),
    ...(parseResult.meta.incomplete ? [zh ? '源码尚未完整。' : 'The source is incomplete.'] : []),
  ] : [], [kind, isStreaming, parseResult, zh]);
  const errors = [...new Set([...parseErrors, ...runtimeErrors, ...verification, ...(repairReason ? [repairReason] : [])])];
  const returnedToOriginal = review?.sourceRevision === originalRevision && review.source === null;
  const displaySource = !returnedToOriginal && lastGood && (kind === 'openui' && parseErrors.length || kind === 'html' && runtimeErrors.length && !isStreaming) ? lastGood : source;
  const needsHtmlMath = !vector && kind === 'html' && config.features.html && hasGenUIMath(displaySource, true);
  const maxFrameHeight = pinned ? 3600 : 1200;

  useEffect(() => {
    setSelectedVersion(null);
  }, [versionList?.length]);

  const stateUpdated = useCallback((state: Record<string, unknown>) => view.update(state), [view]);
  const handleParseResult = useCallback((result: ParseResult | null) => {
    setParseResult(result);
  }, []);
  const handleSvgStatus = useCallback((error?: string) => {
    if (error) {
      setRuntimeErrors([error]);
    } else {
      setRuntimeErrors([]);
      if (!isStreaming && displaySource === source) view.rendered(source);
    }
  }, [view, isStreaming, source, displaySource]);

  useEffect(() => {
    setHeight(view.frameHeight ?? 120);
    setSubmissionError('');
    setActionNotice(null);
    setPendingWrite(null);
  }, [view]);
  useEffect(() => { view.configure(options); }, [view, activeOriginalSource, kind, configKey]);
  useEffect(() => { void view.activate(options); return () => view.release(); }, [view, config.enabled, config.features.persistence]);
  useEffect(() => {
    setRuntimeErrors([]); setVerification([]); htmlErrorSource.current = ''; autoReloaded.current = false;
    if (kind !== 'openui') setParseResult(null);
    if (isStreaming && !config.features.streaming) view.refresh();
  }, [view, source, isStreaming, kind, configKey]);
  useEffect(() => {
    if (kind === 'openui' && !isStreaming && parseResult && !parseErrors.length && displaySource === source) view.rendered(source);
  }, [view, kind, isStreaming, parseResult, parseErrors.length, source, displaySource]);
  useEffect(() => {
    if (loaded && !isStreaming && !parseErrors.length && !runtimeErrors.length && view.needsSave()) void view.save();
  }, [view, loaded, source, isStreaming, configKey, parseErrors.length, runtimeErrors.length]);
  useEffect(() => {
    if (!container.current) return;
    const refresh = () => setTheme(genUITheme(container.current!));
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-motion', 'style', 'class'] });
    return () => observer.disconnect();
  }, [config.features.theme]);
  useEffect(() => { frame.current?.contentWindow?.postMessage({ channel, type: 'theme', theme }, '*'); }, [theme, channel]);
  useEffect(() => {
    if (!needsHtmlMath || katexAsset) return;
    let active = true;
    void ensureGenUIKatexAsset().then(asset => { if (active) setKatexAsset(asset); }).catch(() => {});
    return () => { active = false; };
  }, [needsHtmlMath, katexAsset]);

  const submitAction = useCallback((text: string) => {
    setSubmissionError('');
    void onSend(text).catch(error => setSubmissionError(String(error)));
  }, [onSend]);

  const invokeCapability = useCallback(async (capability: string, args: Record<string, unknown> = {}) => {
    const activeConfig = current.current.config;
    if (!activeConfig.features.hostCalls || !activeConfig.capabilities.includes(capability)) {
      throw new Error(zh ? '宿主能力未开启。' : 'Host capability is disabled.');
    }
    if (capability === 'desktop.open_file') {
      const path = typeof args.path === 'string' ? args.path.trim() : '';
      if (!path) throw new Error(zh ? '缺少文件路径。' : 'Missing file path.');
      if (!current.current.onOpenFile) throw new Error(zh ? '当前视图不支持打开内置编辑器。' : 'Built-in editor is unavailable in this view.');
      current.current.onOpenFile(path, typeof args.line === 'number' && Number.isFinite(args.line) ? args.line : undefined);
      return { opened: true, path };
    }
    if (capability === 'desktop.copy') {
      const text = typeof args.text === 'string' ? args.text : '';
      if (!navigator.clipboard) throw new Error(zh ? '当前环境不支持剪贴板写入。' : 'Clipboard access is unavailable.');
      await navigator.clipboard.writeText(text);
      return { copied: true, length: text.length };
    }
    if (capability === 'workspace.write_file') {
      const path = typeof args.path === 'string' ? args.path.trim() : '';
      const content = typeof args.content === 'string' ? args.content : null;
      if (!path || content === null) throw new Error(zh ? '写入文件需要提供 path 和 content。' : 'Writing a file requires path and content.');
      let before = '';
      let baseRevision: string | null = null;
      try {
        const existing = await request('genui.call', { cwd, capability: 'workspace.read', args: { path } });
        if (existing && typeof existing.content === 'string') {
          before = existing.content;
          baseRevision = typeof existing.revision === 'string' ? existing.revision : null;
        }
      } catch { /* 目标文件尚不存在时按新建文件展示 Diff。 */ }
      return new Promise((resolve, reject) => {
        setPendingWrite(previous => {
          previous?.reject(new Error(zh ? '已被新的写入请求替代。' : 'Superseded by a newer write request.'));
          return { path, content, before, baseRevision, reason: typeof args.reason === 'string' ? args.reason : undefined, resolve, reject };
        });
      });
    }
    return request('genui.call', { cwd, capability, args });
  }, [cwd, zh]);

  const confirmPendingWrite = async () => {
    if (!pendingWrite || writingFile) return;
    setWritingFile(true);
    try {
      const result = await request('genui.write_file', { cwd, path: pendingWrite.path, content: pendingWrite.content, baseRevision: pendingWrite.baseRevision });
      pendingWrite.resolve(result);
      setActionNotice({ text: zh ? `已写入 ${pendingWrite.path}` : `Wrote ${pendingWrite.path}` });
      setPendingWrite(null);
    } catch (error) {
      pendingWrite.reject(error instanceof Error ? error : new Error(String(error)));
      setSubmissionError(String(error));
      setPendingWrite(null);
    } finally {
      setWritingFile(false);
    }
  };
  const cancelPendingWrite = () => {
    if (!pendingWrite) return;
    pendingWrite.reject(new Error(zh ? '用户取消了文件写入。' : 'File write cancelled by user.'));
    setPendingWrite(null);
  };

  const sendAction = useCallback((event: ActionEvent) => {
    if (!current.current.config.features.actions) return;
    if (event.type === 'open_url') {
      const url = safeGenUIUrl(event.params.url);
      if (!url) return;
      if (targetMenu && container.current) targetMenu(url, container.current);
      else if (native) void request('system.open_url', { url }).catch(error => setRuntimeErrors([String(error)]));
      else window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (event.type === 'continue_conversation') {
      submitAction(genUIActionMessage(event.humanFriendlyMessage, event.params.context));
    }
  }, [submitAction, targetMenu]);

  const toolProvider = useMemo(() => kind === 'openui' && config.features.hostCalls
    ? Object.fromEntries(config.capabilities.map(capability => [capability, (args: Record<string, unknown>) => invokeCapability(capability, args)]))
    : undefined, [kind, configKey, invokeCapability]);

  const reportedErrors = useCallback((errors: OpenUIError[]) => setRuntimeErrors(previous => {
    const next = errors.filter(error => error.severity !== 'warning').map(error => `${error.component ?? error.toolName ?? error.statementId ?? error.code}: ${error.message}`);
    return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
  }), []);

  const repair = (automatic = false) => {
    if (!canReview || (!automatic && !config.features.repair) || isStreaming || !errors.length || review === undefined || !sessionId && !getReviewSession) return;
    const errorSnapshot = [...errors];
    view.review(originalRevision, automatic, async signal => {
      const target = sessionId ?? await getReviewSession!();
      signal.throwIfAborted();
      return reviewGenUI(target, kind, activeOriginalSource, blockIndex, errorSnapshot, signal, true, vector);
    }, 'repair');
  };
  useEffect(() => {
    if (autoRepair && config.features.autoRepair && loaded) repair(true);
  }, [autoRepair, canReview, config.features.autoRepair, config.features.repair, loaded, review, isStreaming, originalRevision, errors.join('\n')]);

  const usesMedia = displaySource.includes('omp-media:') || displaySource.includes('mediaUrl');
  const mediaKey = kind === 'html' && !vector && usesMedia ? media.map(item => `${item.id}:${item.token ?? ''}`).join(',') : '';
  const htmlDocument = useMemo(() => !vector && kind === 'html' && config.features.html
    ? genUIHtmlDocument(displaySource, config, channel, view.state, theme, !isStreaming, media, needsHtmlMath ? katexAsset : undefined)
    : undefined, [displaySource, kind, configKey, channel, initialState, isStreaming, retry, config.features.showFrame, config.features.visualEnhancements, vector, mediaKey, needsHtmlMath, katexAsset]);
  useEffect(() => {
    let cancelled = false, token = '';
    frameReady.current = false;
    if (!config.enabled || !htmlDocument || isStreaming && !config.features.streaming) { setDocumentUrl(''); return; }
    if (!native) { setDocumentUrl(htmlDocument.url); return; }
    void request('genui.document', { html: htmlDocument.html, csp: htmlDocument.csp }).then(document => {
      token = document.token;
      if (cancelled) { void request('genui.document.release', { token }).catch(() => {}); return; }
      setDocumentUrl(convertFileSrc(token, 'genui'));
    }).catch(error => { if (!cancelled) setRuntimeErrors([String(error)]); });
    return () => { cancelled = true; clearTimeout(frameLoadTimer.current); if (token) void request('genui.document.release', { token }).catch(() => {}); };
  }, [htmlDocument, config.enabled, isStreaming, config.features.streaming]);

  useEffect(() => {
    if (kind !== 'html') return;
    let active = true;
    const reply = (id: string, value?: unknown, error?: string) => { if (active) frame.current?.contentWindow?.postMessage({ channel, type: 'result', id, value, error }, '*'); };
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.channel !== channel) return;
      const message = event.data;
      switch (message.type) {
        case 'height': if (Number.isFinite(message.height)) { const next = Math.max(config.features.showFrame ? 80 : 1, Math.min(maxFrameHeight, Math.ceil(message.height))); view.measureFrame(next); setHeight(next); } break;
        case 'state': if (message.state && typeof message.state === 'object' && !Array.isArray(message.state)) stateUpdated(message.state); break;
        case 'action': if (config.features.actions && !isStreaming && typeof message.text === 'string') submitAction(genUIActionMessage(message.text, message.context)); break;
        case 'open': {
          const url = safeGenUIUrl(message.url);
          if (url && targetMenu && frame.current) {
            const rect = frame.current.getBoundingClientRect();
            const x = typeof message.x === 'number' && Number.isFinite(message.x) ? rect.left + message.x : undefined;
            const y = typeof message.y === 'number' && Number.isFinite(message.y) ? rect.top + message.y : undefined;
            targetMenu(url, frame.current, x, y);
          } else if (url) {
            void request('system.open_url', { url }).catch(error => setRuntimeErrors([String(error)]));
          }
          break;
        }
        case 'image': {
          const src = safeGenUIUrl(message.src, true, true);
          if (src) { frame.current?.focus({ preventScroll: true }); setPreviewImage({ src, alt: typeof message.alt === 'string' ? message.alt : '' }); }
          break;
        }
        case 'call': {
          if (typeof message.id !== 'string' || typeof message.capability !== 'string') break;
          void invokeCapability(message.capability, message.args && typeof message.args === 'object' ? message.args : {})
            .then(value => reply(message.id, value))
            .catch(error => reply(message.id, undefined, String(error)));
          break;
        }
        case 'error': htmlErrorSource.current = source; setRuntimeErrors(previous => [...new Set([...previous, String(message.error)])]); break;
        case 'verified': if (config.features.verify && Array.isArray(message.issues)) setVerification(message.issues.map(String)); break;
        case 'ready':
          frameReady.current = true;
          autoReloaded.current = false;
          frame.current?.contentWindow?.postMessage({ channel, type: 'theme', theme: genUITheme(container.current!) }, '*');
          if (!isStreaming && htmlErrorSource.current !== source && displaySource === source) view.rendered(source);
          break;
      }
    };
    window.addEventListener('message', receive);
    return () => { active = false; window.removeEventListener('message', receive); };
  }, [kind, channel, configKey, isStreaming, stateUpdated, submitAction, source, displaySource, view, targetMenu, config.features.showFrame, maxFrameHeight, invokeCapability]);

  const handleFrameLoad = useCallback(() => {
    if (!documentUrl) return;
    clearTimeout(frameLoadTimer.current);
    frameLoadTimer.current = setTimeout(() => {
      if (frameReady.current || !frame.current) return;
      if (!autoReloaded.current) {
        autoReloaded.current = true;
        setRetry(value => value + 1);
      } else {
        setRuntimeErrors(previous => previous.length ? previous : [zh ? '界面文档已过期，请点击“重新渲染”。' : 'Interface document expired. Click Render again.']);
      }
    }, 400);
  }, [documentUrl, zh]);

  const verify = () => {
    if (kind === 'html') { frame.current?.contentWindow?.postMessage({ channel, type: 'verify' }, '*'); return; }
    const element = container.current?.querySelector('.genui-content');
    const issues: string[] = [];
    if (element && !element.textContent?.trim() && !element.querySelector('img,svg,input,button,video')) issues.push(zh ? '界面为空。' : 'The interface is empty.');
    if (element && element.scrollWidth > element.clientWidth + 2) issues.push(zh ? '内容横向溢出。' : 'The content overflows horizontally.');
    element?.querySelectorAll<HTMLInputElement>('input,select,textarea').forEach(field => { if (!field.checkValidity()) issues.push(`${field.name || field.type}${zh ? ' 的输入无效。' : ' has invalid input.'}`); });
    let brokenImg = 0;
    element?.querySelectorAll('img').forEach(img => { if (img.complete && img.naturalWidth === 0) brokenImg++; });
    if (brokenImg) issues.push(zh ? `存在 ${brokenImg} 张图片加载失败。` : `${brokenImg} image(s) failed to load.`);
    let brokenVideo = 0;
    element?.querySelectorAll('video').forEach(video => { if (video.error) brokenVideo++; });
    if (brokenVideo) issues.push(zh ? `存在 ${brokenVideo} 个视频加载失败。` : `${brokenVideo} video(s) failed to load.`);
    let zeroSvg = 0;
    element?.querySelectorAll('svg').forEach(svg => { const rect = svg.getBoundingClientRect(); if ((rect.width === 0 || rect.height === 0) && !svg.closest('[hidden]')) zeroSvg++; });
    if (zeroSvg) issues.push(zh ? `存在 ${zeroSvg} 个尺寸为空的 SVG。` : `${zeroSvg} empty-size SVG element(s).`);
    setVerification(issues);
  };
  useEffect(() => {
    if (!config.enabled || !config.features.verify || !loaded || isStreaming || kind !== 'openui') return;
    const raf = requestAnimationFrame(verify);
    return () => cancelAnimationFrame(raf);
  }, [config.enabled, config.features.verify, loaded, isStreaming, source, kind, retry, language]);

  const exportFile = (saveArtifact: boolean) => {
    const renderedMarkup = kind === 'openui' ? container.current?.querySelector('.genui-content')?.innerHTML : undefined;
    const { extension, content } = buildStandaloneGenUIExport(displaySource, kind, vector, theme, renderedMarkup);
    const baseName = `genui-${id.replace(/[^a-zA-Z0-9_-]/g, '').slice(-16) || 'view'}.${extension}`;
    if (saveArtifact && native) {
      void request('genui.export', { cwd, filename: baseName, content, registerArtifact: true }).then(saved => {
        setActionNotice({ text: zh ? `已保存到产物：${saved.path}` : `Saved as artifact: ${saved.path}`, artifact: true });
      }).catch(error => setSubmissionError(String(error)));
      return;
    }
    const blob = new Blob([content], { type: extension === 'svg' ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = baseName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setActionNotice({ text: zh ? `已导出 ${baseName}` : `Exported ${baseName}` });
  };

  const pinToSidebar = () => {
    onPin?.({
      id,
      title: vector ? 'SVG' : kind === 'html' ? 'HTML' : 'OpenUI Lang',
      source: originalSource,
      kind: initialKind,
      vector: initialVector,
      media,
      versions: versionList,
      sessionId,
      sessionKey,
      cwd,
      configuration: config,
      onSend,
      onOpenFile,
      onOpenArtifacts,
    });
  };

  const submitIteration = (event: React.FormEvent) => {
    event.preventDefault();
    const instruction = iterateInput.trim();
    if (!instruction || isStreaming) return;
    const prompt = genUIIteratePrompt(id, originalRevision, kind, vector, instruction, view.state, language);
    setIterateInput('');
    setIterating(false);
    submitAction(prompt);
  };

  const hostContext = useMemo(() => ({ onOpenFile }), [onOpenFile]);
  if (!config.enabled) return null;

  const showWorkspaceButtons = config.features.workspaceActions && !isStreaming && loaded;
  const showVersions = config.features.iterate && !!versionList && versionList.length > 1;
  const showIterateButton = config.features.iterate && config.features.actions && !isStreaming && loaded;
  const workspaceActionNodes = showWorkspaceButtons ? <>
    {!pinned && <button type="button" className="icon-button" title={zh ? '宽屏展开' : 'Expand view'} aria-label={zh ? '宽屏展开' : 'Expand view'} onClick={() => setExpanded(true)}><Maximize2 size={13} /></button>}
    {!pinned && onPin && <button type="button" className="icon-button" title={zh ? '钉选到右侧栏' : 'Pin to side panel'} aria-label={zh ? '钉选到右侧栏' : 'Pin to side panel'} onClick={pinToSidebar}><Pin size={13} /></button>}
    {native && <button type="button" className="icon-button" title={zh ? '保存为项目产物' : 'Save as project artifact'} aria-label={zh ? '保存为项目产物' : 'Save as project artifact'} onClick={() => exportFile(true)}><BookmarkPlus size={13} /></button>}
    <button type="button" className="icon-button" title={zh ? '导出独立文件' : 'Export standalone file'} aria-label={zh ? '导出独立文件' : 'Export standalone file'} onClick={() => exportFile(false)}><Download size={13} /></button>
  </> : null;

  const showToolbar = config.features.showFrame || isStreaming || config.features.verify || showVersions || showIterateButton;
  const typeLabel = vector ? 'SVG' : kind === 'html' ? 'HTML' : 'OpenUI Lang';
  const writeDiffLines = pendingWrite ? computeLineDiff(pendingWrite.before, pendingWrite.content) : [];

  return <GenUILanguage.Provider value={language}><GenUIMediaContext.Provider value={media}><GenUIHostContext.Provider value={hostContext}>
    <div className="genui-view">
      {previewImage && <ImagePreview {...previewImage} language={language} close={() => setPreviewImage(undefined)} />}
      {expanded && <ExpandDialog title={typeLabel} language={language} close={() => setExpanded(false)}>
        <GenerativeUI
          source={originalSource}
          kind={initialKind}
          vector={initialVector}
          media={media}
          versions={versionList}
          id={id}
          sessionId={sessionId}
          sessionKey={sessionKey}
          cwd={cwd}
          language={language}
          configuration={config}
          onSend={onSend}
          onOpenFile={onOpenFile}
          onOpenArtifacts={onOpenArtifacts}
          pinned
          canReview={canReview}
          blockIndex={blockIndex}
          getReviewSession={getReviewSession}
        />
      </ExpandDialog>}
      <div className={`genui${config.features.theme ? '' : ' genui-independent-theme'}${config.features.showFrame ? '' : ' genui-frameless'}${config.features.visualEnhancements ? ' omp-ui-enhanced' : ''}`} ref={container}>
        {!config.features.showFrame && workspaceActionNodes && <div className="genui-frameless-actions">{workspaceActionNodes}</div>}
        {showToolbar && <div className="genui-toolbar">
          <div className="genui-toolbar-left">
            {config.features.showFrame && <span>{typeLabel}</span>}
            {isStreaming && <small role="status">{zh ? '正在生成…' : 'Generating…'}</small>}
            {showVersions && <span className="genui-versions" role="group" aria-label={zh ? '修订版本' : 'Revisions'}>
              {versionList!.map((_, idx) => <button type="button" key={idx} className={idx === activeVersionIndex ? 'is-active' : ''} onClick={() => setSelectedVersion(idx)}>v{idx + 1}</button>)}
            </span>}
          </div>
          <div className="genui-toolbar-right">
            {config.features.showFrame && workspaceActionNodes}
            {showIterateButton && <button type="button" className="quiet-button" onClick={() => setIterating(value => !value)}><Sparkles size={12} aria-hidden="true" />{zh ? '继续修改' : 'Iterate'}</button>}
            {config.features.verify && !vector && <button type="button" className="quiet-button" disabled={isStreaming || !loaded} onClick={verify}>{zh ? '复验' : 'Verify'}</button>}
          </div>
        </div>}
        {!loaded ? <p role="status" style={kind === 'html' && view.frameHeight ? { minHeight: height } : undefined}>{zh ? '正在恢复界面…' : 'Restoring interface…'}</p> : <div className="genui-content">{!config.features.streaming && isStreaming
          ? <div className="genui-skeleton" role="status"><p className="genui-skeleton-status">{summarizeGenUIStream(source, kind, vector, language)}</p><div className="genui-skeleton-bars" aria-hidden="true"><span /><span /><span /></div></div>
          : kind === 'html' ? config.features.html ? vector ? isStreaming
            ? <div className="genui-skeleton" role="status"><p className="genui-skeleton-status">{summarizeGenUIStream(source, kind, true, language)}</p><div className="genui-skeleton-bars" aria-hidden="true"><span /><span /></div></div>
            : <GenUIDrawing markup={displaySource} zh={zh} onStatus={handleSvgStatus} />
            : documentUrl ? <iframe ref={frame} src={documentUrl} onLoad={handleFrameLoad} sandbox="allow-scripts" title={zh ? '生成式 HTML 界面' : 'Generated HTML interface'} style={{ height }} />
            : <p role="status" style={view.frameHeight ? { minHeight: height } : undefined}>{zh ? '正在载入界面文档…' : 'Loading interface document…'}</p>
            : <pre>{source}</pre>
            : <Renderer key={`${ownerId}:${retry}:${activeVersionIndex}`} response={displaySource} library={library!} initialState={initialState} isStreaming={isStreaming} toolProvider={toolProvider} onAction={sendAction} onStateUpdate={stateUpdated} onParseResult={handleParseResult} onError={reportedErrors} publishObservability={false}><Renderer.Content /><Renderer.QueryLoading><p role="status">{zh ? '正在读取项目数据…' : 'Loading project data…'}</p></Renderer.QueryLoading><Renderer.QueryError><Renderer.Retry>{zh ? '重试能力调用' : 'Retry data source'}</Renderer.Retry></Renderer.QueryError></Renderer>}</div>}

        {pendingWrite && <div className="genui-write-confirm" role="alertdialog" aria-label={zh ? '确认写入文件' : 'Confirm file write'}>
          <div className="genui-write-confirm-head">
            <strong>{zh ? '界面请求写入项目文件：' : 'Interface requests writing file: '}<code>{pendingWrite.path}</code></strong>
            {pendingWrite.reason && <small>{pendingWrite.reason}</small>}
          </div>
          <div className="genui-diff"><div className="genui-diff-body">{writeDiffLines.slice(0, 120).map((line, idx) => (
            <div key={idx} className={`genui-diff-line is-${line.type}`}>
              <span className="genui-diff-num">{line.oldLine ?? ''}</span>
              <span className="genui-diff-num">{line.newLine ?? ''}</span>
              <span className="genui-diff-sign">{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}</span>
              <code>{line.text}</code>
            </div>
          ))}</div></div>
          <div className="genui-write-confirm-actions">
            <button type="button" className="genui-button" disabled={writingFile} onClick={() => void confirmPendingWrite()}>{writingFile ? (zh ? '正在写入…' : 'Writing…') : (zh ? '确认写入' : 'Confirm write')}</button>
            <button type="button" className="quiet-button" disabled={writingFile} onClick={cancelPendingWrite}>{zh ? '取消' : 'Cancel'}</button>
          </div>
        </div>}

        {iterating && <form className="genui-iterate-bar" onSubmit={submitIteration}>
          <input type="text" value={iterateInput} autoFocus placeholder={zh ? '输入要对当前界面做的修改，如“增加按状态筛选、改成两列布局”…' : 'Describe changes for this interface (e.g. add status filter, switch to 2 columns)…'} onChange={event => setIterateInput(event.target.value)} />
          <button type="submit" className="genui-button" disabled={!iterateInput.trim()}>{zh ? '更新界面' : 'Update'}</button>
          <button type="button" className="quiet-button" onClick={() => setIterating(false)}>{zh ? '取消' : 'Cancel'}</button>
        </form>}

        {actionNotice && <div className="genui-notice" role="status"><span>{actionNotice.text}</span><div>{actionNotice.artifact && onOpenArtifacts && <button type="button" className="quiet-button" onClick={onOpenArtifacts}>{zh ? '查看产物' : 'Open artifacts'}</button>}<button type="button" className="icon-button" aria-label={zh ? '关闭提示' : 'Dismiss'} onClick={() => setActionNotice(null)}><X size={12} /></button></div></div>}

        {errors.length > 0 && !isStreaming && <div className="genui-error" role="alert"><p>{zh ? '界面需要调整，当前输入已保留。' : 'The interface needs adjustment. Your current input is preserved.'}</p>{config.features.diagnostics && <ul>{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}<div>{config.features.repair && (sessionId || getReviewSession) && <button type="button" className="quiet-button" disabled={reviewing || !canReview || review === undefined} onClick={() => repair()}>{zh ? '交给助手修复' : 'Ask assistant to repair'}</button>}<button className="quiet-button" onClick={() => { view.refresh(); setRuntimeErrors([]); autoReloaded.current = false; setRetry(value => value + 1); }}>{zh ? '重新渲染' : 'Render again'}</button></div></div>}
        {reviewing && <p role="status">{zh ? '助手正在复查…' : 'Assistant is reviewing…'}<button className="quiet-button" onClick={() => view.cancelReview()}>{zh ? '取消' : 'Cancel'}</button></p>}
        {!reviewing && review?.sourceRevision === originalRevision && review.source && <button type="button" className="quiet-button" onClick={() => view.revertReview()}>{zh ? '恢复原界面' : 'Restore original interface'}</button>}
        {reviewError && <p role="alert" className="genui-error">{reviewError}</p>}
        {submissionError && <p role="alert" className="genui-error">{submissionError}</p>}
        {storageError && <div role="alert" className="genui-error"><p>{storageError}</p><button className="quiet-button" onClick={() => void view.readLatest()}>{zh ? '读取最新保存版本' : 'Read latest saved version'}</button>{remoteSaved !== undefined && <details open><summary>{zh ? '最新保存版本' : 'Latest saved version'}</summary>{remoteSaved ? <><pre>{remoteSaved.source}</pre><pre>{JSON.stringify(remoteSaved.state, null, 2)}</pre></> : <p>{zh ? '已保存版本已清空。' : 'The saved version has been cleared.'}</p>}<button className="quiet-button" onClick={() => void view.resolve(false)}>{zh ? '用当前源码和输入保存' : 'Save current source and input'}</button><button className="quiet-button" onClick={() => void view.resolve(true).then(() => setRetry(value => value + 1))}>{zh ? '恢复已保存输入' : 'Restore saved input'}</button></details>}</div>}
      </div>
      {config.features.showSource && <details className="genui-source"><summary className="icon-button genui-source-toggle" title={zh ? '查看源码' : 'View source'} aria-label={zh ? '查看源码' : 'View source'}><Code2 size={12} aria-hidden="true" /></summary><pre tabIndex={0} role="region" aria-label={zh ? '生成式UI源码' : 'Generated UI source'}><code>{source}</code></pre></details>}
    </div>
  </GenUIHostContext.Provider></GenUIMediaContext.Provider></GenUILanguage.Provider>;
}
