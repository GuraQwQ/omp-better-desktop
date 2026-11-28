import { useState } from 'react';
import { ChevronDown, ClipboardList, X } from 'lucide-react';
import { copy, localizeError } from '../lib/i18n';
import type { Language } from '../lib/types';
import { control } from './CommandControls';
import MarkdownBody from './MarkdownBody';

export interface PlanReview {
  enabled: boolean;
  title?: string;
  text?: string;
  path?: string;
  revision?: string;
  approved?: boolean;
}

export interface PlanCardState {
  view: 'draft' | 'review';
  plan: PlanReview;
  argument: string;
  anchor?: string;
  collapsed?: boolean;
}

export default function PlanCard({ id, card, language, running, change, close, send }: {
  id: string; card: PlanCardState; language: Language; running: boolean;
  change: (state: PlanCardState) => void; close: () => void; send: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(card.argument);
  const [feedback, setFeedback] = useState('');
  const [revising, setRevising] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { plan } = card;
  const zh = language === 'zh';
  const t = copy(language);
  const title = plan.approved ? zh ? '已批准的计划' : 'Approved plan'
    : plan.text ? zh ? '审阅计划' : 'Review plan'
    : zh ? '计划' : 'Plan';
  const apply = async (op: 'start' | 'approve' | 'revise' | 'exit') => {
    if (busy || running) return;
    setBusy(true); setError('');
    try {
      const result = await control<PlanReview & { autosaveFailed?: boolean }>(id, 'plan', { op, revision: plan.revision });
      if (op === 'exit') { close(); return; }
      if (op === 'approve') {
        change({ ...card, plan: { ...plan, enabled: false, approved: true }, collapsed: true });
        await send(zh ? '按已批准的计划开始实施。' : 'Begin implementing the approved plan.');
      } else if (op === 'revise') {
        await send(feedback.trim());
        setFeedback(''); setRevising(false);
      } else {
        if (draft.trim()) await send(draft.trim());
        else change({ view: 'draft', plan: result, argument: '' });
        setDraft('');
      }
      if (result.autosaveFailed) setError(zh ? '计划已批准，自动保存副本失败。' : 'Plan approved. Its archival copy could not be saved.');
    } catch (failure) { setError(localizeError(String(failure), language)); }
    finally { setBusy(false); }
  };

  return <section className="conversation-plan" aria-label={title}>
    <header>
      <ClipboardList size={18} aria-hidden="true" />
      <h2>{title}</h2>
      {plan.text ? <button className="icon-button plan-expand" type="button" aria-label={card.collapsed ? zh ? '展开计划' : 'Expand plan' : zh ? '收起计划' : 'Collapse plan'} aria-expanded={!card.collapsed} onClick={() => change({ ...card, collapsed: !card.collapsed })}><ChevronDown size={16} /></button>
        : <button className="icon-button" type="button" disabled={busy} aria-label={t.close} onClick={close}><X size={16} /></button>}
    </header>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {plan.text ? !card.collapsed && <>
      <div className="command-plan-body" tabIndex={0}><MarkdownBody text={plan.text} t={t} inlineImages={false} /></div>
      {!plan.approved && <>
        {revising && <label className="managed-field">{zh ? '希望怎样修改计划？' : 'What should change in the plan?'}<textarea autoFocus rows={3} value={feedback} onChange={event => setFeedback(event.target.value)} /></label>}
        <footer className="settings-actions">
          {!revising
            ? <button className="quiet-button" disabled={busy} onClick={() => setRevising(true)}>{zh ? '提出修改' : 'Request changes'}</button>
            : <><button className="quiet-button" disabled={busy} onClick={() => setRevising(false)}>{t.cancel}</button><button className="secondary-button" disabled={running || busy || !feedback.trim()} onClick={() => void apply('revise')}>{zh ? '发送修改意见' : 'Send feedback'}</button></>}
          {!revising && <button className="quiet-button" disabled={running || busy} onClick={() => void apply('exit')}>{zh ? '退出计划模式' : 'Exit plan mode'}</button>}
          {!revising && <button className="primary-button" disabled={running || busy} onClick={() => void apply('approve')}>{zh ? '批准并实施' : 'Approve and implement'}</button>}
        </footer>
      </>}
    </> : <>
      {plan.enabled && <p className="muted">{running ? zh ? '正在拟定计划…' : 'Drafting the plan…' : zh ? '计划模式已开启。' : 'Plan mode is active.'}</p>}
      {card.view === 'draft' ? <form onSubmit={event => { event.preventDefault(); void apply('start'); }}>
        <label className="managed-field">{zh ? '计划任务（可选）' : 'Planning task (optional)'}<textarea rows={3} value={draft} onChange={event => setDraft(event.target.value)} /></label>
        <footer className="settings-actions"><button className="primary-button" disabled={running || busy || plan.enabled && !draft.trim()}>{draft.trim() ? zh ? '生成计划' : 'Draft plan' : zh ? '进入计划模式' : 'Enter plan mode'}</button>
          {plan.enabled && <button type="button" className="quiet-button" disabled={running || busy} onClick={() => void apply('exit')}>{zh ? '退出计划模式' : 'Exit plan mode'}</button>}</footer>
      </form> : !running && <p className="muted">{zh ? '当前会话还没有提交的计划。' : 'No plan has been submitted in this conversation.'}</p>}
    </>}
  </section>;
}
