import { useMemo } from 'react';
import type { Language } from '../lib/types';

type FlowNode = { id: string; label: string; shape: 'rect' | 'round' | 'diamond' | 'circle' };
type FlowEdge = { from: string; to: string; label?: string; dashed?: boolean };
type SequenceMessage = { from: string; to: string; label: string; dashed?: boolean };

function parseFlowToken(raw: string): FlowNode | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === '[*]') return { id: '__start__', label: '●', shape: 'circle' };
  const patterns: Array<[RegExp, FlowNode['shape']]> = [
    [/^([A-Za-z0-9_.-]+)\(\(([\s\S]+?)\)\)$/, 'circle'],
    [/^([A-Za-z0-9_.-]+)\{([\s\S]+?)\}$/, 'diamond'],
    [/^([A-Za-z0-9_.-]+)\(([\s\S]+?)\)$/, 'round'],
    [/^([A-Za-z0-9_.-]+)\[([\s\S]+?)\]$/, 'rect'],
  ];
  for (const [regex, shape] of patterns) {
    const match = regex.exec(trimmed);
    if (match) return { id: match[1], label: match[2].replace(/^["']|["']$/g, '').trim(), shape };
  }
  const bare = /^([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (bare) return { id: bare[1], label: bare[1], shape: 'rect' };
  return null;
}

function parseDiagram(source: string) {
  const lines = source.replace(/\r\n/g, '\n').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('%%'));
  if (!lines.length) return null;
  const header = lines[0];

  if (/^sequenceDiagram\b/i.test(header)) {
    const participants: { id: string; label: string }[] = [];
    const ensure = (id: string, label?: string) => {
      const existing = participants.find(item => item.id === id);
      if (existing) { if (label) existing.label = label; return; }
      participants.push({ id, label: label || id });
    };
    const messages: SequenceMessage[] = [];
    for (const line of lines.slice(1)) {
      const part = /^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i.exec(line);
      if (part) { ensure(part[1], part[2]?.trim()); continue; }
      const msg = /^([A-Za-z0-9_.-]+)\s*(--?>>?|--?->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
      if (msg) {
        ensure(msg[1]);
        ensure(msg[3]);
        messages.push({ from: msg[1], to: msg[3], label: msg[4].trim(), dashed: msg[2].startsWith('--') });
      }
    }
    if (!participants.length) return null;
    return { kind: 'sequence' as const, participants, messages };
  }

  const flowMatch = /^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i.exec(header);
  const stateMatch = /^stateDiagram(?:-v2)?\b/i.test(header);
  if (!flowMatch && !stateMatch) return null;
  const direction = flowMatch ? flowMatch[1].toUpperCase() : 'TD';
  const horizontal = direction === 'LR' || direction === 'RL';
  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  let endCounter = 0;

  const upsert = (node: FlowNode) => {
    const existing = nodes.get(node.id);
    if (!existing || (existing.label === existing.id && node.label !== node.id)) nodes.set(node.id, node);
  };

  for (const line of lines.slice(1)) {
    if (/^(?:subgraph|end|classDef|class|style|direction)\b/i.test(line)) continue;
    const edgeMatch = /^(.+?)\s*(-->|-.->|==>|--\s+([^>-]+?)\s+-->|-->\|([^|]+)\|)\s*(.+?)(?:\s*:\s*(.+))?$/.exec(line);
    if (edgeMatch) {
      let left = parseFlowToken(edgeMatch[1]);
      let right = parseFlowToken(edgeMatch[5]);
      if (left && right) {
        if (stateMatch && right.id === '__start__') right = { id: `__end_${++endCounter}`, label: '◎', shape: 'circle' };
        upsert(left);
        upsert(right);
        const label = (edgeMatch[4] ?? edgeMatch[3] ?? edgeMatch[6] ?? '').trim() || undefined;
        edges.push({ from: left.id, to: right.id, label, dashed: edgeMatch[2].includes('.') });
        continue;
      }
    }
    const single = parseFlowToken(line);
    if (single) upsert(single);
  }
  if (!nodes.size) return null;

  // 拓扑分层布局：按入度为 0 的起点广度展开，环边不重复深化。
  const ids = [...nodes.keys()];
  const incoming = new Map<string, number>(ids.map(id => [id, 0]));
  const outgoing = new Map<string, string[]>(ids.map(id => [id, []]));
  for (const edge of edges) {
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }
  const level = new Map<string, number>();
  const queue = ids.filter(id => (incoming.get(id) ?? 0) === 0);
  if (!queue.length) queue.push(ids[0]);
  queue.forEach(id => level.set(id, 0));
  const seen = new Set<string>(queue);
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    const nextLevel = (level.get(current) ?? 0) + 1;
    for (const target of outgoing.get(current) ?? []) {
      if (!seen.has(target)) {
        seen.add(target);
        level.set(target, nextLevel);
        queue.push(target);
      } else if ((level.get(target) ?? 0) < nextLevel && nextLevel <= ids.length) {
        level.set(target, nextLevel);
      }
    }
  }
  for (const id of ids) if (!level.has(id)) level.set(id, 0);
  return { kind: 'flow' as const, horizontal, nodes: [...nodes.values()], edges, level };
}

export default function GenUIDiagram({ source, title, language }: { source: string; title?: string; language: Language }) {
  const parsed = useMemo(() => parseDiagram(source), [source]);
  const zh = language === 'zh';
  if (!parsed) {
    return <figure className="genui-diagram">
      {title && <figcaption>{title}</figcaption>}
      <pre><code>{source}</code></pre>
    </figure>;
  }

  if (parsed.kind === 'sequence') {
    const colW = 148, padX = 24, topY = 20, boxH = 34, stepY = 48;
    const width = Math.max(320, parsed.participants.length * colW + padX * 2);
    const height = topY + boxH + Math.max(1, parsed.messages.length) * stepY + 34;
    const xOf = (id: string) => padX + parsed.participants.findIndex(item => item.id === id) * colW + colW / 2;
    return <figure className="genui-diagram">
      {title && <figcaption>{title}</figcaption>}
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title || (zh ? '时序图' : 'Sequence diagram')}>
        <defs><marker id="genui-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" className="genui-diagram-arrow" /></marker></defs>
        {parsed.participants.map(part => {
          const cx = xOf(part.id);
          return <g key={part.id}>
            <line x1={cx} y1={topY + boxH} x2={cx} y2={height - 16} className="genui-diagram-lifeline" />
            <rect x={cx - 58} y={topY} width={116} height={boxH} rx={6} className="genui-diagram-node" />
            <text x={cx} y={topY + 21} textAnchor="middle" className="genui-diagram-text">{part.label.slice(0, 14)}</text>
          </g>;
        })}
        {parsed.messages.map((msg, index) => {
          const x1 = xOf(msg.from), x2 = xOf(msg.to), y = topY + boxH + 28 + index * stepY;
          const self = x1 === x2;
          return <g key={index}>
            {self
              ? <path d={`M${x1} ${y} H${x1 + 38} V${y + 18} H${x1 + 2}`} fill="none" className={`genui-diagram-edge${msg.dashed ? ' is-dashed' : ''}`} markerEnd="url(#genui-arrow)" />
              : <line x1={x1} y1={y} x2={x2 + (x2 > x1 ? -4 : 4)} y2={y} className={`genui-diagram-edge${msg.dashed ? ' is-dashed' : ''}`} markerEnd="url(#genui-arrow)" />}
            <text x={self ? x1 + 44 : (x1 + x2) / 2} y={y - 6} textAnchor={self ? 'start' : 'middle'} className="genui-diagram-edge-label">{msg.label.slice(0, 32)}</text>
          </g>;
        })}
      </svg>
    </figure>;
  }

  const layers = new Map<number, FlowNode[]>();
  for (const node of parsed.nodes) {
    const lv = parsed.level.get(node.id) ?? 0;
    layers.set(lv, [...(layers.get(lv) ?? []), node]);
  }
  const layerKeys = [...layers.keys()].sort((a, b) => a - b);
  const nodeW = 140, nodeH = 42, gapMain = 64, gapCross = 28, pad = 24;
  const maxPerLayer = Math.max(1, ...[...layers.values()].map(list => list.length));
  const mainSpan = layerKeys.length * (parsed.horizontal ? nodeW : nodeH) + Math.max(0, layerKeys.length - 1) * gapMain + pad * 2;
  const crossSpan = maxPerLayer * (parsed.horizontal ? nodeH : nodeW) + Math.max(0, maxPerLayer - 1) * gapCross + pad * 2;
  const width = parsed.horizontal ? mainSpan : Math.max(320, crossSpan);
  const height = parsed.horizontal ? Math.max(180, crossSpan) : mainSpan;
  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();

  layerKeys.forEach((lv, layerIndex) => {
    const list = layers.get(lv) ?? [];
    const totalCross = list.length * (parsed.horizontal ? nodeH : nodeW) + Math.max(0, list.length - 1) * gapCross;
    const offsetCross = ((parsed.horizontal ? height : width) - totalCross) / 2;
    list.forEach((node, index) => {
      const w = node.shape === 'circle' ? 36 : nodeW;
      const h = node.shape === 'circle' ? 36 : nodeH;
      if (parsed.horizontal) {
        const x = pad + layerIndex * (nodeW + gapMain) + (nodeW - w) / 2;
        const y = offsetCross + index * (nodeH + gapCross) + (nodeH - h) / 2;
        pos.set(node.id, { x, y, w, h });
      } else {
        const x = offsetCross + index * (nodeW + gapCross) + (nodeW - w) / 2;
        const y = pad + layerIndex * (nodeH + gapMain) + (nodeH - h) / 2;
        pos.set(node.id, { x, y, w, h });
      }
    });
  });

  return <figure className="genui-diagram">
    {title && <figcaption>{title}</figcaption>}
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title || (zh ? '流程图' : 'Flowchart')}>
      <defs><marker id="genui-flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" className="genui-diagram-arrow" /></marker></defs>
      {parsed.edges.map((edge, index) => {
        const from = pos.get(edge.from), to = pos.get(edge.to);
        if (!from || !to) return null;
        const x1 = parsed.horizontal ? from.x + from.w : from.x + from.w / 2;
        const y1 = parsed.horizontal ? from.y + from.h / 2 : from.y + from.h;
        const x2 = parsed.horizontal ? to.x : to.x + to.w / 2;
        const y2 = parsed.horizontal ? to.y + to.h / 2 : to.y;
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const d = parsed.horizontal
          ? `M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
          : `M${x1} ${y1} C${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
        return <g key={index}>
          <path d={d} fill="none" className={`genui-diagram-edge${edge.dashed ? ' is-dashed' : ''}`} markerEnd="url(#genui-flow-arrow)" />
          {edge.label && <text x={mx} y={my - 4} textAnchor="middle" className="genui-diagram-edge-label">{edge.label.slice(0, 18)}</text>}
        </g>;
      })}
      {parsed.nodes.map(node => {
        const box = pos.get(node.id)!;
        const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
        return <g key={node.id}>
          <title>{node.label}</title>
          {node.shape === 'circle'
            ? <circle cx={cx} cy={cy} r={box.w / 2} className="genui-diagram-node" />
            : node.shape === 'diamond'
              ? <polygon points={`${cx},${box.y} ${box.x + box.w},${cy} ${cx},${box.y + box.h} ${box.x},${cy}`} className="genui-diagram-node genui-diagram-decision" />
              : <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={node.shape === 'round' ? 18 : 6} className="genui-diagram-node" />}
          <text x={cx} y={cy + 4} textAnchor="middle" className="genui-diagram-text">{node.label.slice(0, 16)}</text>
        </g>;
      })}
    </svg>
  </figure>;
}
