import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, CircleHelp, Clock3, FileCode, FileDiff, FileText, LoaderCircle, Minus, Network, Plug, Square, TerminalSquare, X } from 'lucide-react';
import { messageText } from '../lib/session-state';
import { taskAgents, agentStatus, focusAgent, terminalAgent } from '../lib/agents-state';
import { toolFailed } from '../lib/transcript-items';
import { isMcpToolName, isSwarmTool, mcpIdentity, mcpTitle, mountedMcpCalls, readStreamedToolArguments, toolDetails, toolMcpTitle } from '../lib/tool-display';
import { thinkflowReceipt, thinkflowStatusText } from '../lib/thinkflow-display';
import { ToolGenerationRate } from './GenerationRate';
import FileName from './FileName';
import ZoomableImage from './ZoomableImage';
import Collapse from './Collapse';
import type { Copy } from '../lib/i18n';
import type { Json, Message } from '../lib/types';
import type { SideQuestionThreadSummary } from '../lib/side-questions';
import SideQuestionMarkers from './SideQuestionMarkers';
import ToolReferenceMenu from './ToolReferenceMenu';
import { TargetLink } from './LinkTargets';
import './tool-result.css';
import './references.css';
import '../panels/agents.css';

const record = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const MarkdownBody = lazy(() => import('./MarkdownBody'));
export const toolLabel = (name: string | undefined, t: Copy): string => {
  if (isMcpToolName(name)) return 'MCP';
  if (isSwarmTool(name)) return t.agents === '代理' ? '协作' : 'Swarm';
  switch (name) {
    case 'read': return t.toolRead;
    case 'edit':
    case 'ast_edit': return t.toolEdit;
    case 'write': return t.toolWrite;
    case 'bash': return t.toolRun;
    case 'eval': return t.toolEval;
    default: return name ?? t.tool;
  }
};

const toolArgs = (message: Message) => message.argumentsText ? { ...record(message.args), ...readStreamedToolArguments(message.argumentsText) } : record(message.args);
const toolPath = (details: Json, args: Json) => text(details.resolvedPath) || text(details.finalUrl) || text(details.url) || text(details.path) || text(args.path) || text(args.file_path);
const isEdit = (name?: string) => name === 'edit' || name === 'ast_edit';

function Output({ value, t, diff = false, numberAt, streaming = false }: { value: string; t: Copy; diff?: boolean; numberAt?: (index: number) => number | null | undefined; streaming?: boolean }) {
  const [pages, setPages] = useState(1);
  const preview = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const streamed = useRef(false);
  const [frozenStart, setFrozenStart] = useState<number>();
  const [earlier, setEarlier] = useState(false);
  const showTail = !earlier && (streaming || streamed.current);
  const allLines = showTail ? value.split('\n') : value.slice(0, pages * 12_000).split('\n');
  const tailStart = Math.max(0, allLines.length - 600);
  const start = showTail ? Math.min(frozenStart ?? tailStart, tailStart) : 0;
  const lines = showTail ? allLines.slice(start, start + 600) : allLines.slice(0, pages * 80);
  const more = showTail ? start > 0 : lines.join('\n').length < value.length;
  useLayoutEffect(() => {
    if (streaming) streamed.current = true;
    if (showTail && follow.current && preview.current) preview.current.scrollTop = preview.current.scrollHeight;
  }, [streaming, showTail, value, start]);
  return <>
    <pre ref={preview} className="tool-preview" tabIndex={0} data-streaming={showTail || undefined} onScroll={event => {
      if (!showTail) return;
      const el = event.currentTarget;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 3;
      setFrozenStart(previous => follow.current ? undefined : previous ?? start);
    }}><code>{lines.map((line, index) => <span key={start + index} className={`tool-output-line ${diff ? line.startsWith('@@') ? 'hunk' : line.startsWith('+') && !line.startsWith('+++') ? 'added' : line.startsWith('-') && !line.startsWith('---') ? 'removed' : '' : ''}`}>{numberAt && <span className="tool-line-number" aria-hidden="true">{numberAt(start + index)}</span>}{line || ' '}</span>)}</code></pre>
    {(more || pages > 1) && <div className="tool-preview-actions">{more && <button type="button" className="quiet-button" onClick={() => { if (showTail) { setEarlier(true); if (preview.current) preview.current.scrollTop = 0; } else setPages(count => count + 1); }}>{showTail ? t.agents === '代理' ? '查看开头' : 'View beginning' : t.toolShowMore}</button>}{pages > 1 && <button type="button" className="quiet-button" onClick={() => setPages(1)}>{t.toolShowLess}</button>}</div>}
    {earlier && <div className="tool-preview-actions"><button type="button" className="quiet-button" onClick={() => { follow.current = true; setFrozenStart(undefined); setPages(1); setEarlier(false); }}>{t.agents === '代理' ? '查看最新输出' : 'View latest output'}</button></div>}
  </>;
}

function RawOutput({ message, t }: { message: Message; t: Copy }) {
  const [open, setOpen] = useState(false);
  return <details className="tool-raw" onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}><summary><ChevronRight size={12} />{t.toolRawOutput}</summary><Collapse open={open}>{open && <Output value={message.toolDraft ? message.argumentsText ?? JSON.stringify(message.args ?? {}, null, 2) : JSON.stringify({ args: message.args, result: message.result ?? { content: message.content, details: message.details }, partialResult: message.partialResult }, null, 2)} t={t} />}</Collapse></details>;
}

function TaskAgents({ message, t }: { message: Message; t: Copy }) {
  const agents = taskAgents(message), zh = t.agents === '代理';
  if (!agents.length) return null;
  const completed = agents.filter(agent => agent.status === 'completed').length;
  const active = agents.filter(agent => !terminalAgent(agent.status)).length;
  return <section className="task-agents"><header><strong>{zh ? '子代理协作' : 'Subagent work'}</strong><span>{zh ? `${completed}/${agents.length} 已完成${active ? ` · ${active} 个运行中` : ''}` : `${completed}/${agents.length} completed${active ? ` · ${active} active` : ''}`}</span></header>{agents.map(agent => <button className="task-agent" key={agent.id} onClick={() => focusAgent({ id: agent.id, parentToolCallId: message.toolCallId })}><strong>{agent.description || agent.agent || agent.id}</strong><span className={`agent-status ${agent.status}`}>{agentStatus(agent.status, zh)}</span><small>{agent.progress?.currentTool ? `${agent.progress.currentTool} · ${agent.progress.currentToolArgs ?? ''}` : agent.progress?.stage ?? agent.progress?.lastIntent ?? agent.task ?? agent.assignment ?? agent.id}</small></button>)}</section>;
}

function editPreview(args: Json): string {
  const patch = Array.isArray(args.edits) ? args.edits.map(edit => text(record(edit).diff)).filter(Boolean).join('\n') : '';
  if (patch) return patch;
  if (typeof args.input === 'string') return args.input.replace(/^\*\*\* (?:Begin|End) Patch\r?\n?/gm, '');
  return [args.old_string, args.new_string].map((value, index) => typeof value === 'string' ? value.split('\n').map(line => (index ? '+' : '-') + line).join('\n') : '').filter(Boolean).join('\n');
}

function EvalBody({ args, details, output, t, generating, failed }: { args: Json; details: Json; output: string; t: Copy; generating: boolean; failed: boolean }) {
  const hasCells = Array.isArray(details.cells) && !!details.cells.length;
  const cells: Json[] = hasCells ? details.cells.map(record) : [{ code: args.code, language: args.language ?? details.language, output }];
  const notice = text(details.notice);
  const remainder = (() => {
    if (!hasCells || !failed && details.async?.state !== 'cancelled') return '';
    let value = output;
    for (const cell of cells) if (typeof cell.output === 'string') value = value.replace(cell.output, '');
    return (notice ? value.replace(notice, '') : value).trim();
  })();
  return <>{cells.map((cell, index) => {
    const code = text(cell.code), stdout = text(cell.output), language = text(cell.language);
    const events: Json[] = Array.isArray(cell.statusEvents) ? cell.statusEvents.map(record) : [];
    const exitCode = typeof cell.exitCode === 'number' && cell.exitCode !== 0 ? cell.exitCode : null;
    return <section key={index} className="tool-eval-cell">
      {language && <div className="tool-file-heading">{language === 'py' || language === 'python' ? 'Python' : language === 'js' ? 'JavaScript' : language}</div>}
      {code && <Output value={code} numberAt={line => line + 1} t={t} />}
      {events.length > 0 && <ul className="tool-eval-events">{events.map((event, index) => <li key={index}>{event.op === 'mcp_progress' ? 'MCP' : text(event.op)} {text(event.tool) || text(event.label) || text(event.path)} {text(event.message)}</li>)}</ul>}
      {stdout && <><div className="tool-file-heading">{t.output}</div><Output value={stdout} t={t} /></>}
      {exitCode !== null && <p className="tool-write-status" role="status">{t.toolExitCode} {exitCode}</p>}
      {!stdout && !code && <Output value={generating ? t.toolGenerating : t.emptyOutput} t={t} />}
    </section>;
  })}{notice && (hasCells || !output.includes(notice)) && <p className="tool-write-status">{notice}</p>}{remainder && <Output value={remainder} t={t} />}</>;
}

function McpBody({ details, output, t, generating }: { details: Json; output: string; t: Copy; generating: boolean }) {
  if (output) {
    // 上游已经合并文本和结构化返回，避免重复展示同一段 JSON。
    if (['{', '['].includes(output.trimStart()[0])) return <Output value={output} t={t} />;
    return <div className="tool-mcp-markdown"><Suspense fallback={<Output value={output} t={t} />}><MarkdownBody text={output} t={t} inlineImages={false} /></Suspense></div>;
  }
  return <Output value={details.structuredContent !== undefined ? JSON.stringify(details.structuredContent, null, 2) : generating ? t.toolGenerating : t.emptyOutput} t={t} />;
}

function ToolBody({ message, t, active }: { message: Message; t: Copy; active: boolean }) {
  const args = toolArgs(message);
  const details = toolDetails(message);
  const kind = message.toolName;
  const streaming = active && !!message.running && !message.toolDraftStopped;
  const mounted = mountedMcpCalls(message);
  const mcp = mcpIdentity(kind, details);
  const output = messageText(message);
  const path = toolPath(details, args);
  const command = text(args.command);
  const files: Json[] = Array.isArray(details.perFileResults) ? details.perFileResults.map(record) : [];
  const receipt = thinkflowReceipt(details.thinkflow);
  const failed = receipt ? receipt.status === 'error' : toolFailed(message);
  const exitCode = typeof details.exitCode === 'number' && Number.isFinite(details.exitCode) ? details.exitCode : !message.running && !failed && !details.async && !details.service && !details.timedOut && (!receipt || receipt.status === 'success') ? 0 : null;
  const display = record(details.displayContent);
  const readText = !failed && typeof display.text === 'string' ? display.text : output;
  const numbers = Array.isArray(display.lineNumbers) ? display.lineNumbers : undefined;
  const numberAt = !failed && numbers ? (index: number) => typeof numbers[index] === 'number' ? numbers[index] : null : !failed && typeof display.startLine === 'number' && display.startLine > 0 ? (index: number) => display.startLine + index : undefined;
  const diffs = files.length ? files : [{ path, diff: text(details.diff), firstChangedLine: details.firstChangedLine }];
  const hasDiff = isEdit(kind) && diffs.some(file => text(file.diff));
  const editDraft = isEdit(kind) && !hasDiff ? editPreview(args) : '';
  const submitted = kind === 'write' && typeof args.content === 'string' ? args.content : undefined;
  const images = Array.isArray(message.content) ? message.content.filter(block => block.type === 'image' && block.data && block.mimeType) : [];
  const placeholder = message.toolDraft ? message.toolDraftStopped ? t.stopped : t.toolGenerating : message.running ? active ? t.loading : t.stopped : t.emptyOutput;
  return <div className="tool-result-body" data-reference-message-id={message.id} data-reference-kind={message.toolDraft ? 'tool-call' : 'tool-result'} data-reference-call-id={message.toolDraft ? message.toolCallId : undefined}>
      {kind === 'task' && <TaskAgents message={message} t={t} />}
      {mounted.length > 0 && <ul className="tool-mcp-calls">{mounted.map((call, index) => <li key={index}><Plug size={13} aria-hidden="true" /><span>{mcpTitle(call.name)}</span>{call.mode === 'help' && <small>{t.agents === '代理' ? '工具说明' : 'Tool help'}</small>}{call.exitCode === 0 ? <Check size={12} aria-label={t.done} /> : call.exitCode !== undefined && <X size={12} aria-label={t.statusLabels.error} />}</li>)}</ul>}
      {kind === 'bash' && (command || exitCode !== null) && <div className="tool-command-row">{command && <code className="tool-command" tabIndex={0}>$ {command.length > 12_000 ? `${command.slice(0, 12_000)}…` : command}</code>}{exitCode !== null && <span className={`tool-exit ${exitCode !== 0 ? 'is-error' : ''}`}>{t.toolExitCode}: {exitCode}</span>}</div>}
      {mcp && Object.keys(args).length > 0 && <details className="tool-mcp-input" open={message.toolDraft || undefined}><summary>{t.agents === '代理' ? '调用参数' : 'Arguments'}</summary><Output value={JSON.stringify(args, null, 2)} t={t} /></details>}
      {(kind === 'read' || kind === 'write' || editDraft) && path && <div className="tool-file-heading"><code><TargetLink href={path}><FileName value={path} /></TargetLink></code>{submitted !== undefined && <span className="tool-submitted-label">{t.toolSubmittedContent}</span>}</div>}
      {hasDiff ? <>{failed && output && <Output value={output} t={t} />}{diffs.map((file, index) => <section className="tool-file-change" key={index}><div className="tool-file-heading"><code><TargetLink href={text(file.path) || path}><FileName value={text(file.path) || path} /></TargetLink></code>{typeof file.firstChangedLine === 'number' && <span>:{file.firstChangedLine}</span>}</div>{file.isError && (file.displayErrorText || file.errorText) && <Output value={text(file.displayErrorText) || text(file.errorText)} t={t} />}<Output value={text(file.diff)} t={t} diff /></section>)}</>
        : mcp ? <McpBody details={details} output={output} t={t} generating={!!message.toolDraft} />
        : kind === 'eval' ? <EvalBody args={args} details={details} output={output} t={t} generating={!!message.toolDraft} failed={failed} />
        : submitted !== undefined || editDraft ? <><Output value={submitted ?? editDraft} t={t} diff={!!editDraft} streaming={streaming} numberAt={submitted !== undefined ? index => index + 1 : undefined} />{(!message.toolDraft || message.toolDraftStopped) && <p className="tool-write-status">{output || placeholder}</p>}</>
        : <Output value={(kind === 'read' ? readText : output) || placeholder} t={t} streaming={streaming} numberAt={kind === 'read' && readText ? numberAt : undefined} />}
      {images.map((image, index) => <ZoomableImage className="message-image tool-result-image" key={index} src={`data:${image.mimeType};base64,${image.data}`} alt={path || t.output} />)}
      <RawOutput message={message} t={t} />
  </div>;
}

export default function ToolResult({ message, t, active = true, expanded, onExpandedChange, onReference, canReferenceCall = true, sideQuestionThreads, onSideQuestionThread }: { message: Message; t: Copy; active?: boolean; expanded?: boolean; onExpandedChange?: (open: boolean) => void; onReference?: (kind: 'tool-call' | 'tool-result') => void; canReferenceCall?: boolean; sideQuestionThreads?: SideQuestionThreadSummary[]; onSideQuestionThread?: (id: string) => void }) {
  const [ownOpen, setOwnOpen] = useState(message.toolName === 'task');
  const open = expanded ?? ownOpen;
  const args = toolArgs(message);
  const details = toolDetails(message);
  const kind = message.toolName;
  const path = toolPath(details, args);
  const mcp = toolMcpTitle(message);
  const mountedCount = mcp && kind === 'bash' ? mountedMcpCalls(message).length : 0;
  const firstText = typeof message.content === 'string' ? message.content : message.content?.find(block => block?.type === 'text')?.text ?? '';
  const summary = (kind === 'eval' ? text(args.title) || text(args.code).split('\n', 1)[0] : kind === 'bash' ? text(args.command) : path) || firstText.split('\n', 1)[0] || '';
  const fileSummary = !!path && ['read', 'write', 'edit', 'ast_edit'].includes(kind ?? '');
  const receipt = thinkflowReceipt(details.thinkflow);
  const failed = receipt ? receipt.status === 'error' : toolFailed(message);
  const taskRunning = kind === 'task' && (details.async?.state === 'running' || taskAgents(message).some(agent => !terminalAgent(agent.status)));
  const pending = receipt?.status === 'queued', unknown = receipt?.status === 'unknown', skipped = receipt?.status === 'skipped';
  const executing = !!message.running || taskRunning || details.async?.state === 'running';
  const running = executing && active && !failed && !message.toolDraftStopped;
  const stopped = receipt?.status === 'cancelled' || details.async?.state === 'cancelled' || !!message.toolDraftStopped || executing && !active;
  const status = receipt ? stopped && ['queued', 'running'].includes(receipt.status) ? t.stopped : thinkflowStatusText(receipt.status, t.agents === '代理') : failed ? t.statusLabels.error : running ? message.toolDraft ? t.toolGenerating : t.running : stopped ? t.stopped : t.done;
  const label = mcp ?? (receipt?.tool === 'protocol' ? t.agents === '代理' ? '协议提示' : 'Protocol notice' : toolLabel(kind, t));
  const Icon = mcp ? Plug : isSwarmTool(kind) ? Network : kind === 'eval' ? FileCode : kind === 'read' || kind === 'write' ? FileText : isEdit(kind) ? FileDiff : TerminalSquare;
  return <details data-message-id={message.id} className={`tool-result tool-structured${mcp ? ' tool-mcp' : ''}${failed ? ' is-error' : ''}`} open={open} onToggle={event => { if (event.target !== event.currentTarget) return; const next = event.currentTarget.open; setOwnOpen(next); onExpandedChange?.(next); }}>
    <summary><ChevronRight size={12} aria-hidden="true" /><Icon size={14} aria-hidden="true" /><strong className={mcp ? 'tool-summary' : undefined} title={mcp}>{label}</strong>{mountedCount > 1 && <span className="mcp-count">{t.agents === '代理' ? `${mountedCount} 次调用` : `${mountedCount} calls`}</span>}{!mcp && (fileSummary ? <TargetLink href={path}><FileName className="tool-summary" value={path} /></TargetLink> : <span className="tool-summary" title={summary.slice(0, 240)}>{summary.slice(0, 140)}</span>)}{unknown && <span>{status}</span>}{running && !pending && <ToolGenerationRate callId={message.toolCallId} />}<SideQuestionMarkers threads={sideQuestionThreads} onOpen={onSideQuestionThread} />{onReference && <ToolReferenceMenu t={t} onReference={onReference} canReferenceCall={canReferenceCall} canReferenceResult={!message.toolDraft} />}<span className="tool-result-status" role="img" aria-label={status} title={status}>{failed ? <X size={13} /> : unknown ? <CircleHelp size={13} /> : skipped ? <Minus size={13} /> : stopped ? <Square size={12} /> : pending ? <Clock3 size={13} /> : running ? <LoaderCircle className="spin" size={13} /> : <Check size={13} />}</span></summary>
    <Collapse open={open}><ToolBody message={message} t={t} active={active} /></Collapse>
  </details>;
}
