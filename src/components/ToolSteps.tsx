import { useState, type ReactNode } from 'react';
import { Check, ChevronRight, LoaderCircle, Plug, Square } from 'lucide-react';
import ToolResult from './ToolResult';
import { isSwarmTool, toolMcpTitle, toolDetails } from '../lib/tool-display';
import { isToolMessage } from '../lib/transcript-items';
import { ToolGenerationRate } from './GenerationRate';
import type { Copy } from '../lib/i18n';
import type { Message } from '../lib/types';
import Collapse from './Collapse';
import type { SideQuestionThreadSummary } from '../lib/side-questions';

export default function ToolSteps({ messages, t, active, onReference, canReferenceCall, sideQuestionThreads, onSideQuestionThread, renderThought }: { messages: Message[]; t: Copy; active: boolean; onReference?: (message: Message, kind: 'tool-call' | 'tool-result') => void; canReferenceCall?: (message: Message) => boolean; sideQuestionThreads?: Map<string, SideQuestionThreadSummary[]>; onSideQuestionThread?: (id: string) => void; renderThought?: (message: Message) => ReactNode }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const renderTool = (message: Message) => {
    if (!isToolMessage(message)) return renderThought?.(message);
    const key = message.toolCallId ?? message.id;
    return <ToolResult key={key} message={message} t={t} active={active} onReference={onReference ? kind => onReference(message, kind) : undefined} canReferenceCall={canReferenceCall?.(message)} sideQuestionThreads={sideQuestionThreads?.get(message.id)} onSideQuestionThread={onSideQuestionThread} expanded={expanded.has(key)} onExpandedChange={next => setExpanded(previous => { const value = new Set(previous); if (next) value.add(key); else value.delete(key); return value; })} />;
  };
  if (messages.length === 1) return renderTool(messages[0]);
  const mcp = toolMcpTitle(messages[0]);
  const tools = messages.filter(isToolMessage);
  const counts = new Map<string, number>();
  for (const message of tools) {
    const name = toolMcpTitle(message) ? 'MCP' : isSwarmTool(message.toolName) ? t.agents === '代理' ? '协作' : 'Swarm' : message.toolName === 'eval' ? t.toolEval : message.toolName === 'read' ? t.toolRead : ['edit', 'ast_edit'].includes(message.toolName ?? '') ? t.toolEdit : message.toolName === 'write' ? t.toolWrite : message.toolName === 'bash' ? t.toolRun : t.toolOther;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const pending = tools.find(message => message.running || toolDetails(message).async?.state === 'running');
  const status = pending ? active ? t.running : t.stopped : t.done;
  const groupOpen = open ?? expanded.size > 0;
  return <details className={`tool-steps${mcp ? ' mcp-steps' : ''}`} open={groupOpen} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary><ChevronRight size={12} aria-hidden="true" />{mcp ? <><Plug size={14} aria-hidden="true" /><span className="tool-step-counts">{mcp}</span><span className="mcp-count">{t.agents === '代理' ? `${messages.length} 次调用` : `${messages.length} calls`}</span></> : <><span>{t.toolSteps.replace('{count}', String(tools.length))}</span><span className="tool-step-counts">{[...counts].map(([name, count]) => <span key={name}>{name} {count}</span>)}</span></>}{pending && active && <ToolGenerationRate callId={pending.toolCallId} />}<span className="tool-steps-status" role="img" aria-label={status} title={status}>{pending ? active ? <LoaderCircle className="spin" size={13} /> : <Square size={12} /> : <Check size={13} />}</span></summary>
    <Collapse open={groupOpen}><div className="tool-steps-body">{messages.map(renderTool)}</div></Collapse>
  </details>;
}
