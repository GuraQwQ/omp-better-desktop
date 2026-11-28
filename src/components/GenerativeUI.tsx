import { createStreamingParser, Renderer, type ActionEvent, type OpenUIError } from '@openuidev/react-lang';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { native, request } from '../lib/bridge';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Code2 } from 'lucide-react';
import { genUIRuntimeConfigurationKey, normalizeGenUIConfiguration } from '../lib/genui-config';
import { genUIActionMessage, genUIRevision, safeGenUIUrl, type GenUIKind } from '../lib/genui';
import { reviewGenUI } from '../lib/genui-review';
import { genUIViews } from '../lib/genui-state';
import type { Language } from '../lib/types';
import { createGenUILibrary, GenUILanguage } from './genui-openui';
import { genUIHtmlDocument, genUITheme } from './genui-html';
import { ImagePreview } from './ZoomableImage';
import { useTargetMenu } from './LinkTargets';
import './genui.css';
import './genui-enhancements.css';

interface Props { source: string; kind?: GenUIKind; id: string; sessionId?: string; sessionKey?: string; cwd: string; language: Language; configuration: unknown; onSend: (text: string) => Promise<void>; isStreaming?: boolean; repairReason?: string; canReview?: boolean; autoRepair?: boolean; blockIndex?: number; getReviewSession?: () => Promise<string> }

export default function GenerativeUI({ source: originalSource, kind = 'openui', id, sessionId, sessionKey, cwd, language, configuration, onSend, isStreaming = false, repairReason, canReview = false, autoRepair = false, blockIndex = 0, getReviewSession }: Props) {
  const zh = language === 'zh';
  const targetMenu = useTargetMenu();
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string }>();
  const config = normalizeGenUIConfiguration(configuration);
  const configKey = genUIRuntimeConfigurationKey(config);
  const library = useMemo(() => createGenUILibrary(config), [configKey]);
  const parser = useMemo(() => createStreamingParser(library.toJSONSchema()), [library]);
  const ownerId = `${sessionKey ?? sessionId ?? cwd}:${id}`;
  const options = { source: originalSource, kind, configurationKey: configKey, persistence: config.enabled && config.features.persistence, state: config.features.state };
  const view = useMemo(() => genUIViews.open(ownerId, options, sessionId ? `${sessionId}:${id}` : undefined), [ownerId]);
  const { initialState, loaded, lastGood, error: storageError, remote: remoteSaved, review, reviewing, reviewError } = useSyncExternalStore(view.subscribe, view.getSnapshot);
  const originalRevision = useMemo(() => genUIRevision(originalSource), [originalSource]);
  const source = review?.sourceRevision === originalRevision && review.source != null ? review.source : originalSource;
  const container = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const current = useRef({ config }); current.current = { config };
  const [runtimeErrors, setRuntimeErrors] = useState<string[]>([]), [verification, setVerification] = useState<string[]>([]);
  const [submissionError, setSubmissionError] = useState('');
  const [height, setHeight] = useState(view.frameHeight ?? 120), [theme, setTheme] = useState<Record<string, string>>({});
  const [documentUrl, setDocumentUrl] = useState('');
  const [retry, setRetry] = useState(0);
  const htmlErrorSource = useRef('');
  const channel = useMemo(() => crypto.randomUUID(), [ownerId, configKey]);
  const result = useMemo(() => kind === 'openui' ? parser.set(source, !isStreaming) : null, [source, kind, parser, isStreaming]);
  const parseErrors = kind === 'openui' && !isStreaming ? [...(result?.meta.errors.map(error => error.message) ?? []), ...(!result?.root && !result?.rootExpression ? [zh ? '未找到可渲染的 root 组件。' : 'No renderable root component was found.'] : []), ...(result?.meta.unresolved.length ? [`${zh ? '引用未定义：' : 'Undefined references: '}${result.meta.unresolved.join(', ')}`] : []), ...(result?.meta.incomplete ? [zh ? '源码尚未完整。' : 'The source is incomplete.'] : [])] : [];
  const errors = [...new Set([...parseErrors, ...runtimeErrors, ...verification, ...(repairReason ? [repairReason] : [])])];
  const returnedToOriginal = review?.sourceRevision === originalRevision && review.source === null;
  const displaySource = !returnedToOriginal && lastGood && (kind === 'openui' && parseErrors.length || kind === 'html' && runtimeErrors.length && !isStreaming) ? lastGood : source;

  const stateUpdated = useCallback((state: Record<string, unknown>) => view.update(state), [view]);
  useEffect(() => { view.configure(options); }, [view, originalSource, kind, configKey]);
  useEffect(() => { void view.activate(options); return () => view.release(); }, [view, config.enabled, config.features.persistence]);
  useEffect(() => {
    setRuntimeErrors([]); setVerification([]); htmlErrorSource.current = '';
    if (isStreaming && !config.features.streaming) view.refresh();
    if (kind === 'openui' && !isStreaming && !parseErrors.length) view.rendered(source);
  }, [view, source, isStreaming, kind, configKey]);
  useEffect(() => { if (loaded && !isStreaming && !parseErrors.length && !runtimeErrors.length) void view.save(); }, [view, loaded, source, isStreaming, configKey, runtimeErrors.length]);
  useEffect(() => {
    if (!container.current) return;
    const refresh = () => setTheme(genUITheme(container.current!));
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-motion', 'style', 'class'] });
    return () => observer.disconnect();
  }, [config.features.theme]);
  useEffect(() => { frame.current?.contentWindow?.postMessage({ channel, type: 'theme', theme }, '*'); }, [theme, channel]);
  const submitAction = useCallback((text: string) => {
    setSubmissionError('');
    void onSend(text).catch(error => setSubmissionError(String(error)));
  }, [onSend]);
  const sendAction = useCallback((event: ActionEvent) => {
    if (!current.current.config.features.actions) return;
    if (event.type === 'open_url') { const url = safeGenUIUrl(event.params.url); if (url) void request('system.open_url', { url }).catch(error => setRuntimeErrors([String(error)])); return; }
    if (event.type === 'continue_conversation') {
      submitAction(genUIActionMessage(event.humanFriendlyMessage, event.params.context));
    }
  }, [submitAction]);
  const toolProvider = useMemo(() => config.features.hostCalls ? Object.fromEntries(config.capabilities.map(capability => [capability, (args: Record<string, unknown>) => request('genui.call', { cwd, capability, args })])) : undefined, [cwd, configKey]);
  const reportedErrors = useCallback((errors: OpenUIError[]) => setRuntimeErrors(previous => { const next = errors.filter(error => error.severity !== 'warning').map(error => `${error.component ?? error.toolName ?? error.statementId ?? error.code}: ${error.message}`); return JSON.stringify(previous) === JSON.stringify(next) ? previous : next; }), []);
  const repair = (automatic = false) => {
    if (!canReview || (!automatic && !config.features.repair) || isStreaming || !errors.length || review === undefined || !sessionId && !getReviewSession) return;
    view.review(originalRevision, automatic, async signal => {
      const target = sessionId ?? await getReviewSession!();
      signal.throwIfAborted();
      return reviewGenUI(target, kind, originalSource, blockIndex, errors.length > 0, signal, true);
    });
  };
  useEffect(() => {
    if (autoRepair && config.features.autoRepair && loaded) repair(true);
  }, [autoRepair, canReview, config.features.autoRepair, config.features.repair, loaded, review, isStreaming, originalRevision, errors.join('\n')]);
  const htmlDocument = useMemo(() => kind === 'html' && config.features.html ? genUIHtmlDocument(displaySource, config, channel, view.state, theme, !isStreaming) : undefined, [displaySource, kind, configKey, channel, initialState, isStreaming, retry, config.features.showFrame, config.features.visualEnhancements]);
  useEffect(() => {
    let cancelled = false, token = '';
    if (!config.enabled || !htmlDocument || isStreaming && !config.features.streaming) { setDocumentUrl(''); return; }
    if (!native) { setDocumentUrl(htmlDocument.url); return; }
    void request('genui.document',{html:htmlDocument.html,csp:htmlDocument.csp}).then(document => {
      token = document.token;
      if (cancelled) { void request('genui.document.release',{token}).catch(() => {}); return; }
      setDocumentUrl(convertFileSrc(token,'genui'));
    }).catch(error => { if (!cancelled) setRuntimeErrors([String(error)]); });
    return () => { cancelled = true; if (token) void request('genui.document.release',{token}).catch(() => {}); };
  },[htmlDocument,config.enabled,isStreaming,config.features.streaming]);
  useEffect(() => {
    if (kind !== 'html') return;
    let active = true;
    const reply = (id: string, value?: unknown, error?: string) => { if (active) frame.current?.contentWindow?.postMessage({ channel, type: 'result', id, value, error }, '*'); };
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.data?.channel !== channel) return;
      const message = event.data;
      switch (message.type) {
        case 'height': if (Number.isFinite(message.height)) { const next = Math.max(config.features.showFrame ? 80 : 1, Math.min(1200, Math.ceil(message.height))); view.measureFrame(next); setHeight(next); } break;
        case 'state': if (message.state && typeof message.state === 'object' && !Array.isArray(message.state)) stateUpdated(message.state); break;
        case 'action': if (config.features.actions && !isStreaming && typeof message.text === 'string') submitAction(genUIActionMessage(message.text, message.context)); break;
        case 'open': { const url = safeGenUIUrl(message.url); if (url && targetMenu && frame.current) targetMenu(url, frame.current); else if (url) void request('system.open_url', { url }).catch(error => setRuntimeErrors([String(error)])); break; }
        case 'image': { const src = safeGenUIUrl(message.src, true); if (src) { frame.current?.focus({ preventScroll: true }); setPreviewImage({ src, alt: typeof message.alt === 'string' ? message.alt : '' }); } break; }
        case 'call': if (typeof message.id === 'string' && typeof message.capability === 'string') void request('genui.call', { cwd, capability: message.capability, args: message.args }).then(value => reply(message.id, value)).catch(error => reply(message.id, undefined, String(error))); break;
        case 'error': htmlErrorSource.current = source; setRuntimeErrors(previous => [...new Set([...previous, String(message.error)])]); break;
        case 'verified': if (config.features.verify && Array.isArray(message.issues)) setVerification(message.issues.map(String)); break;
        case 'ready': frame.current?.contentWindow?.postMessage({ channel, type: 'theme', theme: genUITheme(container.current!) }, '*'); if (!isStreaming && htmlErrorSource.current !== source && displaySource === source) view.rendered(source); break;
      }
    };
    window.addEventListener('message', receive);
    return () => { active = false; window.removeEventListener('message', receive); };
  }, [kind, channel, cwd, configKey, isStreaming, stateUpdated, submitAction, source, displaySource, view, targetMenu, config.features.showFrame]);
  const verify = () => {
    if (kind === 'html') { frame.current?.contentWindow?.postMessage({ channel, type: 'verify' }, '*'); return; }
    const element = container.current?.querySelector('.genui-content');
    const issues: string[] = [];
    if (element && !element.textContent?.trim() && !element.querySelector('img,svg,input,button,video')) issues.push(zh ? '界面为空。' : 'The interface is empty.');
    if (element && element.scrollWidth > element.clientWidth + 2) issues.push(zh ? '内容横向溢出。' : 'The content overflows horizontally.');
    element?.querySelectorAll<HTMLInputElement>('input,select,textarea').forEach(field => { if (!field.checkValidity()) issues.push(`${field.name || field.type}${zh ? ' 的输入无效。' : ' has invalid input.'}`); });
    setVerification(issues);
  };
  useEffect(() => {
    if (!config.enabled || !config.features.verify || !loaded || isStreaming || kind!=='openui') return;
    const frame = requestAnimationFrame(verify);
    return () => cancelAnimationFrame(frame);
  },[config.enabled,config.features.verify,loaded,isStreaming,source,kind,retry,language]);
  if (!config.enabled) return null;
  return <GenUILanguage.Provider value={language}><div className="genui-view">{previewImage && <ImagePreview {...previewImage} language={language} close={() => setPreviewImage(undefined)} />}<div className={`genui${config.features.theme ? '' : ' genui-independent-theme'}${config.features.showFrame ? '' : ' genui-frameless'}${config.features.visualEnhancements ? ' omp-ui-enhanced' : ''}`} ref={container}>
    {(config.features.showFrame || isStreaming || config.features.verify) && <div className="genui-toolbar">{config.features.showFrame && <span>{kind === 'html' ? 'HTML' : 'OpenUI Lang'}</span>}{isStreaming && <small role="status">{zh ? '正在生成…' : 'Generating…'}</small>}<div>{config.features.verify && <button type="button" className="quiet-button" disabled={isStreaming || !loaded} onClick={verify}>{zh ? '复验' : 'Verify'}</button>}</div></div>}
    {!loaded ? <p role="status" style={kind === 'html' && view.frameHeight ? { minHeight: height } : undefined}>{zh ? '正在恢复界面…' : 'Restoring interface…'}</p> : <div className="genui-content">{!config.features.streaming && isStreaming ? <p role="status">{zh ? '等待界面生成完成…' : 'Waiting for complete interface…'}</p> : kind === 'html' ? config.features.html ? documentUrl ? <iframe ref={frame} src={documentUrl} sandbox="allow-scripts" title={zh ? '生成式 HTML 界面' : 'Generated HTML interface'} style={{ height }} /> : <p role="status" style={view.frameHeight ? { minHeight: height } : undefined}>{zh ? '正在载入界面文档…' : 'Loading interface document…'}</p> : <pre>{source}</pre> : <Renderer key={`${ownerId}:${retry}`} response={displaySource} library={library} initialState={initialState} isStreaming={isStreaming} toolProvider={toolProvider} onAction={sendAction} onStateUpdate={stateUpdated} onError={reportedErrors} publishObservability={false}><Renderer.Content /><Renderer.QueryLoading><p role="status">{zh ? '正在读取项目数据…' : 'Loading project data…'}</p></Renderer.QueryLoading><Renderer.QueryError><Renderer.Retry>{zh ? '重试能力调用' : 'Retry data source'}</Renderer.Retry></Renderer.QueryError></Renderer>}</div>}
    {errors.length > 0 && !isStreaming && <div className="genui-error" role="alert"><p>{zh ? '界面需要调整，当前输入已保留。' : 'The interface needs adjustment. Your current input is preserved.'}</p>{config.features.diagnostics && <ul>{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}<div>{config.features.repair && (sessionId || getReviewSession) && <button type="button" className="quiet-button" disabled={reviewing || !canReview || review === undefined} onClick={() => repair()}>{zh ? '交给助手修复' : 'Ask assistant to repair'}</button>}<button className="quiet-button" onClick={() => { view.refresh(); setRuntimeErrors([]); setRetry(value => value + 1); }}>{zh ? '重新渲染' : 'Render again'}</button></div></div>}
    {reviewing && <p role="status">{zh ? '助手正在复查…' : 'Assistant is reviewing…'}<button className="quiet-button" onClick={() => view.cancelReview()}>{zh ? '取消' : 'Cancel'}</button></p>}
    {!reviewing && review?.sourceRevision === originalRevision && review.source && <button type="button" className="quiet-button" onClick={() => view.revertReview()}>{zh ? '恢复原界面' : 'Restore original interface'}</button>}
    {reviewError && <p role="alert" className="genui-error">{reviewError}</p>}
    {submissionError && <p role="alert" className="genui-error">{submissionError}</p>}
    {storageError && <div role="alert" className="genui-error"><p>{storageError}</p><button className="quiet-button" onClick={() => void view.readLatest()}>{zh ? '读取最新保存版本' : 'Read latest saved version'}</button>{remoteSaved !== undefined && <details open><summary>{zh ? '最新保存版本' : 'Latest saved version'}</summary>{remoteSaved ? <><pre>{remoteSaved.source}</pre><pre>{JSON.stringify(remoteSaved.state,null,2)}</pre></> : <p>{zh ? '已保存版本已清空。' : 'The saved version has been cleared.'}</p>}<button className="quiet-button" onClick={() => void view.resolve(false)}>{zh ? '用当前源码和输入保存' : 'Save current source and input'}</button><button className="quiet-button" onClick={() => void view.resolve(true).then(() => setRetry(value => value + 1))}>{zh ? '恢复已保存输入' : 'Restore saved input'}</button></details>}</div>}
    </div>
    {config.features.showSource && <details className="genui-source"><summary className="icon-button genui-source-toggle" title={zh ? '查看源码' : 'View source'} aria-label={zh ? '查看源码' : 'View source'}><Code2 size={12} aria-hidden="true" /></summary><pre tabIndex={0} role="region" aria-label={zh ? '生成式UI源码' : 'Generated UI source'}><code>{source}</code></pre></details>}
  </div></GenUILanguage.Provider>;
}
