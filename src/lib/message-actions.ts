import type { Json, Message } from './types';
import { isSessionNotice } from './transcript-items';
import { onDesktopEvent } from './bridge';

export function editableEntry(tree: { entries: Json[]; leafId: string | null }, entryId: string) {
  const entry = activeMessageEntries(tree).find(entry => entry.id === entryId);
  return entry?.message?.role === 'user' && !entry.message.synthetic ? entry : undefined;
}

export function activeMessageEntries(tree: { entries: Json[]; leafId: string | null }) {
  const entries = new Map(tree.entries.map(entry => [entry.id, entry]));
  const seen = new Set<string>();
  const path: Json[] = [];
  let current = tree.leafId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const entry = entries.get(current);
    if (!entry) break;
    if (entry.type === 'message') path.push(entry);
    current = entry.parentId;
  }
  return path.reverse();
}

export async function confirmEditedPrompt(sessionId: string, id: string, submit: () => Promise<Json>, stored: () => Promise<boolean>, messageNotSent: string) {
  let finish!: (outcome: Json) => void;
  const outcome = new Promise<Json>(resolve => { finish = resolve; });
  let sawEditedMessage = false;
  const stop = await onDesktopEvent(({ sessionId: source, event }) => {
    if (source !== sessionId) return;
    if (event.type === 'message_end' && event.message?.desktopEditId === id) {
      sawEditedMessage = true;
      void stored().then(exists => { if (exists) finish({ stored: true }); }).catch(() => {});
    }
    if (event.type === 'prompt_result' && event.id === id || event.type === 'session_settled' && sawEditedMessage || event.type === 'desktop_status' && ['disconnected', 'released'].includes(event.status)) finish(event);
  });
  try {
    const ack = await submit();
    const result = ack?.agentInvoked === false ? ack : await outcome;
    if (!result.stored && !await stored()) throw Error(result.error?.message ?? messageNotSent);
    return ack;
  } finally { stop(); }
}

export function messageImages(message: Message) {
  return typeof message.content === 'string' ? [] : message.content.filter(block => block.type === 'image' && block.data && block.mimeType).map((block, index) => ({
    type: 'image' as const, data: block.data!, mimeType: block.mimeType!, name: `image-${index + 1}`,
  }));
}

export function retryableMessage(message?: Message) {
  return message?.role === 'assistant' && (message.stopReason === 'error' || message.stopReason === 'aborted');
}

export function retryMessageIndex(messages: Message[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'toolResult' && message.details?.__synthetic === true || isSessionNotice(message)) continue;
    return retryableMessage(message) ? index : -1;
  }
  return -1;
}
