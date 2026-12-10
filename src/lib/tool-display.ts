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
export const isSwarmTool = (name?: string) => !!name?.startsWith('swarm_');

export function mcpIdentity(name: string | undefined, details: Json = {}) {
  if (typeof details.serverName === 'string' && typeof details.mcpToolName === 'string') return { server: details.serverName, tool: details.mcpToolName };
  if (!isMcpToolName(name)) return;
  const id = name!.slice(5);
  const split = id.includes('__') ? id.indexOf('__') : id.startsWith('omp_browse_') ? 'omp_browse'.length : id.indexOf('_');
  if (split < 1) return { server: id, tool: '' };
  const server = id.slice(0, split);
  return { server: server === 'omp_browse' ? 'omp browse' : server, tool: id.slice(split).replace(/^_+/, '') };
}

export function mountedMcpCalls(message: Message): { name: { server: string; tool: string }; mode: string; args?: Json; details?: Json; exitCode?: number }[] {
  const commands = toolDetails(message).toolCommands;
  if (message.toolName !== 'bash' || !Array.isArray(commands)) return [];
  return commands.flatMap(command => {
    const name = mcpIdentity(command?.tool, command?.inner ?? {});
    return name ? [{ name, mode: command.mode, args: command.args, details: command.inner, exitCode: command.exitCode }] : [];
  });
}

export function mcpTitle(name: { server: string; tool: string }) {
  return [name.server, name.tool.replace(/_/g, ' ')].filter(Boolean).join(' ');
}

export function toolMcpTitle(message: Message) {
  const direct = mcpIdentity(message.toolName, toolDetails(message));
  if (direct) return mcpTitle(direct);
  const mounted = mountedMcpCalls(message);
  if (mounted.length === 1) return mcpTitle(mounted[0].name);
  if (mounted.length && mounted.every(call => call.name.server === mounted[0].name.server)) return mounted[0].name.server;
  return mounted.length ? 'MCP' : undefined;
}

export function toolDraft(message: Message, block: ContentBlock): Message | undefined {
  if (!block.id || !block.name || !(isMcpToolName(block.name) || isSwarmTool(block.name) || ['read', 'write', 'edit', 'ast_edit', 'eval'].includes(block.name))) return;
  return {
    id: message.id,
    role: 'toolResult', toolCallId: block.id, toolName: block.name, content: '',
    args: block.arguments, argumentsText: block.argumentsText,
    toolDraft: true, running: true, toolDraftStopped: !!message.errorMessage || ['error', 'aborted'].includes(message.stopReason),
  };
}
