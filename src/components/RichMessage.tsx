import { Fragment, lazy, Suspense, useMemo } from 'react';
import { extractGenUIBlocks, genUIRepairTarget, resolveGenUIVersions, type GenUIRepairs } from '../lib/genui';
import { normalizeGenUIConfiguration } from '../lib/genui-config';
import { copy } from '../lib/i18n';
import type { Language } from '../lib/types';
import MarkdownBody from './MarkdownBody';
import type { GenUIMedia } from '../lib/genui-media';
import type { PinnedGenUI } from './GenerativeUI';

const GenerativeUI = lazy(() => import('./GenerativeUI'));
export default function RichMessage({
  text,
  id,
  sessionId,
  sessionKey,
  cwd,
  language,
  configuration,
  onSend,
  onOpenFile,
  onPin,
  onOpenArtifacts,
  isStreaming = false,
  repairs = {},
  canReview,
  autoRepair,
  getReviewSession,
  media,
}: {
  text: string;
  id: string;
  sessionId?: string;
  sessionKey?: string;
  cwd: string;
  language: Language;
  configuration: unknown;
  onSend: (text: string) => Promise<void>;
  onOpenFile?: (path: string, line?: number) => void;
  onPin?: (item: PinnedGenUI) => void;
  onOpenArtifacts?: () => void;
  isStreaming?: boolean;
  repairs?: GenUIRepairs;
  canReview?: boolean;
  autoRepair?: boolean;
  getReviewSession?: () => Promise<string>;
  media?: GenUIMedia[];
}) {
  const config = normalizeGenUIConfiguration(configuration);
  const blocks = useMemo(() => config.enabled ? extractGenUIBlocks(text) : [], [text, config.enabled]);
  const t = copy(language);
  if (!blocks.length) return <MarkdownBody text={text} t={t} live={isStreaming} />;
  let offset = 0;
  const parts = blocks.map(block => {
    const before = text.slice(offset, block.start); offset = block.end;
    const blockId = `${id}-genui-${block.index}`;
    const target = genUIRepairTarget(block.source);
    const versions = resolveGenUIVersions(block, repairs[blockId]);
    const repaired = versions.length > 1 ? versions.at(-1) : undefined;
    const rendered = repaired ?? block;
    return <Fragment key={blockId}>
      {before.trim() && <MarkdownBody text={before} t={t} live={isStreaming} />}
      {target
        ? <p className="settings-hint" role="status">{rendered.complete ? (language === 'zh' ? '已就地更新原界面' : 'Original interface updated in place') : (language === 'zh' ? '正在更新界面…' : 'Updating interface…')}</p>
        : <Suspense fallback={<pre>{rendered.source}</pre>}>
            <GenerativeUI
              source={rendered.source}
              kind={rendered.kind}
              vector={rendered.vector}
              media={media}
              versions={versions}
              id={blockId}
              sessionId={sessionId}
              sessionKey={sessionKey}
              cwd={cwd}
              language={language}
              configuration={config}
              onSend={onSend}
              onOpenFile={onOpenFile}
              onPin={onPin}
              onOpenArtifacts={onOpenArtifacts}
              isStreaming={repaired ? !repaired.complete : isStreaming && !block.complete}
              repairReason={repairs[blockId]?.complete && !repaired ? (language === 'zh' ? '修订基于较早的源码版本，请基于当前版本重新生成。' : 'Revision targets an older source version. Regenerate from the current version.') : undefined}
              canReview={canReview && block.complete}
              autoRepair={autoRepair}
              blockIndex={block.index}
              getReviewSession={getReviewSession}
            />
          </Suspense>}
    </Fragment>;
  });
  const after = text.slice(offset);
  return <>{parts}{after.trim() && <MarkdownBody text={after} t={t} live={isStreaming} />}</>;
}
