import { useEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

export function GenUIMath({ expression, display }: { expression: string; display?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setError('');
    void import('katex').then(katex => {
      if (!cancelled && ref.current) katex.default.render(expression, ref.current, { displayMode: !!display, throwOnError: true, trust: false });
    }).catch(error => { if (!cancelled) setError(String(error)); });
    return () => { cancelled = true; };
  }, [expression, display]);
  return <span className="genui-math" ref={ref}>{error ? <span role="alert">{error}</span> : expression}</span>;
}

export function GenUIMarkdownMath({ text, urlTransform, components }: { text: string; urlTransform: (url: string, key: string) => string; components: Components }) {
  return <ReactMarkdown urlTransform={urlTransform} remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={components}>{text}</ReactMarkdown>;
}

export function GenUIMap({ longitude, latitude, zoom, label }: { longitude: number; latitude: number; zoom?: number; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const map = useRef<import('maplibre-gl').Map | undefined>(undefined);
  const marker = useRef<import('maplibre-gl').Marker | undefined>(undefined);
  const popupCtor = useRef<typeof import('maplibre-gl').Popup | undefined>(undefined);
  const [error, setError] = useState('');
  const valid = Number.isFinite(longitude) && Number.isFinite(latitude);
  const location = useRef({ longitude: valid ? longitude : 0, latitude: valid ? latitude : 0, zoom, label });
  location.current = { longitude: valid ? longitude : 0, latitude: valid ? latitude : 0, zoom, label };
  useEffect(() => {
    let cancelled = false;
    void Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]).then(([module]) => {
      if (cancelled || !ref.current) return;
      const current = location.current;
      const view = new module.Map({ container: ref.current, center: [current.longitude, current.latitude], zoom: current.zoom ?? 10, style: { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© OpenStreetMap contributors' } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] } });
      map.current = view;
      popupCtor.current = module.Popup;
      marker.current = new module.Marker().setLngLat([current.longitude, current.latitude]).addTo(view);
      if (current.label) marker.current.setPopup(new module.Popup().setText(current.label));
      view.addControl(new module.NavigationControl());
      view.on('error', event => { if (!cancelled) setError(event.error.message); });
    }).catch(error => { if (!cancelled) setError(String(error)); });
    return () => { cancelled = true; marker.current?.remove(); map.current?.remove(); map.current = undefined; };
  }, []);
  useEffect(() => {
    if (!valid) return;
    map.current?.jumpTo({ center: [longitude, latitude], zoom: zoom ?? 10 });
    marker.current?.setLngLat([longitude, latitude]);
  }, [longitude, latitude, zoom, valid]);
  useEffect(() => {
    if (!marker.current || !popupCtor.current) return;
    marker.current.setPopup(label ? new popupCtor.current().setText(label) : null);
  }, [label]);
  return <figure className="genui-map"><div ref={ref} aria-label={label || '地图'} />{label && <figcaption>{label}</figcaption>}{error && <p role="alert">{error}</p>}</figure>;
}
