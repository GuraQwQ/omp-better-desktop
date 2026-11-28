import { lazy, Suspense } from 'react';
import type { Copy } from '../lib/i18n';
import type { Message } from '../lib/types';
import ToolSteps from '../components/ToolSteps';
import DebugMessage from '../components/DebugMessage';
import { isSessionNotice, projectTranscript } from '../lib/transcript-items';

const MarkdownBody = lazy(() => import('../components/MarkdownBody'));
export default function AgentTranscript({ messages, t, zh, active = false, showDebugMessages = false }: { messages: Message[]; t: Copy; zh: boolean; active?: boolean; showDebugMessages?: boolean }) {
  return <>{projectTranscript(messages, showDebugMessages, active).map(item => {
    if (item.kind === 'tools') return <ToolSteps key={item.id} messages={item.messages} t={t} active={active} />;
    const { message } = item;
    if (isSessionNotice(message)) return <DebugMessage key={item.id} message={message} t={t} />;
    const blocks = Array.isArray(message.content) ? message.content.filter(Boolean) : [];
    const thinking = blocks.filter(block => block.type === 'thinking').map(block => block.thinking ?? '').join('\n');
    const text = typeof message.content === 'string' ? message.content : blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
    return <article key={item.id} className={`agent-message agent-message-${message.role}`}>
      <strong>{message.role === 'user' ? zh ? '输入' : 'Input' : message.role === 'assistant' ? zh ? '助手' : 'Assistant' : message.role}</strong>
      {thinking && <details className="agent-thinking"><summary>{t.thinking}</summary><pre>{thinking}</pre></details>}
      {text && <div className="agent-message-content"><Suspense fallback={<p>{t.loading}</p>}><MarkdownBody text={text} t={t} /></Suspense></div>}
    </article>;
  })}</>;
}
