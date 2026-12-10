export type GenUIKind = 'openui' | 'html';
export const genUIMathDelimiters = [
  { left: '$$', right: '$$', display: true },
  { left: '\\[', right: '\\]', display: true },
  { left: '\\(', right: '\\)', display: false },
  { left: '$', right: '$', display: false },
];
const actionMarker = '\n\n[omp-desktop-genui-action]\n';
const actionEnd = '\n[/omp-desktop-genui-action]';
export function genUIActionMessage(text: string, context: unknown) {
  if (context == null || typeof context === 'object' && !Object.keys(context).length) return text;
  try { return `${text}${actionMarker}${JSON.stringify(context)}${actionEnd}`; } catch { return text; }
}
export function displayGenUIAction(text: string) {
  const index = text.lastIndexOf(actionMarker);
  if (index >= 0 && text.endsWith(actionEnd)) {
    try { JSON.parse(text.slice(index + actionMarker.length, -actionEnd.length)); return text.slice(0, index); } catch { return text; }
  }
  const legacy = /\n\n(?:界面 [^\s]+-genui-\d+ 当前状态：|UI [^\s]+-genui-\d+ state: )(\{.*\})$/s.exec(text);
  if (legacy) {
    try { JSON.parse(legacy[1]); return text.slice(0, legacy.index); } catch { return text; }
  }
  return text;
}
export interface GenUIBlock { kind: GenUIKind; vector?: boolean; source: string; index: number; start: number; end: number; complete: boolean; previous?: GenUIBlock }
export type GenUIRepairs = Record<string, GenUIBlock>;
export function collectGenUIRepairs(texts: Iterable<string>): GenUIRepairs {
  const repairs: GenUIRepairs = {};
  for (const text of texts) for (const block of extractGenUIBlocks(text)) {
    const target = genUIRepairTarget(block.source);
    if (target) repairs[target] = { ...block, previous: repairs[target] };
  }
  return repairs;
}

export function extractGenUIBlocks(text: string): GenUIBlock[] {
  const blocks: GenUIBlock[] = [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let offset = 0;
  let fence: { marker: string; length: number; kind?: GenUIKind; vector?: boolean; start: number; content: number } | undefined;
  for (const line of lines) {
    const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/.exec(line);
    if (!fence && opening) {
      if (opening[1][0] === '`' && opening[2].includes('`')) { offset += line.length; continue; }
      const language = (opening[2].trim().split(/\s+/, 1)[0] ?? '').toLowerCase();
      const kind = ['openui', 'openui-lang'].includes(language) ? 'openui' : ['genui-html', 'generative-html', 'genui-svg'].includes(language) ? 'html' : undefined;
      fence = { marker: opening[1][0], length: opening[1].length, kind, vector: language === 'genui-svg', start: offset, content: offset + line.length };
    } else if (fence && new RegExp(`^ {0,3}${fence.marker}{${fence.length},}\\s*$`).test(line)) {
      if (fence.kind) blocks.push({ kind: fence.kind, vector: fence.vector, source: text.slice(fence.content, offset).replace(/\r?\n$/, ''), index: blocks.length, start: fence.start, end: offset + line.length, complete: true });
      fence = undefined;
    }
    offset += line.length;
  }
  if (fence?.kind) blocks.push({ kind: fence.kind, vector: fence.vector, source: text.slice(fence.content), index: blocks.length, start: fence.start, end: text.length, complete: false });
  return blocks;
}

export function genUIRepairTarget(source: string): string | undefined {
  return /^\s*(?:\/\/|<!--)\s*omp-genui-target:\s*([^\s<>]+)(?:\s*-->)?/.exec(source)?.[1];
}

export function genUIRevision(source: string): string {
  let hash = 14695981039346656037n;
  for (let index = 0; index < source.length; index++) { hash ^= BigInt(source.charCodeAt(index)); hash = BigInt.asUintN(64, hash * 1099511628211n); }
  return `${source.length}-${hash.toString(16)}`;
}

export function resolveGenUIVersions(original: GenUIBlock, latest?: GenUIBlock): GenUIBlock[] {
  const chain: GenUIBlock[] = [];
  for (let block = latest; block; block = block.previous) chain.push(block);
  const versions: GenUIBlock[] = [original];
  let current = original;
  for (const block of chain.reverse()) {
    const base = /(?:\/\/|<!--)\s*omp-genui-base:\s*([^\s<>]+)/.exec(block.source)?.[1];
    if (base === genUIRevision(current.source)) {
      current = block;
      versions.push(block);
    }
  }
  return versions;
}

export function resolveGenUIRepair(original: GenUIBlock, latest?: GenUIBlock): GenUIBlock | undefined {
  const versions = resolveGenUIVersions(original, latest);
  return versions.length > 1 ? versions.at(-1) : undefined;
}

const iterateStart = '[omp-desktop-genui-iterate]\n';
const iterateEnd = '\n[/omp-desktop-genui-iterate]\n\n';
export function genUIIteratePrompt(
  targetId: string,
  baseRevision: string,
  kind: GenUIKind,
  vector: boolean,
  instruction: string,
  state: Record<string, unknown>,
  language: 'zh' | 'en' = 'zh',
) {
  const fence = vector ? 'genui-svg' : kind === 'html' ? 'genui-html' : 'openui';
  const comment = kind === 'html'
    ? `<!-- omp-genui-target: ${targetId} -->\n<!-- omp-genui-base: ${baseRevision} -->`
    : `// omp-genui-target: ${targetId}\n// omp-genui-base: ${baseRevision}`;
  const stateLine = Object.keys(state).length ? `\nstate: ${JSON.stringify(state)}` : '';
  const header = language === 'en'
    ? `Update interface ${targetId} in place (fence: ${fence}). Keep existing fields and user inputs unless asked to change them. Put these marker lines at the top of the fenced block:\n${comment}${stateLine}`
    : `请就地迭代更新生成式界面 ${targetId}（围栏类型 ${fence}），保留无关功能和用户当前输入。请在新围栏首行放置以下标记：\n${comment}${stateLine}`;
  return `${iterateStart}${header}${iterateEnd}${instruction.trim()}`;
}

export function stripGenUIIterateHeader(text: string): string {
  const index = text.startsWith(iterateStart) ? text.indexOf(iterateEnd) : -1;
  return index < 0 ? text : text.slice(index + iterateEnd.length);
}

export function safeGenUIUrl(value: unknown, allowImageData = false, allowGenUI = false): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol)
      || allowGenUI && url.protocol === 'genui:'
      || allowImageData && /^data:image\//i.test(value)
      ? url.href : undefined;
  } catch { return undefined; }
}

export function isCurrencyDollarMatch(raw: string, after: string): boolean {
  const inner = raw.slice(1, -1);
  return /^\$\d/.test(raw) && /\d/.test(after) && !/[\\=^_]/.test(inner);
}

export function hasGenUIMath(source: string, html = false): boolean {
  const text = html ? source.replace(/<(script|style|code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ') : source;
  if (/(?<!\\)(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))/.test(text)) return true;
  for (const match of text.matchAll(/(?<!\\)\$(?!\$)((?:\\.|[^$\n])+?)\$/g)) {
    const raw = match[0], inner = match[1];
    const after = text[(match.index ?? 0) + raw.length] ?? '';
    if (isCurrencyDollarMatch(raw, after)) continue;
    if (inner.startsWith('{') && !/[\\=^_]/.test(inner)) continue;
    return true;
  }
  return false;
}
