import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { request, rpc } from '../lib/bridge';
import { copy, localizeError } from '../lib/i18n';
import type { Json, Language } from '../lib/types';
import MarkdownBody from './MarkdownBody';
import { LiveVoice, ScreenRecording } from './MediaCommand';
import './command-controls.css';

export const commandControls = ['delete', 'copy', 'open', 'local', 'jobs', 'usage', 'force', 'live'] as const;
export type CommandControl = typeof commandControls[number] | 'mental_models';
export const control = <T = Json>(id: string, action: string, args: Json = {}) =>
  rpc<T>(id, 'desktop_manage', { resource: 'command_controls', action, args });

interface Job { id: string; label: string; status: string; type: string; agentId?: string; command?: string; intent?: string; caption?: string; output?: string; cancelable: boolean }
interface Jobs { running: Job[]; recent: Job[]; tangents: { id: string; work: string }[] }
interface MentalModel { id: string; name: string; content?: string }

function ControlDialog({ title, close, children, docked = false }: { title: string; close: () => void; children: ReactNode; docked?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (docked) dialog.current?.show(); else dialog.current?.showModal(); }, [docked]);
  return <dialog className={`command-dialog goal-controls desktop-command-control${docked ? ' command-record-dock' : ''}`} ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => { if (docked && event.key === 'Escape') close(); }}>
    <header><h2>{title}</h2><button type="button" className="icon-button" aria-label={document.documentElement.lang.startsWith('zh') ? '关闭' : 'Close'} onClick={close}><X size={16} /></button></header>
    {children}
  </dialog>;
}

export function RecordingDock({ language, close }: { language: Language; close: () => void }) {
  const [recording, setRecording] = useState(false);
  return <ControlDialog title={language === 'zh' ? '录制屏幕' : 'Screen recording'} docked close={() => { if (!recording) close(); }}>
    <ScreenRecording language={language} onRecordingChange={setRecording} />
  </ControlDialog>;
}

export function JobList({ id, language, full, tangent = false, target }: { id: string; language: Language; full?: boolean; tangent?: boolean; target?: string }) {
  const zh = language === 'zh';
  const [data, setData] = useState<Jobs>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [confirm, setConfirm] = useState(target ?? '');
  useEffect(() => {
    let active = true;
    let timer: number;
    const load = async () => {
      try {
        const value = await control<Jobs>(id, 'jobs', { full });
        if (active) { setData(value); setError(''); }
      } catch (failure) { if (active) setError(localizeError(String(failure), language)); }
      if (active) timer = window.setTimeout(load, 1500);
    };
    void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [id, full, language]);
  const cancel = async () => {
    setPending(confirm);
    try {
      const result = await control<{ count: number }>(id, 'job_cancel', { id: confirm });
      setConfirm('');
      if (!result.count) setError(zh ? '任务已结束。' : 'The job has already ended.');
    } catch (failure) { setError(localizeError(String(failure), language)); }
    finally { setPending(''); }
  };
  const tangents = new Map(data?.tangents.map(item => [item.id, item.work]));
  const running = data?.running.some(job => job.cancelable);
  const jobs = [...(data?.running ?? []), ...(data?.recent ?? [])].filter(job => !tangent || tangents.has(job.id));
  const statuses: Record<string, string> = { running: '运行中', pending: '等待中', completed: '已完成', failed: '失败', cancelled: '已取消', delivered: '已交付' };
  return <div className="command-job-list">
    {error && <p role="alert" className="settings-error">{error}</p>}
    {!data && !error && <p role="status">{zh ? '正在读取任务…' : 'Loading jobs…'}</p>}
    {data && jobs.length === 0 && <p className="muted">{zh ? '暂无后台任务。' : 'No background jobs.'}</p>}
    {!tangent && running && <button className="quiet-button" onClick={() => setConfirm('all')}>{zh ? '取消当前代理的后台任务…' : 'Cancel this agent’s jobs…'}</button>}
    {confirm && <section className="managed-item" role="group" aria-label={zh ? '确认取消' : 'Confirm cancellation'}>
      <strong>{confirm === 'all' ? zh ? '取消当前代理的全部后台任务？' : 'Cancel all background jobs owned by this agent?' : zh ? `取消任务 ${confirm}？` : `Cancel job ${confirm}?`}</strong>
      <div className="settings-actions"><button className="quiet-button" disabled={!!pending} onClick={() => setConfirm('')}>{zh ? '返回' : 'Back'}</button><button className="secondary-button" disabled={!!pending} onClick={() => void cancel()}>{zh ? '确认取消' : 'Cancel job'}</button></div>
    </section>}
    {jobs.map(job => <section key={job.id} className="managed-item">
      <strong>{tangents.get(job.id) ?? (job.intent || job.label)}</strong>
      <small>{job.id} · {zh ? statuses[job.status] ?? job.status : job.status}{job.agentId && job.agentId !== job.id ? ` · ${job.agentId}` : ''}</small>
      {job.output && <MarkdownBody text={job.output} t={copy(language)} inlineImages={false} />}
      {full && <pre className="context-prompt">{[job.caption, job.command].filter(Boolean).join('\n')}</pre>}
      {job.cancelable && <button className="quiet-button" onClick={() => setConfirm(job.id)}>{zh ? '取消任务…' : 'Cancel job…'}</button>}
    </section>)}
  </div>;
}

export function TangentPanel({ id, argument, language }: { id: string; argument: string; language: Language }) {
  const [work, setWork] = useState(argument);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const zh = language === 'zh';
  return <div className="command-tangent">
    <JobList id={id} language={language} tangent />
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { await control(id, 'tan', { work }); setWork(''); }
      catch (failure) { setError(localizeError(String(failure), language)); }
      finally { setBusy(false); }
    }}>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <label className="managed-field">{zh ? '旁支任务' : 'Tangential task'}<textarea rows={3} value={work} onChange={event => setWork(event.target.value)} /></label>
      <button className="secondary-button" disabled={busy || !work.trim()}>{zh ? '启动后台任务' : 'Start background task'}</button>
    </form>
  </div>;
}

export function PauseControls({ id, language, close }: { id: string; language: Language; close: () => void }) {
  const zh = language === 'zh';
  const [paused, setPaused] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void control(id, 'pause').then(value => { if (active) setPaused(value.paused); }).catch(failure => { if (active) setError(localizeError(String(failure), language)); });
    return () => { active = false; };
  }, [id, language]);
  return <section className="managed-item command-pause">
    <strong>{paused ? zh ? '代理已暂停' : 'Agents paused' : zh ? '暂停此会话的代理？' : 'Pause this conversation’s agents?'}</strong>
    <small>{zh ? '暂停应用于主代理、子代理和督导。' : 'Applies to the main agent, subagents, and advisors.'}</small>
    {error && <p role="alert" className="settings-error">{error}</p>}
    <div className="settings-actions">
      {!paused && <button className="quiet-button" onClick={close}>{zh ? '取消' : 'Cancel'}</button>}
      <button className="secondary-button" disabled={busy || paused === undefined} onClick={async () => {
        setBusy(true); setError('');
        try { const value = await control(id, 'pause', { op: paused ? 'resume' : 'pause' }); setPaused(value.paused); if (!value.paused) close(); }
        catch (failure) { setError(localizeError(String(failure), language)); }
        finally { setBusy(false); }
      }}>{paused ? zh ? '恢复代理' : 'Resume agents' : zh ? '确认暂停' : 'Pause agents'}</button>
    </div>
  </section>;
}

const titles: Record<CommandControl, [string, string]> = {
  delete: ['删除会话', 'Delete conversation'],
  jobs: ['后台任务', 'Background jobs'], usage: ['提供商用量', 'Provider usage'], force: ['指定下轮工具', 'Choose tool for next turn'],
  copy: ['复制会话内容', 'Copy conversation content'], open: ['打开会话链接', 'Open conversation link'], local: ['会话文件', 'Session files'],
  live: ['实时语音', 'Live voice'], mental_models: ['心智模型', 'Mental models'],
};

export default function CommandControls({ id, command, argument, language, running, sessionTitle, close, send, remove, openFile, openBrowser }: {
  id: string; command: CommandControl; argument: string; language: Language; running: boolean; sessionTitle: string;
  close: () => void; send: (text: string, tool?: string) => Promise<void>; remove: () => Promise<void>; openFile: (path: string, root: string) => void; openBrowser: (url: string) => void;
}) {
  const zh = language === 'zh';
  const t = copy(language);
  const [data, setData] = useState<Json>();
  const [text, setText] = useState(command === 'force' ? argument.replace(/^\S+\s*/, '') : command === 'usage' ? argument.replace(/^reset(?:\s+|$)/, '') : '');
  const [choice, setChoice] = useState(command === 'force' ? argument.split(/\s/)[0] : command === 'mental_models' ? argument.split(/\s+/).slice(1).join(' ') : '');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [view, setView] = useState<Json>();
  const [verb, ...rest] = argument.split(/\s+/);
  const target = rest.join(' ');
  const usageReset = command === 'usage' && verb === 'reset';
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setStatus('');
    try { await action(); }
    catch (failure) { setError(localizeError(String(failure), language)); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let current = true;
    const read = () => {
      if (command === 'usage') return control(id, 'usage', usageReset ? { reset: '' } : {});
      if (command === 'force') return control(id, 'tools');
      if (command === 'local') return control(id, 'local', { path: argument });
      if (command === 'copy' || command === 'open') return control(id, 'copy', { op: command === 'open' ? 'link' : ({ url: 'link', command: 'cmd' } as Record<string, string>)[verb] ?? verb });
      if (command === 'mental_models') return control(id, 'mental_models', { op: 'list' });
    };
    const pending = read();
    if (pending) {
      setLoading(true);
      void pending.then(value => {
        if (current) {
          setData(value);
          if (command === 'mental_models' && target) setChoice(target);
        }
      }).catch(failure => { if (current) setError(localizeError(String(failure), language)); }).finally(() => { if (current) setLoading(false); });
    }
    return () => { current = false; };
  }, [id, command, argument, language]);
  const mental = (op: string, selected = choice) => run(async () => {
    const value = await control(id, 'mental_models', { op, id: selected });
    if (op === 'show' || op === 'history') setView(value);
    else {
      setConfirm(false); setView(undefined);
      setData(await control(id, 'mental_models', { op: 'list' }));
      setStatus(value.failed?.length ? (zh ? '部分刷新失败' : 'Some refreshes failed') + ` · ${value.failed.join(', ')}` : zh ? '操作完成' : 'Done');
    }
  });
  const clip = (value: string) => run(async () => { await navigator.clipboard.writeText(value); setStatus(zh ? '已复制到剪贴板。' : 'Copied to clipboard.'); });
  const title = titles[command][zh ? 0 : 1];
  return <ControlDialog title={title} close={() => { if (!busy) close(); }}>
    {loading && <p role="status">{t.loading}</p>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
    {command === 'delete' && <>
      <p>{zh ? '将此会话移入回收站？' : 'Move this conversation to the Recycle Bin?'}</p><strong>{sessionTitle}</strong>
      {running && <p className="muted">{zh ? '正在运行的任务将停止。' : 'Running work will stop.'}</p>}
      <div className="settings-actions"><button autoFocus className="quiet-button" disabled={busy} onClick={close}>{t.cancel}</button><button className="secondary-button command-destructive" disabled={busy} onClick={() => void run(async () => { await remove(); close(); })}>{zh ? '移入回收站' : 'Move to Recycle Bin'}</button></div>
    </>}
    {command === 'jobs' && <JobList id={id} language={language} full={verb === 'full'} target={verb === 'kill' ? target : undefined} />}
    {command === 'usage' && data && <>
      <div className="command-result"><MarkdownBody text={data.text} t={t} /></div>
      {!usageReset && <button className="quiet-button" disabled={busy} onClick={() => void run(async () => setView(await control(id, 'usage', { reset: '' })))}>{zh ? '查看可用重置额度' : 'View available resets'}</button>}
      {view?.text && <div className="command-result"><MarkdownBody text={view.text} t={t} /></div>}
      {(usageReset || view) && <form onSubmit={event => {
        event.preventDefault();
        void run(async () => { setView(await control(id, 'usage', { reset: text.trim() })); setText(''); });
      }}><label className="managed-field">{zh ? '消耗一次重置额度的账户' : 'Account to spend one reset for'}<input value={text} onChange={event => setText(event.target.value)} placeholder="provider/active" /></label><button className="secondary-button" disabled={busy || !text.trim()}>{zh ? '消耗额度并重置' : 'Spend credit and reset'}</button></form>}
    </>}
    {command === 'force' && data && <form onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        if (text.trim()) { await send(text.trim(), choice); close(); }
        else { await control(id, 'force', { tool: choice }); setStatus(zh ? `下轮将调用 ${choice}。` : `The next turn will use ${choice}.`); }
      });
    }}>
      <label className="managed-field">{zh ? '工具' : 'Tool'}<select required value={choice} onChange={event => setChoice(event.target.value)}><option value="">{zh ? '选择工具' : 'Select a tool'}</option>{(data.tools as string[]).map(tool => <option key={tool}>{tool}</option>)}</select></label>
      <label className="managed-field">{zh ? '消息（可选）' : 'Message (optional)'}<textarea rows={3} value={text} onChange={event => setText(event.target.value)} /></label>
      <button className="secondary-button" disabled={!choice || busy || running}>{text.trim() ? t.send : zh ? '用于下一条消息' : 'Use on next message'}</button>
    </form>}
    {command === 'copy' && data && <>
      <div className="settings-actions">{(['code', 'cmd', 'link', 'local'] as const).map((op, index) => <button key={op} className="quiet-button" disabled={busy} onClick={() => void run(async () => {
        const result = await control(id, 'copy', { op });
        setData(value => ({ ...value, text: result.text, empty: result.text === undefined }));
      })}>{(zh ? ['最近代码块', '最近命令', '最近链接', '会话目录'] : ['Latest code block', 'Latest command', 'Latest link', 'Session folder'])[index]}</button>)}</div>
      {data.empty && <p className="muted">{zh ? '未找到对应内容。' : 'No matching content.'}</p>}
      {data.text !== undefined && <><pre className="context-prompt">{data.text}</pre><button className="secondary-button" disabled={busy} onClick={() => void clip(data.text)}>{zh ? '复制' : 'Copy'}</button></>}
      <div className="command-result">{(data.messages as string[] | undefined)?.map((message, index) => <details className="managed-item" key={index}><summary>{message.trim().split('\n')[0].slice(0, 120)}</summary><MarkdownBody text={message} t={t} inlineImages={false} /><button className="quiet-button" disabled={busy} onClick={() => void clip(message)}>{zh ? '复制消息' : 'Copy message'}</button></details>)}</div>
    </>}
    {command === 'open' && data && (data.text ? <>
      <p className="command-path">{data.text}</p>
      <div className="settings-actions"><button className="secondary-button" onClick={() => { openBrowser(data.text); close(); }}>{zh ? '在内置浏览器中打开' : 'Open in built-in browser'}</button><button className="quiet-button" disabled={busy} onClick={() => void run(async () => { await request('system.open_url', { url: data.text }); close(); })}>{zh ? '在系统浏览器中打开' : 'Open in system browser'}</button></div>
    </> : <p className="muted">{zh ? '会话中没有可打开的链接。' : 'No link to open in this conversation.'}</p>)}
    {command === 'local' && data && <>
      <div className="command-file-list">{(data.file ? [data.file] : data.files ?? []).map((file: { name?: string; url: string }) => <button key={file.url} className="quiet-button" disabled={busy} onClick={() => void run(async () => {
        const result = data.file ? data : await control(id, 'local', { name: file.name });
        openFile(result.file.path, result.file.root); close();
      })}>{file.name ?? file.url}</button>)}</div>
      {!data.file && !data.files?.length && <p className="muted">{zh ? '暂无会话文件。' : 'No session files.'}</p>}
    </>}
    {command === 'mental_models' && data && (data.unavailable ? <p>{data.unavailable === 'backend' ? zh ? '此会话未使用 Hindsight 后端。' : 'Hindsight is inactive for this conversation.' : zh ? '请在记忆设置中启用心智模型。' : 'Enable mental models in memory settings.'}</p> : <>
      <p className="muted command-path">{data.bankId}</p>
      <label className="managed-field">{title}<select value={choice} onChange={event => { setChoice(event.target.value); setView(undefined); setConfirm(false); }}><option value="">{zh ? '选择心智模型' : 'Select a mental model'}</option>{(data.items as MentalModel[]).map(model => <option key={model.id} value={model.id}>{model.name} · {model.id}</option>)}</select></label>
      <div className="settings-actions">
        <button className="quiet-button" disabled={busy || !choice} onClick={() => void mental('show')}>{zh ? '查看内容' : 'View content'}</button>
        <button className="quiet-button" disabled={busy || !choice} onClick={() => void mental('history')}>{zh ? '查看历史' : 'View history'}</button>
        <button className="quiet-button" disabled={busy} onClick={() => void mental('refresh')}>{choice ? zh ? '刷新所选' : 'Refresh selected' : zh ? '刷新自动更新项' : 'Refresh auto-update models'}</button>
        <button className="quiet-button" disabled={busy} onClick={() => void mental('seed')}>{zh ? '创建缺失的内置模型' : 'Create missing built-ins'}</button>
        <button className="quiet-button" disabled={busy} onClick={() => void mental('reload')}>{zh ? '重载记忆注入' : 'Reload memory injection'}</button>
        <button className="quiet-button command-destructive" disabled={busy || !choice} onClick={() => setConfirm(true)}>{zh ? '删除…' : 'Delete…'}</button>
      </div>
      {confirm && <div className="settings-actions"><span>{zh ? `删除 ${choice}？` : `Delete ${choice}?`}</span><button className="quiet-button" onClick={() => setConfirm(false)}>{t.cancel}</button><button className="secondary-button command-destructive" disabled={busy} onClick={() => void mental('delete')}>{zh ? '确认删除' : 'Confirm deletion'}</button></div>}
      {view?.model && <section className="command-result"><h3>{view.model.name}</h3><MarkdownBody text={view.model.content ?? ''} t={t} /></section>}
      {view?.history && <section className="command-result">{view.history.length ? view.history.map((item: Json, index: number) => <details className="managed-item" key={index}><summary>{item.changed_at ?? item.timestamp ?? `#${index + 1}`}</summary><MarkdownBody text={item.previous_content ?? ''} t={t} /></details>) : <p>{zh ? '暂无历史。' : 'No history yet.'}</p>}</section>}
    </>)}
    {command === 'live' && <LiveVoice id={id} language={language} />}
  </ControlDialog>;
}
