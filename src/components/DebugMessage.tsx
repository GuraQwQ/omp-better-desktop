import { ChevronRight } from 'lucide-react';
import { messageText } from '../lib/session-state';
import type { Copy } from '../lib/i18n';
import type { Message } from '../lib/types';

export default function DebugMessage({ message, t }: { message: Message; t: Copy }) {
  const body = message.role === 'fileMention' ? (message.files ?? []).map((file: { path?: string }) => file.path).filter(Boolean).join('\n') : message.summary || messageText(message);
  return <article data-message-id={message.id} className="message message-notice">
    <details><summary><ChevronRight size={12} aria-hidden="true" />{t.sessionNotice}{' · '}{message.customType || message.role}</summary>
      <pre data-reference-message-id={message.id} data-reference-kind="text">{body}</pre>
    </details>
  </article>;
}
