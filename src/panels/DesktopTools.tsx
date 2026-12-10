import { lazy, Suspense, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { desktopLabel } from '../lib/desktop-labels';
import { native } from '../lib/bridge';
import type { Json, Language, Preferences, SessionSummary, SessionView } from '../lib/types';
import type { ConversationReference } from '../lib/references';
import type { SideQuestionSource, SideQuestionThreadSummary } from '../lib/side-questions';
import '../components/desktop-tools.css';
import type { SessionAction, SessionListEntry } from '../components/SavedSessions';
import { TangentPanel } from '../components/CommandControls';
import type { BrowserPreview, BrowserTarget } from './desktop/BrowserWorkspace';
import type { PinnedGenUI } from '../components/GenerativeUI';

const WorkspaceTools = lazy(() => import('./WorkspaceTools'));
const Artifacts = lazy(() => import('./desktop/Artifacts'));
const Notes = lazy(() => import('./desktop/Notes'));
const Reviews = lazy(() => import('./desktop/Reviews'));
const BrowserWorkspace = lazy(() => import('./desktop/BrowserWorkspace'));
const SideQuestions = lazy(() => import('./desktop/SideQuestions'));
const GenerativeUI = lazy(() => import('../components/GenerativeUI'));
const workspaceTabs = ['search', 'git', 'worktrees', 'editor', 'terminals'] as const;
export type DesktopTab = typeof workspaceTabs[number] | 'artifacts' | 'genui' | 'notes' | 'side-questions' | 'structured-review' | 'browser';
const titles: Record<DesktopTab, string> = { search: '项目搜索', git: 'Git', worktrees: '工作树', editor: '文件编辑', terminals: '终端', artifacts: '工具与产物', genui: '固定界面', notes: '选段批注', 'side-questions': '连续旁问', 'structured-review': '结构化评审', browser: '浏览器' };
interface Props {
  tangent?: { id: string; argument: string };
  pinnedGenUI?: PinnedGenUI | null;
  onUnpinGenUI?: () => void;
  onSessionAction?: (value: SessionListEntry, action: SessionAction) => Promise<void>;
  openFile?: { path: string; line?: number; nonce?: number; root?: string };
  browserTarget?: BrowserTarget;
  browserPreview?: BrowserPreview;
  tab: DesktopTab; cwd: string; language: Language; preferences: Preferences; session?: SessionView; selection?: string; selectionNonce?: number;
  onEnsureSession: () => Promise<SessionView>;
  sideQuestionSource?: SideQuestionSource; sideQuestionThreadId?: string; onSideQuestionThreadsChange?: (threads: SideQuestionThreadSummary[]) => void; onReselectSideQuestion: (id?: string) => void;
  onTab: (tab: DesktopTab) => void; onClose: () => void; onOpen: (summary: SessionSummary, messageId?: string) => void;
  onReference: (text: string | ConversationReference[]) => void; onPrompt: (text: string) => void;
  onCancelSideQuestion: (recordId?: string, desktopSessionId?: string) => Promise<Json>; onExportSideQuestions: (content: string, filename: string) => Promise<void>;
  onProject: (path: string) => void; onArchiveChange: () => void;
}

export default function DesktopTools(props: Props) {
  const [error, setError] = useState('');
  const [connectionRetry, setConnectionRetry] = useState(0);
  const onError = (error: unknown) => setError(error instanceof Error ? error.message : String(error));
  const connecting = props.tab === 'side-questions' && !props.tangent && !props.session?.path;
  useEffect(() => {
    if (!native || !connecting) return;
    let cancelled = false;
    setError('');
    void props.onEnsureSession().catch(error => { if (!cancelled) onError(error); });
    return () => { cancelled = true; };
  }, [connecting, props.tab, props.cwd, connectionRetry]);
  const allowed = (tab: DesktopTab) => tab === 'structured-review' ? props.preferences.features?.reviews === true : tab === 'browser' ? props.tab === 'browser' || !!props.browserPreview || props.preferences.features?.browser === true : tab === 'genui' ? !!props.pinnedGenUI : true;
  const tabs = (Object.keys(titles) as DesktopTab[]).filter(allowed).filter(tab => !workspaceTabs.includes(tab as typeof workspaceTabs[number]) || tab === 'search');
  const sessionKey = `${props.cwd}:${props.session?.path ?? props.session?.id ?? 'scratch'}`;
  return <aside className="desktop-tools">
    <header><h2>{props.tab === 'side-questions' && props.tangent ? props.language === 'zh' ? '旁支任务' : 'Tangential tasks' : desktopLabel(props.tab, props.language)}</h2><button className="icon-button" aria-label={desktopLabel('closeTool', props.language)} onClick={props.onClose}><X size={16} /></button></header>
    <nav aria-label={desktopLabel('workspace', props.language)}>{tabs.map(tab => { const active = props.tab === tab || tab === 'search' && workspaceTabs.includes(props.tab as typeof workspaceTabs[number]); return <button key={tab} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={() => { setError(''); props.onTab(tab); }}>{desktopLabel(tab === 'search' ? 'workspace' : tab, props.language)}</button>; })}</nav>
    {error && <p className="desktop-error" role="alert">{error}<button className="icon-button" aria-label={desktopLabel('closeError', props.language)} onClick={() => setError('')}><X size={12} /></button></p>}
    <div className={`desktop-tools-content${props.tab === 'side-questions' ? ' desktop-tools-side-questions' : props.tab === 'browser' ? ' desktop-tools-browser' : ''}`}><Suspense fallback={<p role="status">{desktopLabel('loading', props.language)}</p>}>{!native ? <p>{desktopLabel('nativeOnly', props.language)}</p> : !allowed(props.tab) ? <p>{desktopLabel('enableFeature', props.language)}</p>
      : connecting ? error ? <button className="quiet-button" onClick={() => setConnectionRetry(value => value + 1)}>{desktopLabel('retryConnection', props.language)}</button> : <p role="status">{desktopLabel('connecting', props.language)}</p>
      : workspaceTabs.includes(props.tab as typeof workspaceTabs[number]) ? <WorkspaceTools openFile={props.openFile} cwd={props.cwd} language={props.language} initialTab={props.tab as typeof workspaceTabs[number]} onProject={props.onProject} />
          : props.tab === 'artifacts' ? <Artifacts key={props.cwd} cwd={props.cwd} onError={onError} />
            : props.tab === 'genui' && props.pinnedGenUI ? <div className="desktop-pinned-genui"><div className="desktop-tool-actions"><button type="button" className="quiet-button" onClick={props.onUnpinGenUI}>{props.language === 'zh' ? '取消钉选' : 'Unpin'}</button></div><GenerativeUI key={`${props.pinnedGenUI.sessionKey ?? props.pinnedGenUI.cwd}:${props.pinnedGenUI.id}`} {...props.pinnedGenUI} language={props.language} pinned /></div>
            : props.tab === 'notes' ? <Notes key={sessionKey} session={props.session} selection={props.selection} selectionNonce={props.selectionNonce} onReference={props.onReference} onError={onError} />
              : props.tab === 'side-questions' && props.tangent ? <TangentPanel key={props.tangent.id + props.tangent.argument} {...props.tangent} language={props.language} />
              : props.tab === 'side-questions' ? <SideQuestions key={sessionKey} cwd={props.cwd} session={props.session} selection={props.selection} selectionNonce={props.selectionNonce} sideQuestionSource={props.sideQuestionSource} sideQuestionThreadId={props.sideQuestionThreadId} onSideQuestionThreadsChange={props.onSideQuestionThreadsChange} onReselect={props.onReselectSideQuestion} language={props.language} onEnsureSession={props.onEnsureSession} preferences={props.preferences} onCancelSideQuestion={props.onCancelSideQuestion} onExportSideQuestions={props.onExportSideQuestions} onOpen={props.onOpen} onReference={props.onReference} />
                : props.tab === 'structured-review' ? <Reviews key={sessionKey} session={props.session} onPrompt={props.onPrompt} onError={onError} />
                  : <BrowserWorkspace key={sessionKey} language={props.language} onError={onError} target={props.browserTarget} preview={props.browserPreview} />}</Suspense></div>
  </aside>;
}
