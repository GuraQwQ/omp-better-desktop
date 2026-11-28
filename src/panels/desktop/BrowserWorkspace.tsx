import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Globe2 } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { request } from '../../lib/bridge';
import type { Language } from '../../lib/types';

export type BrowserTarget = { url: string };
export type BrowserPreview = { id: string; tab?: number; busy: boolean };
let viewQueue: Promise<unknown> = Promise.resolve();
let frameQueue: Promise<unknown> = Promise.resolve();

function PageView({ target, onError, onNavigate }: { target: BrowserTarget; onError: (error: unknown) => void; onNavigate: (value: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onError, onNavigate });
  handlers.current = { onError, onNavigate };
  useEffect(() => {
    let active = true;
    const subscription = listen<string>('browser-workspace-url', event => { if (active) handlers.current.onNavigate(event.payload); });
    return () => { active = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, []);
  useLayoutEffect(() => {
    let active = true, navigation = target.url, scheduled = 0, lastBounds = '';
    const update = () => {
      cancelAnimationFrame(scheduled);
      scheduled = requestAnimationFrame(() => {
        const rect = host.current?.getBoundingClientRect();
        if (!rect || rect.width < 1 || rect.height < 1) return;
        const bounds = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.floor(rect.width), height: Math.floor(rect.height) };
        const key = JSON.stringify(bounds);
        if (lastBounds === key) return;
        lastBounds = key;
        viewQueue = viewQueue.then(async () => {
          if (!active) return;
          await request('browser.view', { url: navigation || undefined, bounds });
          navigation = '';
        }).catch(error => { if (active) handlers.current.onError(error); });
      });
    };
    const observer = new ResizeObserver(update);
    const node = host.current!;
    observer.observe(node);
    // 左右换位只移动位置，尺寸监听不会触发。
    const layout = node.closest('.split-workspace');
    const layoutObserver = new MutationObserver(update);
    if (layout) layoutObserver.observe(layout, { attributes: true, attributeFilter: ['class', 'style'] });
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    update();
    return () => {
      active = false;
      observer.disconnect();
      layoutObserver.disconnect();
      cancelAnimationFrame(scheduled);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [target]);
  useLayoutEffect(() => () => {
    viewQueue = viewQueue.then(() => request('browser.view', {})).catch(() => {});
  }, []);
  return <div className="browser-page" ref={host} />;
}

function Preview({ tab, busy, id, zh }: BrowserPreview & { zh: boolean }) {
  const [frame, setFrame] = useState<{ tab: number; data: string }>();
  const running = useRef(busy);
  const capture = useRef<(() => void) | undefined>(undefined);
  running.current = busy;
  useEffect(() => {
    if (!tab) return;
    let active = true, inFlight = false;
    let next: ReturnType<typeof setTimeout>;
    const update = async () => {
      if (inFlight) return;
      clearTimeout(next);
      inFlight = true;
      const startedWhileRunning = running.current;
      const pending = frameQueue.then(() => active ? request('browser.frame', { tab }) : null).catch(() => null);
      frameQueue = pending;
      const data = await pending;
      inFlight = false;
      if (!active) return;
      if (data) setFrame({ tab, data });
      if (running.current) next = setTimeout(update, 1250);
      else if (startedWhileRunning) void update();
    };
    capture.current = () => void update();
    return () => { active = false; clearTimeout(next); capture.current = undefined; };
  }, [tab, id]);
  useEffect(() => { capture.current?.(); }, [busy, tab, id]);
  const image = frame?.tab === tab && frame?.data;
  return <figure className="browser-preview">
    <figcaption>{busy ? (zh ? '正在跟随浏览器' : 'Following browser') : (zh ? '浏览器最后一帧' : 'Last browser frame')}</figcaption>
    {image ? <img src={`data:image/jpeg;base64,${image}`} alt={zh ? '模型正在使用的浏览器页面' : 'Browser page used by the model'} /> : <p role="status">{busy ? (zh ? '等待浏览器页面…' : 'Waiting for the browser page…') : (zh ? '没有可显示的页面。' : 'No page to display.')}</p>}
  </figure>;
}

export default function BrowserWorkspace({ onError, language, target, preview }: { language: Language; onError: (error: unknown) => void; target?: BrowserTarget; preview?: BrowserPreview }) {
  const zh = language === 'zh';
  const [address, setAddress] = useState(target?.url ?? '');
  const [page, setPage] = useState(target);
  const [navigated, setNavigated] = useState(target?.url ?? '');
  const [history, setHistory] = useState<{ url: string; at: number }[]>([]);
  const [mode, setMode] = useState<'page' | 'preview'>(target ? 'page' : 'preview');
  const seenTarget = useRef(target);
  useEffect(() => {
    let active = true;
    void request('desktop.state.get', { key: 'browser-history' }).then(value => { if (active && Array.isArray(value)) setHistory(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!target || seenTarget.current === target) return;
    seenTarget.current = target;
    setAddress(target.url); setPage(target); setNavigated(target.url); setMode('page');
  }, [target]);
  const open = (value: string) => {
    const input = value.trim();
    try {
      const url = new URL(/^(?:[a-z][\w+.-]*:\/\/|(?:data|javascript|file|about):)/i.test(input) ? input : `https://${input}`);
      if (!['http:', 'https:'].includes(url.protocol)) throw Error();
      setAddress(url.href); setPage({ url: url.href }); setNavigated(url.href); setMode('page');
      const next = [{ url: url.href, at: Date.now() }, ...history.filter(link => link.url !== url.href)].slice(0, 50);
      setHistory(next);
      void request('desktop.state.set', { key: 'browser-history', value: next }).catch(onError);
    } catch { onError(zh ? '请输入有效的 HTTP 或 HTTPS 网址。' : 'Enter a valid HTTP or HTTPS address.'); }
  };
  return <section className="browser-workspace">
    <form className="desktop-tool-actions browser-address" onSubmit={event => { event.preventDefault(); open(address); }}>
      <input aria-label={zh ? '网址' : 'URL'} placeholder="https://…" value={address} onChange={event => setAddress(event.target.value)} />
      <button className="primary-button" disabled={!address.trim()}>{zh ? '打开' : 'Open'}</button>
      {navigated && <button type="button" className="icon-button" title={zh ? '在系统浏览器中打开' : 'Open in system browser'} aria-label={zh ? '在系统浏览器中打开' : 'Open in system browser'} onClick={() => void request('system.open_url', { url: navigated }).catch(onError)}><ArrowUpRight size={16} /></button>}
    </form>
    {page && preview && <div className="browser-modes"><button className="quiet-button" aria-pressed={mode === 'page'} onClick={() => setMode('page')}>{zh ? '网页' : 'Page'}</button><button className="quiet-button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>{zh ? '模型浏览' : 'Model browsing'}</button></div>}
    {page && mode === 'page' ? <PageView target={page} onError={onError} onNavigate={url => { setNavigated(url); setAddress(url); }} />
      : preview ? <Preview {...preview} zh={zh} />
      : <div className="browser-empty"><Globe2 size={22} aria-hidden="true" /><p>{zh ? '输入网址，或跟随模型的浏览器操作。' : 'Enter an address or follow the model’s browser activity.'}</p></div>}
    {!page && !preview && history.length > 0 && <div className="browser-history">{history.map(link => <button className="quiet-button browser-link" key={link.url} title={link.url} onClick={() => open(link.url)}>{link.url}</button>)}<button className="quiet-button" onClick={() => void request('desktop.state.set', { key: 'browser-history', value: [] }).then(() => setHistory([])).catch(onError)}>{zh ? '清空网址历史' : 'Clear browsing history'}</button></div>}
  </section>;
}
