import { onDesktopEvent, rpc } from './bridge';
import { extractGenUIBlocks, genUIRevision, type GenUIKind } from './genui';
import { genUIRuntimeConfigurationKey, normalizeGenUIConfiguration } from './genui-config';
import { genUIViews } from './genui-state';
import { sessionKey } from './session-identity';
import { projectTranscript } from './transcript-items';
import type { ContentBlock, Message, SessionView } from './types';

export const genUIReviewCommand = 'omp-desktop-genui-review';
export interface GenUIReviewResult { sourceRevision: string; source: string | null }

const assistantText = (content: Message['content']) => typeof content === 'string' ? [content]
  : Array.isArray(content) ? content.filter((part): part is ContentBlock & { text: string } => part?.type === 'text' && typeof part.text === 'string').map(part => part.text) : [];

export async function reviewGenUI(sessionId: string, kind: GenUIKind, source: string, index: number, errors: string[] | boolean, signal: AbortSignal, locate = false, vector = false): Promise<GenUIReviewResult> {
  const id = crypto.randomUUID();
  const language = vector ? 'genui-svg' : kind === 'html' ? 'genui-html' : 'openui';
  let turn = 0;
  if (locate) {
    const { messages } = await rpc<{ messages: Message[] }>(sessionId, 'get_messages');
    const answers = messages.filter(message => message.role === 'assistant').reverse();
    const matches = (block: { kind: GenUIKind; vector?: boolean; source: string }) => block.kind === kind && Boolean(block.vector) === vector && block.source === source;
    turn = answers.findIndex(message => assistantText(message.content).flatMap(text => extractGenUIBlocks(text)).some(matches));
    if (turn < 0) throw Error('当前模型上下文中没有可复查的界面源码。');
    index = assistantText(answers[turn].content).flatMap(text => extractGenUIBlocks(text)).findIndex(matches);
  }
  const errorList = Array.isArray(errors) ? errors.map(item => item.trim()).filter(Boolean) : [];
  const hasErrors = Array.isArray(errors) ? errorList.length > 0 : errors;
  // 控制错误摘要总长度，保证整条复查提示稳妥落在扩展 4096 字符上限内。
  const errorDetail = errorList.length ? `桌面已发现以下渲染问题：\n${errorList.slice(0, 8).map(item => `- ${item.slice(0, 240)}`).join('\n')}` : '';
  const prompt = [
    `复查倒数第 ${turn + 1} 条助手回复中，按出现顺序计数的第 ${index + 1} 个生成式界面（类型 ${language}）。从已有对话读取源码。`,
    errorDetail || (hasErrors ? '桌面已发现渲染错误。' : '请核对组件或脚本的语法、布局和交互。'),
    `若需修复，保留已有功能和字段名，只输出一个完整的 ${language} 代码围栏。若现有界面无需修改，只回复 UNCHANGED。若当前上下文没有这段源码，只回复 UNAVAILABLE。`,
  ].join('\n');
  const control = (data: object) => rpc<{ agentInvoked?: boolean }>(sessionId, 'prompt', { message: `/${genUIReviewCommand} ${JSON.stringify({ id, ...data })}` });
  const commands = await rpc<{ commands: { name: string; source: string }[] }>(sessionId, 'get_available_commands');
  if (!commands.commands.some(command => command.name === genUIReviewCommand && command.source === 'extension')) throw new Error('界面复查扩展尚未加载，请重新连接会话。');
  signal.throwIfAborted();
  let resolve!: (reply: string) => void;
  let reject!: (error: unknown) => void;
  const result = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
  void result.catch(() => {});
  const stop = await onDesktopEvent(event => {
    if (event.sessionId !== sessionId) return;
    const value = event.event;
    if (value.type === 'desktop_status' && value.status === 'disconnected') { reject(new Error('会话连接已结束，请重新打开后重试。')); return; }
    if (value.type !== 'extension_ui_request' || value.method !== 'setStatus' || value.statusKey !== 'desktop:genui-review') return;
    try {
      const payload = JSON.parse(value.statusText);
      if (payload.id !== id) return;
      if (typeof payload.reply === 'string') resolve(payload.reply);
      else reject(new Error(String(payload.error)));
    } catch { /* 无法解析的状态帧没有可匹配的请求。 */ }
  });
  let admission: ReturnType<typeof control> | undefined;
  const cancel = (reason: unknown) => {
    reject(reason);
    void admission?.then(ack => { if (ack?.agentInvoked === false) return control({ cancel: true }); }).catch(() => {});
  };
  const abort = () => cancel(signal.reason);
  const timeout = setTimeout(() => cancel(new Error('界面复查超时，请重试。')), 180_000);
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    admission = control({ prompt });
    const ack = await admission;
    if (ack?.agentInvoked !== false) throw new Error('界面复查未由扩展接收，请重新连接会话。');
    const reply = (await result).trim();
    const sourceRevision = genUIRevision(source);
    if (reply === 'UNCHANGED') return { sourceRevision, source: null };
    if (reply === 'UNAVAILABLE') throw new Error('当前模型上下文中没有可复查的界面源码。');
    const [block, extra] = extractGenUIBlocks(reply);
    if (!block?.complete || !block.source.trim() || block.kind !== kind || Boolean(block.vector) !== vector || extra) throw new Error('模型未返回完整的界面修复结果。');
    return { sourceRevision, source: block.source };
  } finally {
    clearTimeout(timeout); stop();
    signal.removeEventListener('abort', abort);
  }
}

export function reviewCompletedGenUI(session: SessionView, configuration: unknown) {
  const config = normalizeGenUIConfiguration(configuration);
  if (!config.enabled || !config.features.autoRepair && !config.features.autoReview || session.historyOnly || !session.state.desktopRunStartedAt) return;
  const anchor = session.messages.findIndex(message => message.id === session.state.desktopRunAnchor);
  const candidates = new Set(session.messages.slice(anchor + 1).filter(message => message.role === 'assistant'
    && (anchor !== -1 || Number(message.timestamp) >= session.state.desktopRunStartedAt)
    && !['aborted', 'error'].includes(message.stopReason)).map(message => message.id));
  const messages = projectTranscript(session.messages).flatMap(item => item.kind === 'message' && candidates.has(item.message.id) ? [item.message] : []);
  const key = sessionKey(session);
  const reviewed: string[] = [];
  for (const message of messages) {
    const texts = typeof message.content === 'string' ? [{ id: message.id, text: message.content }]
      : (message.content ?? []).filter(Boolean).flatMap((part, index) => part.type === 'text' && part.text ? [{ id: `${message.id}-${index}`, text: part.text }] : []);
    for (const text of texts) for (const block of extractGenUIBlocks(text.text)) {
      if (!block.complete) continue;
      if (reviewed.at(-1) !== message.id) reviewed.push(message.id);
      if (!config.features.autoReview) continue;
      const viewId = `${text.id}-genui-${block.index}`;
      const view = genUIViews.open(`${key}:${viewId}`, { ...block, configurationKey: genUIRuntimeConfigurationKey(config), persistence: config.features.persistence, state: config.features.state }, `${session.id}:${viewId}`);
      void view.loadReview().then(() => view.review(genUIRevision(block.source), true, signal => reviewGenUI(session.id, block.kind, block.source, block.index, false, signal, true, Boolean(block.vector)), 'review'));
    }
  }
  return reviewed;
}
