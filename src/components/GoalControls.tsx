import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { control } from './CommandControls';
import { onDesktopEvent, rpc } from '../lib/bridge';
import { localizeError } from '../lib/i18n';
import type { GoalOp, GoalResult } from '../generated/rpc-wire';
import type { Language } from '../lib/types';

export default function GoalControls({ sessionId, language, close, initialObjective, initialBudget }: { sessionId: string; language: Language; close: () => void; initialObjective: string; initialBudget?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<GoalResult>();
  const [objective, setObjective] = useState(initialObjective);
  const [budget, setBudget] = useState('');
  const [adjustedBudget, setAdjustedBudget] = useState<string | undefined>(initialBudget === '' ? undefined : initialBudget);
  const [budgetMode, setBudgetMode] = useState(initialBudget !== undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const zh = language === 'zh';
  const title = zh ? '目标' : 'Goal';
  const goal = result?.goal;
  const active = result?.state?.enabled;
  const canEditBudget = goal && !['complete', 'dropped'].includes(goal.status);
  const requestedBudget = adjustedBudget ?? String(goal?.tokenBudget ?? '');
  const adjustBudget = async () => {
    setBusy(true); setError('');
    try {
      const next = await control<GoalResult>(sessionId, 'budget', { budget: requestedBudget === '' || requestedBudget.toLowerCase() === 'off' ? null : Number(requestedBudget) });
      setAdjustedBudget(undefined); setBudgetMode(false); setResult(next);
    } catch (failure) { setError(localizeError(String(failure), language)); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    dialog.current?.showModal();
    let current = true;
    const load = () => void rpc<GoalResult>(sessionId, 'goal', { op: 'get' }).then(value => {
      if (current) setResult(value);
    }).catch(failure => { if (current) setError(localizeError(String(failure), language)); });
    load();
    let stop: (() => void) | undefined;
    void onDesktopEvent(frame => {
      if (frame.sessionId === sessionId && ['goal_updated', 'session_settled'].includes(frame.event.type)) load();
    }).then(unlisten => { if (current) stop = unlisten; else unlisten(); }).catch(failure => { if (current) setError(localizeError(String(failure), language)); });
    return () => { current = false; stop?.(); };
  }, [sessionId, language]);
  const apply = async (op: GoalOp) => {
    setBusy(true); setError('');
    try {
      setResult(await rpc<GoalResult>(sessionId, 'goal', { op, ...(op === 'create' ? { objective: objective.trim(), ...(budget ? { token_budget: Number(budget) } : {}) } : {}) }));
    } catch (failure) { setError(localizeError(String(failure), language)); }
    finally { setBusy(false); }
  };
  return <dialog className="command-dialog goal-controls" ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>{title}</h2><button className="icon-button" aria-label={zh ? '关闭' : 'Close'} onClick={close}><X size={16} /></button></header>
    {error && <p role="alert">{error}</p>}
    {!result && !error && <p role="status">{zh ? '正在读取目标…' : 'Loading goal…'}</p>}
    {goal && <div className="goal-current"><strong>{goal.objective}</strong><span>{zh ? ({ active: '进行中', paused: '已暂停', 'budget-limited': '预算耗尽', complete: '已完成', dropped: '已结束' })[goal.status] : goal.status}</span><small>{zh ? '已用 Token' : 'Tokens used'} {goal.tokensUsed}{goal.tokenBudget ? ` / ${goal.tokenBudget}` : ''}</small>
      <div className="settings-actions">
        {canEditBudget && !budgetMode && <button className="quiet-button" disabled={busy} onClick={() => setBudgetMode(true)}>{zh ? '调整预算' : 'Adjust budget'}</button>}
        {active && <button className="quiet-button" disabled={busy} onClick={() => void apply('pause')}>{zh ? '暂停' : 'Pause'}</button>}
        {goal.status === 'paused' && <button className="secondary-button" disabled={busy} onClick={() => void apply('resume')}>{zh ? '恢复' : 'Resume'}</button>}
        {(active || goal.status === 'paused') && <button className="quiet-button" disabled={busy} onClick={() => void apply('drop')}>{zh ? '结束目标' : 'End goal'}</button>}
      </div>
    </div>}
    {budgetMode && (canEditBudget ? <form onSubmit={event => { event.preventDefault(); void adjustBudget(); }}>
      <label className="managed-field">{zh ? 'Token 预算（留空为不限）' : 'Token budget (blank for unlimited)'}<input autoFocus inputMode="numeric" pattern="[0-9]+|[oO][fF][fF]" value={requestedBudget} onChange={event => setAdjustedBudget(event.target.value)} /></label>
      <button className="secondary-button" disabled={busy}>{zh ? '保存预算' : 'Save budget'}</button>
    </form> : result && <p className="muted">{zh ? '创建目标时可设置预算。' : 'Set a budget when creating a goal.'}</p>)}
    {result && !active && goal?.status !== 'paused' && <form onSubmit={event => { event.preventDefault(); void apply('create'); }}>
      <label className="managed-field">{zh ? '目标描述' : 'Objective'}<textarea required value={objective} onChange={event => setObjective(event.target.value)} rows={3} /></label>
      <label className="managed-field">{zh ? 'Token 预算（可选）' : 'Token budget (optional)'}<input type="number" min={1} step={1} value={budget} onChange={event => setBudget(event.target.value)} /></label>
      <button className="secondary-button" disabled={busy || !objective.trim()}>{zh ? '创建目标' : 'Create goal'}</button>
    </form>}
  </dialog>;
}
