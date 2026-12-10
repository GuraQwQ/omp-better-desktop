import { convertFileSrc } from '@tauri-apps/api/core';
import type { ComposerAttachment } from './attachments';
import type { GenUIConfiguration } from './genui-config';
import { safeGenUIUrl } from './genui';

export type GenUIMedia = { id: string; name: string; kind: 'image' | 'video'; token?: string };
const marker = '[omp-desktop-media] ';
const video = /\.(?:mp4|m4v|mov|webm|ogv|mkv)$/i;
const supportedImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

export function composerMedia(attachments: ComposerAttachment[]) {
  const images = attachments.filter(item => item.type === 'image' && supportedImageMimes.has(item.mimeType)).map(item => item.name);
  const videos = attachments.flatMap(item => item.type === 'file' && item.kind === 'file' && video.test(item.name) ? [{ name: item.name, path: item.path }] : []);
  if (!images.length && !videos.length) return { metadata: '', items: [] as GenUIMedia[] };
  const key = crypto.randomUUID();
  return {
    metadata: marker + JSON.stringify({ key, images, videos: videos.map(item => item.path) }),
    items: [
      ...images.map((name, index) => ({ id: `${key}-i${index}`, name, kind: 'image' as const })),
      ...videos.map(({ name }, index) => ({ id: `${key}-v${index}`, name, kind: 'video' as const })),
    ],
  };
}

export function displayMediaPrompt(text: string) {
  return text.replace(/(?:\r?\n\r?\n)?^\[omp-desktop-media\] \{"key":"[a-f0-9-]{36}","images":\[[^\r\n]*\],"videos":\[[^\r\n]*\]\}\r?\n?/gm, '').replace(/^\r?\n+/, '');
}

export function genUIMediaHint(items: GenUIMedia[], config: GenUIConfiguration) {
  const available = items.filter(item => config.features.html || config.components.includes(item.kind === 'image' ? 'Image' : 'Video'));
  if (!available.length) return '';
  return '本会话上传的媒体引用（名字仅用于辨认）：\n' + available.slice(-60).map(item => `- ${item.kind}: omp-media:${item.id} ${JSON.stringify(item.name)}`).join('\n');
}

export function genUIMediaUrl(value: unknown, kind: GenUIMedia['kind'], items: GenUIMedia[]) {
  if (typeof value === 'string' && value.startsWith('omp-media:')) {
    const item = items.find(item => item.kind === kind && item.id === value.slice('omp-media:'.length));
    return item?.token ? convertFileSrc(`media-${item.token}`, 'genui') : undefined;
  }
  return safeGenUIUrl(value, kind === 'image');
}
