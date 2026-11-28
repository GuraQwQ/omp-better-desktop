import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Box, ChevronRight, X } from 'lucide-react';
import { attachmentItems, menuIncludes, menuPriority, type MenuOverride } from '../lib/input-menu';
import { matchingSlashCommands } from '../lib/slash-completions';
import type { CatalogEntry, Language } from '../lib/types';
import InputMenuIcon from './InputMenuIcon';
import './composer-menus.css';

export function PlusMenu({ commands, overrides = {}, language, attachments, choose, configure, openSettings }: {
  commands: CatalogEntry[]; overrides?: Record<string, MenuOverride>; language: Language;
  attachments: { label: string; disabled?: boolean; pick: () => void }[];
  choose: (command: string) => void; configure: () => void; openSettings: (tab: string, query: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const restoreFocus = useRef(false);
  const featureEntry = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (featuresOpen) back.current?.focus();
    else if (restoreFocus.current) { restoreFocus.current = false; featureEntry.current?.focus(); }
  }, [featuresOpen]);
  const zh = language === 'zh';
  const commandItems = matchingSlashCommands(
    commands, query.trim().replace(/^\//, ''), language, overrides, 'plus',
  );

  const items = [
    ...attachmentItems.flatMap((item, index) => {
      if (!menuIncludes('plus', item.id, overrides[item.id]) || query.trim()) return [];
      const attachment = attachments[index];
      const override = overrides[item.id];
      return [{ id: item.id, label: override?.[language] || attachment.label, icon: override?.icon || item.icon, svg: override?.svg, pick: attachment.pick, disabled: attachment.disabled, alias: '', description: '' }];
    }),
    ...commandItems.map(item => ({
      id: item.id, label: item.label === item.token ? `/${item.token}` : item.label, icon: item.icon, svg: item.svg,
      pick: () => choose(`/${item.token}`), disabled: false, alias: item.entry.resource || item.label === item.token ? '' : `/${item.token}`, description: item.description,
    })),
  ];
  if (!query.trim()) items.sort((a, b) => menuPriority(a.id, overrides[a.id]) - menuPriority(b.id, overrides[b.id]));
  if (featuresOpen) {
    const close = () => { restoreFocus.current = true; setFeaturesOpen(false); };
    return <div className="composer-feature-menu" onKeyDown={event => {
      if (!['ArrowLeft', 'Escape'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation(); close();
    }}>
      <button ref={back} type="button" className="composer-feature-back" role="menuitem" onClick={close} aria-label={zh ? '返回加号菜单' : 'Return to plus menu'}>
        <ArrowLeft size={15} />{zh ? '特色功能' : 'Featured tools'}
      </button>
      <FeatureTools language={language} choose={choose} configure={openSettings} />
    </div>;
  }
  return <>
    <button ref={featureEntry} type="button" role="menuitem" className="composer-feature-entry" aria-haspopup="menu" onClick={() => setFeaturesOpen(true)} onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); setFeaturesOpen(true); } }}>
      <Box size={16} /><span>{zh ? '特色功能' : 'Featured tools'}</span><ChevronRight size={14} />
    </button>

    <div className="composer-menu-divider" />
    <input type="search" aria-label={zh ? '搜索命令' : 'Search commands'} placeholder={zh ? '搜索命令' : 'Search commands'} value={query} onChange={event => setQuery(event.target.value)} />
    {items.map(item => <button type="button" role="menuitem" key={item.id} disabled={item.disabled} onClick={item.pick} title={item.description || undefined}>
      <InputMenuIcon icon={item.icon} svg={item.svg} /><span>{item.label}{item.alias && <small className="input-menu-alias">{item.alias}</small>}</span>
    </button>)}
    {query && commandItems.length === 0 && <p role="status">{zh ? '没有匹配的命令' : 'No matching commands'}</p>}
    <button type="button" role="menuitem" className="composer-menu-config" onClick={configure}>{zh ? '配置输入菜单' : 'Configure input menus'}</button>
  </>;
}

const features = [
  [
    ['密钥脱敏', 'Secret redaction', 'omp:secrets.enabled'],
    ['写后格式化', 'Format on write', 'omp:lsp.formatOnWrite'],
    ['执行审批', 'Tool approval', 'omp:tools.approvalMode'],
    ['本地记忆', 'Local memory', 'memory:', '', 'memory.backend'],
  ],
  [
    ['顾问', 'Advisor', '/advisor', 'models:'],
    ['模型接力', 'Prewalk', '/prewalk', 'omp:prewalk.'],
    ['目标', 'Goal', '/goal'],
    ['桌面操控', 'Computer use', '/computer', 'omp:computer.enabled'],
    ['评测迭代', 'Ratchet', '/ratchet', 'omp:ratchet.enabled'],
  ],
  [
    ['反馈生成规则', 'Create a rule from feedback', '/omfg'],
    ['多代理分工', 'Vibe', '/vibe'],
    ['条件循环', 'Loop', '/loop'],
  ],
];

function FeatureTools({ language, choose, configure }: {
  language: Language; choose: (command: string) => void; configure: (tab: string, query: string) => void;
}) {
  const zh = language === 'zh';
  const settings = (destination: string) => {
    const [tab, query = ''] = destination.split(':', 2);
    configure(tab, query);
  };
  return <div role="group" aria-label={zh ? '特色功能' : 'Featured tools'}>
    {features.map((group, index) => <section key={index}>
      <h3>{(zh ? ['配置', '会话', '工作流'] : ['Settings', 'Session', 'Workflows'])[index]}</h3>
      {group.map(([cn, en, action, configuration, alias]) => {
        const slash = action.startsWith('/');
        return <div className="composer-feature-row" key={action}>
          <FeatureItem label={zh ? cn : en} alias={alias || (slash ? action : action.split(':')[1])}
            description={featureDescriptions[action][zh ? 0 : 1]} run={() => slash ? choose(action) : settings(action)} />
          {configuration && <button type="button" role="menuitem" className="quiet-button" aria-label={zh ? `配置${cn}` : `Configure ${en}`} onClick={() => settings(configuration)}>{zh ? '配置' : 'Configure'}</button>}
        </div>;
      })}
    </section>)}
  </div>;
}

const featureDescriptions: Record<string, [string, string]> = {
  'omp:secrets.enabled': ['在向模型发送内容前替换可识别的凭据。本地工具需要使用时再还原。', 'Redact detected credentials before sending content to the model and restore them for local tools.'],
  'omp:lsp.formatOnWrite': ['写入文件后，通过已配置的语言服务自动格式化。', 'Format files after writing them through the configured language server.'],
  'omp:tools.approvalMode': ['选择哪些文件操作和命令需要你确认。', 'Choose which file operations and commands require confirmation.'],
  'memory:': ['查看项目记忆和待处理队列，选择本地或其他记忆后端。', 'Inspect project memory and pending work, and choose a memory backend.'],
  '/advisor': ['让单独的模型审查当前会话，并按配置提供反馈。', 'Use a separate model to review the conversation and offer feedback.'],
  '/prewalk': ['指定执行阶段使用的模型，准备好后自动交接。', 'Choose the model that takes over when the session starts making changes.'],
  '/goal': ['设置目标和可选的 Token 预算，查看进度或暂停。', 'Set an objective and optional token budget, then track or pause it.'],
  '/computer': ['为当前会话启用本机桌面界面操控。', 'Enable local desktop interaction for this session.'],
  '/ratchet': ['围绕可量化的目标反复评估和优化模型工作流。', 'Evaluate and refine a model workflow against a measurable objective.'],
  '/omfg': ['用自然语言描述希望纠正的行为。预览模型生成的 TTSR 规则后选择保存范围。', 'Describe behavior to correct, then preview the generated TTSR rule and choose where to save it.'],
  '/vibe': ['让当前会话协调 fast 和 good 两档持久子代理。', 'Let this session direct persistent fast and good workers.'],
  '/loop': ['重复同一请求，可按次数、时长或命令退出条件停止。', 'Repeat a request with a count, duration, or command exit condition.'],
};

function FeatureItem({ label, alias, description, run }: { label: string; alias: string; description: string; run: () => void }) {
  const id = useId();
  const timer = useRef<number | undefined>(undefined);
  const point = useRef<{ x: number; y: number } | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number }>();
  const clear = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    point.current = undefined;
    setPending(false); setTip(undefined);
  };
  const schedule = (x: number, y: number) => {
    if (point.current?.x === x && point.current.y === y) return;
    clear();
    point.current = { x, y };
    setPending(true);
    timer.current = window.setTimeout(() => {
      setPending(false);
      setTip({ x, y });
    }, 420);
  };
  const hover = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'touch') schedule(event.clientX, event.clientY);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <>
    <button type="button" role="menuitem" aria-describedby={tip ? id : undefined}
      onPointerEnter={hover} onPointerMove={hover} onPointerLeave={clear} onPointerDown={clear}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) { const rect = event.currentTarget.getBoundingClientRect(); schedule(rect.right, rect.top); } }} onBlur={clear}
      onClick={() => { clear(); run(); }}>
      <span>{label}</span><small>{alias}</small>
      {pending && <svg className="feature-tip-progress" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="6" /><circle cx="9" cy="9" r="6" pathLength="1" /></svg>}
    </button>
    {tip && createPortal(<div id={id} role="tooltip" className="feature-tip" style={{
      left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 248)),
      top: tip.y > window.innerHeight - 112 ? tip.y - 10 : tip.y + 14,
      transform: tip.y > window.innerHeight - 112 ? 'translateY(-100%)' : undefined,
    }}>{description}</div>, document.body)}
  </>;
}

export function CommandEntry({ command, language, cancel, run }: {
  command: string; language: Language; cancel: () => void; run: (command: string) => Promise<void>;
}) {
  const zh = language === 'zh';
  const [text, setText] = useState(`${command} `);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return <form className="composer-command-entry" onSubmit={async event => {
    event.preventDefault();
    setPending(true); setError('');
    try { await run(text); cancel(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }} onKeyDown={event => {
    if (event.key === 'Escape' && !pending) { event.stopPropagation(); cancel(); }
  }}>
    <input autoFocus aria-label={zh ? '独立命令' : 'Run command'} value={text} disabled={pending} onFocus={event => event.target.setSelectionRange(text.length, text.length)} onChange={event => setText(event.target.value)} />
    <button type="submit" className="secondary-button" disabled={pending || !text.trimStart().startsWith('/')}>{zh ? '运行' : 'Run'}</button>
    <button type="button" className="icon-button" disabled={pending} aria-label={zh ? '取消' : 'Cancel'} onClick={cancel}><X size={14} /></button>
    {error && <small role="alert">{error}</small>}
  </form>;
}
