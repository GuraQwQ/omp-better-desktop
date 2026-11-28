import { useEffect, useState } from 'react';
import { rpc } from '../lib/bridge';
import type { SessionView } from '../lib/types';
import type { Copy } from '../lib/i18n';
import Select from './Select';

export default function ThinkingControl({ session, t, onChange, onResume, onError }: { session: SessionView; t: Copy; onChange: (level: string) => Promise<void>; onResume: () => Promise<unknown>; onError: (error: unknown) => void }) {
  const modelKey = `${session.id}:${session.state.sessionId}:${session.state.model?.provider}:${session.state.model?.id}`;
  const [available, setAvailable] = useState<{ key: string; levels: string[] }>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (session.historyOnly || !session.state.model) return;
    let disposed = false;
    void rpc<{ levels: string[] }>(session.id, 'get_available_thinking_levels').then(value => { if (!disposed) setAvailable({ key: modelKey, levels: value.levels }); }).catch(error => { if (!disposed) onError(error); });
    return () => { disposed = true; };
  }, [modelKey, session.historyOnly, !!session.state.model]);
  const change = (operation: () => Promise<unknown>) => {
    setSaving(true); void operation().catch(onError).finally(() => setSaving(false));
  };
  const selected = session.state.configuredThinkingLevel ?? session.state.thinkingLevel;
  const label = (level: string) => t.effortLevels[level as keyof typeof t.effortLevels] ?? level;
  if (session.historyOnly) return session.path ? <button type="button" className="model-button" aria-label={t.effort} disabled={saving} onClick={() => change(onResume)}>{selected ? label(selected) : t.effort}</button> : null;
  const levels = available?.key === modelKey ? available.levels : Array.isArray(session.state.model?.thinking?.efforts) ? ['off', ...session.state.model.thinking.efforts] : [];
  if (levels.length < 2) return null;
  const options = [...levels, 'auto'];
  const effective = session.state.thinkingLevel;
  return <Select label={t.effort} disabled={saving} value={options.includes(selected) ? selected : levels[0]} options={options.map((value: string) => ({ value, label: value === 'auto' && selected === 'auto' && effective ? `${label(value)} · ${label(effective)}` : label(value) }))} onChange={level => change(() => onChange(level))} />;
}
