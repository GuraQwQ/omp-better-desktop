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
  return `${text}${actionMarker}${JSON.stringify(context)}${actionEnd}`;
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
export interface GenUIBlock { kind: GenUIKind; source: string; index: number; start: number; end: number; complete: boolean; previous?: GenUIBlock }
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
  let fence: { marker: string; length: number; kind?: GenUIKind; start: number; content: number } | undefined;
  for (const line of lines) {
    const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/.exec(line);
    if (!fence && opening) {
      const language = opening[2].trim().toLowerCase();
      const kind = ['openui', 'openui-lang'].includes(language) ? 'openui' : ['genui-html', 'generative-html'].includes(language) ? 'html' : undefined;
      fence = { marker: opening[1][0], length: opening[1].length, kind, start: offset, content: offset + line.length };
    } else if (fence && new RegExp(`^ {0,3}${fence.marker}{${fence.length},}\\s*$`).test(line)) {
      if (fence.kind) blocks.push({ kind: fence.kind, source: text.slice(fence.content, offset).replace(/\r?\n$/, ''), index: blocks.length, start: fence.start, end: offset + line.length, complete: true });
      fence = undefined;
    }
    offset += line.length;
  }
  if (fence?.kind) blocks.push({ kind: fence.kind, source: text.slice(fence.content), index: blocks.length, start: fence.start, end: text.length, complete: false });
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

export function resolveGenUIRepair(original: GenUIBlock, latest?: GenUIBlock): GenUIBlock | undefined {
  const chain: GenUIBlock[] = [];
  for (let block = latest; block; block = block.previous) chain.push(block);
  let current = original;
  for (const block of chain.reverse()) {
    const base = /(?:\/\/|<!--)\s*omp-genui-base:\s*([^\s<>]+)/.exec(block.source)?.[1];
    if (base === genUIRevision(current.source)) current = block;
  }
  return current === original ? undefined : current;
}

export function safeGenUIUrl(value: unknown, allowImageData = false): string | undefined {
  if (typeof value !== 'string') return undefined;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) || allowImageData && /^data:image\//i.test(value) ? url.href : undefined; } catch { return undefined; }
}
