import type { CatalogEntry, Language } from './types';

export type MenuSurface = 'slash' | 'plus';
export interface MenuOverride {
  zh?: string;
  en?: string;
  aliases?: string[];
  icon?: string;
  svg?: string;
  priority?: number;
  hidden?: boolean;
}
export type InputMenus = Partial<Record<MenuSurface, Record<string, MenuOverride>>>;

export const featuredCommands = ['plan', 'compact', 'stats', 'fast', 'goal', 'handoff'] as const;
const defaults: Record<string, { zh: string; icon: string }> = {
  plan: { zh: '计划', icon: 'clipboard-list' },
  compact: { zh: '压缩', icon: 'minimize-2' },
  stats: { zh: '仪表盘', icon: 'gauge' },
  fast: { zh: '快速', icon: 'zap' },
  goal: { zh: '目标', icon: 'target' },
  handoff: { zh: '接手', icon: 'arrow-right-left' },
  memory: { zh: '记忆', icon: 'brain' },
};
export const attachmentItems = [
  { id: 'attach:image', zh: '附加图片', en: 'Attach image', icon: 'image-plus' },
  { id: 'attach:folder', zh: '附加文件夹', en: 'Attach folder', icon: 'folder-plus' },
  { id: 'attach:file', zh: '附加文件', en: 'Attach file', icon: 'file-plus' },
] as const;

export const contributedSources = ['skill', 'mcp_prompt', 'extension', 'custom', 'file'] as const;
export type MenuResource = 'mcp' | 'plugins';
export const menuSource = (entry: CatalogEntry) => entry.source ?? entry.kind ?? '';
export function menuEntryId(entry: CatalogEntry): string {
  const source = menuSource(entry);
  return contributedSources.some(value => value === source) ? `${source}/${entry.name}` : entry.name;
}

export function menuResourceEntry(resource: MenuResource, id: string): CatalogEntry {
  return { kind: 'slash', source: 'desktop_resource', name: `resource:${resource}:${encodeURIComponent(id)}`, resource, resourceId: id };
}

export function savedMenuEntries(menus?: InputMenus): CatalogEntry[] {
  const keys = new Set([...Object.keys(menus?.slash ?? {}), ...Object.keys(menus?.plus ?? {})]);
  return [...keys].flatMap(name => {
    const match = /^resource:(mcp|plugins):(.+)$/.exec(name);
    if (!match) return [];
    try { return [menuResourceEntry(match[1] as MenuResource, decodeURIComponent(match[2]))]; }
    catch { return []; }
  });
}

export function menuIncludes(surface: MenuSurface, id: string, override?: MenuOverride): boolean {
  if (override?.hidden) return false;
  if (id.startsWith('resource:')) return !!override;
  return surface === 'slash' || !!override || attachmentItems.some(item => item.id === id) || featuredCommands.some(name => name === id);
}
export const commandToken = /^[\p{L}\p{N}_][\p{L}\p{N}_.:-]*$/u;
export const lookupKey = (value: string) => value.trim().replace(/^\//, '').normalize('NFKC').toLowerCase();

export function menuCommand(entry: CatalogEntry, language: Language, override?: MenuOverride) {
  const token = entry.name;
  const preset = Object.hasOwn(defaults, token) ? defaults[token] : undefined;
  const aliases = [...new Set<string>([...(entry.aliases ?? []), ...(preset ? [preset.zh] : []), ...(override?.aliases ?? [])].filter(alias => alias !== token))];
  return { token, label: override?.[language] || (language === 'zh' ? preset?.zh : undefined) || entry.resourceId || token, aliases,
    icon: override?.icon || preset?.icon || (entry.resource === 'mcp' || entry.source === 'mcp_prompt' ? 'server' : entry.source === 'skill' ? 'sparkles' : contributedSources.some(source => source === entry.source) || entry.resource === 'plugins' ? 'puzzle' : undefined), svg: override?.svg };
}

export function resolveMenuToken(token: string, entries: CatalogEntry[], menus?: InputMenus) {
  const key = lookupKey(token);
  const canonical = entries.find(entry => lookupKey(entry.name) === key);
  if (canonical) return canonical;
  const native = entries.find(entry => entry.aliases?.some((alias: string) => lookupKey(alias) === key));
  if (native) return native;
  const matches = entries.filter(entry => {
    const id = menuEntryId(entry);
    const aliases = [Object.hasOwn(defaults, entry.name) ? defaults[entry.name].zh : undefined, ...menus?.slash?.[id]?.aliases ?? [], ...menus?.plus?.[id]?.aliases ?? []];
    return aliases.some(alias => alias && lookupKey(alias) === key);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function menuPriority(token: string, override?: MenuOverride): number {
  const attachment = attachmentItems.findIndex(item => item.id === token);
  if (attachment >= 0) return override?.priority ?? (attachment - attachmentItems.length) * 10;
  const index = featuredCommands.findIndex(name => name === token);
  return override?.priority ?? (index < 0 ? 100 : (index + 1) * 10);
}
