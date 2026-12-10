import { buildGenUIInstructions, normalizeGenUIConfiguration } from './genui-config';
import { questionResponseText, readQuestionResponse } from './question-response';
import { displayGenUIAction, stripGenUIIterateHeader } from './genui';
import { displayMediaPrompt, genUIMediaHint, type GenUIMedia } from './genui-media';
import type { Language } from './types';
const applied = new Map<string, string>();
const appliedMedia = new Map<string, string>();
const cacheLimit = 256;
const start = '[omp-desktop-genui]\n';
const end = '\n[/omp-desktop-genui]\n\n';
function remember(map: Map<string, string>, id: string, value: string) {
  map.delete(id);
  map.set(id, value);
  if (map.size > cacheLimit) map.delete(map.keys().next().value!);
}
export function genUIPrompt(id: string, message: string, configuration: unknown, language: Language = 'zh') {
  const config = normalizeGenUIConfiguration(configuration);
  if (!config.enabled) return { message, key: '' };
  const instructions = buildGenUIInstructions(config, language);
  const key = instructions;
  return { message: instructions && applied.get(id) !== key ? `${start}${instructions}${end}${message}` : message, key };
}
export function acknowledgeGenUIPrompt(id: string, key: string) { if (key) remember(applied, id, key); else applied.delete(id); }
export function resetGenUIPrompt(...ids: (string | undefined)[]) {
  if (!ids.length) { applied.clear(); appliedMedia.clear(); return; }
  for (const id of ids) if (id) { applied.delete(id); appliedMedia.delete(id); }
}
export function migrateGenUIPrompt(from?: string, to?: string) {
  if (!from || !to || from === to) return;
  const promptKey = applied.get(from);
  if (promptKey !== undefined && !applied.has(to)) remember(applied, to, promptKey);
  const mediaKey = appliedMedia.get(from);
  if (mediaKey !== undefined && !appliedMedia.has(to)) remember(appliedMedia, to, mediaKey);
  applied.delete(from);
  appliedMedia.delete(from);
}
export async function sendGenUIPrompt<T>(id: string, message: string, configuration: unknown, send: (message: string) => Promise<T>, media: GenUIMedia[] = [], language: Language = 'zh'): Promise<T> {
  if (message.trim().startsWith('/')) return send(message);
  const prompt = genUIPrompt(id, message, configuration, language);
  const config = normalizeGenUIConfiguration(configuration);
  const mediaKey = prompt.key + '\n' + media.map(item => item.id).join(',');
  const hint = config.enabled && appliedMedia.get(id) !== mediaKey && genUIMediaHint(media, config);
  const result = await send(hint ? `[omp-desktop-genui-media]\n${hint}\n[/omp-desktop-genui-media]\n\n${prompt.message}` : prompt.message);
  if (hint) remember(appliedMedia, id, mediaKey);
  else if (!config.enabled) appliedMedia.delete(id);
  acknowledgeGenUIPrompt(id, prompt.key);
  return result;
}
export function displayUserPrompt(message: string) {
  message = displayMediaPrompt(message.replace(/^\[omp-desktop-genui-media\]\n[\s\S]*?\n\[\/omp-desktop-genui-media\]\n\n/, ''));
  const index = message.startsWith(start) ? message.indexOf(end) : -1;
  const text = stripGenUIIterateHeader(index < 0 ? message : message.slice(index + end.length));
  const response = readQuestionResponse({ id: '', role: 'user', content: text });
  return response ? questionResponseText(response) : displayGenUIAction(text);
}
export function displaySkillPrompt(message: string) {
  const match = /^((?:\/skill:[^\s/]+\s+)+)([\s\S]*)$/.exec(message);
  return match ? match[1] + displayUserPrompt(match[2]) : displayUserPrompt(message);
}
export function isLegacyGenUIRepair(message: string) {
  const text = displayUserPrompt(message);
  const open = /^请修复生成式界面 ([^\s]+-genui-\d+)，保留用户当前输入和已有功能。/.exec(text);
  return !!open && text.includes(`omp-genui-target: ${open[1]}`) && /omp-genui-base: \d+-[a-f0-9]+/.test(text) && text.includes('\n当前源码：\n');
}
