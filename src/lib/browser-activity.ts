import { messageText } from './session-state';
import { mcpIdentity, mountedMcpCalls, toolDetails } from './tool-display';
import type { Message } from './types';

const browseServers = new Set(['omp browse', 'browse']);
const tabId = (value: unknown) => {
  const id = typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : undefined;
};

function reportedTab(tool: string, text: string) {
  if (tool === 'execute') return tabId(/^tab:\s*([1-9]\d{0,9})(?=\s|$)/m.exec(text)?.[1]);
  try { return tabId(JSON.parse(text)?.tab); } catch { return undefined; }
}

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
    const raw = call.details?.rawContent?.[0];
    const reported = raw?.type === 'text' && typeof raw.text === 'string' ? raw.text : browserCalls.length === 1 ? messageText(message) : '';
    const tab = tabId(call.details?.structuredContent?.tab) ?? reportedTab(call.name.tool, reported.slice(0, 4096)) ?? tabId(call.args?.tab);
    return { id: message.toolCallId ?? message.id, tab };
  }
}
