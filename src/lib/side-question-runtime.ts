import { onDesktopEvent, request, rpc } from './bridge';
import { sendGenUIPrompt } from './genui-prompt';
import { normalizeGenUIConfiguration } from './genui-config';
import { applyEvent } from './session-state';
import type { Json, Preferences, SessionView, SideQuestionTools } from './types';
import { isTransientSideQuestionMessage, type SideQuestionThread } from './side-questions';

type Image = { type: 'image'; data: string; mimeType: string };

async function forkSideContext(main: SessionView, thread: SideQuestionThread, side: boolean) {
  const { source, records } = thread;
  const selected = source.kind === 'selection' ? source.endMessageId ?? source.messageId : undefined;
  const checkpoint = main.state.btwRecords?.find((record: Json) => record.id === records[0]?.nativeId)?.leafId;
  if (selected && isTransientSideQuestionMessage(selected)) throw Error('请在对话中重新选择原文，再继续这段旁问。 / Reselect the original passage in the conversation to continue.');
  const entryId = selected ?? checkpoint;
  const turns = records.filter(record => record.status === 'complete').map(record => ({
    question: record.quote ? `旁问材料：\n${record.quote}\n\n${record.question}` : record.question,
    answer: record.answer,
    images: record.attachments?.filter(item => item.type === 'image').map(({ type, data, mimeType }) => ({ type, data, mimeType })),
  }));
  return rpc(main.id, 'desktop_fork_context', { side, entryId, turns });
}

export async function openSideRuntime(main: SessionView, thread: SideQuestionThread, tools: SideQuestionTools) {
  const result = thread.runtimePath ? { sessionFile: thread.runtimePath } : await forkSideContext(main, thread, true);
  if (!result.sessionFile) throw Error('无法保存旁问的会话上下文。 / Could not save the side conversation context.');
  return request('session.open_side', { cwd: main.cwd, path: result.sessionFile, tools });
}

export async function runSideTurn(view: SessionView, text: string, images: Image[], preferences: Preferences, update: (view: SessionView, result?: Json) => void) {
  let current = view;
  let settle!: (value: Json) => void;
  const finished = new Promise<Json>(resolve => { settle = resolve; });
  let idle!: () => void;
  const settled = new Promise<void>(resolve => { idle = resolve; });
  const stop = await onDesktopEvent(({ sessionId, event }) => {
    if (sessionId !== view.id) return;
    current = applyEvent(current, event);
    update(current, event);
    if (event.type === 'prompt_result') settle(event);
    if (event.type === 'session_settled' || event.type === 'prompt_result' && event.sessionSettled) idle();
    if (event.type === 'desktop_status' && event.status === 'disconnected') {
      settle({ status: 'error', error: '旁问运行进程已断开。 / Side conversation disconnected.' });
      idle();
    }
  });
  const rate = setInterval(() => {
    void rpc(view.id, 'get_token_rate').then(value => update(current, { type: 'rate', ...value })).catch(() => {});
  }, 700);
  try {
    const config = normalizeGenUIConfiguration(preferences.generativeUI);
    if ((preferences.sideQuestionTools ?? 'none') === 'none') config.features.hostCalls = false;
    const prompt = (message: string) => rpc(view.id, 'prompt', { message, images });
    const result = config.enabled && config.features.sideQuestions
      ? await sendGenUIPrompt(view.path ?? view.id, text, config, prompt, [], preferences.language)
      : await prompt(text);
    if (result?.agentInvoked === false) return { current, result: { status: 'completed' } };
    const completion = await finished;
    if (completion.sessionSettled === false) await settled;
    const stats = await rpc(view.id, 'get_session_stats').catch(() => null);
    return { current, result: completion, stats };
  } finally { clearInterval(rate); stop(); }
}

export async function promoteSideRuntime(main: SessionView, thread: SideQuestionThread, tools: SideQuestionTools) {
  const runtime = thread.runtimePath ? await request('session.open_side', { cwd: main.cwd, path: thread.runtimePath, tools }) : undefined;
  try {
    const result = runtime ? await rpc(runtime.id, 'desktop_fork_context', { side: false }) : await forkSideContext(main, thread, false);
    if (!result.sessionFile) throw Error('无法保存正式会话。 / Could not create the conversation.');
    return { id: '', path: result.sessionFile as string, cwd: main.cwd };
  } finally {
    if (runtime) await request('session.close', { id: runtime.id }).catch(() => {});
  }
}
