import { appendReferences, createMessageReference, createToolCallReference, type ConversationReference, type ReferenceSource, type SelectionContext } from './references';
import type { Message } from './types';
import { request, rpc } from './bridge';
import { activeMessageEntries } from './message-actions';
import { messageText } from './session-state';

export async function selectedSideQuestionSource(context: SelectionContext, messages: Message[], source: ReferenceSource) {
  const selection = context.source;
  const chosen = [...new Set(context.references.map(reference => reference.source.messageId))].map(id => messages.find(message => message.id === id));
  const readHistory = async () => source.sessionPath ? (await request('session.history', { path: source.sessionPath, limit: Math.min(256, Math.max(100, messages.length)) })).messages : [];
  const saved: Message[] = chosen.some(message => !message?.entryId) ? (source.sessionId
    ? await rpc(source.sessionId, 'get_entries').then(tree => activeMessageEntries(tree).map(entry => ({ ...entry.message, id: entry.id })), readHistory)
    : await readHistory()) : [];
  const entries = new Map<string, string>();
  for (const message of chosen) {
    if (!message) return;
    const matches = message.entryId || message.timestamp === undefined ? [] : saved.filter(entry => entry.role === message.role && entry.timestamp === message.timestamp && entry.toolCallId === message.toolCallId && entry.responseId === message.responseId && entry.stopReason === message.stopReason);
    const exact = matches.filter(entry => messageText(entry) === messageText(message));
    const entryId = message.entryId ?? (matches.length === 1 ? matches[0].id : exact.length === 1 ? exact[0].id : undefined);
    if (!entryId) return;
    entries.set(message.id, entryId);
  }
  const messageId = entries.get(selection.messageId);
  const endMessageId = selection.endMessageId && entries.get(selection.endMessageId);
  if (messageId && (!selection.endMessageId || endMessageId)) return { source: { ...selection, messageId, endMessageId }, entries };
}

export function readReferenceSelection(range: Range, root: HTMLElement, messages: Message[], source: ReferenceSource, turns?: Map<string, number>): SelectionContext | undefined {
  const refs: ConversationReference[] = [];
  const offsets: { messageId: string; start: number; end: number }[] = [];
  const byId = new Map(messages.map(message => [message.id, message]));
  for (const element of root.querySelectorAll<HTMLElement>('[data-reference-kind]')) {
    if (element.closest('[inert], [aria-hidden="true"]') || !range.intersectsNode(element)) continue;
    const container = element.closest<HTMLElement>('[data-reference-message-id]');
    const message = byId.get(container?.dataset.referenceMessageId ?? '');
    if (!container || !message) continue;
    const part = document.createRange(); part.selectNodeContents(element);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
    const content = part.toString(); if (!content.trim()) continue;
    const before = document.createRange(); before.selectNodeContents(container); before.setEnd(part.startContainer, part.startOffset);
    const after = document.createRange(); after.selectNodeContents(container); after.setEnd(part.endContainer, part.endOffset);
    offsets.push({ messageId: message.id, start: before.toString().length, end: after.toString().length });
    if (element.dataset.referenceKind === 'tool-call') {
      const block = Array.isArray(message.content) ? message.content.find(block => block.type === 'toolCall' && block.id === element.dataset.referenceCallId) : undefined;
      refs.push(createToolCallReference(source, message, block, turns?.get(message.id), content));
    } else refs.push(createMessageReference(source, message, content, turns?.get(message.id)));
  }
  if (!offsets.length) return;
  const first = offsets[0]; const last = offsets.at(-1)!;
  return { references: appendReferences([], refs), source: { kind: 'selection', messageId: first.messageId, start: first.start, end: last.end, ...(first.messageId !== last.messageId ? { endMessageId: last.messageId } : {}) } };
}
