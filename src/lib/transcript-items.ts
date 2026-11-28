import type { Message } from './types';
import { isLegacyGenUIRepair } from './genui-prompt';
import { projectThinkflowMessages, thinkflowReceipt } from './thinkflow-display';
import { toolDetails, toolDraft, toolMcpTitle } from './tool-display';

export type TranscriptItem =
  | { kind: 'message'; id: string; message: Message }
  | { kind: 'tools'; id: string; messages: Message[] };

export const isToolMessage = (message: Message): boolean => message.role === 'toolResult' || message.role === 'tool';
export const isStoppedMessage = (message: Message): boolean => message.role === 'assistant' && ['aborted', 'error'].includes(message.stopReason);
const noticeRoles = new Set(['custom', 'hookMessage', 'developer', 'system', 'branchSummary', 'compactionSummary', 'fileMention']);
export function isSessionNotice(message: Message): boolean {
  if (message.role === 'assistant' && message.errorMessage === '__omp.silent_abort__') return true;
  if (noticeRoles.has(message.role)) return true;
  if (message.role !== 'user') return false;
  if (message.synthetic === true && !message.parentIrc) return true;
  const text = typeof message.content === 'string' ? message.content : message.content.filter(block => block?.type === 'text').map(block => block.text).join('\n');
  return text.includes('omp-genui-target:') && isLegacyGenUIRepair(text);
}

export function toolFailed(message: Message): boolean {
  const details = toolDetails(message);
  return !!message.isError || !!details.isError || details.async?.state === 'failed' || !!details.timedOut || typeof details.exitCode === 'number' && Number.isFinite(details.exitCode) && details.exitCode !== 0 ||
    Array.isArray(details?.perFileResults) && details.perFileResults.some((file: { isError?: boolean }) => file?.isError);
}

export function projectTranscript(messages: Message[], showDebugMessages = false, live = false): TranscriptItem[] {
  messages = projectThinkflowMessages(messages);
  if (!showDebugMessages) messages = messages.filter(message => !isSessionNotice(message));
  const scopes: number[] = [];
  const scopeKeys: string[] = [];
  const results = new Map<number, Map<string, Message>>();
  let scope = 0;
  let scopeKey = 'history';
  for (const message of messages) {
    if (!isSessionNotice(message) && (message.role === 'user' || isStoppedMessage(message) || message.errorMessage)) {
      scope++; scopeKey = message.id;
    }
    scopes.push(scope);
    scopeKeys.push(scopeKey);
    if (isToolMessage(message) && message.toolCallId) {
      if (!results.has(scope)) results.set(scope, new Map());
      results.get(scope)!.set(message.toolCallId, message);
    }
    if (isStoppedMessage(message) || message.errorMessage) scope++;
  }

  const items: TranscriptItem[] = [];
  const groupable = (message: Message) => {
    const details = toolDetails(message);
    const receipt = thinkflowReceipt(details?.thinkflow);
    return !receipt || receipt.status === 'success';
  };
  let previousScope = -1;
  const projected = new Set<Message>();
  const append = (message: Message, index: number) => {
    const previous = items.at(-1);
    if (isToolMessage(message)) {
      // 分小组保留虚拟列表的边界，避免一次展开创建整轮的工具节点。
      if (previous?.kind === 'tools' && previous.messages.length < 20 && previousScope === scopes[index] && toolMcpTitle(message) === toolMcpTitle(previous.messages.at(-1)!) && groupable(message) && groupable(previous.messages.at(-1)!) && !toolFailed(message) && !toolFailed(previous.messages.at(-1)!)) previous.messages.push(message);
      else items.push({ kind: 'tools', id: 'tools:' + scopeKeys[index] + ':' + (message.toolCallId ?? message.id), messages: [message] });
    } else {
      items.push({ kind: 'message', id: 'message:' + message.id, message });
    }
    previousScope = scopes[index];
  };
  messages.forEach((source, index) => {
    if (projected.has(source)) return;
    if (source.role !== 'assistant' || !Array.isArray(source.content)) { append(source, index); return; }
    const tools: Message[] = [];
    const content = source.content.filter(block => {
      if (block?.type !== 'toolCall' || !block.id) return true;
      const receipt = results.get(scopes[index])?.get(block.id);
      const tool = receipt ?? (live && !source.entryId ? toolDraft(source, block) : undefined);
      if (tool) {
        if (receipt) projected.add(receipt);
        tools.push(tool);
      }
      return !tool;
    });
    if (content.length === source.content.length) append(source, index);
    else if (content.length || source.errorMessage || isStoppedMessage(source)) append({ ...source, content }, index);
    for (const tool of tools) {
      append(tool, index);
    }
  });
  return items;
}
