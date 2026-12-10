import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ArrowUp, ArrowUpRight, Bell, ChevronDown, CircleHelp, Command, FileDiff, Folder, FolderOpen, Layers, LoaderCircle, Plus, Search, Settings2, Square, TerminalSquare, X } from 'lucide-react';
import { copy, localizeError } from './lib/i18n';
import { native, onDesktopEvent, pickPath, request, rpc } from './lib/bridge';
import { isSessionRunning, messageText, normalizeHistoryMessages, returnFromTerminal } from './lib/session-state';
import { acknowledgeDraft, captureDraft, createDraft, updateDraft, type ComposerDraft } from './lib/composer-draft';
import { SessionLifecycle } from './lib/session-lifecycle';
import { activeMessageEntries, confirmEditedPrompt, editableEntry, messageImages, retryMessageIndex } from './lib/message-actions';
import ProjectSessions from './components/ProjectSessions';
import './components/conversation-actions.css';
import { CommandEntry, PlusMenu } from './components/ComposerMenus';
import PlanCard, { type PlanCardState, type PlanReview } from './components/PlanCard';
import GoalControls from './components/GoalControls';
import CommandControls, { commandControls, control, PauseControls, RecordingDock, type CommandControl } from './components/CommandControls';
import WorkflowControls, { isDesktopWorkflow, type DesktopWorkflow } from './components/WorkflowControls';
import { resolveMenuToken, savedMenuEntries } from './lib/input-menu';
import { composeSlashPrompt, isComposableCommand } from './lib/slash-completions';
import { isBuiltinSlashCommand, mergeCommandEntries, resolveCommand } from './lib/command-routes';
import { displayPath } from './lib/display-path';
import { sessionKey, sessionPathKey, uniqueSessions } from './lib/session-identity';
import './components/project-list.css';
import type { Bootstrap, CatalogEntry, Json, Message, Project, SessionSummary, SessionView } from './lib/types';
import type { InspectorTab } from './panels/Inspector';
import { useAgentFocus } from './lib/use-agent-focus';
import Transcript from './components/Transcript';
import Question from './components/Question';
import SessionActivity from './components/SessionActivity';
import SessionTodos from './components/SessionTodos';
import ConversationLayout from './components/ConversationLayout';
import SplitWorkspace from './components/SplitWorkspace';
import ComposerAttachments from './components/ComposerAttachments';
import ComposerReferences from './components/ComposerReferences';
import { appendReferences, createMessageReference, encodeReferencedPrompt, parseReferencedPrompt, type ConversationReference, type SelectionContext } from './lib/references';
import { sideQuestionThreadSummaries, type SideQuestionSource, type SideQuestionThreadSummary } from './lib/side-questions';
import { sideQuestionStorage } from './lib/side-question-storage';
import { sideQuestions } from './lib/side-question-session';
import { mergeSwarmSnapshot } from './lib/agents-state';
import type { BtwHistoryRecord } from './generated/rpc-wire';
import { taskCardSnapshot } from './lib/task-card';
import { useTaskCardSync } from './lib/use-task-card-sync';
import { useModelCatalog } from './lib/use-model-catalog';
import AttachmentDropZone from './components/AttachmentDropZone';
import { attachmentPayload, fileData, type ComposerAttachment } from './lib/attachments';
import MotionPresence from './components/MotionPresence';
import QueuedMessages from './components/QueuedMessages';
import ComposerInput from './components/ComposerInput';
import Select from './components/Select';
import ModelPicker from './components/ModelPicker';
import ThinkingControl from './components/ThinkingControl';
import SessionUsage, { type UsageCache } from './components/SessionUsage';
import WindowChrome, { WindowSlot } from './components/WindowChrome';
import { applyAppearance, startupAppearance } from './lib/appearance';
import GenerationRate, { GenerationRateProvider, type RateCache } from './components/GenerationRate';
import type { SessionAction, SessionListEntry } from './components/SavedSessions';
import { notify, NOTIFY_AFTER_MS } from './lib/notify';
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window';
import { version } from '../package.json';
import { applyMotion, normalizeMotion } from './lib/motion';
import { answerableQuestion, clearQuestions, completeQuestion, questionDraft, updateQuestionDraft } from './lib/question-draft';
import { matchesShortcut, shortcutValue } from './lib/desktop-preferences';
import { sendGenUIPrompt, displaySkillPrompt, displayUserPrompt, migrateGenUIPrompt, resetGenUIPrompt } from './lib/genui-prompt';
import { isSessionNotice, isUserSkill, isUserTurn, swarmLaunchText } from './lib/transcript-items';
import { composerMedia } from './lib/genui-media';
import { genUIReviewCommand, reviewCompletedGenUI } from './lib/genui-review';
import { normalizeGenUIConfiguration } from './lib/genui-config';
import { useDesktopSchedules } from './lib/use-desktop-schedules';
import { useWorkspaceLayout } from './lib/use-workspace-layout';
import type { DesktopTab } from './panels/DesktopTools';
import type { PinnedGenUI } from './components/GenerativeUI';
import { desktopLabel } from './lib/desktop-labels';
import { LinkTargets } from './components/LinkTargets';
import { browserActivity } from './lib/browser-activity';
import type { BrowserTarget } from './panels/desktop/BrowserWorkspace';

const Settings = lazy(() => import('./panels/Settings'));
const Inspector = lazy(() => import('./panels/Inspector'));
const DesktopTools = lazy(() => import('./panels/DesktopTools'));
const LibraryPage = lazy(() => import('./panels/LibraryPage'));
const TerminalPanel = lazy(() => import('./panels/Terminal'));
const CommandPalette = lazy(() => import('./components/CommandPalette'));
const ContextInspector = lazy(() => import('./components/ContextInspector'));

const cachedMotion = (() => { try { return normalizeMotion(localStorage.getItem('omp-motion')); } catch { return 'rich'; } })();
const initial: Bootstrap = { dataRoot: '', runtime: null, projects: [], preferences: { language: navigator.language.startsWith('zh') ? 'zh' : 'en', ...startupAppearance, motion: cachedMotion } };
const PageSkeleton = ({ label }: { label: string }) => <div className="page-loading" data-skeleton="wave" role="status" aria-label={label}><span className="skeleton" style={{ width: '42%' }} /><span className="skeleton" style={{ width: '88%' }} /><span className="skeleton" style={{ width: '64%' }} /></div>;
type SessionTarget = { source?: SessionView; cwd: string; draftKey: string; revision: number; background?: boolean };

export default function App() {
  const [bootstrap, setBootstrap] = useState(initial);
  const [project, setProject] = useState<Project | null>(null);
  const [history, setHistory] = useState<Record<string, SessionSummary[]>>({});
  const [historyPageLoading, setHistoryPageLoading] = useState<{ id: string; revision: number } | null>(null);
  const [sessionQuery, setSessionQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [messageAction, setMessageAction] = useState(false);
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [sessions, setSessions] = useState<Record<string, SessionView>>({});
  const [lifecycle] = useState(() => new SessionLifecycle(setSessions));
  const [activeId, commitActiveId] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [page, setPage] = useState<'library' | 'schedules' | null>(null);
  const [settingsTab, setSettingsTab] = useState('general');
  const [settingsQuery, setSettingsQuery] = useState('');
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [commandCatalog, setCommandCatalog] = useState<CatalogEntry[]>([]);
  const [sidebar, setSidebar] = useState(true);
  const [inspector, setInspector] = useState<InspectorTab | null>(null);
  const [desktopTab, setDesktopTab] = useState<DesktopTab | null>(null);
  const [browserTarget, setBrowserTarget] = useState<BrowserTarget & { scope: string }>();
  const [browserFollow, setBrowserFollow] = useState<{ sessionId: string; tab?: number }>();
  const browserTurn = useRef<{ key: string; enabled?: boolean; pending?: Promise<boolean> } | undefined>(undefined);
  const [openFile, setOpenFile] = useState<{ path: string; line?: number; nonce: number; root?: string }>();
  const [pinnedGenUI, setPinnedGenUI] = useState<PinnedGenUI | null>(null);
  useEffect(() => { setOpenFile(undefined); }, [project?.path, activeId]);
  const [selectionNonce, setSelectionNonce] = useState(0);
  const [selectedText, setSelectedText] = useState('');
  const [sideQuestionSource, setSideQuestionSource] = useState<SideQuestionSource>();
  const [sideQuestionThreadId, setSideQuestionThreadId] = useState<string>();
  const reselectSideQuestion = useRef<{ key: string; id: string } | undefined>(undefined);
  const [sideQuestionMetadata, setSideQuestionMetadata] = useState<{ key: string; threads: SideQuestionThreadSummary[] }>({ key: '', threads: [] });
  const [targetMessageId, setTargetMessageId] = useState('');
  const [debugTarget, setDebugTarget] = useState<string>();
  const [contextTarget, setContextTarget] = useState<string | null>(null);
  const [terminalId, setTerminalId] = useState('');
  const [terminalInput, setTerminalInput] = useState('');
  const [modelPicker, setModelPicker] = useState(false);
  const [attachmentMenu, setAttachmentMenu] = useState(false);
  const [standalone, setStandalone] = useState<{ command: string; draft: string }>();
  const [workflowTarget, setWorkflowTarget] = useState<{ id: string; command: DesktopWorkflow; argument: string }>();
  const [goalTarget, setGoalTarget] = useState<{ id: string; objective: string; budget?: string }>();
  const [controlTarget, setControlTarget] = useState<{ id: string; command: CommandControl; argument: string }>();
  const [planCards, setPlanCards] = useState<Record<string, PlanCardState | undefined>>({});
  const [recordOpen, setRecordOpen] = useState(false);
  const [tangentTarget, setTangentTarget] = useState<{ id: string; argument: string }>();
  const [pauseTargets, setPauseTargets] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [preparingAttachments, setPreparingAttachments] = useState(0);
  const [delivery, setDelivery] = useState('steer');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [references, setReferences] = useState<ConversationReference[]>([]);
  const [booting, setBooting] = useState(true);
  const [pinNonce, setPinNonce] = useState(0);
  const [unread, setUnread] = useState<Record<string, boolean>>({});
  const textarea = useRef<HTMLTextAreaElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const actionPending = useRef<'edit' | 'retry' | 'queue' | 'send' | false>(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const usageCache = useRef<UsageCache>(new Map());
  const attachmentControl = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const modelControl = useRef<HTMLDivElement>(null);
  const modelButton = useRef<HTMLButtonElement>(null);
  const moreMenu = useRef<HTMLDetailsElement>(null);
  const activeIdRef = useRef(activeId);
  const selectionRevision = useRef(0);
  const historyRequests = useRef<Record<string, number>>({});
  const activationRevision = useRef(0);
  const drafts = useRef<Record<string, ComposerDraft<ComposerAttachment>>>({});
  const visibleDraft = useRef<ComposerDraft<ComposerAttachment> | null>(null);
  const attachmentNames = useRef(new WeakMap<object, string>());
  const attachmentSequence = useRef(0);
  const rateCache = useRef<RateCache>(new Map());
  const abortRef = useRef<(() => void) | undefined>(undefined);
  const t = copy(bootstrap.preferences.language);
  const alerts = useRef({ notify: true, t });
  alerts.current = { notify: bootstrap.preferences.notifyOnDone !== false, t };
  const genUISettings = useRef(bootstrap.preferences.generativeUI);
  genUISettings.current = bootstrap.preferences.generativeUI;
  const ranAt = useRef(new Map<string, number>());
  const allSessions = uniqueSessions(Object.values(sessions));
  const selected = sessions[activeId];
  const session = selected ? allSessions.find(value => sessionKey(value) === sessionKey(selected)) : undefined;
  const contextKey = session ? sessionKey(session) : '';
  const openAgents = useCallback(() => { setPage(null); setSettingsOpen(false); setDesktopTab(null); setInspector('agents'); }, []);
  const agentFocus = useAgentFocus(contextKey, openAgents);
  const updateAgentSession = useCallback((id: string, update: (session: SessionView) => SessionView) => lifecycle.update(id, update), [lifecycle]);
  useEffect(() => { setContextTarget(target => target === contextKey ? target : null); }, [contextKey]);
  const cwd = session?.cwd ?? project?.path ?? '';
  const modelCatalogKey = JSON.stringify([bootstrap.dataRoot, bootstrap.runtime?.revision ?? bootstrap.runtime?.version, sessionPathKey(cwd)]);
  const { models, loading: modelsLoading, error: modelsError, warning: modelsWarning, load: loadModels } = useModelCatalog(modelCatalogKey, cwd, native && !!cwd && !!bootstrap.runtime);
  useEffect(() => { setModelPicker(false); }, [modelCatalogKey]);
  const sideQuestionsKey = `side-questions:${session?.path ?? session?.id ?? `scratch:${cwd}`}`;
  const sideQuestionThreads = useMemo(() => sideQuestionMetadata.key === sideQuestionsKey ? sideQuestionMetadata.threads : [], [sideQuestionMetadata, sideQuestionsKey]);
  useEffect(() => {
    setSelectedText(''); setSideQuestionSource(undefined); setSideQuestionThreadId(undefined);
    let disposed = false;
    const update = () => { const value = sideQuestionStorage.peek(sideQuestionsKey); if (!disposed && value) setSideQuestionMetadata({ key: sideQuestionsKey, threads: sideQuestionThreadSummaries(value) }); };
    const unsubscribe = sideQuestionStorage.subscribe(sideQuestionsKey, update);
    if (native) void sideQuestionStorage.load(sideQuestionsKey).then(update).catch(error => { if (!disposed) setError(String(error)); });
    return () => { disposed = true; unsubscribe(); };
  }, [sideQuestionsKey]);
  useEffect(() => {
    if (!native || !session?.state.btwRecords?.length) return;
    let disposed = false;
    void sideQuestions.mergeHistory(sideQuestionsKey, session.state.btwRecords as BtwHistoryRecord[], session.historyOnly ? undefined : session.id).catch(error => { if (!disposed) setError(String(error)); });
    return () => { disposed = true; };
  }, [sideQuestionsKey, session?.state.btwRecords, session?.id, session?.historyOnly]);
  const configurationSession = lifecycle.configuration(session, cwd);
  const runtimeView = useRef({ settingsOpen, cwd });
  runtimeView.current = { settingsOpen, cwd };
  const draftKey = activeId || `new:${sessionPathKey(cwd)}`;
  const getDraft = (key: string) => drafts.current[key] ??= createDraft<ComposerAttachment>();
  const composerDraft = getDraft(draftKey);
  visibleDraft.current = composerDraft;
  const showDraft = (value: ComposerDraft<ComposerAttachment>) => { if (visibleDraft.current === value) { setDraft(value.text); setAttachments(value.attachments); setReferences(value.references); } };
  const changeDraft = (value: ComposerDraft<ComposerAttachment>, text: string, attachments = value.attachments, references = value.references) => {
    const changed = (attachments !== value.attachments || references !== value.references) && visibleDraft.current === value;
    updateDraft(value, text, attachments, references);
    const update = () => showDraft(value);
    if (changed && document.documentElement.dataset.motion === 'rich' && document.startViewTransition) {
      const transition = document.startViewTransition(() => flushSync(update));
      void transition.ready.catch(() => {});
    } else update();
  };
  const attachmentName = (image: ComposerAttachment) => {
    if (!attachmentNames.current.has(image)) attachmentNames.current.set(image, `composer-attachment-${++attachmentSequence.current}`);
    return attachmentNames.current.get(image)!;
  };
  const busy = isSessionRunning(session);
  const browserScope = JSON.stringify([cwd, session?.id]);
  const browserAnchor = session?.state.desktopRunAnchor as string | null | undefined;
  const liveBrowser = useMemo(() => session && !session.historyOnly && browserAnchor !== undefined ? browserActivity(session.messages, browserAnchor) : undefined, [session?.messages, session?.historyOnly, browserAnchor]);
  const browserPreview = browserFollow && session?.id === browserFollow.sessionId ? { id: session.id, tab: browserFollow.tab, busy } : undefined;
  const layoutKey = `${sidebar}:${inspector}:${desktopTab}`;
  const swarmEnabled = bootstrap.preferences.features?.swarm === true;
  useEffect(() => { if (!swarmEnabled && !booting) setInspector(value => value === 'swarm' ? null : value); }, [swarmEnabled, booting]);
  const commandScope = JSON.stringify([cwd, session?.path ?? session?.state.sessionId ?? '']);
  const [commandSnapshot, setCommandSnapshot] = useState<{ scope: string; entries: CatalogEntry[] }>();
  const discoveredCommands = session?.state.availableCommands ?? configurationSession?.state.availableCommands ??
    (commandSnapshot?.scope === commandScope ? commandSnapshot.entries : []);
  const slashCommands = mergeCommandEntries([...commandCatalog, ...savedMenuEntries(bootstrap.preferences.inputMenus)], [...(discoveredCommands as CatalogEntry[]).filter((entry: CatalogEntry) => entry.name !== 'swarm' && entry.name !== genUIReviewCommand), ...(swarmEnabled ? [{ name: 'swarm', kind: 'slash', source: 'extension', description: bootstrap.preferences.language === 'zh' ? '打开 Swarm 协作面板或指定协作目标' : 'Open Swarm or enter a collaboration goal' } as CatalogEntry] : [])]);
  const pending = Object.values(sessions).flatMap(s => s.pending.map(question => ({ sessionId: s.id, title: s.title, question })));
  const showError = useCallback((value: unknown) => { if (value instanceof DOMException && value.name === 'AbortError') return; setError(value instanceof Error ? value.message : String(value)); }, []);
  const openDesktop = (tab: DesktopTab, selected = false) => {
    if (tab === 'side-questions' && !selected) {
      setTangentTarget(undefined);
      setSelectedText(''); setSideQuestionSource(undefined); setSideQuestionThreadId(undefined); setSelectionNonce(value => value + 1);
    }
    setPage(null); setInspector(null); setDesktopTab(tab); setSettingsOpen(false);
  };
  const openPage = (value: 'library' | 'schedules') => { setSettingsOpen(false); setDesktopTab(null); setInspector(null); setPage(value); };
  useEffect(() => { if (settingsOpen) setPage(null); }, [settingsOpen]);
  const closePreview = () => { reselectSideQuestion.current = undefined; setInspector(null); setDesktopTab(null); };
  useEffect(() => { if (inspector) setDesktopTab(null); }, [inspector]);
  useDesktopSchedules({ enabled: !!bootstrap.runtime, configuration: bootstrap.preferences.generativeUI, onSession: value => lifecycle.put(value), onError: showError });
  useWorkspaceLayout(`workspace:${contextKey || sessionPathKey(cwd)}`, { sidebar, inspector, desktopTab }, value => { setSidebar(value.sidebar !== false); setInspector(['review', 'files', 'agents', 'tasks', 'tree', ...(swarmEnabled ? ['swarm'] : [])].includes(value.inspector) ? value.inspector : null); const allowed = ['search', 'git', 'worktrees', 'editor', 'terminals', 'artifacts', 'notes', 'side-questions', ...(bootstrap.preferences.features?.reviews ? ['structured-review'] : []), ...(bootstrap.preferences.features?.browser ? ['browser'] : [])]; setDesktopTab(allowed.includes(value.desktopTab) ? value.desktopTab : null); }, showError);
  useTaskCardSync(sessions, bootstrap.preferences.features?.cards === true, bootstrap.preferences.language, showError);
  useEffect(() => { if (!native) return; let stop: (() => void) | undefined; let disposed = false; void import('@tauri-apps/api/event').then(({ listen }) => listen<string>('desktop-card-focus', ({ payload }) => { if (lifecycle.current[payload]) { setActiveId(payload); setSettingsOpen(false); setPage(null); } })).then(value => { if (disposed) value(); else stop = value; }); return () => { disposed = true; stop?.(); }; }, []);
  useEffect(() => { if (desktopTab === 'structured-review' && !bootstrap.preferences.features?.reviews) setDesktopTab(null); }, [bootstrap.preferences.features, desktopTab]);
  useEffect(() => { setBrowserTarget(undefined); setBrowserFollow(undefined); browserTurn.current = undefined; }, [session?.id, cwd]);
  useEffect(() => {
    if (!liveBrowser || !session) {
      browserTurn.current = undefined;
      if (busy) setBrowserFollow(undefined);
      return;
    }
    if (!native || !cwd) return;
    let current = true;
    const previous = browserTurn.current;
    const key = JSON.stringify([session.id, browserAnchor]);
    const scope = previous?.key === key ? previous : { key };
    browserTurn.current = scope;
    const follow = (enabled: boolean) => {
      if (!current || !enabled) return;
      setBrowserFollow(value => ({ sessionId: session.id, tab: liveBrowser.tab ?? (value?.sessionId === session.id ? value.tab : undefined) }));
      if (!scope.enabled && !desktopTab && !inspector && !settingsOpen && !page && !terminalId) setDesktopTab('browser');
      scope.enabled = true;
    };
    if (scope.enabled) follow(true);
    else {
      scope.pending ??= request('browse.status', { cwd, sessionId: session.id }).then(status => status.enabled && status.installed).catch(() => false);
      void scope.pending.then(follow);
    }
    return () => { current = false; };
  }, [busy, liveBrowser?.id, liveBrowser?.tab, browserAnchor, session?.id, cwd, desktopTab, inspector, settingsOpen, page, terminalId]);
  abortRef.current = busy && session && !settingsOpen && !page && !commandsOpen ? () => { void rpc(session.id, 'abort').catch(showError); } : undefined;
  const replaceActiveId = (id: string) => { activeIdRef.current = id; commitActiveId(id); };
  const setActiveId = (id: string) => { setControlTarget(undefined); setGoalTarget(undefined); setTangentTarget(undefined); selectionRevision.current++; setTargetMessageId(''); replaceActiveId(id); };
  const activateRuntime = () => {
    if (!native) return;
    const revision = ++activationRevision.current;
    void lifecycle.run(async () => {
      if (revision !== activationRevision.current) return;
      const active = lifecycle.current[activeIdRef.current];
      const view = runtimeView.current;
      // 重连期间旧连接会先消失，轮到激活时从会话表取得替代连接。
      const current = view.settingsOpen ? lifecycle.configuration(active, view.cwd) : active;
      await request('session.activate', { id: current && !current.historyOnly && !lifecycle.isReleased(current.id) ? current.id : null });
    }).catch(showError);
  };
  const newConversation = () => {
    setPage(null);
    setModelPicker(false); setAttachmentMenu(false);
    if (!project) { changeDraft(composerDraft, '', []); setActiveId(''); setSettingsOpen(false); return; }
    const id = `draft:${crypto.randomUUID()}`;
    drafts.current[id] = createDraft();
    lifecycle.put({ id, cwd: project.path, title: t.newTitle, messages: [], state: {}, status: 'ready', pending: [], historyOnly: true });
    setActiveId(id); setDraft(''); setSettingsOpen(false);
  };
  useEffect(() => {
    if (session && session.id !== activeId) { drafts.current[session.id] = composerDraft; replaceActiveId(session.id); }
  }, [sessions, activeId]);
  // 回到窗口并停在该对话上，就算已读。
  useEffect(() => {
    const clear = () => { if (document.hasFocus()) setUnread(old => old[activeId] ? Object.fromEntries(Object.entries(old).filter(([id]) => id !== activeId)) : old); };
    clear(); window.addEventListener('focus', clear);
    return () => window.removeEventListener('focus', clear);
  }, [activeId]);
  useEffect(() => { activeIdRef.current = activeId; showDraft(composerDraft); }, [activeId, draftKey]);
  useEffect(activateRuntime, [session?.id, session?.historyOnly, settingsOpen, configurationSession?.id]);
  useEffect(() => {
    void request('command.catalog').then(setCommandCatalog).catch(showError);
    request('bootstrap').then(value => { setBootstrap(value); if (value.projects.length) { setProject(value.projects[0]); setExpandedProjects(previous => ({ ...previous, [value.projects[0].path]: true })); } }).catch(showError).finally(() => setBooting(false));
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void onDesktopEvent(payload => {
      if (payload.event.desktopSideQuestion === true) return;
      const completed = payload.event.type === 'session_settled' || payload.event.type === 'prompt_result' && payload.event.sessionSettled === true ? lifecycle.current[payload.sessionId] : undefined;
      lifecycle.event(payload);
      if (payload.event.type === 'auto_compaction_end') {
        const target = lifecycle.current[payload.sessionId];
        resetGenUIPrompt(payload.sessionId, target?.path);
      }
      if (completed) {
        migrateGenUIPrompt(completed.id, completed.path);
        const ids = reviewCompletedGenUI(completed, genUISettings.current);
        if (ids?.length) lifecycle.update(completed.id, value => ({ ...value, state: { ...value.state, desktopReviewMessageIds: [...new Set([...(value.state.desktopReviewMessageIds ?? []), ...ids])].slice(-128) } }));
      }
      sideQuestions.event(payload);
      if (payload.event.type === 'desktop_plan_ready') {
        const current = lifecycle.current[payload.sessionId];
        if (current) void control<PlanReview>(current.id, 'plan', { op: 'status' }).then(plan => {
          if (plan.text && !lifecycle.isReleased(current.id)) {
            const messages = lifecycle.current[current.id]?.messages ?? [];
            const anchor = messages.filter(message => message.role === 'toolResult' || message.role === 'tool').at(-1)?.id;
            setPlanCards(cards => ({ ...cards, [sessionKey(current)]: { view: 'review', plan, argument: '', anchor } }));
          }
        }).catch(failure => { if (!lifecycle.isReleased(current.id)) showError(failure); });
      }
      if (payload.event.type === 'extension_ui_request' && payload.event.method === 'set_editor_text') changeDraft(getDraft(payload.sessionId), payload.event.text ?? '');
      if (payload.event.type === 'agent_start') ranAt.current.set(payload.sessionId, Date.now());
      const settled = payload.event.type === 'session_settled';
      const asks = payload.event.type === 'extension_ui_request' && ['select', 'confirm', 'input', 'editor', 'ask'].includes(payload.event.method);
      const away = !document.hasFocus();
      const ran = settled ? ranAt.current.get(payload.sessionId) : undefined;
      if (settled) ranAt.current.delete(payload.sessionId);
      if (ran && (away || payload.sessionId !== activeIdRef.current)) setUnread(old => old[payload.sessionId] ? old : { ...old, [payload.sessionId]: true });
      if (native && away && (settled || asks)) {
        const { notify: enabled, t: text } = alerts.current;
        const flash = () => void getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {});
        // 需要你处理，或长任务完成才弹系统通知；短回复只闪任务栏。没有通知权限时同样回退到闪烁。
        if (enabled && (asks || (ran && Date.now() - ran > NOTIFY_AFTER_MS))) void notify(lifecycle.current[payload.sessionId]?.title || text.newTitle, asks ? text.pending : text.done).then(ok => { if (!ok) flash(); });
        else flash();
      }
      if (payload.event.type === 'extension_error' || payload.event.type === 'notice' && payload.event.level === 'error') showError(payload.event.error ?? payload.event.message);
      if (payload.event.type === 'session_settled' && payload.sessionId === activeIdRef.current && !lifecycle.isReleased(payload.sessionId)) void lifecycle.refresh(payload.sessionId, true, t.newTitle).catch(error => { if (!lifecycle.isReleased(payload.sessionId)) showError(error); });
      if (['prompt_result', 'config_update', 'session_info_update', 'todo_reminder'].includes(payload.event.type)) {
        void lifecycle.refresh(payload.sessionId, false, t.newTitle).catch(error => { if (!lifecycle.isReleased(payload.sessionId)) showError(error); });
      }
    }).then(stop => { if (disposed) stop(); else unlisten = stop; });
    return () => { disposed = true; unlisten?.(); lifecycle.dispose(); };
  }, [showError]);
  useEffect(() => {
    const { theme, palette, customAccent, language } = bootstrap.preferences;
    applyAppearance({ theme, palette, customAccent });
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  }, [bootstrap.preferences.theme, bootstrap.preferences.palette, bootstrap.preferences.customAccent, bootstrap.preferences.language]);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => { applyMotion(bootstrap.preferences.motion); };
    apply(); media.addEventListener('change', apply); return () => media.removeEventListener('change', apply);
  }, [bootstrap.preferences.motion]);
  useEffect(() => { if (project) void refreshHistory(project.path); }, [project?.path, activeId]);
  useEffect(() => {
    if (!sessionQuery.trim()) return;
    let current = true;
    setSearchLoading(true);
    void Promise.all(bootstrap.projects.map(value => refreshHistory(value.path))).finally(() => { if (current) setSearchLoading(false); });
    return () => { current = false; };
  }, [!!sessionQuery.trim(), bootstrap.projects]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (terminalId || event.defaultPrevented) return;
      const match = (id: Parameters<typeof shortcutValue>[0]) => matchesShortcut(event, shortcutValue(id, bootstrap.preferences.shortcuts));
      if (match('search')) { event.preventDefault(); setSidebar(true); requestAnimationFrame(() => searchInput.current?.focus()); }
      if (match('library')) { event.preventDefault(); openPage('library'); }
      if (match('workspace')) { event.preventDefault(); openDesktop('search'); }
      if (match('commands')) { event.preventDefault(); setCommandsOpen(value => !value); }
      if (match('new')) { event.preventDefault(); newConversation(); }
      if (match('settings')) { event.preventDefault(); setSettingsTab('general'); setSettingsOpen(value => !value); }
      if (match('sidebar')) { event.preventDefault(); setSidebar(value => !value); }
      if (event.key === 'Escape') {
        if (event.isComposing) return;
        if (!attachmentMenu && !modelPicker && !moreMenu.current?.open && !event.defaultPrevented && !document.querySelector('dialog[open]')) abortRef.current?.();
        if (attachmentMenu) addButton.current?.focus();
        else if (modelPicker) modelButton.current?.focus();
        else if (moreMenu.current?.open) moreMenu.current.querySelector('summary')?.focus();
        setModelPicker(false); setAttachmentMenu(false);
        if (moreMenu.current) moreMenu.current.open = false;
      }
    };
    window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown);
  }, [terminalId, modelPicker, attachmentMenu, project?.path, bootstrap.preferences.language, bootstrap.preferences.shortcuts]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!attachmentControl.current?.contains(target)) setAttachmentMenu(false);
      if (!modelControl.current?.contains(target)) setModelPicker(false);
      if (moreMenu.current && !moreMenu.current.contains(target)) moreMenu.current.open = false;
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  useEffect(() => { if (attachmentMenu) attachmentControl.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus(); }, [attachmentMenu]);
  // 现代 WebView2 由 CSS field-sizing 撑高；仅旧内核回退为手算高度。
  useEffect(() => { if (!CSS.supports('field-sizing', 'content') && textarea.current) { textarea.current.style.height = 'auto'; textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 180)}px`; } }, [draft]);

  const refreshHistory = async (path: string) => {
    const revision = (historyRequests.current[path] ?? 0) + 1;
    historyRequests.current[path] = revision;
    try { const values = await request('session.list', { cwd: path }); if (historyRequests.current[path] === revision) setHistory(previous => ({ ...previous, [path]: values })); } catch (error) { showError(error); }
  };
  const selectProject = (value: Project) => {
    setPage(null);
    setModelPicker(false); setAttachmentMenu(false);
    setProject(value); setExpandedProjects(previous => ({ ...previous, [value.path]: previous[value.path] ?? true }));
    const control = allSessions.find(item => item.hidden && sessionPathKey(item.cwd) === sessionPathKey(value.path));
    setActiveId(control?.id ?? ''); setSettingsOpen(false);
  };
  const toggleProject = (value: Project) => {
    const expanded = !expandedProjects[value.path];
    setExpandedProjects(previous => ({ ...previous, [value.path]: expanded }));
    if (expanded && !history[value.path]) void refreshHistory(value.path);
  };
  const addProject = async () => { try { const path = await pickPath(); if (!path) return; const projects = await request('project.add', { path }); setBootstrap(old => ({ ...old, projects })); const added = projects.find(p => p.path === path) ?? projects.at(-1)!; setExpandedProjects(previous => ({ ...previous, [added.path]: true })); selectProject(added); } catch (e) { showError(e); } };
  const addPreparedAttachments = (items: ComposerAttachment[], target = composerDraft) => {
    const added = items.filter(item => !target.attachments.some(existing => item.type === 'image' && existing.type === 'image' ? item.data === existing.data && item.mimeType === existing.mimeType : item.path && item.path === existing.path));
    if (added.length) changeDraft(target, target.text, [...target.attachments, ...added]);
  };
  const addAttachmentPaths = async (paths: string[], target = composerDraft) => {
    setPreparingAttachments(value => value + 1);
    try {
      const results = await Promise.allSettled(paths.map(path => request('attachment.paths', { paths: [path] })));
      for (const result of results) { if (result.status === 'fulfilled') addPreparedAttachments(result.value, target); else showError(result.reason); }
    } finally { setPreparingAttachments(value => value - 1); }
  };
  const addAttachmentFiles = async (files: File[]) => {
    const target = composerDraft;
    setPreparingAttachments(value => value + 1);
    try {
      for (const file of files) {
        try {
          const data = await fileData(file);
          const name = file.name || `image-${Date.now()}.png`;
          const item = file.type.startsWith('image/') ? { type: 'image' as const, data, mimeType: file.type, name } : await request('attachment.store', { name, data });
          addPreparedAttachments([item], target);
        } catch (error) { showError(error); }
      }
    } finally { setPreparingAttachments(value => value - 1); }
  };
  const removeAttachment = (index: number) => {
    const item = composerDraft.attachments[index];
    changeDraft(composerDraft, composerDraft.text, composerDraft.attachments.filter((_, position) => position !== index));
    if (item.type === 'file' && item.managed) void request('attachment.discard', { path: item.path, managed: true }).catch(showError);
  };
  const attachPath = async (directory: boolean) => {
    setAttachmentMenu(false);
    const target = composerDraft;
    try {
      const path = await pickPath(directory);
      if (path) await addAttachmentPaths([path], target);
    } catch (error) { showError(error); }
    finally { textarea.current?.focus(); }
  };
  const prepareSession = async (forPrompt = false, requested?: SessionTarget, restart = false): Promise<SessionView> => {
    if (!forPrompt && requested && requested.revision !== selectionRevision.current) throw new DOMException('Cancelled', 'AbortError');
    let source = requested ? requested.source : lifecycle.current[activeIdRef.current] ?? session;
    const targetCwd = requested?.cwd ?? source?.cwd ?? project?.path ?? '';
    if (!targetCwd) throw Error(t.selectProject);
    const revision = requested?.revision ?? selectionRevision.current;
    const sourceDraftKey = requested?.draftKey ?? (activeIdRef.current || `new:${sessionPathKey(targetCwd)}`);
    const sourceDraft = getDraft(sourceDraftKey);
    const sourceDraftRevision = sourceDraft.revision;
    source ??= Object.values(lifecycle.current).find(value => drafts.current[value.id] === sourceDraft);
    const value = await lifecycle.prepare({ source, cwd: targetCwd, title: t.newTitle, visible: forPrompt, restart,
      canReuse: candidate => !restart && !drafts.current[candidate.id]?.text.trim() && !drafts.current[candidate.id]?.attachments.length && !drafts.current[candidate.id]?.references.length });
    if (value.id !== source?.id) {
      // 草稿留在界面；连接替换只迁移仍归属于该请求的输入。
      const earlyDraft = drafts.current[value.id];
      if (earlyDraft && earlyDraft !== sourceDraft && earlyDraft.revision && sourceDraft.revision === sourceDraftRevision) {
        drafts.current[value.id] = earlyDraft;
      } else drafts.current[value.id] = sourceDraft;
      if (sourceDraftKey !== value.id) delete drafts.current[sourceDraftKey];
    }
    if (!requested?.background && selectionRevision.current === revision) replaceActiveId(value.id);
    else if (!forPrompt && !requested?.background) activateRuntime();
    return value;
  };
  const openSession = () => {
    const revision = selectionRevision.current;
    return lifecycle.run(() => prepareSession(false, { source: lifecycle.current[activeIdRef.current], cwd, draftKey: activeIdRef.current || `new:${sessionPathKey(cwd)}`, revision }));
  };
  const openInspector = (tab: InspectorTab) => {
    setDesktopTab(null); setInspector(tab);
    if (tab === 'swarm' && cwd && bootstrap.runtime && (!session || session.historyOnly && !session.path)) void openSession().catch(showError);
  };
  const ensureSideQuestionSession = async () => {
    const value = await openSession();
    if (!value.path) await lifecycle.refresh(value.id);
    return lifecycle.current[value.id] ?? value;
  };
  const prepareConfigurationSession = () => {
    const source = lifecycle.configuration(lifecycle.current[activeIdRef.current], cwd);
    return prepareSession(false, { source, cwd, draftKey: `configuration:${sessionPathKey(cwd)}`, revision: selectionRevision.current, background: true });
  };
  const openConfigurationSession = () => lifecycle.run(prepareConfigurationSession);
  const reconnectSettingsSession = (forConfiguration = false) => lifecycle.run(async () => {
    const active = lifecycle.current[activeIdRef.current];
    const source = forConfiguration ? lifecycle.configuration(active, cwd) : active;
    if (isSessionRunning(source) || source?.pending.length || source?.state.btwRecords?.some((record: Json) => (record.followUps?.at(-1) ?? record).status === 'running')) {
      throw Error(bootstrap.preferences.language === 'zh' ? '请在当前会话运行完成后重新连接。' : 'Reconnect after the current session finishes running.');
    }
    const background = forConfiguration && (!source || source.id !== active?.id);
    const draftKey = background ? `configuration:${sessionPathKey(cwd)}` : activeIdRef.current || `new:${sessionPathKey(cwd)}`;
    await prepareSession(false, { source, cwd, draftKey, revision: selectionRevision.current, background }, true);
  });
  const loadSlashCommands = async () => {
    if (!cwd || !bootstrap.runtime) return;
    try {
      const revision = selectionRevision.current;
      await lifecycle.run(async () => {
        const current = await prepareConfigurationSession();
        const result = await rpc<{ commands: CatalogEntry[] }>(current.id, 'get_available_commands');
        if (revision !== selectionRevision.current) return;
        setCommandSnapshot({ scope: commandScope, entries: result.commands });
        lifecycle.update(current.id, view => ({ ...view, state: { ...view.state, availableCommands: result.commands } }));
      });
    } catch (error) { showError(error); }
  };
  const openSettings = (tab = 'general', query = '') => {
    setModelPicker(false); setAttachmentMenu(false); setSettingsTab(tab); setSettingsQuery(query); setSettingsOpen(true);
  };
  const sessionAction = async (value: SessionListEntry, action: SessionAction, confirmed = false) => {
    if (!value.path) return;
    const matches = Object.values(lifecycle.current).filter(current => current.path && sessionPathKey(current.path) === sessionPathKey(value.path));
    if (action === 'delete') {
      if (!confirmed && matches.some(current => isSessionRunning(current) || current.pending.length || current.state.btwRecords?.some((record: Json) => (record.followUps?.at(-1) ?? record).status === 'running')) && !window.confirm(bootstrap.preferences.language === 'zh' ? '停止此会话及旁问，并移入回收站？' : 'Stop this conversation and its side questions, then move it to the Recycle Bin?')) return;
      const result = await request('session.delete', { path: value.path });
      if (result.deleted) {
        for (const current of matches) { delete drafts.current[current.id]; lifecycle.remove(current.id); }
        if (matches.some(current => current.id === activeIdRef.current)) { setActiveId(''); closePreview(); }
        if (result.warning) showError(result.warning);
      }
    } else if (action === 'archive' || action === 'restore') {
      await request('session.archive', { path: value.path, archived: action === 'archive' });
      if (action === 'restore') for (const current of matches) lifecycle.update(current.id, current => ({ ...current, hidden: false }));
      if (action === 'archive') {
        for (const current of matches) lifecycle.update(current.id, current => ({ ...current, hidden: true }));
        if (matches.some(current => current.id === activeIdRef.current)) setActiveId('');
      }
    } else await request('session.pin', { path: value.path, pinned: action === 'pin' });
    await refreshHistory(value.cwd);
  };
  const reorderSessions = async (paths: string[], projectCwd: string) => { await request('session.reorder', { paths }); await refreshHistory(projectCwd); };
  const closeSession = async () => {
    if (!session) return;
    try { if (!session.historyOnly) await request('session.close', { id: session.id }); delete drafts.current[session.id]; lifecycle.remove(session.id); setActiveId(''); } catch (error) { showError(error); }
  };
  const closeTerminal = async (takenOver: boolean) => {
    const id = terminalId;
    let runtimeReleased = takenOver;
    if (!takenOver) {
      try {
        await lifecycle.refresh(id, false, t.newTitle);
      } catch { runtimeReleased = true; }
    }
    setTerminalId(''); setTerminalInput('');
    lifecycle.update(id, current => returnFromTerminal(current, runtimeReleased));
    if (runtimeReleased && project) void refreshHistory(project.path);
  };
  const loadHistory = async (summary: SessionSummary, messageId?: string) => {
    setPage(null);
    setModelPicker(false); setAttachmentMenu(false);
    const revision = ++selectionRevision.current;
    const existing = uniqueSessions(Object.values(lifecycle.current)).find(value => sessionKey(value) === sessionKey(summary));
    if (existing && (!messageId || existing.messages.some(message => message.id === messageId))) { setActiveId(existing.id); setTargetMessageId(messageId ?? ''); setSettingsOpen(false); return; }
    if (existing && !existing.historyOnly && messageId) {
      try { let current = existing; while (current.nextCursor && !current.messages.some(message => message.id === messageId)) { if (selectionRevision.current !== revision) return; const cursor = current.nextCursor; await lifecycle.loadEarlier(current.id); current = lifecycle.current[current.id] ?? current; if (current.nextCursor === cursor) break; } if (!current.messages.some(message => message.id === messageId)) throw Error(bootstrap.preferences.language === 'zh' ? '目标消息已变化，请重新搜索。' : 'The message changed. Search again.'); setActiveId(current.id); setTargetMessageId(messageId); setSettingsOpen(false); } catch (error) { showError(error); } return;
    }
    try {
      const result = await request(messageId ? 'session.locate' : 'session.history', { path: summary.path, messageId, limit: 100 });
      if (selectionRevision.current !== revision) return;
      const current = uniqueSessions(Object.values(lifecycle.current)).find(value => sessionKey(value) === sessionKey(summary));
      if (current) { lifecycle.update(current.id, value => ({ ...value, messages: normalizeHistoryMessages(result.messages, 'history'), nextCursor: result.nextCursor ?? undefined, afterCursor: result.afterCursor ?? undefined })); setActiveId(current.id); setTargetMessageId(messageId ?? ''); setSettingsOpen(false); return; }
      const id = `history:${sessionPathKey(summary.path)}`;
      lifecycle.put({ id, cwd: summary.cwd, path: summary.path, title: summary.title ?? t.newTitle, messages: normalizeHistoryMessages(result.messages, 'history'), state: {}, pending: [], status: 'ready', historyOnly: true, nextCursor: result.nextCursor ?? undefined, afterCursor: result.afterCursor ?? undefined });
      setActiveId(id); setSettingsOpen(false);
      setTargetMessageId(messageId ?? '');
    } catch (e) { showError(e); }
  };
  const send = async (text = draft, preserveDraft = false): Promise<void> => {
    if ((!text.trim() && (preserveDraft || !attachments.length && !references.length)) || sending || preparingAttachments || actionPending.current) {
      if (preserveDraft) throw new Error(bootstrap.preferences.language === 'zh' ? '当前发送尚未完成，请稍后重试。' : 'A message is being prepared. Please retry shortly.');
      return;
    }
    text = text.replace(/^\s*\/force:([^\s/]+)/i, '/force $1');
    const parsed = /^\s*\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
    const entry = parsed && resolveMenuToken(parsed[1], slashCommands.filter(item => ['slash', 'skill', 'extension', 'custom', 'mcp_prompt', 'file'].includes(item.kind ?? '')), bootstrap.preferences.inputMenus);
    if (entry) text = text.replace(/^(\s*\/)[^\s/]+/, (_token, prefix) => prefix + entry.name);
    const composed = composeSlashPrompt(text, slashCommands, bootstrap.preferences.inputMenus);
    const combined = composed.skills.length > 0 || composed.extensions.length > 0;
    actionPending.current = 'send';
    const submission = captureDraft(preserveDraft ? createDraft<ComposerAttachment>(text) : composerDraft);
    const edit = submission.draft.edit;
    const target: SessionTarget = { source: session, cwd, draftKey, revision: selectionRevision.current };
    setSending(true); setError(''); setPinNonce(value => value + 1);
    try {
      const slash = combined ? null : /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
      if (edit && slash) throw Error(bootstrap.preferences.language === 'zh' ? '编辑重发需要对话正文。请先取消编辑再运行斜杠命令。' : 'Enter a conversation message. Cancel editing before running a slash command.');
      if (edit && combined) throw Error(bootstrap.preferences.language === 'zh' ? '请先重发修改后的正文，再运行技能或扩展命令。' : 'Resend the edited message before running skills or extension commands.');
      if (!edit && slash?.[1] === 'swarm') {
        if (!swarmEnabled) throw Error(bootstrap.preferences.language === 'zh' ? '请在进阶设置中启用 Swarm 协作。' : 'Enable Swarm collaboration in Advanced Settings.');
        if (submission.attachments.length || submission.references.length) throw Error(bootstrap.preferences.language === 'zh' ? '请直接输入协作目标。附件和引用已保留在草稿中。' : 'Enter the collaboration goal as text. Attachments and references are still in your draft.');
        const task = slash[2]?.trim();
        await lifecycle.run(async () => {
          const current = await prepareSession(!!task, target);
          if (task) {
            const value = await request('swarm.control', { id: current.id, action: 'create', args: { task } });
            lifecycle.update(current.id, view => ({ ...view, hidden: false, swarm: mergeSwarmSnapshot(value, view.swarm, view.state.sessionId) }));
          }
        });
        if (target.revision === selectionRevision.current) { setPage(null); setSettingsOpen(false); setDesktopTab(null); setInspector('swarm'); }
        if (acknowledgeDraft(submission)) showDraft(submission.draft);
        return;
      }
      if (slash && !edit && !submission.attachments.length && !submission.references.length) {
        if (entry?.kind === 'slash' && navigateCommand(entry, slash[2] ?? '')) { if (acknowledgeDraft(submission)) showDraft(submission.draft); return; }
      }
      const sessionCommand = entry && ['compact', 'handoff', 'stats', 'fast', 'advisor', 'prewalk', 'computer', 'ratchet'].includes(entry.name);
      if (sessionCommand && (submission.attachments.length || submission.references.length)) throw Error(bootstrap.preferences.language === 'zh' ? '请从菜单单独运行此命令。附件和引用仍在草稿中。' : 'Run this command separately from the menu. Your attachments and references are still in the draft.');
      if (sessionCommand && isSessionRunning(lifecycle.current[activeIdRef.current])) throw Error(bootstrap.preferences.language === 'zh' ? '请在当前任务结束后运行此命令。' : 'Wait for the current task to finish before running this command.');
      await lifecycle.run(async () => {
        const current = await prepareSession(true, target);
        if (current.historyOnly) throw Error(t.launchError);
        for (const message of composed.extensions) {
          await rpc(current.id, 'prompt', { message });
          // 扩展可能改变当前会话，正文仍归属于用户开始发送时的会话。
          if (target.revision !== selectionRevision.current || lifecycle.current[current.id]?.state.sessionId !== current.state.sessionId) throw Error(t.messageChanged);
        }
        const body = encodeReferencedPrompt(composed.body, submission.references);
        if (!body && !composed.skills.length && !submission.attachments.length) {
          if (acknowledgeDraft(submission)) showDraft(submission.draft);
          return;
        }
        const command = !edit && isSessionRunning(current) ? delivery === 'follow_up' ? 'follow_up' : 'steer' : 'prompt';
        const uploaded = composerMedia(submission.attachments);
        const knownMedia = current.path && normalizeGenUIConfiguration(bootstrap.preferences.generativeUI).enabled
          ? await request('genui.media', { path: current.path }).catch(() => []) : [];
        if (edit) resetGenUIPrompt(current.id, current.path);
        await sendGenUIPrompt(current.path ?? current.id, body, bootstrap.preferences.generativeUI, async message => {
          const fields = attachmentPayload([[...composed.skills, message].filter(Boolean).join(' '), uploaded.metadata].filter(Boolean).join('\n\n'), submission.attachments);
          if (!edit) return composed.skills.length ? rpc(current.id, 'prompt', { ...fields, streamingBehavior: command === 'follow_up' ? 'followUp' : 'steer' }) : rpc(current.id, command, fields);
          const tree = await rpc(current.id, 'get_entries');
          if (tree.desktopEdit !== true) throw Error(t.editedMessageRuntime);
          const entry = editableEntry(tree, edit.entryId);
          if (!entry) throw Error(t.messageChanged);
          const previous = lifecycle.current[current.id] ?? current;
          const id = `desktop-edit-${crypto.randomUUID()}`;
          const stored = async () => activeMessageEntries(await rpc(current.id, 'get_entries', { flush: true })).some(({ message }) => message?.desktopEditId === id);
          try {
            const result = await rpc(current.id, 'navigate_tree', { entryId: entry.id });
            if (result.cancelled || result.aborted) throw Error(t.messageChanged);
            const prefix = activeMessageEntries({ ...tree, leafId: entry.parentId ?? null });
            const messages = normalizeHistoryMessages(prefix.map(entry => ({ ...entry.message, id: entry.id })), 'rewind');
            lifecycle.update(current.id, view => ({ ...clearQuestions(view), messages, nextCursor: undefined, afterCursor: undefined }));
            return await confirmEditedPrompt(current.id, id, () => rpc(current.id, 'prompt', { ...fields, id }), stored, t.editedMessageNotSent);
          } catch (error) {
            // RPC 超时不会取消还在扩展里的输入。先撤回这次编辑，再检查分支。
            if (String(error).includes('prompt timed out')) await rpc(current.id, 'abort').catch(() => {});
            const latest = await rpc(current.id, 'get_entries', { flush: true }).catch(() => undefined);
            if (latest && activeMessageEntries(latest).some(({ message }) => message?.desktopEditId === id)) return;
            if (!latest && previous.path) {
              const page = await request('session.history', { path: previous.path, limit: 100 }).catch(() => undefined);
              if (page?.messages.some(item => item.desktopEditId === id)) {
                const messages = normalizeHistoryMessages(page.messages, 'reconnect');
                lifecycle.update(current.id, view => ({ ...view, messages, nextCursor: page.nextCursor ?? undefined, afterCursor: undefined }));
                return;
              }
            }
            const live = latest ?? await rpc(current.id, 'get_entries').catch(() => undefined);
            if (live && live.leafId !== tree.leafId) {
              await rpc(current.id, 'navigate_tree', { entryId: tree.leafId, restoreLeaf: true });
              if ((await rpc(current.id, 'get_entries')).leafId !== tree.leafId) throw Error(t.messageChanged);
            }
            lifecycle.update(current.id, view => ({ ...view, messages: previous.messages, nextCursor: previous.nextCursor, afterCursor: previous.afterCursor }));
            throw error;
          }
        }, [...knownMedia, ...uploaded.items], bootstrap.preferences.language);
        migrateGenUIPrompt(current.id, lifecycle.current[current.id]?.path ?? current.path);
        if (edit) delete submission.draft.edit;
        lifecycle.update(current.id, view => ({ ...view, hidden: false }));
        for (const item of submission.attachments) if (item.type === 'file') item.managed = false;
        if (acknowledgeDraft(submission)) showDraft(submission.draft);
        if (current.title === t.newTitle && !body.startsWith('/')) { const title = (text || submission.attachments.map(item => item.name).join(', ') || submission.references[0]?.content || t.newTitle).replace(/\s+/g, ' ').slice(0, 70); lifecycle.update(current.id, current => ({ ...current, title })); await rpc(current.id, 'set_session_name', { name: title }).catch(showError); }
      });
    } catch (e) { if (preserveDraft) throw e; showError(e); } finally { actionPending.current = false; setSending(false); activateRuntime(); }
  };
  const toggleModels = () => {
    if (modelPicker) { setModelPicker(false); return; }
    setAttachmentMenu(false); setModelPicker(true);
    void loadModels();
  };
  const chooseModel = async (model: Json) => {
    const target: SessionTarget = { source: lifecycle.current[activeIdRef.current], cwd, draftKey, revision: selectionRevision.current };
    try {
      await lifecycle.run(async () => {
        const current = await prepareSession(false, target);
        await rpc(current.id, 'set_model', { provider: model.provider, modelId: model.id });
        await lifecycle.refresh(current.id);
      });
      if (target.revision === selectionRevision.current) { setModelPicker(false); modelButton.current?.focus(); }
    } catch (e) { showError(e); }
  };
  const answer = async (id: string, response: Json) => {
    const owner = lifecycle.current[id];
    const question = answerableQuestion(owner, response.id);
    if (!question || lifecycle.isReleased(id)) return;
    lifecycle.update(id, current => updateQuestionDraft(current, question.id, draft => ({ ...draft, submitting: true, error: undefined })));
    try {
      if (question.method !== 'open_url') await request('session.ui', { id, response });
      lifecycle.update(id, current => completeQuestion(current, question));
    } catch (error) {
      lifecycle.update(id, current => current.pending.includes(question) ? updateQuestionDraft(current, question.id, draft => ({ ...draft, submitting: false, error: error instanceof Error ? error.message : String(error) })) : current);
    }
  };
  const recallLast = () => {
    const list = session?.messages ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const message = list[i];
      if (!isUserTurn(message) || isSessionNotice(message)) continue;
      const launch = swarmLaunchText(message);
      const text = launch !== undefined ? `/swarm ${launch}`
        : isUserSkill(message) && typeof message.details?.prompt === 'string' ? displaySkillPrompt(message.details.prompt)
          : displayUserPrompt(messageText(message));
      const prompt = parseReferencedPrompt(text);
      changeDraft(composerDraft, prompt.body, composerDraft.attachments, prompt.references);
      return;
    }
  };
  const prepareCommand = (text: string) => { changeDraft(composerDraft, text); setPage(null); setSettingsOpen(false); requestAnimationFrame(() => textarea.current?.focus()); };
  const chooseInputCommand = (command: string) => {
    setAttachmentMenu(false); setModelPicker(false);
    const name = command.slice(1);
    const shortcut = slashCommands.find(entry => entry.resource && entry.name === name);
    if (shortcut) { navigateCommand(shortcut); return; }
    const contributed = slashCommands.find(entry => entry.name === name && isComposableCommand(entry));
    if (contributed) {
      const text = composerDraft.text;
      const lineEnd = text.indexOf('\n');
      const end = lineEnd < 0 ? text.length : lineEnd;
      const prefix = text.slice(0, end).trimEnd();
      const inserted = `${prefix}${prefix ? ' ' : ''}${command} `;
      changeDraft(composerDraft, inserted + text.slice(end));
      requestAnimationFrame(() => { textarea.current?.focus(); textarea.current?.setSelectionRange(inserted.length, inserted.length); });
      return;
    }
    const builtin = slashCommands.find(entry => entry.name === name && isBuiltinSlashCommand(entry));
    if (builtin && (isDesktopWorkflow(name) || commandControls.some(command => command === name) || ['tan', 'pause', 'debug', 'record', 'plan', 'plan-review'].includes(name))) {
      navigateCommand(builtin); return;
    }
    if (composerDraft.text.trim() || composerDraft.attachments.length || composerDraft.references.length || composerDraft.edit) {
      setStandalone({ command, draft: composerDraft.id });
    } else prepareCommand(command + ' ');
  };
  const closeStandalone = () => { setStandalone(undefined); requestAnimationFrame(() => textarea.current?.focus()); };
  const reference = (value: string | ConversationReference[]) => { const additions = typeof value === 'string' ? [createMessageReference({ sessionId: session?.id, sessionPath: session?.path, sessionTitle: session?.title }, { id: `material:${crypto.randomUUID()}`, role: 'message', content: value })] : value; changeDraft(composerDraft, composerDraft.text, composerDraft.attachments, appendReferences(composerDraft.references, additions)); setSettingsOpen(false); requestAnimationFrame(() => textarea.current?.focus()); };
  const openSideQuestionThread = (id: string) => { setSelectedText(''); setSideQuestionSource(undefined); setSideQuestionThreadId(id); setSelectionNonce(value => value + 1); openDesktop('side-questions', true); };
  const selectionAction = (text: string, action: 'quote' | 'note' | 'btw', context?: SelectionContext) => { if (action === 'quote') reference(context?.references ?? text); else { setSelectedText(text); setSideQuestionSource(context?.source); const reselect = reselectSideQuestion.current; setSideQuestionThreadId(action === 'btw' && reselect?.key === sideQuestionsKey ? reselect.id : undefined); reselectSideQuestion.current = undefined; setSelectionNonce(value => value + 1); openDesktop(action === 'note' ? 'notes' : 'side-questions', true); } };
  const cancelSideQuestion = async (recordId?: string, desktopSessionId?: string) => { const current = desktopSessionId ? lifecycle.current[desktopSessionId] : undefined; return current && !current.historyOnly && !lifecycle.isReleased(current.id) ? rpc<Json>(current.id, 'btw_cancel', { recordId }) : { cancelled: false }; };
  const exportMarkdown = async (mode: 'full' | 'results') => { if (!session) return; try { const directory = await pickPath(true); if (!directory) return; const path = `${directory}/${session.title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 80) || '会话'}-${mode === 'full' ? '记录' : '结果'}.md`; const fields = { path, title: session.title, mode, ...(session.path ? { sessionPath: session.path } : { messages: session.messages }) }; const result = await request('export.markdown', fields); if (result.existing && window.confirm(`${bootstrap.preferences.language === 'zh' ? '覆盖已有文件？' : 'Overwrite existing file?'}\n${path}`)) await request('export.markdown', { ...fields, overwrite: true, baseRevision: result.revision }); } catch (error) { showError(error); } };
  const exportSideQuestions = async (content: string, filename: string) => { const directory = await pickPath(true); if (!directory) return; const path = `${directory}/${filename.replace(/[<>:"/\\|?*]/g, '_').slice(0, 160)}`; const fields = { path, content }; const result = await request('export.markdown', fields); if (result.existing && window.confirm(`${bootstrap.preferences.language === 'zh' ? '覆盖已有文件？' : 'Overwrite existing file?'}\n${path}`)) await request('export.markdown', { ...fields, overwrite: true, baseRevision: result.revision }); };
  const changeThinkingLevel = (source: SessionView, level: string) => lifecycle.run(async () => {
    const current = lifecycle.current[source.id];
    if (!current || current.historyOnly || current.state.sessionId !== source.state.sessionId || current.state.model?.id !== source.state.model?.id || current.state.model?.provider !== source.state.model?.provider) return;
    await rpc(current.id, 'set_thinking_level', { level });
    await lifecycle.refresh(current.id);
  });
  const restoreQueuedDraft = (id: string, text: string, restoredImages: ReturnType<typeof messageImages>) => {
    const value = getDraft(id);
    const prompt = parseReferencedPrompt(displayUserPrompt(text));
    changeDraft(value, value.text ? `${value.text}\n\n${prompt.body}` : prompt.body, [...value.attachments, ...restoredImages], appendReferences(value.references, prompt.references));
    if (activeIdRef.current === id) textarea.current?.focus();
  };
  const beginQueueAction = () => {
    if (actionPending.current) return false;
    actionPending.current = 'queue'; setMessageAction(true); return true;
  };
  const endQueueAction = () => { actionPending.current = false; setMessageAction(false); activateRuntime(); };
  const editMessage = async (message: Message) => {
    if (!session || !message.entryId || busy || sending || actionPending.current) return;
    const target: SessionTarget = { source: session, cwd, draftKey, revision: selectionRevision.current };
    actionPending.current = 'edit'; setMessageAction(true); setError('');
    try {
      await lifecycle.run(async () => {
        const current = await prepareSession(false, target);
        const tree = await rpc(current.id, 'get_entries');
        const entry = editableEntry(tree, message.entryId);
        if (!entry) throw Error(t.messageChanged);
        if (selectionRevision.current !== target.revision && activeIdRef.current !== current.id) throw new DOMException('Cancelled', 'AbortError');
        const value = getDraft(current.id);
        const previous = value.edit?.previous ?? { text: value.text, attachments: value.attachments, references: value.references };
        const prompt = parseReferencedPrompt(displayUserPrompt(messageText(entry.message)));
        value.edit = { entryId: entry.id, previous };
        changeDraft(value, prompt.body, messageImages(entry.message), prompt.references);
        if (activeIdRef.current === current.id) textarea.current?.focus();
      });
    } catch (error) { showError(error); } finally { actionPending.current = false; setMessageAction(false); activateRuntime(); }
  };
  const cancelEdit = () => {
    const edit = composerDraft.edit;
    if (!edit) return;
    delete composerDraft.edit;
    changeDraft(composerDraft, edit.previous.text, edit.previous.attachments, edit.previous.references);
    textarea.current?.focus();
  };
  const retryTurn = async () => {
    if (!session || retryMessageIndex(session.messages) < 0 || busy || sending || actionPending.current) return;
    const target: SessionTarget = { source: session, cwd, draftKey, revision: selectionRevision.current };
    actionPending.current = 'retry'; setMessageAction(true); setError('');
    try { await lifecycle.run(async () => {
      const current = await prepareSession(false, target);
      await rpc(current.id, 'prompt', { message: '/retry' });
    }); } catch (error) { showError(error); } finally { actionPending.current = false; setMessageAction(false); activateRuntime(); }
  };
  const openWorkflow = (command: DesktopWorkflow, argument: string) => {
    const revision = selectionRevision.current;
    void lifecycle.run(async () => {
      const current = await prepareSession();
      if (selectionRevision.current === revision) setWorkflowTarget({ id: current.id, command, argument });
    }).catch(showError);
  };
  const navigateCommand = (entry: CatalogEntry, args = ''): boolean => {
    if (entry.resource === 'mcp' || entry.resource === 'plugins') { openSettings(entry.resource, entry.resourceId); return true; }
    const builtin = isBuiltinSlashCommand(entry);
    const argument = args.trim();
    if (builtin && entry.name === 'record') { setRecordOpen(true); return true; }
    if (builtin && (entry.name === 'plan' || entry.name === 'plan-review')) {
      const revision = selectionRevision.current;
      void lifecycle.run(async () => {
        const current = await prepareSession();
        const plan = await control<PlanReview>(current.id, 'plan', { op: 'status' });
        if (revision !== selectionRevision.current) return;
        const key = sessionKey(current);
        setSettingsOpen(false); setPage(null);
        setPlanCards(cards => {
          const previous = cards[key];
          const visible = plan.text || !previous?.plan.approved || entry.name === 'plan' ? plan : previous.plan;
          return { ...cards, [key]: { plan: visible, view: entry.name === 'plan' ? 'draft' : 'review', argument,
            anchor: visible.revision === previous?.plan.revision ? previous?.anchor : undefined } };
        });
        setPinNonce(value => value + 1);
      }).catch(showError);
      return true;
    }
    if (builtin && (commandControls.some(command => command === entry.name) || entry.name === 'tan' || entry.name === 'pause' || entry.name === 'memory' && /^mm(?:\s|$)/i.test(argument) || entry.name === 'session' && argument === 'delete')) {
      const revision = selectionRevision.current;
      const active = lifecycle.current[activeIdRef.current] ?? session;
      const command = entry.name === 'session' ? 'delete' : entry.name === 'memory' ? 'mental_models' : entry.name as CommandControl;
      if (command === 'delete') {
        if (active?.path) setControlTarget({ id: active.id, command, argument });
        else showError(bootstrap.preferences.language === 'zh' ? '选择要删除的已保存会话。' : 'Select a saved conversation to delete.');
        return true;
      }
      void lifecycle.run(async () => {
        const current = await prepareSession(false, { source: active, cwd, draftKey, revision });
        if (revision !== selectionRevision.current) return;
        setSettingsOpen(false); setPage(null);
        if (entry.name === 'pause') { setPauseTargets(value => ({ ...value, [current.id]: true })); openInspector('agents'); }
        else if (entry.name === 'tan') { setTangentTarget({ id: current.id, argument }); openDesktop('side-questions', true); }
        else setControlTarget({ id: current.id, command, argument: command === 'mental_models' ? argument.replace(/^mm\s*/i, '') : argument });
      }).catch(showError);
      return true;
    }
    if (builtin && isDesktopWorkflow(entry.name)) {
      openWorkflow(entry.name, args.trim());
      return true;
    }
    if (builtin && entry.name === 'memory') { openSettings('memory', argument); return true; }
    if (builtin && entry.name === 'goal') {
      const revision = selectionRevision.current;
      const argument = args.trim();
      void lifecycle.run(async () => {
        const current = await prepareSession();
        if (/^(pause|resume|drop)$/i.test(argument)) {
          await rpc(current.id, 'goal', { op: argument.toLowerCase() });
          return;
        }
        const objective = /^show$/i.test(argument) ? '' : argument.replace(/^set(?:\s+|$)/i, '');
        const budget = /^budget(?:\s|$)/i.test(argument) ? argument.replace(/^budget\s*/i, '') : undefined;
        if (selectionRevision.current === revision) setGoalTarget({ id: current.id, objective: budget === undefined ? objective : '', budget });
      }).catch(showError);
      return true;
    }
    const route = resolveCommand(entry, args);
    if (route.kind === 'prompt') return false;
    setPage(null);
    const run = (action: (current: SessionView) => Promise<void>) => { void lifecycle.run(async () => action(await prepareSession())).catch(showError); };
    if (route.kind === 'session') {
      if (route.action === 'new') run(async current => { resetGenUIPrompt(current.id, current.path); await rpc(current.id, 'new_session'); lifecycle.update(current.id, clearQuestions); await lifecycle.refresh(current.id, true, t.newTitle); });
      if (route.action === 'close') void closeSession();
      if (route.action === 'restart') void reconnectSettingsSession().catch(showError);
      return true;
    }
    if (route.kind === 'rpc') {
      run(async current => { if (route.command === 'compact') resetGenUIPrompt(current.id, current.path); await rpc(current.id, route.command, route.params); await lifecycle.refresh(current.id, false, t.newTitle); });
      return true;
    }
    if (route.kind === 'terminal') {
      run(async current => { const state = await rpc(current.id, 'get_state'); if (!state.isSettled) throw Error(t.terminalText); setTerminalInput(route.input); setTerminalId(current.id); setSettingsOpen(false); });
      return true;
    }
    const surface = route.surface;
    if (surface?.startsWith('settings:')) { void openSettings(surface.slice('settings:'.length)); return true; }
    if (surface === 'side-questions') { openDesktop('side-questions'); return true; }
    if (surface === 'models') { void toggleModels(); return true; }
    if (surface === 'context') {
      setSettingsOpen(false);
      const openContext = (current: SessionView) => {
        const key = sessionKey(current);
        setDebugTarget(entry.name === 'debug' ? key : undefined);
        setContextTarget(key);
      };
      if (session && (entry.name !== 'debug' || !session.historyOnly)) openContext(session);
      else run(async current => { openContext(current); });
      return true;
    }
    const panels: Record<string, InspectorTab> = { review: 'review', agents: 'agents', tasks: 'tasks', tree: 'tree' };
    if (surface && panels[surface]) { setSettingsOpen(false); setInspector(panels[surface]); return true; }
    if (surface === 'sessions') { setSidebar(true); openPage('library'); return true; }
    return false;
  };
  const earlier = async () => {
    if (!session) return;
    const id = session.id;
    const revision = selectionRevision.current;
    setHistoryPageLoading({ id, revision });
    try { await lifecycle.loadEarlier(id); }
    catch (error) { if (revision === selectionRevision.current) showError(error); }
    finally { setHistoryPageLoading(current => current?.id === id && current.revision === revision ? null : current); }
  };
  const later = async () => { if (!session?.path || !session.afterCursor) return; const id = session.id; const cursor = session.afterCursor; const revision = selectionRevision.current; setHistoryPageLoading({ id, revision }); try { const result = await request('session.after', { path: session.path, cursor, limit: 100 }); if (selectionRevision.current === revision) lifecycle.update(id, value => ({ ...value, messages: [...value.messages, ...normalizeHistoryMessages(result.messages, 'history').filter(message => !value.messages.some(existing => existing.id === message.id))], afterCursor: result.afterCursor ?? undefined })); } catch (error) { if (revision === selectionRevision.current) showError(error); } finally { setHistoryPageLoading(value => value?.id === id && value.revision === revision ? null : value); } };
  const activeQuestion = session?.pending[0];
  const transcriptActions = { selectionAction, reference, editMessage, retryTurn, earlier, later, openSideQuestionThread, send };
  const committedTranscriptActions = useRef(transcriptActions);
  useLayoutEffect(() => { committedTranscriptActions.current = transcriptActions; });
  // 草稿击键不重新渲染消息列表；交互仍读取最近一次提交的草稿、附件与会话状态。
  const currentPlan = contextKey ? planCards[contextKey] : undefined;
  const updatePlan = (key: string, state?: PlanCardState) => setPlanCards(cards => ({ ...cards, [key]: state }));
  const sendCommandPrompt = async (id: string, message: string, desktopSessionId?: string, desktopForceTool?: string) => {
    const result = await rpc(id, 'prompt', { message, desktopSessionId, desktopForceTool });
    if (desktopForceTool && result?.agentInvoked === false) throw Error(bootstrap.preferences.language === 'zh' ? '消息未开始执行，输入已保留。' : 'The message did not start. Your input is still available.');
    lifecycle.update(id, value => ({ ...value, hidden: false }));
    await lifecycle.refresh(id, true, t.newTitle);
  };
  const genUIConfigKey = JSON.stringify(normalizeGenUIConfiguration(bootstrap.preferences.generativeUI));
  const reviewSessionRef = useRef({ session, cwd, draftKey });
  reviewSessionRef.current = { session, cwd, draftKey };
  const genUIProps = useMemo(() => session ? {
    configuration: normalizeGenUIConfiguration(bootstrap.preferences.generativeUI),
    sessionId: session.historyOnly ? undefined : session.id,
    sessionKey: sessionKey(session),
    cwd,
    language: bootstrap.preferences.language,
    onSend: (text: string) => committedTranscriptActions.current.send(text, true),
    onOpenFile: (path: string, line?: number) => { setOpenFile({ path, line, nonce: Date.now() }); openDesktop('editor'); },
    onPin: (item: PinnedGenUI) => { setPinnedGenUI(item); openDesktop('genui'); },
    onOpenArtifacts: () => openDesktop('artifacts'),
    reviewMessageIds: session.state.desktopReviewMessageIds,
    getReviewSession: session.historyOnly ? () => lifecycle.run(async () => {
      const current = reviewSessionRef.current;
      return (await prepareSession(true, { source: current.session, cwd: current.cwd, draftKey: current.draftKey, revision: selectionRevision.current })).id;
    }) : undefined,
  } : undefined, [genUIConfigKey, session?.id, session?.path, session?.historyOnly, session?.state.desktopReviewMessageIds, cwd, bootstrap.preferences.language]);
  const transcript = useMemo(() => session && (session.messages.length || currentPlan) ? <Transcript
    key={sessionKey(session)} restoreKey={sessionKey(session)} pinNonce={pinNonce}
    planCard={currentPlan ? { anchor: currentPlan.anchor, element: <PlanCard key={currentPlan.plan.revision ?? 'draft'} id={session.id}
      card={currentPlan} running={busy} language={bootstrap.preferences.language}
      change={state => updatePlan(sessionKey(session), state)} close={() => updatePlan(sessionKey(session))}
      send={text => sendCommandPrompt(session.id, text, session.state.sessionId)} /> } : undefined}
    showTurns={bootstrap.preferences.showTurnNumber !== false} targetMessageId={targetMessageId}
    showDebugMessages={bootstrap.preferences.features?.debugMessages === true}
    onSelection={(...args) => committedTranscriptActions.current.selectionAction(...args)}
    referenceSource={{ sessionId: session.id, sessionPath: session.path, sessionTitle: session.title }}
    onReference={value => committedTranscriptActions.current.reference(value)}
    sideQuestionThreads={sideQuestionThreads} onSideQuestionThread={id => committedTranscriptActions.current.openSideQuestionThread(id)}
    onOpenSwarm={() => { setDesktopTab(null); setInspector('swarm'); }}
    genui={genUIProps}
    messages={session.messages} t={t} busy={busy} runStartedAt={session.state.desktopRunStartedAt} activity={session.state.activity}
    actionsDisabled={sending || messageAction} onEdit={message => committedTranscriptActions.current.editMessage(message)} onRetry={() => committedTranscriptActions.current.retryTurn()}
    loadEarlier={session.nextCursor ? () => committedTranscriptActions.current.earlier() : undefined}
    loadLater={session.afterCursor ? () => committedTranscriptActions.current.later() : undefined}
    loadingEarlier={historyPageLoading?.id === session.id && historyPageLoading.revision === selectionRevision.current}
  /> : null, [session, pinNonce, bootstrap.preferences, targetMessageId, sideQuestionThreads, cwd, t, busy, sending, messageAction, historyPageLoading, selectionRevision.current, currentPlan, genUIProps]);
  return <LinkTargets cwd={cwd} language={bootstrap.preferences.language} onOpenFile={(path, line) => { setOpenFile({ path, line, nonce: Date.now() }); openDesktop('editor'); }} onOpenUrl={url => { setBrowserTarget({ url, scope: browserScope }); openDesktop('browser'); }}><div className={`window-frame${sidebar ? '' : ' sidebar-hidden'}`}>
    <WindowChrome language={bootstrap.preferences.language} sidebar={sidebar} sidebarLabel={sidebar ? t.collapse : t.expand} sidebarDisabled={!!terminalId} toggleSidebar={() => setSidebar(value => !value)} />
    <div className="app-shell">
    {sidebar && <aside id="workspace-sidebar" className="sidebar" inert={!!terminalId}>
      <button className="new-conversation" onClick={newConversation}><Plus size={17} /><span>{t.newSession}</span><kbd>{shortcutValue('new', bootstrap.preferences.shortcuts).replaceAll('+', ' ')}</kbd></button>
      <button className="nav-item" onClick={() => setCommandsOpen(true)}><Command size={16} /><span>{t.commands}</span><kbd>{shortcutValue('commands', bootstrap.preferences.shortcuts).replaceAll('+', ' ')}</kbd></button>
      <button className="nav-item" aria-current={page === 'library' ? 'page' : undefined} onClick={() => openPage('library')}><Search size={16} /><span>{desktopLabel('library', bootstrap.preferences.language)}</span></button>
      <button className="nav-item" aria-current={page === 'schedules' ? 'page' : undefined} onClick={() => openPage('schedules')}><Bell size={16} /><span>{desktopLabel('schedules', bootstrap.preferences.language)}</span></button>
      <button className="nav-item" disabled={!cwd} onClick={() => openDesktop('search')}><FolderOpen size={16} /><span>{desktopLabel('workspace', bootstrap.preferences.language)}</span></button>
      {pending.length > 0 && <button className="nav-item pending-nav" onClick={() => { setActiveId(pending[0].sessionId); setSettingsOpen(false); setPage(null); }}><Bell size={16} /><span>{t.pending}</span><b>{pending.length}</b></button>}
      <div className="section-label"><span>{t.projects}</span><button className="icon-button" title={t.addProject} onClick={addProject}><Plus size={15} /></button></div>
      <ProjectSessions bootstrap={bootstrap} project={project} session={session} sessions={allSessions} history={history} expandedProjects={expandedProjects} unread={unread} sessionQuery={sessionQuery} searchLoading={searchLoading} searchInput={searchInput} t={t} onQuery={setSessionQuery} onProject={selectProject} onToggle={toggleProject} onAction={sessionAction} onReorder={reorderSessions} onOpen={(item, value) => { setProject(item); setPage(null); setSettingsOpen(false); if ('messages' in value) setActiveId(value.id); else void loadHistory(value); }} />
      <div className="sidebar-bottom"><button className={`nav-item ${settingsOpen ? 'selected' : ''}`} onClick={() => settingsOpen ? setSettingsOpen(false) : openSettings('general')}><Settings2 size={16} /><span>{t.settings}</span></button><div className="runtime-pill"><span className={`status-dot ${bootstrap.runtime ? 'connected' : ''}`} /><span>{bootstrap.runtime ? `OMP ${bootstrap.runtime.version}` : t.notInstalled}</span><span className="version">v{version}</span></div></div>
    </aside>}
    <main className="main-area">
      {(settingsOpen || page) && <WindowSlot>
        <div className="page-location">
          <button className="icon-button" aria-label={bootstrap.preferences.language === 'zh' ? '返回对话' : 'Back to conversation'} onClick={() => settingsOpen ? setSettingsOpen(false) : setPage(null)}><ArrowLeft size={16} /></button>
          <h1>{settingsOpen ? t.settings : desktopLabel(page === 'schedules' ? 'schedules' : 'library', bootstrap.preferences.language)}</h1>
        </div>
      </WindowSlot>}
      {settingsOpen ? <Suspense fallback={<PageSkeleton label={t.loading} />}><Settings commands={slashCommands} key={`${settingsTab}:${settingsQuery}`} initialQuery={settingsQuery} initialTab={settingsTab} cwd={cwd} reconnectSession={cwd && bootstrap.runtime ? () => reconnectSettingsSession(true) : undefined} bootstrap={bootstrap} t={t} sessionId={configurationSession?.id} ensureSession={cwd && bootstrap.runtime ? () => openConfigurationSession().then(current => current.id) : undefined} update={setBootstrap} onError={showError} /></Suspense> : page ? <Suspense fallback={<PageSkeleton label={t.loading} />}><LibraryPage page={page} cwd={cwd} language={bootstrap.preferences.language} externalEnabled={bootstrap.preferences.features?.externalSessions === true} onError={showError} onOpen={(summary, messageId) => { setPage(null); const project = bootstrap.projects.find(value => sessionPathKey(value.path) === sessionPathKey(summary.cwd)); if (project) setProject(project); void loadHistory(summary, messageId); }} onReference={value => { reference(value); setPage(null); }} onSessionAction={sessionAction} onArchiveChange={() => { for (const value of bootstrap.projects) void refreshHistory(value.path); }} /></Suspense> : <>
        <WindowSlot inert={!!terminalId}>
          <div className="header-location">
            <Folder size={15} /><button onClick={addProject}>{project?.name ?? t.openProject}</button>
            {session && <><span className="breadcrumb-divider" aria-hidden="true">/</span><span className="header-title">{session.title}</span></>}
          </div>
          <div className="workspace-actions">
            <button className={`quiet-button ${inspector === 'review' ? 'active' : ''}`} aria-label={t.review} aria-pressed={inspector === 'review'} disabled={!cwd} onClick={() => { setDesktopTab(null); setInspector(value => value === 'review' ? null : 'review'); }}><FileDiff size={15} /><span>{t.review}</span></button>
            <button className="icon-button" aria-label={t.context} title={t.context} aria-haspopup="dialog" disabled={!cwd} onClick={() => navigateCommand({ name: 'context', kind: 'slash' })}><Layers size={17} /></button>
            <details ref={moreMenu} className="more-menu" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }} onClick={event => { if ((event.target as Element).closest('button')) { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
              <summary className="icon-button" aria-label={t.more} title={t.more}><ChevronDown size={16} /></summary>
              <div className="ui-menu">
                <div role="group" aria-labelledby="more-workspace" className="more-menu-group">
                  <div id="more-workspace" className="more-menu-label">{bootstrap.preferences.language === 'zh' ? '工作区' : 'Workspace'}</div>
                  {(['files', 'agents', 'swarm', 'tasks', 'tree'] as const).filter(tab => tab !== 'swarm' || swarmEnabled).map(tab => <button disabled={!cwd} key={tab} onClick={() => openInspector(tab)}>{t[tab]}</button>)}
                  {(['search', 'git', 'worktrees', 'editor', 'terminals', 'artifacts', 'notes', 'side-questions'] as DesktopTab[]).map(tab => <button key={tab} disabled={!cwd} onClick={() => openDesktop(tab)}>{desktopLabel(tab, bootstrap.preferences.language)}</button>)}
                  {bootstrap.preferences.features?.reviews && <button disabled={!session} onClick={() => openDesktop('structured-review')}>{desktopLabel('structured-review', bootstrap.preferences.language)}</button>}
                  {bootstrap.preferences.features?.browser && <button onClick={() => openDesktop('browser')}>{desktopLabel('browser', bootstrap.preferences.language)}</button>}
                  {bootstrap.preferences.features?.cards && <button disabled={!session} onClick={() => session && request('card.open', { id: session.id, value: taskCardSnapshot(session, bootstrap.preferences.language) }).catch(showError)}>{desktopLabel('cards', bootstrap.preferences.language)}</button>}
                </div>
                <div role="group" aria-labelledby="more-export" className="more-menu-group">
                  <div id="more-export" className="more-menu-label">{bootstrap.preferences.language === 'zh' ? '导出与归档' : 'Export and archive'}</div>
                  <button disabled={!session} onClick={() => void exportMarkdown('results')}>{desktopLabel('exportResults', bootstrap.preferences.language)}</button>
                  <button disabled={!session} onClick={() => void exportMarkdown('full')}>{desktopLabel('exportFull', bootstrap.preferences.language)}</button>
                  <button disabled={!session || session.historyOnly} onClick={() => { if (session) rpc(session.id, 'export_html').then(result => prepareCommand(String(result.path ?? ''))).catch(showError); }}>{t.export}</button>
                  <button disabled={!session?.path || busy} onClick={() => session?.path && sessionAction({ ...session, path: session.path }, 'archive').catch(showError)}>{desktopLabel('archive', bootstrap.preferences.language)}</button>
                </div>
                <div role="group" aria-labelledby="more-session" className="more-menu-group">
                  <div id="more-session" className="more-menu-label">{bootstrap.preferences.language === 'zh' ? '会话' : 'Conversation'}</div>
                  <button disabled={!session || session.historyOnly || !session.state.isSettled} onClick={() => { setTerminalInput(''); setTerminalId(session!.id); }}>{t.terminal}</button>
                  <button disabled={!session || busy} onClick={() => prepareCommand('/fork')}>{t.fork}</button>
                  <button className="more-menu-danger" disabled={!session || busy} onClick={closeSession}>{t.close} {t.session}</button>
                </div>
              </div>
            </details>
          </div>
        </WindowSlot>
        {error && <div className="error-banner" role="alert"><CircleHelp size={16} /><span>{localizeError(error, bootstrap.preferences.language)}</span><button className="icon-button" title={t.dismiss} onClick={() => setError('')}><X size={15} /></button></div>}
        {terminalId ? <Suspense fallback={<PageSkeleton label={t.loading} />}><TerminalPanel id={terminalId} initialCommand={terminalInput} t={t} onError={showError} close={closeTerminal} /></Suspense> : <ConversationLayout layoutKey={layoutKey} identity={session ? sessionKey(session) : draftKey}><GenerationRateProvider session={session} language={bootstrap.preferences.language} cache={rateCache.current}><SessionTodos session={session} language={bootstrap.preferences.language} /><SplitWorkspace key={contextKey || cwd} restoreKey={contextKey || cwd} language={bootstrap.preferences.language} closePreview={closePreview} preview={desktopTab ? <Suspense fallback={<PageSkeleton label={t.loading} />}><DesktopTools tangent={tangentTarget?.id === session?.id ? tangentTarget : undefined} pinnedGenUI={pinnedGenUI} onUnpinGenUI={() => { setPinnedGenUI(null); if (desktopTab === 'genui') closePreview(); }} onSessionAction={sessionAction} tab={desktopTab} openFile={openFile} browserTarget={browserTarget?.scope === browserScope ? browserTarget : undefined} browserPreview={browserPreview} cwd={cwd} language={bootstrap.preferences.language} preferences={bootstrap.preferences} session={session} selection={selectedText} selectionNonce={selectionNonce} sideQuestionSource={sideQuestionSource} sideQuestionThreadId={sideQuestionThreadId} onReselectSideQuestion={id => { reselectSideQuestion.current = id ? { key: sideQuestionsKey, id } : undefined; }} onSideQuestionThreadsChange={threads => setSideQuestionMetadata({ key: sideQuestionsKey, threads })} onExportSideQuestions={exportSideQuestions} onTab={openDesktop} onClose={closePreview} onPrompt={prepareCommand} onEnsureSession={desktopTab === 'side-questions' ? ensureSideQuestionSession : openSession} onCancelSideQuestion={cancelSideQuestion} onReference={reference} onArchiveChange={() => { for (const value of bootstrap.projects) void refreshHistory(value.path); }} onOpen={(summary, messageId) => { const project = bootstrap.projects.find(value => sessionPathKey(value.path) === sessionPathKey(summary.cwd)); if (project) setProject(project); void loadHistory(summary, messageId); }} onProject={path => void request('project.add', { path }).then(projects => { setBootstrap(current => ({ ...current, projects })); const project = projects.find(value => sessionPathKey(value.path) === sessionPathKey(path)); if (project) selectProject(project); }).catch(showError)} /></Suspense> : inspector && <Suspense fallback={<aside className="inspector"><PageSkeleton label={t.loading} /></aside>}><Inspector controls={session && pauseTargets[session.id] ? <PauseControls key={session.id} id={session.id} language={bootstrap.preferences.language} close={() => setPauseTargets(value => ({ ...value, [session.id]: false }))} /> : undefined} onTab={openInspector} showDebugMessages={bootstrap.preferences.features?.debugMessages === true} swarmEnabled={bootstrap.preferences.features?.swarm === true} onSessionUpdate={updateAgentSession} {...agentFocus} language={bootstrap.preferences.language} onSessionChanged={() => session ? lifecycle.refresh(session.id, true, t.newTitle) : Promise.resolve()} tab={inspector} session={session} cwd={cwd} t={t} onError={showError} close={() => setInspector(null)} send={prepareCommand} /></Suspense>}><div className="conversation-column">
          {transcript ?? <div className="welcome">
            <div className="welcome-content">
              <svg className="welcome-mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
                <path className="welcome-mark-bar" d="M16 16h39v8H11v-3z" />
                <g className="welcome-mark-legs">
                  <path d="M20 24h8v27h-8z" />
                  <path className="welcome-mark-accent" d="M41 24h8v19h6v8h-8l-6-6z" />
                </g>
              </svg>
              <h1>{t.welcome}</h1>
              <p>{t.welcomeText}</p>
              {!native && <p className="browser-note">{t.nativeOnly}</p>}
              <div className="starter-actions">
                {[[t.exploreAction, t.explorePrompt], [t.reviewAction, t.reviewPrompt], [t.buildAction, t.buildPrompt]].map(([label, prompt]) =>
                  <button type="button" key={label} onClick={() => { changeDraft(composerDraft, prompt); textarea.current?.focus(); }}>
                    <span>{label}</span><ArrowUpRight size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>}
          <div className="composer-area">{activeQuestion && session && <Question key={session.id + ":" + activeQuestion.id} question={activeQuestion} draft={questionDraft(session, activeQuestion)} change={update => lifecycle.update(session.id, current => updateQuestionDraft(current, activeQuestion.id, update))} language={bootstrap.preferences.language} t={t} answer={response => answer(session.id, response)} />}
            {session && <SessionActivity session={session} t={t} threads={sideQuestionThreads} onSideQuestion={openSideQuestionThread} refresh={() => lifecycle.refresh(session.id, false, t.newTitle)} onError={showError} />}
            {!bootstrap.runtime && !booting && <button className="setup-callout" onClick={() => openSettings('runtime')}><span className="setup-icon"><TerminalSquare size={18} /></span><span><strong>{t.installRuntime}</strong><small>{t.installText}</small></span><ArrowUpRight size={16} /></button>}
            {session && !session.historyOnly && <QueuedMessages key={sessionKey(session)} begin={beginQueueAction} end={endQueueAction} session={session} t={t} disabled={sending || messageAction} refresh={() => lifecycle.refresh(session.id, false, t.newTitle)} restore={(text, attachments) => restoreQueuedDraft(session.id, text, attachments)} onError={showError} />}
            <AttachmentDropZone language={bootstrap.preferences.language} disabled={sending || (messageAction && actionPending.current === 'edit')} busy={preparingAttachments > 0} addFiles={addAttachmentFiles} addPaths={addAttachmentPaths} addPrepared={addPreparedAttachments} onError={showError}><div className={`composer ${busy ? 'is-busy' : ''}`}>
              {attachments.length > 0 && <ComposerAttachments items={attachments} language={bootstrap.preferences.language} disabled={sending || (messageAction && actionPending.current === 'edit')} name={attachmentName} remove={removeAttachment} />}
              {composerDraft.edit && <div className="composer-edit-status"><span>{t.editMessage}</span><button className="quiet-button" type="button" disabled={sending} onClick={cancelEdit}>{t.cancel}</button></div>}
              {standalone?.draft === composerDraft.id && <CommandEntry key={standalone.command} command={standalone.command} language={bootstrap.preferences.language} cancel={closeStandalone} run={text => send(text, true)} />}
               <ComposerReferences references={references} onRemove={id => changeDraft(composerDraft, composerDraft.text, composerDraft.attachments, composerDraft.references.filter(value => value.id !== id))} /><ComposerInput key={composerDraft.id} textareaRef={textarea} value={draft} onChange={text => changeDraft(composerDraft, text)} onSend={() => void send()} onRecall={recallLast} commands={slashCommands} overrides={bootstrap.preferences.inputMenus?.slash} openResource={entry => navigateCommand(entry)} standalone={chooseInputCommand} language={bootstrap.preferences.language} onCommandsOpen={() => void loadSlashCommands()} disabled={messageAction && actionPending.current === 'edit'} cwd={cwd} t={t} />
              <div className="composer-toolbar"><input className="visually-hidden" type="file" tabIndex={-1} accept="image/*" multiple ref={fileInput} onChange={event => { const input = event.currentTarget; void addAttachmentFiles(Array.from(input.files ?? [])).catch(showError); input.value = ''; }} />
                <div className="attachment-control" ref={attachmentControl} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setAttachmentMenu(false); }}>
                  <button ref={addButton} disabled={messageAction && actionPending.current === 'edit'} className="icon-button" title={t.addContent} aria-haspopup="menu" aria-expanded={attachmentMenu} aria-controls={attachmentMenu ? 'attachment-menu' : undefined} onClick={() => { if (!attachmentMenu && Object.keys(bootstrap.preferences.inputMenus?.plus ?? {}).some(id => id.includes('/'))) void loadSlashCommands(); setAttachmentMenu(value => !value); setModelPicker(false); }}><Plus size={18} /></button>
                  <MotionPresence open={attachmentMenu}><div id="attachment-menu" className="attachment-menu ui-menu" role="menu" aria-label={t.addContent} onKeyDown={event => {
                    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                    const index = items.indexOf(document.activeElement as HTMLButtonElement);
                    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus(); }
                  }}>
                    <PlusMenu commands={slashCommands} overrides={bootstrap.preferences.inputMenus?.plus} language={bootstrap.preferences.language} choose={chooseInputCommand} configure={() => openSettings('inputMenus')} openSettings={openSettings} attachments={[
                      { label: t.addImage, pick: () => { setAttachmentMenu(false); addButton.current?.focus(); fileInput.current?.click(); } },
                      { label: t.attachFolder, disabled: !native, pick: () => void attachPath(true) },
                      { label: t.attachFile, disabled: !native, pick: () => void attachPath(false) },
                    ]} />
                  </div></MotionPresence>
                </div>
                <div className="model-control" ref={modelControl}><button ref={modelButton} className="model-button" aria-haspopup="dialog" aria-expanded={modelPicker} disabled={!cwd || !bootstrap.runtime} onClick={toggleModels}>{session?.state.model?.name ?? session?.state.model?.id ?? t.chooseModel}<ChevronDown size={12} /></button><MotionPresence open={modelPicker}><ModelPicker models={models} loading={modelsLoading} error={modelsError} warning={modelsWarning} current={session?.state.model} language={bootstrap.preferences.language} t={t} refresh={() => void loadModels(true)} choose={chooseModel} /></MotionPresence></div>
                {session && <ThinkingControl key={session.state.sessionId ?? session.id} session={session} t={t} onChange={level => changeThinkingLevel(session, level)} onResume={openSession} onError={showError} />}
                <GenerationRate /><span className="spacer" />{busy && <Select label={t.queued} value={delivery} onChange={setDelivery} options={[{ value: 'steer', label: t.steer }, { value: 'follow_up', label: t.followUp }]} />}{busy && session && !draft && !attachments.length && !references.length ? <button className="send-button stop-button" title={t.stop} onClick={() => rpc(session.id, 'abort').catch(showError)}><Square size={14} fill="currentColor" /></button> : <button className="send-button" title={t.send} disabled={sending || preparingAttachments > 0 || messageAction || (!draft.trim() && !attachments.length && !references.length) || !cwd || !bootstrap.runtime} onClick={() => send()}>{sending || messageAction ? <LoaderCircle size={16} className="spin" /> : <ArrowUp size={18} />}</button>}
              </div>
            </div></AttachmentDropZone><div className="composer-footnote"><span><span className={`status-dot ${busy ? 'working' : 'connected'}`} />{busy ? t.running : session?.pending.length ? t.waiting : t.ready}</span><span>{cwd ? <><FolderOpen size={12} />{displayPath(cwd)}</> : <button onClick={addProject}>{t.openProject}</button>}</span></div>
            <SessionUsage session={session} language={bootstrap.preferences.language} cache={usageCache.current} onAdvanced={() => { if (session) setContextTarget(sessionKey(session)); }} />
          </div>
        </div></SplitWorkspace></GenerationRateProvider></ConversationLayout>}
      </>}
      {settingsOpen && pending.length > 0 && <div className="settings-question"><Question key={pending[0].sessionId + ":" + pending[0].question.id} question={pending[0].question} draft={questionDraft(sessions[pending[0].sessionId], pending[0].question)} change={update => lifecycle.update(pending[0].sessionId, current => updateQuestionDraft(current, pending[0].question.id, update))} language={bootstrap.preferences.language} t={t} answer={response => answer(pending[0].sessionId, response)} /></div>}{settingsOpen && error && <div className="error-toast" role="alert"><span>{localizeError(error, bootstrap.preferences.language)}</span><button className="icon-button" title={t.dismiss} onClick={() => setError("")}><X size={15} /></button></div>}
    </main>
    <Suspense fallback={null}><MotionPresence open={commandsOpen}><CommandPalette language={bootstrap.preferences.language} onSessionChanged={id => lifecycle.refresh(id, true, t.newTitle)} ensureSession={async () => (await openSession()).id} navigate={navigateCommand} t={t} cwd={cwd} sessionId={session && !session.historyOnly ? session.id : undefined} close={() => setCommandsOpen(false)} send={prepareCommand} onError={showError} /></MotionPresence></Suspense>
    {workflowTarget && <WorkflowControls key={workflowTarget.id + workflowTarget.command} {...workflowTarget} language={bootstrap.preferences.language} close={() => { setWorkflowTarget(undefined); textarea.current?.focus(); }} />}
    {goalTarget && <GoalControls key={goalTarget.id} sessionId={goalTarget.id} initialObjective={goalTarget.objective} initialBudget={goalTarget.budget} language={bootstrap.preferences.language} close={() => { setGoalTarget(undefined); textarea.current?.focus(); }} />}
    {recordOpen && <RecordingDock language={bootstrap.preferences.language} close={() => setRecordOpen(false)} />}
    {controlTarget && session?.id === controlTarget.id && <CommandControls
      key={`${controlTarget.id}:${controlTarget.command}`} {...controlTarget}
      language={bootstrap.preferences.language} running={busy} sessionTitle={session.title}
      close={() => { setControlTarget(value => value === controlTarget ? undefined : value); requestAnimationFrame(() => textarea.current?.focus()); }}
      send={(message, tool) => sendCommandPrompt(session.id, message, session.state.sessionId, tool)}
      remove={async () => { if (session.path) await sessionAction({ ...session, path: session.path }, 'delete', true); }}
      openFile={(path, root) => { setOpenFile({ path, root, nonce: Date.now() }); openDesktop('editor'); }}
      openBrowser={url => { setBrowserTarget({ url, scope: browserScope }); openDesktop('browser'); }} />}
    {session && <Suspense fallback={null}><MotionPresence open={contextTarget === contextKey}><ContextInspector key={`${contextKey}:${session.id}:${session.historyOnly}`} session={session} debug={debugTarget === contextKey} language={bootstrap.preferences.language} close={() => { setDebugTarget(undefined); setContextTarget(null); textarea.current?.focus(); }} /></MotionPresence></Suspense>}
  </div></div></LinkTargets>;
}
