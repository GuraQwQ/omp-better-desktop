import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { rpc } from '../lib/bridge';
import { localizeError } from '../lib/i18n';
import { manage } from '../lib/management';
import type { Language } from '../lib/types';

export type DesktopWorkflow = 'omfg' | 'vibe' | 'loop';
export function isDesktopWorkflow(name: string): name is DesktopWorkflow {
  return name === 'omfg' || name === 'vibe' || name === 'loop';
}

interface WorkflowStatus { vibe: boolean; loop: boolean; iterations: number; message?: string }
interface RulePreview { id: string; name: string; content: string; matched: boolean }

export default function WorkflowControls({ id, command, argument, language, close }: {
  id: string; command: DesktopWorkflow; argument: string; language: Language; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const zh = language === 'zh';
  const title = (zh ? { omfg: '反馈生成规则', vibe: '多代理分工', loop: '条件循环' } : { omfg: 'Create a rule from feedback', vibe: 'Vibe', loop: 'Loop' })[command];
  const [status, setStatus] = useState<WorkflowStatus>();
  const [text, setText] = useState(argument);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<RulePreview>();
  const [feedback, setFeedback] = useState('');
  const [scope, setScope] = useState('project');
  const [confirmUnmatched, setConfirmUnmatched] = useState(false);
  const [overwrite, setOverwrite] = useState<{ overwrite: string; path: string }>();
  const [saved, setSaved] = useState('');
  const currentBusy = useRef(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (command === 'omfg') return;
    let current = true;
    const load = async () => {
      if (currentBusy.current) return;
      try {
        const next = await manage<WorkflowStatus>(id, 'workflows', 'status');
        if (current && !currentBusy.current) setStatus(next);
      } catch (failure) {
        if (current) setError(localizeError(String(failure), language));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 1000);
    return () => { current = false; window.clearInterval(timer); };
  }, [id, command, language]);
  const perform = async (action: () => Promise<void>) => {
    if (currentBusy.current) return;
    currentBusy.current = true;
    setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(localizeError(String(failure), language)); }
    finally { currentBusy.current = false; setBusy(false); }
  };
  const generate = () => perform(async () => {
    setOverwrite(undefined); setSaved(''); setConfirmUnmatched(false);
    const next = await manage<RulePreview>(id, 'workflows', 'rule_generate', { complaint: text, feedback });
    setPreview(next); setFeedback('');
  });
  const save = () => perform(async () => {
    const result = await manage<{ path: string; overwrite?: string }>(id, 'workflows', 'rule_save', {
      id: preview?.id, scope, confirmUnmatched, overwrite: overwrite?.overwrite,
    });
    if (result.overwrite) { setOverwrite({ path: result.path, overwrite: result.overwrite }); return; }
    setPreview(undefined); setOverwrite(undefined); setSaved(result.path);
  });
  const toggleVibe = () => perform(async () => {
    const enabling = !status?.vibe;
    setStatus(await manage<WorkflowStatus>(id, 'workflows', 'vibe', { enabled: enabling }));
    if (enabling && text.trim()) { await rpc(id, 'prompt', { message: text.trim() }); close(); }
  });
  return <dialog className="command-dialog goal-controls workflow-controls" ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2>{title}</h2><button type="button" className="icon-button" disabled={busy} aria-label={zh ? '关闭' : 'Close'} onClick={close}><X size={16} /></button></header>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {command === 'omfg' && <>
      <form onSubmit={event => { event.preventDefault(); void generate(); }}>
        <label className="managed-field">{zh ? '希望纠正的行为' : 'Behavior to correct'}<textarea autoFocus value={text} rows={3} required disabled={busy} onChange={event => { setText(event.target.value); setPreview(undefined); setFeedback(''); setSaved(''); }} /></label>
        {preview && <label className="managed-field">{zh ? '补充修改意见' : 'Revision feedback'}<input value={feedback} disabled={busy} onChange={event => setFeedback(event.target.value)} /></label>}
        <button type="submit" className="secondary-button" disabled={busy || !text.trim()}>{busy ? (zh ? '处理中…' : 'Working…') : preview && feedback.trim() ? (zh ? '修改规则' : 'Revise rule') : (zh ? '生成规则预览' : 'Generate rule preview')}</button>
      </form>
      {preview && <section className="workflow-rule">
        <strong>{preview.name}</strong>
        <pre>{preview.content}</pre>
        <label className="managed-field">{zh ? '保存范围' : 'Save scope'}<select value={scope} disabled={busy} onChange={event => { setScope(event.target.value); setOverwrite(undefined); }}><option value="project">{zh ? '当前项目' : 'Current project'}</option><option value="user">{zh ? '所有项目' : 'All projects'}</option></select></label>
        {!preview.matched && <label className="managed-checkbox"><input type="checkbox" checked={confirmUnmatched} onChange={event => setConfirmUnmatched(event.target.checked)} />{zh ? '历史对话未验证匹配，我已检查规则' : 'No match was verified in the transcript. I reviewed the rule.'}</label>}
        {overwrite && <p role="status">{zh ? '规则已存在' : 'Rule already exists'} · {overwrite.path}</p>}
        <button type="button" className="primary-button" disabled={busy || (!preview.matched && !confirmUnmatched)} onClick={() => void save()}>{overwrite ? (zh ? '覆盖规则' : 'Overwrite rule') : (zh ? '保存规则' : 'Save rule')}</button>
      </section>}
      {saved && <p role="status">{zh ? '规则已保存' : 'Rule saved'} · {saved}</p>}
    </>}
    {command === 'vibe' && <>
      <p role="status">{status?.vibe ? (zh ? '当前会话已启用 Vibe。关闭后会结束该会话的工作代理。' : 'Vibe is active. Turning it off stops this session’s workers.') : (zh ? '让当前会话协调 fast 和 good 两档工作代理。' : 'Let this session coordinate fast and good workers.')}</p>
      {!status?.vibe && <label className="managed-field">{zh ? '第一条消息（可选）' : 'First message (optional)'}<textarea autoFocus value={text} rows={3} disabled={busy} onChange={event => setText(event.target.value)} /></label>}
      <div className="settings-actions"><button type="button" className="primary-button" disabled={!status || busy || status.loop} onClick={() => void toggleVibe()}>{status?.vibe ? (zh ? '关闭 Vibe' : 'Turn off Vibe') : (zh ? '启用 Vibe' : 'Enable Vibe')}</button></div>
    </>}
    {command === 'loop' && <form onSubmit={event => {
      event.preventDefault();
      void perform(async () => setStatus(await manage<WorkflowStatus>(id, 'workflows', status?.loop ? 'loop_stop' : 'loop_start', { input: text })));
    }}>
      <label className="managed-field">{zh ? '循环参数和请求' : 'Loop arguments and request'}<textarea autoFocus value={text} rows={3} disabled={busy || status?.loop} onChange={event => setText(event.target.value)} /></label>
      <small>{zh ? '例：3 整理待办事项。也可以指定 10m，或用 --while / --until 指定以退出码判断的命令。' : 'Example: 3 review open tasks. Use 10m for a duration or --while / --until with a command.'}</small>
      {status && (status.loop || status.iterations > 0 || status.message) && <p role="status">{zh ? '已开始轮次' : 'Iterations started'} {status.iterations}{status.message && <> · {localizeError(status.message, language)}</>}</p>}
      <button type="submit" className="primary-button" disabled={!status || busy || (!status.loop && !text.trim())}>{status?.loop ? (zh ? '停止循环' : 'Stop loop') : (zh ? '开始循环' : 'Start loop')}</button>
    </form>}
  </dialog>;
}
