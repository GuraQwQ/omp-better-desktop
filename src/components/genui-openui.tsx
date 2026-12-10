import { action, createLibrary, defineComponent, FormNameContext, reactive, useFormName, useIsStreaming, useStateField, useTriggerAction, type ActionPlan, type ComponentRenderProps } from '@openuidev/react-lang';
import { createContext, lazy, Suspense, useContext, useId, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { z } from 'zod/v4';
import { ChevronRight } from 'lucide-react';
import { GENUI_COMPONENTS, exposedGenUIFields, genUIRuntimeConfigurationKey, type GenUIConfiguration, type GenUIField } from '../lib/genui-config';
import { TargetLink } from './LinkTargets';
import { hasGenUIMath, isCurrencyDollarMatch, safeGenUIUrl } from '../lib/genui';
import ZoomableImage from './ZoomableImage';
import GenUIDrawing from './GenUIDrawing';
import { genUIMediaUrl, type GenUIMedia } from '../lib/genui-media';
import type { Language } from '../lib/types';

export const GenUILanguage = createContext<Language>('zh');
export const GenUIMediaContext = createContext<GenUIMedia[]>([]);

const MathView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMath })));
const MarkdownMathView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMarkdownMath })));
const MapView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMap })));

function FormulaText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let offset = 0;
  let key = 0;
  for (const match of text.matchAll(/(?<!\\)(\$\$[\s\S]+?\$\$|\$(?!\$)(?:\\.|[^$\n])+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g)) {
    const start = match.index ?? 0;
    const part = match[0];
    const after = text[start + part.length] ?? '';
    if (part.startsWith('$') && !part.startsWith('$$') && isCurrencyDollarMatch(part, after)) continue;
    if (start > offset) nodes.push(text.slice(offset, start));
    const size = part.startsWith('$$') || part.startsWith('\\') ? 2 : 1;
    nodes.push(<Suspense key={key++} fallback={part}><MathView expression={part.slice(size, -size)} display={part.startsWith('$$') || part.startsWith('\\[')} /></Suspense>);
    offset = start + part.length;
  }
  if (!nodes.length) return text;
  if (offset < text.length) nodes.push(text.slice(offset));
  return nodes;
}

const clamp = (value: unknown, fallback: number, minimum = 0, maximum = 64) => typeof value === 'number' && Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback;
const stringArray = (value: unknown): string[] => Array.isArray(value) ? value.map(item => String(item ?? '')) : [];

function schema(field: GenUIField, config: GenUIConfiguration): z.ZodType {
  let value: z.ZodType;
  switch (field.type) {
    case 'children': value = z.array(z.any()); break;
    case 'componentOrList': value = z.any(); break;
    case 'strings': value = z.array(z.string()); break;
    case 'numbers': value = z.array(z.number()); break;
    case 'rows': value = z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))); break;
    case 'number': value = z.number(); break;
    case 'boolean': value = z.boolean(); break;
    case 'reactiveString': value = z.string(); break;
    case 'reactiveNumber': value = z.number(); break;
    case 'reactiveBoolean': value = z.boolean(); break;
    case 'reactiveStrings': value = z.array(z.string()); break;
    case 'reactiveNumberOrRange': case 'numberOrRange': value = z.union([z.number(), z.tuple([z.number(), z.number()])]); break;
    case 'action': value = action(); break;
    default: value = field.type.includes('|') ? z.enum(field.type.split('|') as [string, ...string[]]) : z.string();
  }
  if (field.optional) value = value.optional();
  return config.features.state && field.type.startsWith('reactive') ? reactive(value) : value;
}

function Chart({ type, labels, values, title, language }: { type: string; labels: unknown; values: unknown; title?: string; language: Language }) {
  const safeLabels = stringArray(labels);
  const rawValues = Array.isArray(values) ? values : [];
  const entries = rawValues.slice(0, safeLabels.length)
    .map((value, index) => ({ label: safeLabels[index], value: Number(value) }))
    .filter(item => Number.isFinite(item.value));
  const data = entries.map(item => item.value);
  const min = data.length ? Math.min(0, ...data) : 0;
  const max = data.length ? Math.max(0, ...data) : 1;
  const span = max - min || 1;
  const y = (value: number) => 180 - (value - min) / span * 155;
  const width = 480, baseline = y(0), step = 440 / Math.max(1, entries.length);
  const sum = data.reduce((total, value) => total + Math.max(0, value), 0);
  let angle = 0;
  return <figure className="genui-chart">{title && <figcaption>{title}</figcaption>}<svg viewBox={`0 0 ${width} 210`} role="img" aria-label={title || type}>
    {type === 'PieChart' ? entries.map(({ label, value }, index) => {
      const from = angle; angle += sum ? Math.max(0, value) / sum * Math.PI * 2 : 0;
      const path = `M240 100 L${240 + Math.cos(from) * 80} ${100 + Math.sin(from) * 80} A80 80 0 ${angle - from > Math.PI ? 1 : 0} 1 ${240 + Math.cos(angle) * 80} ${100 + Math.sin(angle) * 80} Z`;
      return value > 0 && sum === value ? <circle key={index} cx="240" cy="100" r="80" className={`genui-series-${index % 4}`}><title>{label}: {value}</title></circle> : <path key={index} d={path} className={`genui-series-${index % 4}`}><title>{label}: {value}</title></path>;
    }) : <><line x1="20" y1={baseline} x2="460" y2={baseline} className="genui-axis" />{type === 'LineChart' && <polyline fill="none" className="genui-line" points={entries.map(({ value }, index) => `${20 + (index + .5) * step},${y(value)}`).join(' ')} />}{entries.map(({ label, value }, index) => <g key={index}><title>{label}: {value}</title>{type === 'BarChart' ? <rect x={20 + index * step + 3} y={Math.min(baseline, y(value))} width={Math.max(1, step - 6)} height={Math.max(1, Math.abs(baseline - y(value)))} className="genui-series-0" /> : <circle cx={20 + (index + .5) * step} cy={y(value)} r="3" className="genui-series-0" />}<text x={20 + (index + .5) * step} y="200" textAnchor="middle">{label.slice(0, 12)}</text></g>)}</>}
  </svg><details><summary>{language === 'zh' ? '数据' : 'Data'}</summary><table><tbody>{entries.map(({ label, value }, index) => <tr key={index}><th>{label}</th><td>{value}</td></tr>)}</tbody></table></details></figure>;
}

function Control({ name, props, config, statementId }: { name: string; props: Record<string, unknown>; config: GenUIConfiguration; statementId?: string }) {
  const options = name === 'Select' ? stringArray(props.options) : [];
  const defaultValue = (props.value ?? (name === 'Checkbox' ? false : name === 'Select' ? (options[0] ?? '') : '')) as string | number | boolean | null;
  const field = useStateField<string | number | boolean | null>(String(props.name || statementId || name), defaultValue);
  const streaming = useIsStreaming();
  const disabled = streaming || !config.features.state;
  const label = String(props.label ?? '');
  const value = field.value ?? defaultValue;
  const set = (next: string | number | boolean | null) => { if (!disabled) field.setValue(next); };
  let control: ReactNode;
  if (name === 'TextArea') control = <textarea rows={3} value={String(value)} disabled={disabled} onChange={event => set(event.target.value)} />;
  else if (name === 'Select') control = <select value={String(value)} disabled={disabled} onChange={event => set(event.target.value)}>{options.map(option => <option key={option} value={option}>{option}</option>)}</select>;
  else if (name === 'Checkbox') control = <input type="checkbox" checked={!!value} disabled={disabled} onChange={event => set(event.target.checked)} />;
  else control = <input type={name === 'NumberInput' ? 'number' : name === 'DatePicker' ? 'date' : 'text'} value={String(value)} placeholder={String(props.placeholder ?? '')} disabled={disabled} onChange={event => set(name === 'NumberInput' ? event.target.value === '' ? null : Number(event.target.value) : event.target.value)} />;
  return <label className={`genui-field ${name === 'Checkbox' ? 'genui-checkbox' : ''}`}><span>{label}</span>{control}</label>;
}

function SliderControl({ props, config, statementId, language }: { props: Record<string, unknown>; config: GenUIConfiguration; statementId?: string; language: Language }) {
  const id = useId(), streaming = useIsStreaming();
  const rawMin = Number(props.min), rawMax = Number(props.max);
  const safeMin = Number.isFinite(rawMin) ? rawMin : 0;
  const safeMax = Number.isFinite(rawMax) ? rawMax : Math.max(safeMin, 100);
  const min = Math.min(safeMin, safeMax), max = Math.max(safeMin, safeMax);
  const step = typeof props.step === 'number' && props.step > 0 && Number.isFinite(props.step) ? props.step : 1;
  // 滑轨按步序号定位，最后一个位置始终映射到声明的最大值。
  const intervals = (max - min) / step;
  const steps = Math.max(max > min ? 1 : 0, Math.ceil(intervals - Math.abs(intervals) * Number.EPSILON * 4));
  const decimals = Math.max(0, ...[min, step].map(value => { const [number, exponent] = String(value).split('e'); return (number.split('.')[1]?.length ?? 0) - Number(exponent ?? 0); }));
  const valueAt = (index: number) => { const value = min + index * step; return index >= steps ? max : decimals <= 100 ? Number(value.toFixed(decimals)) : value; };
  const indexOf = (value: unknown, fallback: number) => {
    const number = typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    const lower = Math.max(0, Math.min(steps, Math.floor((number - min) / step))), upper = Math.min(steps, lower + 1);
    return number - valueAt(lower) < valueAt(upper) - number ? lower : upper;
  };
  const field = useStateField(String(props.name || statementId || 'slider'), props.value ?? min);
  const rawRange = Array.isArray(field.value) && field.value.length >= 2 && Number.isFinite(Number(field.value[0])) && Number.isFinite(Number(field.value[1]))
    ? [Math.min(Number(field.value[0]), Number(field.value[1])), Math.max(Number(field.value[0]), Number(field.value[1]))] as [number, number]
    : undefined;
  const value = typeof field.value === 'number' && Number.isFinite(field.value) ? field.value : min;
  const disabled = streaming || !config.features.state;
  const label = String(props.label ?? ''), zh = language === 'zh';
  return <fieldset className="genui-field genui-slider" disabled={disabled}><legend>{label}</legend><div className="genui-slider-values">
    {rawRange ? rawRange.map((entry, index) => <label key={index}><span>{index === 0 ? zh ? '起点' : 'Start' : zh ? '终点' : 'End'}</span><input id={`${id}-${index}`} type="range" min={0} max={steps} step={1} value={indexOf(entry, min)} aria-valuemin={min} aria-valuemax={max} aria-valuenow={entry} aria-valuetext={String(entry)} aria-label={`${label} ${index === 0 ? zh ? '起点' : 'Start' : zh ? '终点' : 'End'}`} onChange={event => {
      const next = valueAt(Number(event.target.value)); field.setValue(index === 0 ? [Math.min(next, rawRange[1]), rawRange[1]] : [rawRange[0], Math.max(next, rawRange[0])]);
    }} /><output htmlFor={`${id}-${index}`}>{entry}</output></label>) : <label><input id={id} type="range" min={0} max={steps} step={1} value={indexOf(value, min)} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={String(value)} aria-label={label} onChange={event => field.setValue(valueAt(Number(event.target.value)))} /><output htmlFor={id}>{value}</output></label>}
  </div></fieldset>;
}

function SwitchGroup({ props, config, statementId }: { props: Record<string, unknown>; config: GenUIConfiguration; statementId?: string }) {
  const field = useStateField(String(props.name || statementId || 'switches'), props.value ?? []), streaming = useIsStreaming();
  const selected = Array.isArray(field.value) ? field.value : [];
  const options = [...new Set(stringArray(props.options))];
  return <fieldset className="genui-field genui-switch-group" disabled={streaming || !config.features.state}><legend>{String(props.label ?? '')}</legend>{options.map(option => <label className="genui-switch-option" key={option}><span>{option}</span><input className="capture-switch" type="checkbox" role="switch" checked={selected.includes(option)} onChange={event => field.setValue(event.target.checked ? [...selected, option] : selected.filter(value => value !== option))} /></label>)}</fieldset>;
}

function Tabs({ props, renderNode, statementId, config, language }: ComponentRenderProps & { config: GenUIConfiguration; language: Language }) {
  const id = useId(), streaming = useIsStreaming();
  const field = useStateField(String(props.name || statementId || 'tabs'), props.value ?? 0);
  const labels = stringArray(props.labels);
  const children = Array.isArray(props.children) ? props.children : [];
  const zh = language === 'zh';
  const count = Math.max(labels.length, children.length), selected = Math.round(clamp(field.value, 0, 0, Math.max(0, count - 1)));
  const disabled = streaming || !config.features.state;
  return <div className="genui-tabs"><div role="tablist" aria-label={String(props.name ?? '')} onKeyDown={event => {
    if (disabled || !count || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (selected + (event.key === 'ArrowRight' ? 1 : -1) + count) % count;
    field.setValue(next); event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }}>{Array.from({ length: count }, (_, index) => <button type="button" role="tab" key={index} id={`${id}-tab-${index}`} aria-controls={`${id}-panel-${index}`} aria-selected={selected === index} tabIndex={selected === index ? 0 : -1} disabled={disabled} onClick={() => field.setValue(index)}>{labels[index] ?? `${zh ? '标签页' : 'Tab'} ${index + 1}`}</button>)}</div>
    {Array.from({ length: count }, (_, index) => <div key={index} id={`${id}-panel-${index}`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`} hidden={selected !== index} tabIndex={0}>{index < children.length ? renderNode(children[index]) : <p>{zh ? '暂无内容。' : 'No content yet.'}</p>}</div>)}
  </div>;
}

function Accordion({ props, renderNode, statementId, config }: ComponentRenderProps & { config: GenUIConfiguration }) {
  const field = useStateField(String(props.name || statementId || 'accordion'), props.value ?? false), streaming = useIsStreaming();
  const disabled = streaming || !config.features.state;
  return <details className="genui-accordion" open={!!field.value} onToggle={event => { if (!disabled && event.currentTarget.open !== !!field.value) field.setValue(event.currentTarget.open); }}>
    <summary aria-disabled={disabled || undefined} onClick={event => { if (disabled) event.preventDefault(); }}><ChevronRight size={14} aria-hidden="true" />{String(props.label ?? '')}</summary><div>{renderNode(props.children)}</div>
  </details>;
}

function ActionButton({ props, config }: { props: Record<string, unknown>; config: GenUIConfiguration }) {
  const trigger = useTriggerAction(), form = useFormName(), streaming = useIsStreaming();
  return <button className="genui-button" type="button" disabled={streaming || !config.features.actions && !config.features.state} onClick={() => { if (props.action || config.features.actions) void trigger(String(props.label ?? ''), form, props.action as ActionPlan | undefined); }}>{String(props.label ?? '')}</button>;
}

function ExternalLink({ url, label }: { url: unknown; label: ReactNode }) {
  const target = safeGenUIUrl(url);
  return target ? <TargetLink className="genui-link" href={target} target="_blank" rel="noreferrer">{label}</TargetLink> : <span>{label}</span>;
}

function GenUIImage({ src, alt, source, zh }: { src?: string; alt: string; source?: unknown; zh: boolean }) {
  const [failed, setFailed] = useState(false);
  return <figure className="genui-media">
    {src && !failed ? <ZoomableImage loading="lazy" referrerPolicy="no-referrer" src={src} alt={alt} onError={() => setFailed(true)} /> : <span role="status">{alt || (zh ? '图片无法载入' : 'Image unavailable')}</span>}
    {!!safeGenUIUrl(source) && <figcaption><ExternalLink url={source} label={zh ? '图片来源' : 'Image source'} /></figcaption>}
  </figure>;
}

function GenUIMarkdown({ text, language, media }: { text: string; language: Language; media: GenUIMedia[] }) {
  const urlTransform = (url: string, key: string) => (key === 'src' ? genUIMediaUrl(url, 'image', media) : safeGenUIUrl(url)) ?? '';
  const components = {
    a: ({ href, children }: { href?: string; children?: ReactNode }) => <ExternalLink url={href} label={children} />,
    img: ({ src, alt }: { src?: string; alt?: string }) => <GenUIImage key={src} src={src} alt={alt ?? ''} zh={language === 'zh'} />,
  };
  if (hasGenUIMath(text)) {
    return <Suspense fallback={<ReactMarkdown urlTransform={urlTransform} remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>}><MarkdownMathView text={text} urlTransform={urlTransform} components={components} /></Suspense>;
  }
  return <ReactMarkdown urlTransform={urlTransform} remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>;
}

function renderComponent(name: string, renderProps: ComponentRenderProps, config: GenUIConfiguration, language: Language, media: GenUIMedia[]): ReactNode {
  const { props, renderNode, statementId } = renderProps;
  if (name === 'Tabs') return <Tabs {...renderProps} config={config} language={language} />;
  if (name === 'Accordion') return <Accordion {...renderProps} config={config} />;
  if (name === 'SwitchGroup') return <SwitchGroup props={props} config={config} statementId={statementId} />;
  if (name === 'Slider') return <SliderControl props={props} config={config} statementId={statementId} language={language} />;
  if (['Input', 'TextArea', 'NumberInput', 'Select', 'Checkbox', 'DatePicker'].includes(name)) return <Control name={name} props={props} config={config} statementId={statementId} />;
  const children = () => renderNode(props.children);
  switch (name) {
    case 'Col': case 'Row': case 'Grid': return <div className={`genui-${name.toLowerCase()}`} style={{ gap: clamp(props.gap, 12), ...(name === 'Grid' ? { gridTemplateColumns: `repeat(${Math.round(clamp(props.columns, 2, 1, 12))},minmax(0,1fr))` } : {}) }}>{children()}</div>;
    case 'Card': return <section className="genui-card">{!!props.title && <h3>{String(props.title)}</h3>}{children()}</section>;
    case 'Box': return <div style={{ padding: clamp(props.padding, 0) }}>{children()}</div>;
    case 'Divider': return <hr />;
    case 'Spacer': return <div style={{ height: clamp(props.size, 12) }} />;
    case 'Title': {
      const Heading = (['h1', 'h2', 'h3', 'h4'] as const)[Math.round(clamp(props.level, 2, 1, 4)) - 1];
      return <Heading><FormulaText text={String(props.text ?? '')} /></Heading>;
    }
    case 'Text': return <p><FormulaText text={String(props.text ?? '')} /></p>;
    case 'Caption': return <small><FormulaText text={String(props.text ?? '')} /></small>;
    case 'Badge': return <span className={`genui-badge genui-tone-${props.tone || 'neutral'}`}>{String(props.text ?? '')}</span>;
    case 'Code': return <pre><code>{String(props.text ?? '')}</code></pre>;
    case 'Markdown': return <GenUIMarkdown text={String(props.text ?? '')} language={language} media={media} />;
    case 'Link': return <ExternalLink url={props.url} label={String(props.label ?? '')} />;
    case 'List': return <ul>{stringArray(props.items).map((item, index) => <li key={index}><FormulaText text={item} /></li>)}</ul>;
    case 'Button': return <ActionButton props={props} config={config} />;
    case 'Form': return <FormNameContext.Provider value={String(props.name || statementId || 'form')}><div className="genui-col">{children()}</div></FormNameContext.Provider>;
    case 'Table': {
      const columns = stringArray(props.columns);
      const rows = Array.isArray(props.rows) ? props.rows : [];
      return <div className="genui-table-scroll"><table>{!!props.caption && <caption>{String(props.caption)}</caption>}<thead><tr>{columns.map((item, index) => <th key={index}>{item}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{(Array.isArray(row) ? row : [row]).map((cell, column) => <td key={column}>{String(cell ?? '')}</td>)}</tr>)}</tbody></table></div>;
    }
    case 'LineChart': case 'BarChart': case 'PieChart': return <Chart language={language} type={name} labels={props.labels} values={props.values} title={props.title as string | undefined} />;
    case 'Math': return <Suspense fallback={<code>{String(props.expression ?? '')}</code>}><MathView expression={String(props.expression ?? '')} display={props.display as boolean | undefined} /></Suspense>;
    case 'Map': return <Suspense fallback={<p role="status">{language === 'zh' ? '正在载入地图…' : 'Loading map…'}</p>}><MapView longitude={Number(props.longitude)} latitude={Number(props.latitude)} zoom={props.zoom as number | undefined} label={props.label as string | undefined} /></Suspense>;
    case 'Image': { const src = genUIMediaUrl(props.url, 'image', media); return <GenUIImage key={src} src={src} alt={String(props.alt ?? '')} source={props.source} zh={language === 'zh'} />; }
    case 'Svg': return <GenUIDrawing markup={String(props.markup ?? '')} alt={String(props.alt ?? '')} zh={language === 'zh'} />;
    case 'Video': { const src = genUIMediaUrl(props.url, 'video', media); return src ? <video controls preload="metadata" src={src} aria-label={String(props.title ?? '')} /> : <p role="status">{language === 'zh' ? '视频无法载入' : 'Video unavailable'} · {String(props.title ?? '')}</p>; }
    case 'Audio': return <audio controls preload="none" src={safeGenUIUrl(props.url)} aria-label={String(props.title ?? '')} />;
    default: return null;
  }
}

type GenUILibrary = ReturnType<typeof createLibrary>;
const libraryCache = new Map<string, GenUILibrary>();

export function createGenUILibrary(config: GenUIConfiguration) {
  const key = genUIRuntimeConfigurationKey(config);
  const cached = libraryCache.get(key);
  if (cached) {
    libraryCache.delete(key);
    libraryCache.set(key, cached);
    return cached;
  }
  const library = createLibrary({
    id: 'omp-genui.v1',
    components: GENUI_COMPONENTS.filter(item => config.components.includes(item.name)).map(item => defineComponent({
      name: item.name,
      description: item.label,
      props: z.object(Object.fromEntries(exposedGenUIFields(item, config).map(field => [field.name, schema(field, config)]))),
      component: function Component(renderProps) {
        const language = useContext(GenUILanguage);
        const media = useContext(GenUIMediaContext);
        return renderComponent(item.name, renderProps, config, language, media);
      },
    })),
  });
  libraryCache.set(key, library);
  if (libraryCache.size > 16) libraryCache.delete(libraryCache.keys().next().value!);
  return library;
}
