import { action, createLibrary, defineComponent, FormNameContext, reactive, useFormName, useIsStreaming, useStateField, useTriggerAction, type ActionPlan, type ComponentRenderProps } from '@openuidev/react-lang';
import { createContext, lazy, Suspense, useContext, useId, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { z } from 'zod/v4';
import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, FileCode2, Search } from 'lucide-react';
import { GENUI_COMPONENTS, exposedGenUIFields, genUIRuntimeConfigurationKey, type GenUIConfiguration, type GenUIField } from '../lib/genui-config';
import { TargetLink } from './LinkTargets';
import { hasGenUIMath, isCurrencyDollarMatch, safeGenUIUrl } from '../lib/genui';
import { computeLineDiff } from '../lib/genui-diff';
import ZoomableImage from './ZoomableImage';
import GenUIDrawing from './GenUIDrawing';
import { genUIMediaUrl, type GenUIMedia } from '../lib/genui-media';
import type { Language } from '../lib/types';

export const GenUILanguage = createContext<Language>('zh');
export const GenUIMediaContext = createContext<GenUIMedia[]>([]);
export const GenUIHostContext = createContext<{ onOpenFile?: (path: string, line?: number) => void }>({});

const MathView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMath })));
const MarkdownMathView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMarkdownMath })));
const MapView = lazy(() => import('./genui-heavy').then(module => ({ default: module.GenUIMap })));
const DiagramView = lazy(() => import('./GenUIDiagram'));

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
    case 'series': value = z.array(z.object({ name: z.string(), values: z.array(z.number()) })); break;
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

type ChartSeries = { name: string; values: number[] };

function formatTick(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(abs < 1 ? 2 : 1);
}

function Chart({ type, labels, values, series, title, yLabel, language }: { type: string; labels: unknown; values: unknown; series?: unknown; title?: string; yLabel?: string; language: Language }) {
  const safeLabels = stringArray(labels);
  const zh = language === 'zh';
  const parsedSeries: ChartSeries[] = useMemo(() => {
    if (Array.isArray(series) && series.length) {
      return series
        .filter((item): item is { name?: unknown; values?: unknown } => !!item && typeof item === 'object')
        .map((item, idx) => ({
          name: String(item.name ?? `${zh ? '系列' : 'Series'} ${idx + 1}`),
          values: Array.isArray(item.values) ? item.values.slice(0, safeLabels.length).map(Number) : [],
        }))
        .filter(item => item.values.some(Number.isFinite));
    }
    const rawValues = Array.isArray(values) ? values : [];
    const entries = rawValues.slice(0, safeLabels.length).map(Number);
    return entries.some(Number.isFinite) ? [{ name: title || (zh ? '数值' : 'Value'), values: entries }] : [];
  }, [series, values, safeLabels.length, title, zh]);

  if (type === 'PieChart') {
    const rawValues = Array.isArray(values) ? values : [];
    const entries = rawValues.slice(0, safeLabels.length)
      .map((value, index) => ({ label: safeLabels[index], value: Number(value) }))
      .filter(item => Number.isFinite(item.value) && item.value > 0);
    const sum = entries.reduce((total, item) => total + item.value, 0);
    let angle = -Math.PI / 2;
    return <figure className="genui-chart">
      {title && <figcaption>{title}</figcaption>}
      <div className="genui-pie-layout">
        <svg viewBox="0 0 220 200" role="img" aria-label={title || type}>
          {entries.map(({ label, value }, index) => {
            const from = angle;
            angle += sum ? value / sum * Math.PI * 2 : 0;
            const pct = sum ? `${(value / sum * 100).toFixed(1)}%` : '0%';
            const path = `M110 100 L${110 + Math.cos(from) * 82} ${100 + Math.sin(from) * 82} A82 82 0 ${angle - from > Math.PI ? 1 : 0} 1 ${110 + Math.cos(angle) * 82} ${100 + Math.sin(angle) * 82} Z`;
            return sum === value
              ? <circle key={index} cx="110" cy="100" r="82" className={`genui-series-${index % 4}`}><title>{label}: {value} ({pct})</title></circle>
              : <path key={index} d={path} className={`genui-series-${index % 4}`}><title>{label}: {value} ({pct})</title></path>;
          })}
        </svg>
        <ul className="genui-chart-legend">{entries.map(({ label, value }, index) => (
          <li key={index}><span className={`genui-legend-dot genui-series-${index % 4}`} /><span>{label}</span><small>{value} ({sum ? (value / sum * 100).toFixed(1) : 0}%)</small></li>
        ))}</ul>
      </div>
    </figure>;
  }

  const validIndices = safeLabels
    .map((_, index) => index)
    .filter(index => parsedSeries.some(item => Number.isFinite(item.values[index])));
  const allNumbers = validIndices.flatMap(index => parsedSeries.map(item => item.values[index]).filter(Number.isFinite));
  const min = allNumbers.length ? Math.min(0, ...allNumbers) : 0;
  const max = allNumbers.length ? Math.max(0, ...allNumbers) : 1;
  const span = max - min || 1;
  const plotLeft = 48, plotRight = 468, plotTop = 18, plotBottom = 182;
  const plotW = plotRight - plotLeft, plotH = plotBottom - plotTop;
  const y = (value: number) => plotBottom - (value - min) / span * plotH;
  const baseline = y(0);
  const count = Math.max(1, validIndices.length);
  const step = plotW / count;
  const labelStride = Math.max(1, Math.ceil(count / 8));
  const ticks = [0, 1, 2, 3, 4].map(i => min + span * (i / 4));

  return <figure className="genui-chart">
    {title && <figcaption>{title}{yLabel ? ` (${yLabel})` : ''}</figcaption>}
    {parsedSeries.length > 1 && <ul className="genui-chart-legend genui-chart-legend-inline">{parsedSeries.map((item, idx) => (
      <li key={idx}><span className={`genui-legend-dot genui-series-${idx % 4}`} /><span>{item.name}</span></li>
    ))}</ul>}
    <svg viewBox="0 0 480 214" role="img" aria-label={title || type}>
      {ticks.map((tick, idx) => {
        const ty = y(tick);
        return <g key={idx}>
          <line x1={plotLeft} y1={ty} x2={plotRight} y2={ty} className="genui-gridline" />
          <text x={plotLeft - 6} y={ty + 3} textAnchor="end" className="genui-tick">{formatTick(tick)}</text>
        </g>;
      })}
      <line x1={plotLeft} y1={baseline} x2={plotRight} y2={baseline} className="genui-axis" />
      {type === 'LineChart' && parsedSeries.map((item, sIdx) => {
        const pts = validIndices
          .map((dataIndex, i) => ({ x: plotLeft + (i + 0.5) * step, v: item.values[dataIndex], label: safeLabels[dataIndex] }))
          .filter(point => Number.isFinite(point.v));
        return <g key={sIdx}>
          <polyline fill="none" className={`genui-line genui-stroke-${sIdx % 4}`} points={pts.map(p => `${p.x},${y(p.v)}`).join(' ')} />
          {pts.map((p, i) => <circle key={i} cx={p.x} cy={y(p.v)} r="3.2" className={`genui-series-${sIdx % 4}`}><title>{item.name} · {p.label}: {p.v}</title></circle>)}
        </g>;
      })}
      {type === 'BarChart' && validIndices.map((dataIndex, i) => {
        const groupPad = Math.min(8, step * 0.14);
        const barW = Math.max(2, (step - groupPad * 2) / Math.max(1, parsedSeries.length) - 1);
        return <g key={dataIndex}>
          {parsedSeries.map((item, sIdx) => {
            const val = item.values[dataIndex];
            if (!Number.isFinite(val)) return null;
            const bx = plotLeft + i * step + groupPad + sIdx * (barW + 1);
            return <rect key={sIdx} x={bx} y={Math.min(baseline, y(val))} width={barW} height={Math.max(1, Math.abs(baseline - y(val)))} rx={2} className={`genui-series-${sIdx % 4}`}>
              <title>{item.name} · {safeLabels[dataIndex]}: {val}</title>
            </rect>;
          })}
        </g>;
      })}
      {validIndices.map((dataIndex, i) => i % labelStride === 0 || i === validIndices.length - 1
        ? <text key={dataIndex} x={plotLeft + (i + 0.5) * step} y="202" textAnchor="middle">{safeLabels[dataIndex].slice(0, 12)}</text>
        : null)}
    </svg>
    <details><summary>{zh ? '数据' : 'Data'}</summary><table><thead><tr><th>{zh ? '项目' : 'Label'}</th>{parsedSeries.map((item, idx) => <th key={idx}>{item.name}</th>)}</tr></thead><tbody>{validIndices.map(dataIndex => <tr key={dataIndex}><th>{safeLabels[dataIndex]}</th>{parsedSeries.map((item, idx) => <td key={idx}>{Number.isFinite(item.values[dataIndex]) ? item.values[dataIndex] : '—'}</td>)}</tr>)}</tbody></table></details>
  </figure>;
}

function InteractiveTable({ columns, rows, caption, searchable, sortable = true, pageSize, language }: { columns: string[]; rows: unknown[]; caption?: string; searchable?: boolean; sortable?: boolean; pageSize?: number; language: Language }) {
  const zh = language === 'zh';
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ column: number; asc: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [copied, setCopied] = useState<'csv' | 'md' | ''>('');
  const normalizedRows = useMemo(() => rows.map(row => Array.isArray(row) ? row : [row]), [rows]);
  const showSearch = searchable ?? normalizedRows.length >= 6;
  const limit = typeof pageSize === 'number' && Number.isFinite(pageSize) && pageSize >= 1 ? Math.round(pageSize) : 25;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? normalizedRows.filter(row => row.some(cell => String(cell ?? '').toLowerCase().includes(q)))
      : normalizedRows;
    if (!sort) return list;
    return [...list].sort((a, b) => {
      const av = a[sort.column], bv = b[sort.column];
      const an = typeof av === 'number' ? av : Number(String(av ?? '').replace(/,/g, ''));
      const bn = typeof bv === 'number' ? bv : Number(String(bv ?? '').replace(/,/g, ''));
      const cmp = Number.isFinite(an) && Number.isFinite(bn) && String(av ?? '').trim() !== '' && String(bv ?? '').trim() !== ''
        ? an - bn
        : String(av ?? '').localeCompare(String(bv ?? ''), zh ? 'zh' : 'en', { numeric: true });
      return sort.asc ? cmp : -cmp;
    });
  }, [normalizedRows, query, sort, zh]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / limit));
  const safePage = Math.min(page, totalPages - 1);
  const visible = filtered.slice(safePage * limit, (safePage + 1) * limit);

  const copyTable = (format: 'csv' | 'md') => {
    const content = format === 'csv'
      ? [columns, ...filtered].map(row => row.map(cell => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',')).join('\n')
      : [`| ${columns.join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`, ...filtered.map(row => `| ${row.map(cell => String(cell ?? '').replaceAll('|', '\\|')).join(' | ')} |`)].join('\n');
    void navigator.clipboard?.writeText(content).then(() => {
      setCopied(format);
      setTimeout(() => setCopied(''), 1500);
    }).catch(() => {});
  };

  return <div className="genui-table-wrap">
    {(showSearch || filtered.length > 0) && <div className="genui-table-bar">
      {showSearch && <label className="genui-table-search"><Search size={13} aria-hidden="true" /><input type="search" value={query} placeholder={zh ? '筛选表格…' : 'Filter table…'} onChange={event => { setQuery(event.target.value); setPage(0); }} /></label>}
      <div className="genui-table-actions">
        <button type="button" className="quiet-button" onClick={() => copyTable('csv')}>{copied === 'csv' ? <Check size={12} /> : <Copy size={12} />}{zh ? 'CSV' : 'CSV'}</button>
        <button type="button" className="quiet-button" onClick={() => copyTable('md')}>{copied === 'md' ? <Check size={12} /> : <Copy size={12} />}{zh ? 'Markdown' : 'Markdown'}</button>
      </div>
    </div>}
    <div className="genui-table-scroll">
      <table>
        {caption && <caption>{caption}</caption>}
        <thead><tr>{columns.map((item, index) => (
          <th key={index}>
            {sortable
              ? <button type="button" className="genui-sort-btn" onClick={() => setSort(prev => prev?.column === index ? (prev.asc ? { column: index, asc: false } : null) : { column: index, asc: true })}>
                  <span>{item}</span>
                  {sort?.column === index && (sort.asc ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
                </button>
              : item}
          </th>
        ))}</tr></thead>
        <tbody>{visible.length ? visible.map((row, index) => (
          <tr key={index}>{row.map((cell, column) => <td key={column}>{String(cell ?? '')}</td>)}</tr>
        )) : <tr><td colSpan={Math.max(1, columns.length)} className="genui-table-empty">{zh ? '无匹配行' : 'No matching rows'}</td></tr>}</tbody>
      </table>
    </div>
    {totalPages > 1 && <div className="genui-table-pager">
      <small>{zh ? `第 ${safePage + 1} / ${totalPages} 页 · 共 ${filtered.length} 行` : `Page ${safePage + 1} / ${totalPages} · ${filtered.length} rows`}</small>
      <div>
        <button type="button" className="quiet-button" disabled={safePage === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>{zh ? '上一页' : 'Prev'}</button>
        <button type="button" className="quiet-button" disabled={safePage >= totalPages - 1} onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}>{zh ? '下一页' : 'Next'}</button>
      </div>
    </div>}
  </div>;
}

function DiffViewComponent({ before, after, title, initialMode = 'unified', language }: { before: string; after: string; title?: string; initialMode?: 'unified' | 'split'; language: Language }) {
  const zh = language === 'zh';
  const [mode, setMode] = useState<'unified' | 'split'>(initialMode === 'split' ? 'split' : 'unified');
  const lines = useMemo(() => computeLineDiff(before, after), [before, after]);
  const added = lines.filter(line => line.type === 'add').length;
  const removed = lines.filter(line => line.type === 'del').length;
  return <section className="genui-diff">
    <header className="genui-diff-head">
      <span>{title || (zh ? '差异对比' : 'Diff')}</span>
      <div>
        <span className="genui-diff-stat-add">+{added}</span>
        <span className="genui-diff-stat-del">-{removed}</span>
        <button type="button" className="quiet-button" onClick={() => setMode(m => m === 'unified' ? 'split' : 'unified')}>{mode === 'unified' ? (zh ? '并排视图' : 'Split') : (zh ? '合并视图' : 'Unified')}</button>
      </div>
    </header>
    {mode === 'unified' ? <div className="genui-diff-body">{lines.map((line, index) => (
      <div key={index} className={`genui-diff-line is-${line.type}`}>
        <span className="genui-diff-num">{line.oldLine ?? ''}</span>
        <span className="genui-diff-num">{line.newLine ?? ''}</span>
        <span className="genui-diff-sign">{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}</span>
        <code>{line.text}</code>
      </div>
    ))}</div> : <div className="genui-diff-split">
      <div>{lines.filter(line => line.type !== 'add').map((line, index) => <div key={index} className={`genui-diff-line is-${line.type}`}><span className="genui-diff-num">{line.oldLine ?? ''}</span><code>{line.text}</code></div>)}</div>
      <div>{lines.filter(line => line.type !== 'del').map((line, index) => <div key={index} className={`genui-diff-line is-${line.type}`}><span className="genui-diff-num">{line.newLine ?? ''}</span><code>{line.text}</code></div>)}</div>
    </div>}
  </section>;
}

function CodeSnippetComponent({ code, language: codeLang, path, startLine = 1, uiLanguage }: { code: string; language?: string; path?: string; startLine?: number; uiLanguage: Language }) {
  const { onOpenFile } = useContext(GenUIHostContext);
  const [copied, setCopied] = useState(false);
  const base = Number.isFinite(startLine) && startLine >= 1 ? Math.round(startLine) : 1;
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const zh = uiLanguage === 'zh';
  return <section className="genui-snippet">
    <header className="genui-snippet-head">
      {path && onOpenFile
        ? <button type="button" className="genui-file-link" onClick={() => onOpenFile(path, base)}><FileCode2 size={13} aria-hidden="true" /><span>{path}{base > 1 ? `:${base}` : ''}</span></button>
        : <span>{path || codeLang || 'code'}</span>}
      <button type="button" className="quiet-button" onClick={() => void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {})}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? (zh ? '已复制' : 'Copied') : (zh ? '复制' : 'Copy')}</button>
    </header>
    <pre><code>{lines.map((line, idx) => <span key={idx} className="genui-snippet-line"><span className="genui-snippet-num">{base + idx}</span><span>{line}</span></span>)}</code></pre>
  </section>;
}

function FileLinkComponent({ path, label, line }: { path: string; label?: string; line?: number }) {
  const { onOpenFile } = useContext(GenUIHostContext);
  const display = label || (line ? `${path}:${line}` : path);
  if (!onOpenFile || !path) return <code className="genui-file-inline">{display}</code>;
  return <button type="button" className="genui-file-link" onClick={() => onOpenFile(path, line)}><FileCode2 size={13} aria-hidden="true" /><span>{display}</span></button>;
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
    case 'Stat': return <div className="genui-stat"><small>{String(props.label ?? '')}</small><strong>{String(props.value ?? '')}</strong>{!!props.delta && <span className={`genui-badge genui-tone-${props.tone || 'neutral'}`}>{String(props.delta)}</span>}{!!props.hint && <p>{String(props.hint)}</p>}</div>;
    case 'Code': return <pre><code>{String(props.text ?? '')}</code></pre>;
    case 'CodeSnippet': return <CodeSnippetComponent code={String(props.code ?? '')} language={props.language as string | undefined} path={props.path as string | undefined} startLine={props.startLine as number | undefined} uiLanguage={language} />;
    case 'DiffView': return <DiffViewComponent before={String(props.before ?? '')} after={String(props.after ?? '')} title={props.title as string | undefined} initialMode={props.mode as 'unified' | 'split' | undefined} language={language} />;
    case 'FileLink': return <FileLinkComponent path={String(props.path ?? '')} label={props.label as string | undefined} line={typeof props.line === 'number' ? props.line : undefined} />;
    case 'Markdown': return <GenUIMarkdown text={String(props.text ?? '')} language={language} media={media} />;
    case 'Link': return <ExternalLink url={props.url} label={String(props.label ?? '')} />;
    case 'List': return <ul>{stringArray(props.items).map((item, index) => <li key={index}><FormulaText text={item} /></li>)}</ul>;
    case 'Button': return <ActionButton props={props} config={config} />;
    case 'Form': return <FormNameContext.Provider value={String(props.name || statementId || 'form')}><div className="genui-col">{children()}</div></FormNameContext.Provider>;
    case 'Table': return <InteractiveTable columns={stringArray(props.columns)} rows={Array.isArray(props.rows) ? props.rows : []} caption={props.caption as string | undefined} searchable={props.searchable as boolean | undefined} sortable={props.sortable as boolean | undefined} pageSize={props.pageSize as number | undefined} language={language} />;
    case 'LineChart': case 'BarChart': case 'PieChart': return <Chart language={language} type={name} labels={props.labels} values={props.values} series={props.series} title={props.title as string | undefined} yLabel={props.yLabel as string | undefined} />;
    case 'Diagram': return <Suspense fallback={<pre><code>{String(props.source ?? '')}</code></pre>}><DiagramView source={String(props.source ?? '')} title={props.title as string | undefined} language={language} /></Suspense>;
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
