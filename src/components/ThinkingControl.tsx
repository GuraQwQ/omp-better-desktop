import { useState } from 'react';
import type { SessionView } from '../lib/types';
import type { Copy } from '../lib/i18n';
import Select from './Select';

export default function ThinkingControl({ session, t, onChange, onResume, onError }: { session: SessionView; t: Copy; onChange: (level: string) => Promise<void>; onResume: () => Promise<unknown>; onError: (error: unknown) => void }) {
  const [saving, setSaving] = useState(false);
  const change = (operation: () => Promise<unknown>) => {
    setSaving(true); void operation().catch(onError).finally(() => setSaving(false));
  };
  const selected = session.state.configuredThinkingLevel ?? session.state.thinkingLevel;
  const label = (level: string) => t.effortLevels[level as keyof typeof t.effortLevels] ?? level;
  if (session.historyOnly) return session.path ? <button type="button" className="model-button" aria-label={t.effort} disabled={saving} onClick={() => change(onResume)}>{selected ? label(selected) : t.effort}</button> : null;
  const levels: string[] = session.state.thinkingLevels ?? [];
  if (levels.length < 2) return null;
  const effective = session.state.thinkingLevel;
  return <Select label={t.effort} disabled={saving} value={levels.includes(selected) ? selected : levels[0]} options={levels.map(value => ({ value, label: value === 'auto' && selected === 'auto' && effective ? `${label(value)} · ${label(effective)}` : label(value) }))} onChange={level => change(() => onChange(level))} />;
}
