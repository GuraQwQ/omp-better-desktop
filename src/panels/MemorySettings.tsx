import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { copy, localizeError } from '../lib/i18n';
import { manage, type ManagedItem } from '../lib/management';
import type { Language } from '../lib/types';
import MarkdownBody from '../components/MarkdownBody';
import OmpSettings from './OmpSettings';

const actions = [
  ['view', '注入预览', 'Injection preview'], ['stats', '统计', 'Statistics'], ['diagnose', '诊断', 'Diagnostics'],
  ['queue', '待处理队列', 'Pending queue'], ['sync', '立即同步', 'Sync now'],
  ['enqueue', '加入队列', 'Enqueue'], ['clear', '清理记忆', 'Clear memory'],
] as const;

export default function MemorySettings({ sessionId, language, initialAction, reconnect }: {
  sessionId: string; language: Language; initialAction: string; reconnect?: () => Promise<void>;
}) {
  const zh = language === 'zh';
  const [items, setItems] = useState<ManagedItem[]>();
  const [detail, setDetail] = useState<ManagedItem>();
  const [result, setResult] = useState<{ action: string; output: string }>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const confirm = useRef<HTMLDialogElement>(null);
  const handled = useRef('');
  const active = useRef(sessionId);
  useEffect(() => { active.current = sessionId; return () => { active.current = ''; }; }, [sessionId]);
  const load = useCallback(async () => {
    try {
      const value = await manage<{ items: ManagedItem[] }>(sessionId, 'resources', 'list', { kind: 'memory' });
      if (active.current === sessionId) setItems(value.items);
    } catch (failure) { if (active.current === sessionId) setError(localizeError(String(failure), language)); }
  }, [sessionId, language]);
  const run = useCallback(async (action: string) => {
    setPending(action); setError(''); setResult(undefined); setDetail(undefined);
    try {
      const value = await manage<{ output: string }>(sessionId, 'resources', 'memory_operation', { kind: 'memory', operation: action });
      if (active.current !== sessionId) return;
      setResult({ action, output: value.output });
      if (['sync', 'enqueue', 'clear'].includes(action)) await load();
    } catch (failure) { if (active.current === sessionId) setError(localizeError(String(failure), language)); }
    finally { if (active.current === sessionId) setPending(''); }
  }, [sessionId, language, load]);
  useEffect(() => { setItems(undefined); setDetail(undefined); setNeedsReconnect(false); void load(); }, [load]);
  useEffect(() => {
    const requested = initialAction.trim().toLowerCase();
    if (!items || !requested || handled.current === requested) return;
    handled.current = requested;
    const action = requested === 'reset' ? 'clear' : requested === 'rebuild' ? 'enqueue' : requested;
    if (items[0]?.name === 'off' && ['sync', 'enqueue', 'clear'].includes(action)) {
      setError(zh ? '请先开启记忆后端。' : 'Enable a memory backend first.');
    } else if (action === 'clear') confirm.current?.showModal();
    else if (actions.some(item => item[0] === action)) void run(action);
    else setError(zh ? '未知的记忆命令。请选择下方操作。' : 'Unknown memory command. Choose an action below.');
  }, [items, initialAction, run, zh]);
  const backend = items?.[0];
  return <section className="managed-resources">
    <div className="settings-section-heading"><h2>{zh ? '记忆' : 'Memory'}</h2><button className="icon-button" aria-label={zh ? '刷新记忆' : 'Refresh memory'} disabled={!!pending} onClick={() => void load()}><RefreshCw size={15} /></button></div>
    {!items && !error && <p role="status">{zh ? '正在读取记忆状态…' : 'Loading memory…'}</p>}
    {backend && <div className="managed-item"><strong>{zh ? '当前后端' : 'Active backend'} · {backend.name === 'off' ? (zh ? '关闭' : 'Off') : backend.name}</strong>{backend.description && <small>{backend.description}</small>}{backend.source && <code className="managed-path">{backend.source}</code>}</div>}
    {items && <div className="settings-actions">
      {actions.map(([id, cn, en]) => <button type="button" key={id} className="quiet-button" disabled={!!pending || (backend?.name === 'off' && ['sync', 'enqueue', 'clear'].includes(id))} onClick={() => id === 'clear' ? confirm.current?.showModal() : void run(id)}>{zh ? cn : en}</button>)}
    </div>}
    {pending && <p role="status">{zh ? '正在处理记忆…' : 'Working with memory…'}</p>}
    {error && <p className="settings-error" role="alert">{error}</p>}
    {result && <section className="managed-item" aria-live="polite"><strong>{actions.find(([key]) => key === result.action)?.[zh ? 1 : 2]}</strong><MarkdownBody text={result.output} t={copy(language)} /></section>}
    {!!items?.slice(1).length && <section><h3>{zh ? '项目记忆文件' : 'Project memory files'}</h3><div className="settings-actions">{items.slice(1).map(item => <button type="button" key={item.id} className="quiet-button" aria-pressed={detail?.id === item.id} onClick={() => {
      if (detail?.id === item.id) { setDetail(undefined); return; }
      void manage<{ item: ManagedItem }>(sessionId, 'resources', 'detail', { kind: 'memory', id: item.id }).then(value => { if (active.current === sessionId) setDetail(value.item); }).catch(failure => setError(localizeError(String(failure), language)));
    }}>{item.name}</button>)}</div>{detail && <section className="managed-item"><code className="managed-path">{detail.source}</code><MarkdownBody text={detail.content ?? ''} t={copy(language)} /></section>}</section>}
    {needsReconnect && reconnect && <div className="settings-actions"><span>{zh ? '重新连接后按所选后端启动记忆服务。' : 'Reconnect to start memory services with the selected backend.'}</span><button className="secondary-button" disabled={!!pending} onClick={async () => {
      setPending('reconnect'); setError('');
      try { await reconnect(); setNeedsReconnect(false); }
      catch (failure) { setError(localizeError(String(failure), language)); }
      finally { setPending(''); }
    }}>{zh ? '重新连接' : 'Reconnect'}</button></div>}
    <OmpSettings memory sessionId={sessionId} language={language} onSaved={key => { if (key === 'memory.backend') setNeedsReconnect(true); void load(); }} />
    <dialog ref={confirm} className="command-dialog goal-controls" aria-label={zh ? '清理记忆' : 'Clear memory'}>
      <h3>{zh ? '清理当前后端的记忆？' : 'Clear memory from the active backend?'}</h3>
      <p>{backend?.name} · {backend?.source}</p>
      <form method="dialog" className="settings-actions">
        <button className="quiet-button" autoFocus>{zh ? '取消' : 'Cancel'}</button>
        <button className="secondary-button" disabled={!!pending || !backend || backend.name === 'off'} onClick={() => void run('clear')}>{zh ? '清理' : 'Clear'}</button>
      </form>
    </dialog>
  </section>;
}
