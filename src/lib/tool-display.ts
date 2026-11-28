import type { ContentBlock, Json, Message } from './types';

const streamedFields = new Set(['path', 'file_path', 'content', 'input', 'old_string', 'new_string', 'diff', 'code', 'title', 'language']);
const argumentString = /"((?:[^"\\]|\\.)*)("|\\?$)/gs;
const completeEscapePrefix = /(?:[^\\]|\\(?:["\\/bfnrt]|u[\da-f]{4}))*/iy;

export function readStreamedToolArguments(source: string): Json {
  const values: Json = {};
  let previous: RegExpMatchArray | undefined;
  for (const token of source.matchAll(argumentString)) {
    const end = previous && previous.index! + previous[0].length;
    const field = previous?.[1] ?? '';
    if (end !== undefined && streamedFields.has(field) && /^\s*:\s*$/.test(source.slice(end, token.index))) {
      // 未完整到达的转义序列等到下一片再显示，保留已经解码的正文。
      completeEscapePrefix.lastIndex = 0;
      try {
        const value = JSON.parse('"' + completeEscapePrefix.exec(token[1])![0] + '"');
        if (field === 'diff') (values.edits ??= []).push({ diff: value });
        else values[field] = value;
      } catch { /* 无效的中间片段等待内核返回最终参数。 */ }
    }
    previous = token;
  }
  return values;
}

export function toolDetails(message: Message): Json {
  return message.details ?? message.result?.details ?? message.partialResult?.details ?? {};
}

export const isMcpToolName = (name?: string) => !!name?.startsWith('mcp__');

export function toolDraft(message: Message, block: ContentBlock): Message | undefined {
  if (!block.id || !block.name || !(isMcpToolName(block.name) || ['write', 'edit', 'ast_edit', 'eval'].includes(block.name))) return;
  return {
    id: message.id,
    role: 'toolResult', toolCallId: block.id, toolName: block.name, content: '',
    args: block.arguments, argumentsText: block.argumentsText,
    toolDraft: true, running: true, toolDraftStopped: !!message.errorMessage || ['error', 'aborted'].includes(message.stopReason),
  };
}
