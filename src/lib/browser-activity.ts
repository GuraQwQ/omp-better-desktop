import { messageText } from './session-state';
import { mcpIdentity, mountedMcpCalls, toolDetails } from './tool-display';
import type { Message } from './types';

const browseServers = new Set(['omp browse', 'browse']);
const tabId = (value: unknown) => {
  const id = typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : undefined;
};

export function browserActivity(messages: Message[], anchor?: string | null) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.id === anchor) break;
    if (message.role === 'user' && !message.synthetic) break;
    if (message.role !== 'toolResult' && message.role !== 'tool') continue;
    const details = toolDetails(message);
    const name = mcpIdentity(message.toolName, details);
    const calls = name ? [{ name, args: message.args, details, mode: 'execute' }] : mountedMcpCalls(message);
    const browserCalls = calls.filter(({ name, args, mode }) => mode === 'execute' && browseServers.has(name.server) && (name.tool === 'execute' || name.tool === 'tabs' && args?.action === 'new'));
    const call = browserCalls.at(-1);
    if (!call) continue;
    const reported = browserCalls.length === 1
      ? tabId(/^(?:tab:\s*|\{\s*"tab"\s*:\s*)([1-9]\d{0,9})(?=\s|[,}]|$)/m.exec(messageText(message).slice(0, 2048))?.[1])
      : undefined;
    const tab = tabId(call.details?.structuredContent?.tab) ?? reported ?? tabId(call.args?.tab);
    return { id: message.toolCallId ?? message.id, tab };
  }
}
