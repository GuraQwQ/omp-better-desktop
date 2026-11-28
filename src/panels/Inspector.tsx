import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { File, RefreshCw, X } from 'lucide-react';
import { request, rpc } from '../lib/bridge';
import { localizeError, statusText, type Copy } from '../lib/i18n';
import type { Json, Language, SessionView } from '../lib/types';
import { summarizeSessionUsage } from '../lib/session-usage';
import { sessionKey } from '../lib/session-identity';
import { collectTurnChanges } from '../lib/turn-changes';
import { isSessionRunning } from '../lib/session-state';
import Select from '../components/Select';
import ToolResult from '../components/ToolResult';
import FileName from '../components/FileName';
import { useTargetMenu } from '../components/LinkTargets';
import './turn-changes.css';
import AgentsPanel from './AgentsPanel';
import SwarmPanel from './SwarmPanel';
import type { SessionUpdater } from '../lib/agents-state';

export type InspectorTab = 'review' | 'files' | 'context' | 'agents' | 'swarm' | 'tasks' | 'tree';
export default function Inspector({ controls, tab, session, cwd, t, language, onError, close, onTab, send, onSessionChanged, swarmEnabled, showDebugMessages, onSessionUpdate, focusAgentId, onAgentFocused }: { controls?: ReactNode; tab: InspectorTab; session?: SessionView; cwd: string; t: Copy; language: Language; onError: (error: unknown) => void; close: () => void; onTab: (tab: InspectorTab) => void; send: (text: string) => void; onSessionChanged: () => Promise<void>; swarmEnabled?: boolean; showDebugMessages?: boolean; onSessionUpdate?: SessionUpdater; focusAgentId?: string; onAgentFocused?: () => void }) {
  const fileMenu = useTargetMenu();
  const [data, setData] = useState<any>(null);
  const [file, setFile] = useState('');
  const [content, setContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [selection, setSelection] = useState({ key: '', value: 'workspace' });
  const scopeKey = session ? sessionKey(session) : cwd;
  const turns = useMemo(() => tab === 'review' ? collectTurnChanges(session?.messages ?? []) : [], [tab, session?.messages]);
  const selectedTurn = selection.key === scopeKey ? turns.find(turn => turn.id === selection.value) : undefined;
  const loadRevision = useRef(0);
  const fileRevision = useRef(0);
  const fileScope = `${tab}:${cwd}:${scopeKey}`;
  const currentFileScope = useRef(fileScope);
  currentFileScope.current = fileScope;
  const clearFile = () => { fileRevision.current++; setFile(''); setContent(''); setFileLoading(false); };
  const readFile = async (name: string) => {
    const revision = ++fileRevision.current;
    const current = () => fileRevision.current === revision && currentFileScope.current === fileScope;
    setFile(name); setContent(''); setFileLoading(true);
    try {
      const value = await request('workspace.read', { cwd, path: name });
      if (current()) setContent(value);
    } catch (error) { if (current()) { setFile(''); onError(error); } }
    finally { if (current()) setFileLoading(false); }
  };
  const load = async () => {
    const revision = ++loadRevision.current;
    clearFile();
    setLoading(true); setData(null); setLoadError('');
    try {
      if (tab === 'agents' || tab === 'swarm') return;
      let value: Json | string[] | undefined;
      if (tab === 'review' && !selectedTurn) value = await request('workspace.diff', { cwd });
      else if (tab === 'files') value = await request('workspace.files', { cwd });
      else if (tab === 'context' && session) {
        const [stats, state] = await Promise.all([
          session.historyOnly ? session.path ? request('session.stats', { path: session.path }) : null : rpc(session.id, 'get_session_stats'),
          session.historyOnly ? session.state : rpc(session.id, 'get_state'),
        ]);
        value = { ...state, stats, contextUsage: stats?.contextUsage };
      } else if (tab !== 'review' && session && !session.historyOnly) value = await rpc(session.id, tab === 'tree' ? 'get_tree' : 'get_state');
      if (loadRevision.current === revision) setData(value ?? null);
    } catch (error) { if (loadRevision.current === revision) setLoadError(error instanceof Error ? error.message : String(error)); } finally { if (loadRevision.current === revision) setLoading(false); }
  };
  useEffect(() => { void load(); return () => { loadRevision.current++; fileRevision.current++; }; }, [tab, cwd, session?.id, session?.path, session?.historyOnly, selectedTurn?.id]);
  const stats = data?.stats?.tokens ?? {};
  const usage = summarizeSessionUsage(data?.stats);
  const treeAction = async (type: 'branch' | 'fork', entryId: string) => {
    if (!session) return;
    try { await rpc(session.id, type, { entryId }); await onSessionChanged(); await load(); } catch (error) { onError(error); }
  };
  return <aside className={`inspector${tab === 'agents' || tab === 'swarm' ? ' inspector-agents' : ''}`}>
    <header><h2>{t[tab]}</h2><div>{tab !== 'agents' && tab !== 'swarm' && <button className="icon-button" aria-label={t.refresh} title={t.refresh} onClick={load}><RefreshCw size={14} /></button>}<button className="icon-button" aria-label={t.close} title={t.close} onClick={close}><X size={17} /></button></div></header>
    <nav className="inspector-tabs" aria-label={language === 'zh' ? '检查窗' : 'Inspector'}>
      {(['review', 'files', 'agents', 'swarm', 'tasks', 'tree'] as const).filter(value => value !== 'swarm' || swarmEnabled).map(value => <button key={value} aria-pressed={tab === value} onClick={() => onTab(value)}>{t[value]}</button>)}
    </nav>
    <div className="inspector-body">
    {tab === 'agents' && controls}
    {tab === 'review' ? <>
      <div className="review-scope"><span>{t.reviewScope}</span><Select label={t.reviewScope} value={selectedTurn?.id ?? 'workspace'} options={[{ value: 'workspace', label: t.workspaceChanges }, ...turns.slice().reverse().map(turn => ({ value: turn.id, label: turn.ordinal === null ? t.earlierTurn : `${t.turnLabel} ${turn.title.slice(0, 60) || turn.ordinal}` }))]} onChange={value => setSelection({ key: scopeKey, value })} /></div>
      {selectedTurn ? <div className="turn-review" key={`${scopeKey}:${selectedTurn.id}`}><p className="turn-review-caption">{t.turnChanges}</p>{selectedTurn.messages.length ? selectedTurn.messages.map((message, index) => {
        const details = message.result?.details ?? message.partialResult?.details ?? message.details;
        const note = message.toolName === 'write' ? t.changeRecord : message.toolName === 'ast_edit' && details?.applied === false ? t.proposedChange : '';
        return <section key={`${message.toolCallId ?? message.id}:${index}`}>{note && <p className="turn-record-note">{note}</p>}<ToolResult message={message} t={t} active={!session?.historyOnly && isSessionRunning(session)} /></section>;
      }) : <p className="panel-empty">{t.noTurnChanges}</p>}</div> : loadError ? <p className="panel-empty" role="alert">{localizeError(loadError, language)}</p> : loading ? <p className="muted">{t.loading}</p> : data?.diff || data?.status ? <><div className="diff-summary"><code>{data.status}</code><button className="quiet-button" onClick={() => send('/review')}>{t.reviewAction}</button></div><pre className="diff">{data.diff.split('\n').map((line: string, i: number) => <span key={i} className={line.startsWith('+') && !line.startsWith('+++') ? 'added' : line.startsWith('-') && !line.startsWith('---') ? 'removed' : line.startsWith('@@') ? 'hunk' : ''}>{line}</span>)}</pre></> : <p className="panel-empty">{t.noChanges}</p>}
    </> : loadError ? <p className="panel-empty" role="alert">{localizeError(loadError, language)}</p> : loading ? <p className="muted">{t.loading}</p> : tab === 'files' ? <><input placeholder={t.search} value={query} onChange={e => setQuery(e.target.value)} />{file ? <><button className="quiet-button file-back" onClick={clearFile}>← {t.files}</button><FileName className="file-title" value={file} /><button className="quiet-button" disabled={fileLoading} onClick={() => send(`@${file} `)}>{t.include}</button><pre className="file-content" aria-busy={fileLoading}>{fileLoading ? t.loading : content}</pre></> : <div className="file-list">{(Array.isArray(data) ? data : []).filter((name: string) => name.toLowerCase().includes(query.toLowerCase())).map((name: string) => <button key={name} onClick={() => void readFile(name)} onContextMenu={event => {
      event.preventDefault(); fileMenu?.(name.split('/').map(encodeURIComponent).join('/'), event.currentTarget, event.clientX, event.clientY, cwd);
    }} onKeyDown={event => {
      if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
        event.preventDefault(); fileMenu?.(name.split('/').map(encodeURIComponent).join('/'), event.currentTarget, undefined, undefined, cwd);
      }
    }}><File size={14} /><FileName value={name} /></button>)}</div>}</> : tab === 'context' ? <><h3>{t.usage}</h3><dl className="usage-grid">{[['total', t.totalTokens], ['input', t.inputTokens], ['output', t.outputTokens], ['cacheRead', t.cacheRead], ['cacheWrite', t.cacheWrite]].map(([key, title]) => <div key={key}><dt>{title}</dt><dd>{stats[key]?.toLocaleString() ?? t.unknown}</dd></div>)}<div><dt>{t.cacheHitRate}</dt><dd>{usage.cacheHitPercent === null ? t.unknown : `${usage.cacheHitPercent.toFixed(1)}%`}</dd></div></dl>{data?.contextUsage && <div className="context-meter"><label>{t.context}<span>{data.contextUsage.tokens?.toLocaleString()} / {data.contextUsage.contextWindow?.toLocaleString()}</span></label><progress max={100} value={data.contextUsage.percent ?? 0} /></div>}<h3>{t.model}</h3><p>{data?.model?.name ?? data?.model?.id ?? t.unknown}</p><div className="settings-actions"><button className="secondary-button" disabled={!session || session.historyOnly} onClick={() => { if (session) rpc(session.id, 'compact').then(load).catch(onError); }}>{t.compactContext}</button><button className="quiet-button" onClick={() => send('/shake')}>{t.shakeContext}</button></div><h3>{t.systemPrompt}</h3><pre className="context-prompt">{Array.isArray(data?.systemPrompt) ? data.systemPrompt.join('\n\n') : data?.systemPrompt ?? t.unknown}</pre><h3>{t.tools}</h3>{data?.dumpTools?.map((tool: Json) => <details className="tool-description" key={tool.name}><summary>{tool.name}</summary><p>{tool.description}</p></details>)}</> : tab === 'agents' ? <AgentsPanel session={session} language={language} t={t} showDebugMessages={showDebugMessages} onSessionUpdate={onSessionUpdate} focusAgentId={focusAgentId} onAgentFocused={onAgentFocused} /> : tab === 'swarm' ? session ? <SwarmPanel key={scopeKey} session={session} language={language} showDebugMessages={showDebugMessages} onSessionUpdate={onSessionUpdate} /> : <p className="panel-empty">{language === 'zh' ? '打开会话后可建立 Swarm 协作。' : 'Open a conversation to start Swarm collaboration.'}</p> : tab === 'tasks' ? (data?.todoPhases ?? []).length ? data.todoPhases.map((phase: Json, index: number) => <section key={index}><h3>{phase.name}</h3>{phase.tasks.map((task: Json, i: number) => <div className="task-row" key={i}><span className={`task-marker ${task.status}`} /><span>{task.content}</span></div>)}</section>) : <p className="panel-empty">{t.noTasks}</p> : <TreeNodes nodes={data?.tree ?? []} leafId={data?.leafId} t={t} act={treeAction} />}
  </div></aside>;
}

function TreeNodes({ nodes, leafId, t, act }: { nodes: Json[]; leafId?: string; t: Copy; act: (type: 'branch' | 'fork', id: string) => Promise<void> }) {
  return <div className="tree-nodes">{nodes.map(node => {
    const entry = node.entry ?? node;
    const message = entry.message;
    const text = typeof message?.content === 'string' ? message.content : message?.content?.map((block: Json) => block.text ?? '').join(' ');
    return <div className="tree-node" key={entry.id}><details open={entry.id === leafId || !node.children?.length}><summary><span className={entry.id === leafId ? 'current' : ''}>{node.label ?? (text ? text.slice(0, 110) : entry.type ?? entry.id)}</span></summary><div className="tree-node-actions"><code>{entry.id}</code><button className="quiet-button" onClick={() => act('branch', entry.id)}>{t.branch}</button><button className="quiet-button" onClick={() => act('fork', entry.id)}>{t.fork}</button></div></details>{node.children?.length > 0 && <TreeNodes nodes={node.children} leafId={leafId} t={t} act={act} />}</div>;
  })}</div>;
}
