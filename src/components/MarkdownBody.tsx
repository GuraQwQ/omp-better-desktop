import { useLayoutEffect, useMemo, useRef, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import ZoomableImage from './ZoomableImage';
import { LinkSource, TargetLink } from './LinkTargets';
import { safeGenUIUrl } from '../lib/genui';
import remarkGfm from 'remark-gfm';
import { linkUserFileMentions } from '../lib/file-mentions';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import CopyButton from './CopyButton';
import type { Copy } from '../lib/i18n';
import { revealStreamText } from '../lib/stream-reveal';

type WithNode<T extends 'a' | 'pre' | 'img'> = ComponentPropsWithoutRef<T> & { node?: unknown };
type MathNode = { type: string; value?: string; children?: MathNode[]; position?: { start: { offset?: number }; end: { offset?: number } }; data?: object };

function markdownMath(source: string) {
  return () => (tree: MathNode) => {
    const visit = (node: MathNode) => {
      if (!node.children) return;
      node.children = node.children.flatMap(child => {
        const start = child.position?.start.offset, end = child.position?.end.offset;
        if (start === undefined || end === undefined) { visit(child); return [child]; }
        const raw = source.slice(start, end);
        if (child.type === 'inlineMath' && /^\$\d/.test(raw) && /\d/.test(source[end] ?? '') && !/[\\=^_]/.test(child.value ?? '')) return [{ type: 'text', value: raw }];
        if (child.type !== 'text' || !child.value) { visit(child); return [child]; }
        const parts: MathNode[] = [];
        let offset = 0;
        for (const match of raw.matchAll(/(?<!\\)\\\((.+?)\\\)|(?<!\\)\\\[(.+?)\\\]/gs)) {
          const value = match[1] ?? match[2];
          const plain = match[0].replace(/\\([!-/:-@[-`{-~])/g, '$1');
          const index = child.value.indexOf(plain, offset);
          if (index === -1) continue;
          parts.push({ type: 'text', value: child.value.slice(offset, index) });
          parts.push({ type: 'inlineMath', value, data: { hName: 'code', hProperties: { className: ['language-math', match[2] ? 'math-display' : 'math-inline'] }, hChildren: [{ type: 'text', value }] } });
          offset = index + plain.length;
        }
        return parts.length ? [...parts, { type: 'text', value: child.value.slice(offset) }] : [child];
      });
    };
    visit(tree);
  };
}

// 代码块右上角的复制按钮，悬停或聚焦时才显示。
function CodeBlock({ t, children, ...props }: ComponentPropsWithoutRef<'pre'> & { t: Copy }) {
  const ref = useRef<HTMLPreElement>(null);
  return <div className="code-block"><pre ref={ref} {...props}>{children}</pre><CopyButton className="code-copy" size={12} label={t.copy} doneLabel={t.copied} source={() => ref.current?.textContent ?? ''} /></div>;
}

// 独立成块以便按需加载：react-markdown 与 remark-gfm 不进入主包。
export default function MarkdownBody({ text, t, live = false, sourceDirectory, fileMentions = false, inlineImages = true }: { text: string; t: Copy; live?: boolean; sourceDirectory?: string; fileMentions?: boolean; inlineImages?: boolean }) {
  const previous = useRef(text);
  const from = previous.current.length;
  const reveal = live && text.startsWith(previous.current) && from < text.length && document.documentElement.dataset.motion === 'rich' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  useLayoutEffect(() => { previous.current = text; }, [text]);
  const components = useMemo(() => ({
    a: ({ node: _node, ...props }: WithNode<'a'>) => <TargetLink {...props} target="_blank" rel="noreferrer" />,
    img: ({ node: _node, ...props }: WithNode<'img'>) => inlineImages ? <ZoomableImage {...props} /> : props.src ? <TargetLink href={props.src}>{props.alt || props.src}</TargetLink> : props.alt,
    pre: ({ node: _node, ...props }: WithNode<'pre'>) => <CodeBlock t={t} {...props} />,
  }), [t, inlineImages]);
  return <LinkSource directory={sourceDirectory}><ReactMarkdown urlTransform={(url, key) => key === 'src' ? safeGenUIUrl(url, true) ?? defaultUrlTransform(url) : key === 'href' && /^(?:file:|[a-z]:[\\/])/i.test(url) ? url : defaultUrlTransform(url)} remarkPlugins={[remarkGfm, remarkMath, markdownMath(text), ...(fileMentions ? [linkUserFileMentions] : []), ...(reveal ? [() => (tree: Parameters<typeof revealStreamText>[0]) => revealStreamText(tree, from, text)] : [])]} rehypePlugins={[rehypeKatex]} components={components}>{text}</ReactMarkdown></LinkSource>;
}
