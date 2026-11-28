import { useEffect, useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { SwarmSnapshot } from '../lib/agents-state';
import { agentStatus } from '../lib/agents-state';
import { graphPlayback, roleLabel, swarmEdges } from './swarm-view';
import SwarmPostBody from './SwarmPostBody';

export default function SwarmGraph({ snapshot, live, zh, onBoard, onSequence, directory }: { snapshot: SwarmSnapshot; live: boolean; zh: boolean; onBoard: (member: string) => void; onSequence: (sequence: number) => void; directory?: string }) {
  const [selected, setSelected] = useState('coordinator'), [showAll, setShowAll] = useState(false);
  const task = snapshot.members.find(member => member.role === 'coordinator')?.sessionFile ?? snapshot.title;
  const [playback, setPlayback] = useState({ task, live: true, index: snapshot.messages.length });
  const cursor = graphPlayback(playback, task, snapshot.messages.length);
  useEffect(() => { setPlayback({ task, live: true, index: snapshot.messages.length }); }, [task]);
  const currentPost = cursor.index ? snapshot.messages[cursor.index - 1] : undefined;
  const showStatus = live && cursor.live && snapshot.enabled;
  const marker = useId().replaceAll(':', '');
  const posts = useMemo(() => snapshot.messages.slice(0, cursor.index), [snapshot.messages, cursor.index]);
  const edges = useMemo(() => swarmEdges(posts, snapshot.members), [posts, snapshot.members]);
  const linked = new Set(posts.flatMap(post => [post.sender, ...post.recipients]));
  const members = snapshot.members.filter(member => showAll && cursor.live || showStatus && ['working', 'waiting', 'blocked'].includes(member.status) || linked.has(member.name));
  const center = members.find(member => member.name === selected) ?? members.find(member => member.role === 'coordinator') ?? members[0];
  const adjacent = edges.filter(edge => edge.from === center?.name || edge.to === center?.name || currentPost && edge.from === currentPost.sender && currentPost.recipients.includes(edge.to));
  const participants = new Set(currentPost ? [currentPost.sender, ...currentPost.recipients] : []);
  const linkedToFocus = new Set(adjacent.flatMap(edge => [edge.from, edge.to]));
  // 窄栏保留可聚焦的成员列表，图内优先放当前消息相关成员。
  const focusNeighbors = new Set(edges.flatMap(edge => edge.from === center?.name ? [edge.to] : edge.to === center?.name ? [edge.from] : []));
  const rank = (name: string) => name === currentPost?.sender ? 0 : focusNeighbors.has(name) ? 1 : linkedToFocus.has(name) || participants.has(name) ? 2 : 3;
  const nearby = members.filter(member => member !== center).sort((left, right) => rank(left.name) - rank(right.name));
  const plotted = center ? [center, ...nearby.slice(0, 6)] : [];
  const positioned = plotted.map((member, index) => {
    if (member === center) return { member, x: 240, y: 180 };
    const angle = 2 * Math.PI * (index - 1) / (plotted.length - 1) - Math.PI / 2;
    return { member, x: 240 + 160 * Math.cos(angle), y: 180 + 125 * Math.sin(angle) };
  });
  const positions = new Map(positioned.map(item => [item.member.name, item]));
  const visibleLinks = adjacent.filter(edge => positions.has(edge.from) && positions.has(edge.to));
  const move = (action: number | 'live') => setPlayback(graphPlayback(cursor, task, snapshot.messages.length, action));
  const latestLabel = live && snapshot.enabled ? zh ? '实时' : 'Live' : zh ? '最新消息' : 'Latest message';
  return <div className="swarm-graph-view"><div className="swarm-playback"><button className="icon-button" aria-label={zh ? '上一条消息' : 'Previous message'} disabled={!cursor.index} onClick={() => move(cursor.index - 1)}><ChevronLeft size={15} /></button><input aria-label={zh ? '消息回看进度' : 'Message playback position'} type="range" min={0} max={snapshot.messages.length} value={cursor.index} onChange={event => move(Number(event.target.value))} /><button className="icon-button" aria-label={zh ? '下一条消息' : 'Next message'} disabled={cursor.index === snapshot.messages.length} onClick={() => move(cursor.index + 1)}><ChevronRight size={15} /></button><button className={`quiet-button ${cursor.live ? 'active' : ''}`} onClick={() => move('live')}>{latestLabel}</button></div><div className="swarm-playback-caption"><strong>{currentPost ? `#${currentPost.seq}` : zh ? '消息起点' : 'Start'}<span>{cursor.index} / {snapshot.messages.length}</span></strong>{currentPost && <time dateTime={new Date(currentPost.createdAt).toISOString()}>{new Date(currentPost.createdAt).toLocaleTimeString(zh ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>}</div><div className="swarm-graph-controls">{cursor.live && <label><input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} />{zh ? '显示全部成员' : 'Show all members'}</label>}<span>{zh ? `${visibleLinks.length} / ${edges.length} 条消息关系` : `${visibleLinks.length} / ${edges.length} message links`}</span></div>
    {members.length ? <><svg viewBox="0 0 480 360" className="swarm-graph" aria-label={zh ? '成员通信关系' : 'Member communication graph'} role="group"><defs><marker id={marker} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" /></marker></defs>
      {visibleLinks.map(edge => {
        const from = positions.get(edge.from), to = positions.get(edge.to); if (!from || !to) return null;
        const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy), offset = 43 / length;
        const x1 = from.x + dx * offset, y1 = from.y + dy * offset, x2 = to.x - dx * offset, y2 = to.y - dy * offset;
        const bend = edges.some(item => item.from === edge.to && item.to === edge.from) ? 12 : 0;
        const cx = (x1 + x2) / 2 - dy / length * bend, cy = (y1 + y2) / 2 + dx / length * bend;
        const highlighted = currentPost?.sender === edge.from && currentPost.recipients.includes(edge.to);
        return <g key={`${edge.from}:${edge.to}`} className={`swarm-graph-edge ${highlighted ? 'current' : ''}`}><path d={`M${x1},${y1} Q${cx},${cy} ${x2},${y2}`} fill="none" markerEnd={`url(#${marker})`} strokeWidth={Math.min(3, 1 + Math.log2(edge.count + 1) / 2)} /><text x={cx - dy / length * 9} y={cy + dx / length * 9} textAnchor="middle">{edge.count}</text><title>{`${edge.from} → ${edge.to}: ${edge.count}`}</title></g>;
      })}
      {positioned.map(({ member, x, y }) => <g key={member.id} className={`swarm-graph-node${member.name === center?.name ? ' selected' : ''}${participants.has(member.name) ? ' current' : ''}`} transform={`translate(${x},${y})`} role="button" tabIndex={0} aria-label={showStatus ? `${member.name}, ${agentStatus(member.status, zh)}` : member.name} aria-pressed={member.name === center?.name} onClick={() => setSelected(member.name)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(member.name); } }}><rect x="-57" y="-17" width="114" height="34" rx="8" />{showStatus && <circle cx="-44" cy="0" r="3" className={member.status} />}<text x="3" y="4" textAnchor="middle">{member.name.length > 15 ? `${member.name.slice(0, 14)}…` : member.name}</text><title>{`${member.name} · ${roleLabel(member.role, zh)}${showStatus ? ` · ${agentStatus(member.status, zh)}` : ''}`}</title></g>)}
    </svg><div className="swarm-graph-focus"><div><strong>@{center?.name}</strong>{center && <button className="quiet-button" onClick={() => onBoard(center.name)}>{zh ? '查看成员公告' : 'View member posts'}</button>}</div><span>{zh ? '连线数字为该方向的累计消息数。' : 'Link labels count posts in each direction.'}</span></div><div className="swarm-graph-members">{members.map(member => <button key={member.id} className="quiet-button" aria-pressed={center?.name === member.name} onClick={() => setSelected(member.name)}>{member.name}</button>)}</div></> : <p className="panel-empty">{zh ? '成员发布消息后会显示通信关系。' : 'Communication appears as members post.'}</p>}
    {currentPost && <article className="swarm-graph-post"><header><strong>#{currentPost.seq} · @{currentPost.sender}</strong><span>→ {currentPost.recipients.map(name => `@${name}`).join(' ') || (zh ? '公告板' : 'Board')}</span></header><SwarmPostBody text={currentPost.text} directory={directory} onReference={onSequence} hasReference={sequence => snapshot.messages.some(item => item.seq === sequence)} /><button className="quiet-button" onClick={() => onSequence(currentPost.seq)}>{zh ? '在看板查看原文' : 'Open post on board'}</button></article>}
  </div>;
}
