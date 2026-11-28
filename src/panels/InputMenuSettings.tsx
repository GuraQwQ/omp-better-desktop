import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from 'lucide-react';
import InputMenuIcon, { menuIcons } from '../components/InputMenuIcon';
import Select from '../components/Select';
import { isBuiltinSlashCommand } from '../lib/command-routes';
import { rpc } from '../lib/bridge';
import { manage, type ManagedItem } from '../lib/management';
import { localizeError } from '../lib/i18n';
import { attachmentItems, commandToken, lookupKey, menuCommand, menuEntryId, menuIncludes, menuPriority, menuResourceEntry, menuSource, savedMenuEntries, contributedSources, type InputMenus, type MenuOverride, type MenuSurface } from '../lib/input-menu';
import { matchingSlashCommands } from '../lib/slash-completions';
import type { CatalogEntry, Language } from '../lib/types';
import './input-menu-settings.css';

function validSvg(svg: string) {
  if (!svg) return true;
  if (new TextEncoder().encode(svg).length > 32768 || /<!doctype/i.test(svg)) return false;
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  return root.localName === 'svg' && root.namespaceURI === 'http://www.w3.org/2000/svg' &&
    !root.querySelector('parsererror, script, foreignObject, animate, animateMotion, animateTransform, set');
}

export default function InputMenuSettings({ commands, initial, language, sessionId, ensureSession, save }: {
  commands: CatalogEntry[]; initial?: InputMenus; language: Language; sessionId?: string; ensureSession?: () => Promise<string>; save: (menus: InputMenus) => Promise<unknown>;
}) {
  const [contributed, setContributed] = useState<CatalogEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [picker, setPicker] = useState(false);
  const [loadingSources, setLoadingSources] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  const [menus, setMenus] = useState<InputMenus>(initial ?? {});
  const [surface, setSurface] = useState<MenuSurface>('slash');
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const zh = language === 'zh';
  const overrides = menus[surface] ?? {};

  const catalog = useMemo(() => {
    const entries = new Map<string, CatalogEntry>();
    for (const entry of commands.filter(entry => isBuiltinSlashCommand(entry))) entries.set(menuEntryId(entry), entry);
    const loadedCommands = loaded ? [] : commands.filter(entry => contributedSources.some(source => source === menuSource(entry)));
    for (const entry of [...savedMenuEntries(menus), ...loadedCommands, ...contributed]) entries.set(menuEntryId(entry), entry);
    return [...entries.values()];
  }, [commands, contributed, loaded, menus]);
  const selectedCatalog = catalog.filter(entry => isBuiltinSlashCommand(entry) || Object.hasOwn(overrides, menuEntryId(entry)));
  const availableIds = new Set(selectedCatalog.map(menuEntryId));
  const unavailable = Object.keys(overrides).flatMap(id => {
    if (availableIds.has(id)) return [];
    const match = /^(skill|mcp_prompt|extension|custom|file)\/(.+)$/.exec(id);
    return match ? [{ kind: 'slash', source: match[1], name: match[2], unavailable: true } as CatalogEntry] : [];
  });
  const sorted = matchingSlashCommands([...selectedCatalog, ...unavailable], '', language,
    Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, { ...value, hidden: false }])));
  const placed = (id: string) => menuIncludes(surface, id, overrides[id]);
  const attachments = attachmentItems.map(item => ({
    ...item, label: overrides[item.id]?.[language] || item[language], aliases: [], attachment: true,
  }));
  const ordered = [
    ...(surface === 'plus' ? attachments : []),
    ...sorted.map(item => ({ ...item, attachment: false, en: menuCommand(item.entry, 'en').label, zh: menuCommand(item.entry, 'zh').label })),
  ].sort((a, b) => Number(placed(b.id)) - Number(placed(a.id)) || order(a.id) - order(b.id));
  const needle = query.trim().replace(/^\//, '').toLowerCase();
  const rows = ordered.filter(item => `${item.id} ${item.label} ${item.aliases.join(' ')}`.toLowerCase().includes(needle));
  const row = ordered.find(item => item.id === selected);
  const override = overrides[selected] ?? {};
  const updateItem = (id: string, next: MenuOverride) => {
    setError(''); setNotice('');
    setMenus({ ...menus, [surface]: { ...overrides, [id]: { hidden: !placed(id), ...overrides[id], ...next } } });
  };
  const patch = (next: MenuOverride) => updateItem(selected, next);
  const closePicker = () => { setPicker(false); requestAnimationFrame(() => pickerTrigger.current?.focus()); };
  const openPicker = async () => {
    setPicker(true); setSourceQuery(''); setSourceError(''); setLoadingSources(true);
    try {
      const id = sessionId ?? await ensureSession?.();
      if (!id) throw new Error(zh ? '请先打开项目，再读取已装载的资源。' : 'Open a project to discover loaded resources.');
      const results = await Promise.allSettled([
        rpc<{ commands: CatalogEntry[] }>(id, 'get_available_commands'),
        manage<{ items: ManagedItem[] }>(id, 'mcp', 'list'),
        manage<{ items: ManagedItem[] }>(id, 'plugins', 'list'),
      ] as const);
      const [slash, mcp, extensions] = results;
      const entries: CatalogEntry[] = slash.status === 'fulfilled'
        ? slash.value.commands.filter(entry => contributedSources.some(source => source === menuSource(entry))).map(entry => ({ ...entry, kind: 'slash' })) : [];
      for (const [resource, result] of [['mcp', mcp], ['plugins', extensions]] as const) {
        if (result.status !== 'fulfilled') continue;
        for (const item of result.value.items) {
          if (item.enabled === false || item.shadowedBy) continue;
          entries.push({ ...menuResourceEntry(resource, item.id), description: item.description });
        }
      }
      setContributed(entries.filter(entry => menuEntryId(entry).length <= 120 && !/[\s/]/.test(entry.name)));
      setLoaded(slash.status === 'fulfilled');
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') setSourceError(localizeError(String(failed.reason), language));
    } catch (failure) { setSourceError(localizeError(String(failure), language)); }
    finally { setLoadingSources(false); }
  };
  const sourceType = (entry: CatalogEntry) => {
    if (entry.resource === 'plugins') return zh ? '插件' : 'Plugin';
    if (entry.resource === 'mcp') return zh ? 'MCP 服务' : 'MCP server';
    if (entry.source === 'skill') return zh ? '技能' : 'Skill';
    if (entry.source === 'mcp_prompt') return zh ? 'MCP 提示词' : 'MCP prompt';
    return zh ? '扩展命令' : 'Extension command';
  };
  const candidates = contributed.filter(entry => {
    const key = menuEntryId(entry);
    const label = menuCommand(entry, language).label;
    return (!Object.hasOwn(overrides, key) || overrides[key]?.hidden) &&
      `${label} ${entry.name} ${sourceType(entry)} ${entry.description ?? ''}`.toLowerCase().includes(sourceQuery.trim().toLowerCase());
  });
  function order(id: string) { return menuPriority(id, overrides[id]); }
  const move = (id: string, target: string) => {
    if (!id || id === target || !placed(id) || !placed(target)) return;
    const group = ordered.filter(item => placed(item.id)).map(item => item.id);
    const position = group.indexOf(target);
    group.splice(group.indexOf(id), 1); group.splice(position, 0, id);
    const next = { ...overrides };
    for (const [index, key] of group.entries()) next[key] = { ...next[key], priority: (index + 1) * 10 };
    setNotice(''); setMenus({ ...menus, [surface]: next });
  };
  const submit = async () => {
    setError(''); setNotice('');
    const cleaned: InputMenus = {};
    const reserved = new Map<string, string>();
    for (const entry of [...commands.filter(item => !item.kind || ['slash', 'skill', 'extension', 'custom', 'mcp_prompt', 'file'].includes(item.kind)), ...catalog]) {
      for (const alias of [entry.name, ...menuCommand(entry, language).aliases]) reserved.set(lookupKey(alias), menuEntryId(entry));
    }
    for (const side of ['slash', 'plus'] as const) {
      cleaned[side] = {};
      for (const [id, item] of Object.entries(menus[side] ?? {})) {
        if (!validSvg(item.svg ?? '')) { setError(zh ? `/${id} 的图标需要有效的静态 SVG。` : `/${id} needs a valid static SVG.`); return; }
        const aliases = [...new Set((item.aliases ?? []).map(lookupKey).filter(Boolean))];
        for (const alias of aliases) {
          const owner = reserved.get(alias);
          if (!commandToken.test(alias) || alias.length > 48 || owner && owner !== id) {
            setError(zh ? `别名 /${alias} 无效或已被 /${owner ?? id} 使用。` : `Alias /${alias} is invalid or already used by /${owner ?? id}.`); return;
          }
          reserved.set(alias, id);
        }
        cleaned[side]![id] = { ...item, aliases: aliases.length ? aliases : undefined, svg: item.svg?.trim() || undefined, zh: item.zh?.trim() || undefined, en: item.en?.trim() || undefined };
      }
    }
    setBusy(true);
    try { await save(cleaned); setMenus(cleaned); setNotice(zh ? '已保存' : 'Saved'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  };
  return <section className="input-menu-settings">
    <div className="settings-section-heading">
      <h2>{zh ? '输入菜单' : 'Input menus'}</h2>
      <button ref={pickerTrigger} type="button" className="secondary-button" aria-expanded={picker} disabled={busy} onClick={() => picker ? closePicker() : void openPicker()}>
        <Plus size={15} />{zh ? '添加已装载资源' : 'Add loaded resources'}
      </button>
    </div>
    <nav className="settings-tabs" aria-label={zh ? '菜单' : 'Menus'}>
      {(['slash', 'plus'] as const).map(side => <button key={side} aria-pressed={surface === side} onClick={() => { setSurface(side); setSelected(''); setQuery(''); }}>{side === 'slash' ? (zh ? '斜杠菜单' : 'Slash menu') : (zh ? '加号菜单' : 'Plus menu')}</button>)}
    </nav>
    {picker && <section className="input-menu-picker" aria-label={zh ? '已装载资源' : 'Loaded resources'} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); closePicker(); } }}>
      <input type="search" autoFocus value={sourceQuery} aria-label={zh ? '搜索已装载资源' : 'Search loaded resources'} placeholder={zh ? '搜索技能、MCP 和插件' : 'Search skills, MCP and plugins'} onChange={event => setSourceQuery(event.target.value)} />
      {loadingSources && <p role="status">{zh ? '正在读取已装载资源…' : 'Loading resources…'}</p>}
      {sourceError && <p role="alert">{sourceError}</p>}
      {!loadingSources && candidates.length === 0 && <p role="status">{zh ? '没有可加入的资源' : 'No resources to add'}</p>}
      <ul>{!loadingSources && candidates.map(entry => {
        const key = menuEntryId(entry);
        const label = menuCommand(entry, language).label;
        return <li key={key}>
          <span><strong>{entry.resource ? label : `/${entry.name}`}</strong><small>{sourceType(entry)}{entry.description ? ` · ${entry.description}` : ''}</small></span>
          <button type="button" className="quiet-button" aria-label={zh ? `加入 ${label}` : `Add ${label}`} onClick={() => {
            updateItem(key, { hidden: false }); setSelected(key); closePicker();
          }}>{zh ? '加入' : 'Add'}</button>
        </li>;
      })}</ul>
    </section>}
    <div className="input-menu-settings-grid">
      <div className="input-menu-settings-list">
        <input type="search" aria-label={zh ? '搜索菜单项' : 'Search menu items'} placeholder={zh ? '搜索菜单项' : 'Search menu items'} value={query} onChange={event => setQuery(event.target.value)} />
        <ul>
          {rows.map(item => {
            const group = ordered.filter(value => placed(value.id));
            const index = group.findIndex(value => value.id === item.id);
            return <li key={item.id} draggable={placed(item.id) && !busy} onDragStart={event => { event.dataTransfer.setData('text/plain', item.id); setDrag(item.id); }} onDragEnd={() => setDrag('')} onDragOver={event => { if (drag && placed(item.id)) event.preventDefault(); }} onDrop={event => { event.preventDefault(); move(drag, item.id); setDrag(''); }}>
              <button type="button" aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
                {placed(item.id) && <GripVertical size={13} aria-hidden="true" />}<InputMenuIcon icon={overrides[item.id]?.icon || item.icon} svg={validSvg(overrides[item.id]?.svg ?? '') ? overrides[item.id]?.svg : undefined} />
                <span>{item.label}{'entry' in item && !item.entry.resource && item.label !== item.token && <small className="input-menu-alias">/{item.token}</small>}</span>
              </button>
              {'entry' in item && item.entry.unavailable && <small className="input-menu-source">{zh ? (loaded ? '当前未装载' : '待检查') : (loaded ? 'Not loaded here' : 'Pending discovery')}</small>}
              {!placed(item.id) && <button type="button" className="quiet-button" aria-label={zh ? `加入 ${item.label}` : `Add ${item.label}`} disabled={busy} onClick={() => updateItem(item.id, { hidden: false })}>{zh ? '加入' : 'Add'}</button>}
              {placed(item.id) && <div className="input-menu-order">
                <button type="button" className="icon-button" aria-label={zh ? `上移 ${item.label}` : `Move ${item.label} up`} disabled={busy || index < 1} onClick={() => move(item.id, group[index - 1].id)}><ArrowUp size={13} /></button>
                <button type="button" className="icon-button" aria-label={zh ? `下移 ${item.label}` : `Move ${item.label} down`} disabled={busy || index < 0 || index + 1 === group.length} onClick={() => move(item.id, group[index + 1].id)}><ArrowDown size={13} /></button>
                <button type="button" className="icon-button" title={zh ? '移出菜单' : 'Remove from menu'} aria-label={zh ? `移除 ${item.label}` : `Remove ${item.label}`} disabled={busy} onClick={() => updateItem(item.id, { hidden: true })}><X size={13} /></button>
              </div>}
            </li>;
          })}
        </ul>
        {!rows.length && <p role="status">{zh ? '没有匹配的菜单项' : 'No matching menu items'}</p>}
      </div>
      {row && <fieldset className="input-menu-editor" disabled={busy} key={row.id}>
        <legend><InputMenuIcon icon={override.icon || row.icon} svg={validSvg(override.svg ?? '') ? override.svg : undefined} />{row.label}</legend>
        <label>{zh ? '中文名称' : 'Chinese name'}<input maxLength={80} value={override.zh ?? row.zh} onChange={event => patch({ zh: event.target.value })} /></label>
        <label>{zh ? '英文名称' : 'English name'}<input maxLength={80} value={override.en ?? row.en} onChange={event => patch({ en: event.target.value })} /></label>
        {!row.attachment && <label>{zh ? '别名（用逗号分隔）' : 'Aliases (comma-separated)'}
          <input value={override.aliases?.join(',') ?? ''} onChange={event => patch({ aliases: event.target.value.split(/[,，]/) })} /></label>}
        <label>{zh ? '优先级（数字越小越靠前）' : 'Priority (lower numbers come first)'}<input type="number" step={1} min={-100000} max={100000} value={override.priority ?? ''} placeholder={String(order(row.id))} onChange={event => patch({ priority: event.target.value === '' ? undefined : Number(event.target.value) })} /></label>
        <label>{zh ? '内置图标' : 'Built-in icon'}<Select label={zh ? '内置图标' : 'Built-in icon'} value={override.icon ?? ''} onChange={icon => patch({ icon: icon || undefined, svg: undefined })} options={[{ value: '', label: zh ? '默认' : 'Default' }, ...Object.keys(menuIcons).map(key => ({ value: key, label: key }))]} /></label>
        <label>{zh ? '自定义 SVG' : 'Custom SVG'}<textarea maxLength={32768} rows={3} value={override.svg ?? ''} onChange={event => patch({ svg: event.target.value })} /></label>
        <button type="button" className="quiet-button" onClick={() => { const next = { ...overrides }; delete next[row.id]; setMenus({ ...menus, [surface]: next }); setNotice(''); }}>{zh ? '恢复此项' : 'Reset this item'}</button>
      </fieldset>}
    </div>
    <div className="settings-actions">
      <button className="primary-button" disabled={busy} onClick={() => void submit()}>{zh ? '保存菜单' : 'Save menus'}</button>
      <button className="quiet-button" disabled={busy} onClick={() => { setMenus({ ...menus, [surface]: {} }); setNotice(''); }}>{zh ? '恢复当前菜单默认值' : 'Reset this menu'}</button>
      {notice && <span role="status">{notice}</span>}
    </div>
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
