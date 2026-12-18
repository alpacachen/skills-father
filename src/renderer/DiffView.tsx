import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from './i18n';
import { Reading, useReview } from './review';
import { Button } from './ui';
import type { Comparison, FileDiff } from '../shared/types';

const pageSize = 100;
const fileStatus = { added: 'Added', changed: 'Modified', removed: 'Removed' } as const;
const reasons = {
  binary: 'Binary file',
  large: 'Too large to preview',
  mode: 'File metadata changed',
  sensitive: 'Preview hidden for a possible credential.',
} as const;

export function Lines({ diff }: { diff: FileDiff }) {
  const { t } = useLanguage();
  if (diff.kind !== 'text') return <p className="diff-note">{t(reasons[diff.kind])}</p>;
  return (
    <div className="diff-lines" tabIndex={0}>
      {diff.lines?.map((line, index) => (
        <div key={index} className="diff-line" data-change={line.kind}>
          <span aria-hidden="true">{line.before}</span>
          <span aria-hidden="true">{line.after}</span>
          <span>{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : line.kind === 'gap' ? '…' : ''}</span>
          <code>{line.text}{line.noNewline && <small title={t('No newline at end of file')}> ∅</small>}</code>
        </div>
      ))}
      {diff.truncated && <p className="diff-note">{t('Preview truncated')}</p>}
    </div>
  );
}

function DeferredDiff({ token, file }: { token: string; file: string }) {
  const result = useReview(JSON.stringify([token, file]), () => window.skillsFather.readUpdateDiff(token, file));
  return result.value ? <Lines diff={result.value} /> : <Reading {...result} />;
}

export function DiffView({ comparison, before, after }: { comparison: Comparison & { token?: string }; before?: string; after?: string }) {
  const { t } = useLanguage();
  const [opened, setOpened] = useState<string | null>(comparison.changes[0]?.path || null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const filter = query.trim().toLowerCase();
  const files = filter ? comparison.changes.filter((file) => file.path.toLowerCase().includes(filter)) : comparison.changes;
  const diffs = new Map(comparison.diffs.map((file) => [file.path, file]));
  if (comparison.previewTooLarge) return <p className="review-caption">{t('This skill is too large to preview.')}</p>;
  if (!comparison.changes.length) return <p className="review-caption">{t('Identical contents')}</p>;
  return (
    <div className="diff-view">
      <div className="review-line">
        <strong>{t('Changed files ({count})', { count: comparison.changes.length })}</strong>
        {before && <span className="diff-origin">− {before}</span>}
        {after && <span className="diff-target">+ {after}</span>}
      </div>
      {comparison.changes.length > pageSize && (
        <input type="search" className="input" aria-label={t('Search files')} placeholder={t('Search files')}
          value={query} onChange={(event) => { setQuery(event.target.value); setLimit(pageSize); }} />
      )}
      {!files.length && <p className="review-caption">{t('No matching files')}</p>}
      {files.slice(0, limit).map((file) => {
        const diff = diffs.get(file.path);
        const expanded = opened === file.path;
        return (
          <div key={file.path} className="diff-file">
            <button type="button" aria-expanded={expanded} onClick={() => setOpened(expanded ? null : file.path)}>
              <ChevronRight size={14} />
              <span>{file.path}</span><small data-status={file.status}>{t(fileStatus[file.status])}</small>
            </button>
            {expanded && (diff ? <Lines diff={diff} /> : comparison.token
              ? <DeferredDiff token={comparison.token} file={file.path} />
              : <p className="diff-note">{t('Preview truncated')}</p>)}
          </div>
        );
      })}
      {limit < files.length && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + pageSize)}>{t('Load more')}</Button>}
    </div>
  );
}
