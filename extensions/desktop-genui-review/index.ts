import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent';

const command = 'omp-desktop-genui-review';
const status = 'desktop:genui-review';

export default function (api: ExtensionAPI) {
  const running = new Map<string, AbortController>();
  const handle = (input: string, context: ExtensionContext) => {
    const { id, prompt, cancel } = JSON.parse(input);
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) return;
    if (cancel === true) { running.get(id)?.abort(); return; }
    if (running.has(id) || typeof prompt !== 'string' || !prompt || prompt.length > 4096) return;
    const respond = (value: { reply: string } | { error: string }) =>
      context.ui.setStatus(status, JSON.stringify({ id, ...value }));
    if (!context.runEphemeralTurn) { respond({ error: '当前运行时不支持界面复查。' }); return; }
    const controller = new AbortController();
    running.set(id, controller);
    void context.runEphemeralTurn({ promptText: prompt, signal: controller.signal, purpose: 'genui-review', minimizeEffort: true, dedupeReply: false, replyMaxBytes: Infinity })
      .then(result => respond({ reply: result.replyText }))
      .catch(error => respond({ error: String(error) }))
      .finally(() => running.delete(id));
  };
  api.registerCommand(command, { description: 'Desktop interface review control', handler: async (args, context) => handle(args, context) });
  api.on('input', (event, context) => {
    const prefix = `/${command} `;
    if (event.source !== 'rpc' || !event.text.startsWith(prefix)) return;
    handle(event.text.slice(prefix.length), context);
    return { handled: true };
  });
  const cancelAll = () => { running.forEach(controller => controller.abort()); };
  api.on('session_shutdown', cancelAll);
  api.on('session_switch', cancelAll);
}
