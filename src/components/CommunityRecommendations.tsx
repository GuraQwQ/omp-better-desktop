import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import { communityEntries, installCommunity, type CommunityFormat, type InstallStage } from '../lib/community';
import { request } from '../lib/bridge';
import { localizeError } from '../lib/i18n';
import type { Language } from '../lib/types';
import MotionPresence from './MotionPresence';
import './select.css';
import './community-recommendations.css';

const stageLabels: Record<InstallStage, [string, string]> = {
  preparing: ['正在确认安装状态…', 'Checking installation…'],
  downloading: ['正在下载…', 'Downloading…'],
  installing: ['正在安装文件…', 'Installing files…'],
  downloading_and_installing: ['正在下载并安装软件包…', 'Downloading and installing packages…'],
  registering: ['正在注册到 OMP…', 'Registering with OMP…'],
  connecting: ['正在连接 MCP 服务…', 'Connecting to the MCP server…'],
  refreshing: ['正在刷新列表…', 'Refreshing the list…'],
};

export default function CommunityRecommendations({ resource, sessionId, cwd, language, disabled, installedMarkets, onInstalled }: { resource: string; sessionId: string; cwd: string; language: Language; disabled?: boolean; installedMarkets?: string[]; onInstalled: (restartRequired: boolean) => Promise<void> }) {
  const zh = language === 'zh';
  const format: CommunityFormat = resource === 'marketplaces' ? 'marketplace' : resource === 'mcp' ? 'mcp' : resource === 'plugins' ? 'plugin' : 'skill';
  const entries = communityEntries.filter(entry => entry.formats.includes(format));
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const active = useRef(true), pending = useRef(false);
  const [position, setPosition] = useState<CSSProperties>();
  const [busy, setBusy] = useState<{ name: string; key: string; stage: InstallStage }>(), [error, setError] = useState(''), [notice, setNotice] = useState('');
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = (restore = false) => { setPosition(undefined); if (restore) trigger.current?.focus({ preventScroll: true }); };
  const show = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(380, innerWidth - 16), below = innerHeight - rect.bottom - 12, above = rect.top - 12;
    const upwards = below < 300 && above > below;
    setPosition({ width, left: Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)), maxHeight: Math.max(120, upwards ? above : below), ...(upwards ? { bottom: innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }), transformOrigin: upwards ? 'bottom right' : 'top right' });
  };
  useEffect(() => {
    if (!position) return;
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close(); };
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const resize = () => close();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('scroll', scroll, true); window.addEventListener('resize', resize); document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', resize); document.removeEventListener('keydown', escape, true); };
  }, [position]);
  const install = async (entry: typeof entries[number], selected: CommunityFormat) => {
    if (pending.current) return;
    const key = `${entry.id}:${selected}`;
    const progress = (stage: InstallStage) => { if (active.current) setBusy({ name: entry.name, key, stage }); };
    pending.current = true; progress('preparing'); setError(''); setNotice('');
    try {
      const restartRequired = await installCommunity(entry, selected, sessionId, cwd, progress);
      progress('refreshing');
      await onInstalled(restartRequired);
      if (active.current) setNotice(zh ? `${entry.name} ${selected === 'marketplace' ? '已添加' : '已安装'}。` : `${entry.name} ${selected === 'marketplace' ? 'added' : 'installed'}.`);
    } catch (value) { if (active.current) setError(localizeError(value instanceof Error ? value.message : String(value), language)); }
    finally { pending.current = false; if (active.current) setBusy(undefined); }
  };
  const feedback = (className: string) => (busy || notice || error) && <div className={`${className} ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
    {busy ? <><span>{busy.name} · {stageLabels[busy.stage][zh ? 0 : 1]}</span><progress aria-label={`${busy.name} ${zh ? '安装进度' : 'installation progress'}`} /></> : error || notice}
  </div>;
  return <div className="community-recommendations">
    <button type="button" className="quiet-button" ref={trigger} disabled={disabled && !busy} aria-haspopup="dialog" aria-expanded={!!position} aria-controls={position ? id : undefined} onClick={() => position ? close() : show()}>{busy ? <LoaderCircle size={14} className="spin" /> : null}{zh ? '社区推荐' : 'Community'}<ChevronDown size={12} /></button>
    {!position && feedback('community-feedback')}
    {createPortal(<MotionPresence open={!!position}><div id={id} ref={menu} role="dialog" aria-label={zh ? '社区推荐' : 'Community recommendations'} className="community-menu ui-menu" style={position}>
      {entries.map(entry => <section key={entry.id} className="community-entry">
        <div className="community-entry-heading"><strong>{entry.name}</strong><button type="button" className="quiet-button" aria-label={`${entry.name} ${zh ? '仓库' : 'repository'}`} title={entry.repository} onClick={() => void request('system.open_url', { url: entry.repository }).catch(value => setError(String(value)))}><ExternalLink size={13} />{zh ? '仓库' : 'Repository'}</button></div>
        <p>{entry.description[zh ? 0 : 1]}</p>{entry.pluginHint && <p>{entry.pluginHint[zh ? 0 : 1]}</p>}
        <div className="community-formats">{entry.formats.map(selected => {
          const added = selected === 'marketplace' && installedMarkets?.includes(entry.id);
          const label = selected === 'marketplace' ? (added ? (zh ? '已添加' : 'Added') : (zh ? '添加市场' : 'Add marketplace')) : `${zh ? '安装' : 'Install'} ${selected === 'skill' ? 'Skill' : selected === 'plugin' ? (zh ? '插件' : 'Plugin') : 'MCP'}`;
          return <button key={selected} type="button" className={selected === format ? 'secondary-button' : 'quiet-button'} disabled={!!busy || disabled || added} aria-label={`${label} · ${entry.name}`} onClick={() => void install(entry, selected)}>{busy?.key === `${entry.id}:${selected}` ? <LoaderCircle size={13} className="spin" /> : added ? null : <Download size={13} />}{label}</button>;
        })}</div>
      </section>)}
      {!!position && feedback('community-menu-feedback')}
    </div></MotionPresence>, document.body)}
  </div>;
}
