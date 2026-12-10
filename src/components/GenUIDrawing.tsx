import { useEffect, useMemo } from 'react';
import ZoomableImage from './ZoomableImage';

export default function GenUIDrawing({ markup, alt, zh, onStatus }: { markup: string; alt?: string; zh: boolean; onStatus?: (error?: string) => void }) {
  const drawing = useMemo(() => {
    const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
    if (svg.localName !== 'svg' || svg.querySelector('parsererror')) return;
    if (!svg.hasAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if (!svg.hasAttribute('viewBox')) {
      const width = Number.parseFloat(svg.getAttribute('width') ?? '');
      const height = Number.parseFloat(svg.getAttribute('height') ?? '');
      if (width > 0 && height > 0) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }
    return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.outerHTML)}`, title: svg.querySelector('title')?.textContent };
  }, [markup]);
  useEffect(() => {
    onStatus?.(drawing ? undefined : (zh ? 'SVG 绘图源码无效，无法解析。' : 'Invalid SVG drawing markup.'));
  }, [drawing, zh, onStatus]);
  if (!drawing) return <p role="status">{zh ? 'SVG 绘图无法显示。' : 'The SVG drawing could not be displayed.'}</p>;
  return <ZoomableImage className="genui-drawing" src={drawing.src} alt={alt || drawing.title || (zh ? 'SVG 绘图' : 'SVG drawing')} loading="lazy" />;
}
