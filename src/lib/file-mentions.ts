export function fileMentionAt(text: string, caret: number) {
  const match = /(?:^|\s)@([^\s@"]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, end: caret, query: match[1] } : null;
}

export function matchingFiles(files: string[], query: string): string[] {
  const needle = query.toLowerCase().replaceAll('\\', '/');
  const score = (path: string) => path.split('/').at(-1)!.toLowerCase().startsWith(needle) ? 0 : path.toLowerCase().startsWith(needle) ? 1 : 2;
  return [...new Set(files)].filter(path => path.toLowerCase().includes(needle)).sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, 30);
}

export function insertFileMention(text: string, range: { start: number; end: number }, path: string) {
  const reference = `@"${path.replaceAll('\\', '/').replaceAll('"', '\\"')}" `;
  return { text: text.slice(0, range.start) + reference + text.slice(range.end), caret: range.start + reference.length };
}

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };

export function linkUserFileMentions() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      if (node.type === 'link' || node.type === 'linkReference' || !node.children) return;
      node.children = node.children.flatMap(child => {
        if (child.type !== 'text' || !child.value) { visit(child); return child; }
        const parts: MarkdownNode[] = [];
        let offset = 0;
        for (const match of child.value.matchAll(/(^|[\s([{])@(?:"([^"\n]+)"|'([^'\n]+)'|([^\s@<>"']+))/g)) {
          const path = (match[2] ?? match[3] ?? match[4].replace(/[)\]}>.,;:!?]+$/g, '')).replaceAll('\\', '/');
          if (!path || /:\/\//.test(path) || (!match[2] && !match[3] && !/[/.]/.test(path))) continue;
          const start = match.index + match[1].length;
          const label = path.split('/').filter(Boolean).at(-1) ?? path;
          const url = path.split('/').map((part, index) => index === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/');
          parts.push({ type: 'text', value: child.value.slice(offset, start) }, { type: 'link', url, children: [{ type: 'text', value: `@${label}` }] });
          offset = match.index + match[0].length - (match[4] ? match[4].length - path.length : 0);
        }
        if (!parts.length) return child;
        return [...parts, { type: 'text', value: child.value.slice(offset) }];
      });
    };
    visit(tree);
  };
}
