import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { File } from 'lucide-react';
import InputMenuIcon from './InputMenuIcon';
import type { MenuOverride } from '../lib/input-menu';
import { request } from '../lib/bridge';
import { fileMentionAt, insertFileMention, matchingFiles } from '../lib/file-mentions';
import type { Copy } from '../lib/i18n';
import { completionKey, composingInput, insertSlashCommand, isComposableCommand, matchingSlashCommands, slashCommandAt, type SlashCompletion } from '../lib/slash-completions';
import type { CatalogEntry, Language } from '../lib/types';
import './composer-input.css';
import MotionPresence from './MotionPresence';
import FileName from './FileName';

export default function ComposerInput({ value, onChange, onSend, onRecall, disabled, cwd, t, textareaRef, commands = [], language, onCommandsOpen, overrides, openResource, standalone }: {
  value: string; onChange: (text: string) => void; onSend: () => void; onRecall?: () => void; disabled: boolean; cwd: string; t: Copy; textareaRef: RefObject<HTMLTextAreaElement | null>;
  commands?: CatalogEntry[]; overrides?: Record<string, MenuOverride>; language?: Language; onCommandsOpen?: () => void; openResource?: (entry: CatalogEntry) => void; standalone?: (command: string) => void;
}) {
  const [caret, setCaret] = useState(0);
  const newlineCaret = useRef<number | null>(null);
  useLayoutEffect(() => { if (newlineCaret.current !== null) { const next = newlineCaret.current; newlineCaret.current = null; textareaRef.current?.setSelectionRange(next, next); setCaret(next); } }, [value]);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const [listing, setListing] = useState<{ cwd: string; files: string[] } | null>(null);
  const [error, setError] = useState('');
  const [composing, setComposing] = useState(false);
  const composition = useRef(false);
  const compositionEndedAt = useRef(-Infinity);
  const onOpen = useRef(onCommandsOpen);
  onOpen.current = onCommandsOpen;
  const activeOption = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const available = !dismissed && !disabled && !composing;
  const mention = available && cwd ? fileMentionAt(value, caret) : null;
  const slash = available && !mention ? slashCommandAt(value, caret) : null;
  const uiLanguage = language ?? (/[\u3400-\u9fff]/.test(t.prompt) ? 'zh' : 'en');
  const commandItems = slash ? matchingSlashCommands(commands, slash.query, uiLanguage, overrides) : [];
  const files = listing?.cwd === cwd ? matchingFiles(listing.files, mention?.query ?? '') : [];
  const mentionOpen = !!mention;
  const slashOpen = !!slash;
  const open = mentionOpen || slashOpen;
  const count = mentionOpen ? files.length : commandItems.length;
  const groupLabels = uiLanguage === 'zh' ? { commands: '命令', skills: '技能', extensions: '扩展' } : { commands: 'Commands', skills: 'Skills', extensions: 'Extensions' };
  useEffect(() => {
    if (!mentionOpen) return;
    let cancelled = false;
    setError(''); setListing(null);
    void request('workspace.files', { cwd }).then(files => { if (!cancelled) setListing({ cwd, files }); }).catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : String(error)); });
    return () => { cancelled = true; };
  }, [cwd, mentionOpen]);
  useEffect(() => { if (slashOpen) onOpen.current?.(); }, [slashOpen]);
  useEffect(() => { setActive(0); }, [mention?.query, slash?.query, cwd]);
  useEffect(() => { setActive(previous => Math.min(previous, Math.max(0, count - 1))); }, [count]);
  useEffect(() => { activeOption.current?.scrollIntoView({ block: 'nearest' }); }, [active, count]);
  const choose = (path: string) => {
    if (!mention) return;
    const next = insertFileMention(value, mention, path);
    onChange(next.text); setDismissed(true);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(next.caret, next.caret); setCaret(next.caret); });
  };
  const chooseCommand = (item: SlashCompletion) => {
    if (!slash) return;
    if (item.entry.resource && openResource) {
      onChange(value.slice(0, slash.start) + value.slice(slash.end));
      setDismissed(true);
      openResource(item.entry);
      return;
    }
    if (standalone && !isComposableCommand(item.entry) && value.slice(0, slash.start).trim()) {
      onChange(value.slice(0, slash.start) + value.slice(slash.end));
      setDismissed(true);
      standalone(`/${item.token}`);
      return;
    }
    const next = insertSlashCommand(value, slash, item.token);
    onChange(next.text); setDismissed(true);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(next.caret, next.caret); setCaret(next.caret); });
  };
  return <div className="composer-input" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDismissed(true); }}>
    <MotionPresence open={mentionOpen}><div className="file-mention-menu ui-menu"><div className="file-mention-heading">{t.mentionFiles}</div><div id={menuId} role="listbox" aria-label={t.mentionFiles}>
      {files.map((path, index) => <button type="button" key={path} id={`${menuId}-${index}`} role="option" aria-selected={index === active} ref={index === active ? activeOption : undefined} className={index === active ? 'is-active' : ''} onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(path)}><File size={14} /><FileName value={path} /></button>)}
      {!files.length && <p role={error ? 'alert' : 'status'}>{error || (listing?.cwd === cwd ? t.noResults : t.loading)}</p>}
    </div></div></MotionPresence>
    <MotionPresence open={slashOpen}><div className="file-mention-menu slash-completion-menu ui-menu"><div className="file-mention-heading">{uiLanguage === 'zh' ? '命令与技能' : 'Commands & skills'}<span>↑ ↓　Tab ↵</span></div><div id={menuId} role="listbox" aria-label={uiLanguage === 'zh' ? '命令与技能' : 'Commands & skills'}>
      {commandItems.map((item, index) => { return <Fragment key={item.id}>{commandItems[index - 1]?.group !== item.group && <div className="slash-completion-group" role="presentation">{groupLabels[item.group]}</div>}<button type="button" id={`${menuId}-${index}`} role="option" aria-selected={index === active} ref={index === active ? activeOption : undefined} className={index === active ? 'is-active' : ''} title={item.description} onPointerDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => chooseCommand(item)}><InputMenuIcon icon={item.icon} svg={item.svg} fallback={item.group === 'skills' ? 'sparkles' : item.group === 'extensions' ? 'puzzle' : 'command'} /><span className="slash-completion-copy"><strong>{item.label === item.token ? `/${item.token}` : item.label}{!item.entry.resource && item.label !== item.token && <span className="input-menu-alias">/{item.token}</span>}</strong>{item.description && <small>{item.description}</small>}</span></button></Fragment>; })}
      {!commandItems.length && <p role="status">{t.noResults}</p>}
    </div></div></MotionPresence>
    <textarea ref={textareaRef} disabled={disabled} rows={2} value={value} aria-label={t.prompt} placeholder={t.prompt} title={t.mentionHint} aria-autocomplete="list" aria-controls={open ? menuId : undefined} aria-activedescendant={open && count ? `${menuId}-${Math.min(active, count - 1)}` : undefined}
      onChange={event => { onChange(event.target.value); setCaret(event.target.selectionStart); setDismissed(false); }}
      onSelect={event => setCaret(event.currentTarget.selectionStart)} onFocus={event => { setCaret(event.currentTarget.selectionStart); setDismissed(false); }}
      onCompositionStart={() => { composition.current = true; setComposing(true); }}
      onCompositionEnd={event => { composition.current = false; compositionEndedAt.current = performance.now(); setComposing(false); setCaret(event.currentTarget.selectionStart); }}
      onKeyDown={event => {
        if (composingInput(event.nativeEvent, composition.current)) return;
        if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && performance.now() - compositionEndedAt.current < 500) { event.preventDefault(); compositionEndedAt.current = -Infinity; return; }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.altKey)) {
          event.preventDefault(); event.stopPropagation();
          compositionEndedAt.current = -Infinity;
          const start = event.currentTarget.selectionStart, end = event.currentTarget.selectionEnd;
          newlineCaret.current = start + 1;
          onChange(value.slice(0, start) + '\n' + value.slice(end)); setDismissed(true);
          return;
        }
        const action = open ? completionKey(event, count) : undefined;
        if (action) {
          event.preventDefault(); event.stopPropagation();
          if (action === 'dismiss') setDismissed(true);
          else if (action === 'choose') { if (mentionOpen) choose(files[active] ?? files[0]); else chooseCommand(commandItems[active] ?? commandItems[0]); }
          else if (count) setActive(previous => (previous + (action === 'next' ? 1 : -1) + count) % count);
        }
        else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSend(); }
        else if (event.key === 'ArrowUp' && !value && onRecall) { event.preventDefault(); onRecall(); }
      }} />
  </div>;
}
