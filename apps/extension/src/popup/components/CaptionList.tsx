import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { truncateText } from '@shared/utils';
import type {
  CaptionProcessingResult,
  CaptionResult,
  ImageCandidate,
  ScanIssue,
  ScanSummary
} from '@shared/types';

interface CaptionListProps {
  summary: ScanSummary | null;
  results: CaptionProcessingResult[];
  autoInjectEnabled: boolean;
  focusSignal?: number;
  focusTargetCandidateId?: string | null;
  emptyStateVariant?: 'default' | 'no-current-image';
  onCopyCaption: (caption: string) => Promise<void>;
  onApplyCaption: (caption: CaptionResult) => Promise<void>;
  onRetryFailed: () => Promise<void>;
}

interface ResultRow {
  candidate: ImageCandidate;
  issue?: ScanIssue;
  result?: CaptionProcessingResult;
  status: 'needs-attention' | 'applied' | 'failed' | 'skipped' | 'ready';
}

function SummaryInline({
  totalImages,
  missingAltCount,
  weakAltCount
}: {
  totalImages: number;
  missingAltCount: number;
  weakAltCount: number;
}) {
  return (
    <div className="results-summary-inline" aria-label="Result summary">
      <div className="results-summary-chip">
        <span className="results-summary-chip-label">Images</span>
        <span className="results-summary-chip-value">{totalImages}</span>
      </div>
      <div className="results-summary-chip">
        <span className="results-summary-chip-label">Missing</span>
        <span className="results-summary-chip-value">{missingAltCount}</span>
      </div>
      <div className="results-summary-chip">
        <span className="results-summary-chip-label">Weak</span>
        <span className="results-summary-chip-value">{weakAltCount}</span>
      </div>
    </div>
  );
}

function buildResultRows(summary: ScanSummary, results: CaptionProcessingResult[]): ResultRow[] {
  const issuesById = new Map(summary.issues.map((issue) => [issue.candidateId, issue]));
  const resultsById = new Map(results.map((result) => [result.candidateId, result]));
  const rows: ResultRow[] = [];

  for (const candidate of summary.candidates) {
    const issue = issuesById.get(candidate.id);
    const result = resultsById.get(candidate.id);

    if (!issue && !result) {
      continue;
    }

    let status: ResultRow['status'] = 'needs-attention';

    if (result?.status === 'applied') {
      status = 'applied';
    } else if (result?.status === 'failed') {
      status = 'failed';
    } else if (result?.status === 'skipped') {
      status = 'skipped';
    } else if (result?.status === 'generated') {
      status = 'ready';
    }

    rows.push({
      candidate,
      issue,
      result,
      status
    });
  }

  return rows;
}

function getStatusLabel(status: ResultRow['status']): string {
  switch (status) {
    case 'applied':
      return 'Applied to page';
    case 'failed':
      return 'Generation failed';
    case 'skipped':
      return 'Skipped';
    case 'ready':
      return 'Ready to review';
    default:
      return 'Needs attention';
  }
}

function getStatusClassName(status: ResultRow['status']): string {
  switch (status) {
    case 'applied':
      return 'status-badge status-badge-success';
    case 'failed':
      return 'status-badge status-badge-error';
    case 'skipped':
      return 'status-badge status-badge-neutral';
    case 'ready':
      return 'status-badge status-badge-info';
    default:
      return 'status-badge status-badge-warning';
  }
}

function getConfidenceClassName(confidence: CaptionResult['confidence']): string {
  switch (confidence) {
    case 'high':
      return 'confidence-badge confidence-badge-high';
    case 'medium':
      return 'confidence-badge confidence-badge-medium';
    default:
      return 'confidence-badge confidence-badge-low';
  }
}

function getConfidenceLabel(confidence: CaptionResult['confidence']): string {
  switch (confidence) {
    case 'high':
      return 'Safe to apply';
    case 'medium':
      return 'Review recommended';
    default:
      return 'Low confidence';
  }
}

function getIssueLabel(issue?: ScanIssue): string | null {
  if (!issue) return null;
  return issue.type === 'missing-alt' ? 'Missing alt text' : 'Weak alt text';
}

function getDisplayTitle(candidate: ImageCandidate): string {
  return (
    candidate.context.nearestHeading ||
    candidate.context.linkText ||
    candidate.context.figureCaption ||
    candidate.context.pageTitle ||
    'Image needing attention'
  );
}

function getCurrentCaption(candidate: ImageCandidate): string {
  return candidate.alt?.trim() || 'No caption currently exists.';
}

function getContextLine(candidate: ImageCandidate): string {
  return (
    candidate.context.nearestHeading ||
    candidate.context.figureCaption ||
    candidate.context.linkText ||
    candidate.context.surroundingText ||
    candidate.context.pageTitle ||
    'Limited nearby context was found on this page.'
  );
}

function getContextStrength(candidate: ImageCandidate): 'strong' | 'medium' | 'limited' {
  let score = 0;

  if (candidate.context.nearestHeading) score += 2;
  if (candidate.context.figureCaption) score += 2;
  if (candidate.context.surroundingText) score += 1;
  if (candidate.context.linkText) score += 1;
  if (candidate.context.pageTitle) score += 1;

  if (score >= 4) return 'strong';
  if (score >= 2) return 'medium';
  return 'limited';
}

function getContextStrengthLabel(candidate: ImageCandidate): string {
  const strength = getContextStrength(candidate);
  if (strength === 'strong') return 'Strong context';
  if (strength === 'medium') return 'Medium context';
  return 'Limited context';
}

function getContextStrengthClassName(candidate: ImageCandidate): string {
  const strength = getContextStrength(candidate);
  if (strength === 'strong') return 'context-strength-badge context-strength-badge-strong';
  if (strength === 'medium') return 'context-strength-badge context-strength-badge-medium';
  return 'context-strength-badge context-strength-badge-limited';
}

function getAssistantSummaryText(summary: ScanSummary, results: CaptionProcessingResult[], dismissedCount: number): string {
  const readyCount = results.filter((result) => result.status === 'generated').length;
  const appliedCount = results.filter((result) => result.status === 'applied').length;
  const failedCount = results.filter((result) => result.status === 'failed').length;

  if (summary.issues.length === 0) {
    return 'This page looks good. No missing or weak image descriptions were found in the selected scan scope.';
  }

  return `${summary.issues.length} images need attention. ${readyCount} ready to review, ${appliedCount} applied, ${failedCount} failed${dismissedCount > 0 ? `, ${dismissedCount} dismissed for this session` : ''}.`;
}

interface ResultItemProps {
  row: ResultRow;
  autoInjectEnabled: boolean;
  isDismissed: boolean;
  isCurrentImage: boolean;
  editedCaption: string;
  cardRef?: (element: HTMLLIElement | null) => void;
  onChangeCaption: (candidateId: string, value: string) => void;
  onCopyCaption: (caption: string) => Promise<void>;
  onApplyCaption: (caption: CaptionResult) => Promise<void>;
  onDismiss: (candidateId: string) => void;
}

function ResultItem({
  row,
  autoInjectEnabled,
  isDismissed,
  isCurrentImage,
  editedCaption,
  cardRef,
  onChangeCaption,
  onCopyCaption,
  onApplyCaption,
  onDismiss
}: ResultItemProps) {
  const { candidate, result, issue, status } = row;
  const actionCaption: CaptionResult | null = result?.caption ?? null;
  const showActions = status === 'ready' && Boolean(actionCaption) && !autoInjectEnabled;
  const reasonPanelId = `${useId()}-${candidate.id}-reason`;
  const [isReasonOpen, setIsReasonOpen] = useState(false);

  if (isDismissed) {
    return null;
  }

  const reasonText =
    actionCaption?.reason?.trim() ||
    'The caption was generated from the image and whatever nearby page context was available.';
  const statusMessage =
    status === 'failed' || status === 'skipped'
      ? result?.message
      : status === 'needs-attention'
        ? issue?.message
        : null;

  const handleApply = async () => {
    if (!actionCaption) return;

    await onApplyCaption({
      ...actionCaption,
      suggestedAlt: editedCaption.trim() || actionCaption.suggestedAlt
    });
  };

  return (
    <li
      ref={cardRef}
      className={isCurrentImage ? 'result-item result-item-current' : 'result-item'}
      tabIndex={isCurrentImage ? -1 : undefined}
      aria-label={isCurrentImage ? `Current image result: ${getDisplayTitle(candidate)}` : undefined}
    >
      <div className="result-card-topbar">
        <div className="result-pill-row" aria-label="Image status and labels">
          {isCurrentImage ? <span className="current-image-badge">Current image</span> : null}
          <span className={getStatusClassName(status)}>{getStatusLabel(status)}</span>
          {issue ? <span className="meta-pill">{getIssueLabel(issue)}</span> : null}
          <span className={getContextStrengthClassName(candidate)}>{getContextStrengthLabel(candidate)}</span>
          {actionCaption ? (
            <span className={getConfidenceClassName(actionCaption.confidence)}>
              {getConfidenceLabel(actionCaption.confidence)}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          className="icon-dismiss-button"
          onClick={() => onDismiss(candidate.id)}
          aria-label={`Dismiss ${getDisplayTitle(candidate)} from this session`}
          title="Dismiss this card"
        >
          ×
        </button>
      </div>

      <div className="result-top-row">
        <div className="result-thumbnail-wrap" aria-hidden="true">
          <img className="result-thumbnail" src={candidate.src} alt="" />
        </div>

        <div className="result-meta">
          <p className="result-title">{truncateText(getDisplayTitle(candidate), 90)}</p>
          <p className="muted-small result-context-line">
            Context: {truncateText(getContextLine(candidate), 120)}
          </p>
          <p className="muted-small result-current-caption">
            Current caption: {truncateText(getCurrentCaption(candidate), 120)}
          </p>
        </div>
      </div>

      <div className="result-body">
        {actionCaption ? (
          <>
            <label className="result-field-label" htmlFor={`caption-edit-${candidate.id}`}>
              Suggested caption
            </label>
            <textarea
              id={`caption-edit-${candidate.id}`}
              className="result-caption-input"
              value={editedCaption}
              onChange={(event) => onChangeCaption(candidate.id, event.target.value)}
              rows={3}
            />

            <button
              type="button"
              className="why-caption-toggle"
              aria-expanded={isReasonOpen}
              aria-controls={reasonPanelId}
              onClick={() => setIsReasonOpen((value) => !value)}
            >
              {isReasonOpen ? 'Hide why this caption' : 'Why this caption?'}
            </button>

            {isReasonOpen ? (
              <div id={reasonPanelId} className="why-caption-panel">
                <p className="muted-small">{reasonText}</p>
              </div>
            ) : null}
          </>
        ) : (
          <p className="result-caption">No generated caption yet.</p>
        )}

        {statusMessage ? <p className="muted-small result-message">{statusMessage}</p> : null}

        {showActions && actionCaption ? (
          <div className="button-row result-actions">
            <button
              className="secondary-button"
              onClick={() => void onCopyCaption(editedCaption.trim() || actionCaption.suggestedAlt)}
            >
              Copy
            </button>
            <button className="primary-button" onClick={() => void handleApply()}>
              Apply
            </button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function CaptionList({
  summary,
  results,
  autoInjectEnabled,
  focusSignal = 0,
  focusTargetCandidateId = null,
  emptyStateVariant = 'default',
  onCopyCaption,
  onApplyCaption,
  onRetryFailed
}: CaptionListProps) {
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [editedCaptions, setEditedCaptions] = useState<Record<string, string>>({});
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const focusedCardRef = useRef<HTMLLIElement | null>(null);
  const handledFocusKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setDismissedIds([]);
  }, [summary]);

  useEffect(() => {
    setEditedCaptions((current) => {
      const next = { ...current };

      for (const result of results) {
        const suggestedAlt = result.caption?.suggestedAlt;
        if (!suggestedAlt) continue;

        if (!next[result.candidateId]) {
          next[result.candidateId] = suggestedAlt;
        }
      }

      return next;
    });
  }, [results]);

  useEffect(() => {
  if (!summary || focusSignal <= 0) return;

  const focusKey = `${focusSignal}:${focusTargetCandidateId ?? 'results-heading'}`;
  if (handledFocusKeyRef.current === focusKey) {
    return;
  }

  handledFocusKeyRef.current = focusKey;

  if (focusTargetCandidateId && focusedCardRef.current) {
    const target = focusedCardRef.current;

    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }

    window.requestAnimationFrame(() => {
      target.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'auto'
      });
    });

    return;
  }

  try {
    headingRef.current?.focus({ preventScroll: true });
  } catch {
    headingRef.current?.focus();
  }
}, [focusSignal, focusTargetCandidateId, summary]);

  const rows = useMemo(() => {
    if (!summary) return [];
    return buildResultRows(summary, results);
  }, [results, summary]);

  const prioritizedRows = useMemo(() => {
    if (!focusTargetCandidateId) return rows;

    const focusedRows = rows.filter((row) => row.candidate.id === focusTargetCandidateId);
    const otherRows = rows.filter((row) => row.candidate.id !== focusTargetCandidateId);
    return [...focusedRows, ...otherRows];
  }, [focusTargetCandidateId, rows]);

  const visibleRows = useMemo(
    () => prioritizedRows.filter((row) => !dismissedIds.includes(row.candidate.id)),
    [dismissedIds, prioritizedRows]
  );

  const handleDismiss = (candidateId: string) => {
    setDismissedIds((current) => (current.includes(candidateId) ? current : [...current, candidateId]));
  };

  const handleCaptionChange = (candidateId: string, value: string) => {
    setEditedCaptions((current) => ({
      ...current,
      [candidateId]: value
    }));
  };

  if (!summary) {
    return (
      <section id="results-section" className="card" aria-labelledby="results-heading">
        <h2 id="results-heading" ref={headingRef} tabIndex={-1}>Results</h2>
        <p className="muted">Run a scan to see image issues and generated captions.</p>
      </section>
    );
  }

  const attentionRows = visibleRows.filter((row) => row.status === 'needs-attention' || row.status === 'ready');
  const appliedRows = visibleRows.filter((row) => row.status === 'applied');
  const failedRows = visibleRows.filter((row) => row.status === 'failed');
  const skippedRows = visibleRows.filter((row) => row.status === 'skipped');
  const dismissedCount = rows.length - visibleRows.length;

  const emptyStateText =
    emptyStateVariant === 'no-current-image'
      ? 'No current image was detected. Move focus onto an image, hover over one, or click an image on the page, then try Describe current image again.'
      : rows.length === 0
        ? 'No missing or weak image descriptions were found in the selected page scope.'
        : 'All visible result cards have been dismissed for this session.';

  return (
    <section id="results-section" className="card" aria-labelledby="results-heading">
      <div className="section-header">
        <div>
          <h2 id="results-heading" ref={headingRef} tabIndex={-1}>Results</h2>
          <p className="muted-small results-helper-copy">
            Review generated captions, make edits, then copy or apply them.
          </p>
        </div>
      </div>

      <div className="assistant-summary-panel" role="note" aria-label="Page assistance summary">
        <p className="assistant-summary-title">Page assistance summary</p>
        <p className="assistant-summary-copy">{getAssistantSummaryText(summary, results, dismissedCount)}</p>
      </div>

      <SummaryInline
        totalImages={summary.totalImages}
        missingAltCount={summary.missingAltCount}
        weakAltCount={summary.weakAltCount}
      />

      {dismissedCount > 0 ? (
        <p className="muted-small dismissed-summary-text">
          {dismissedCount} {dismissedCount === 1 ? 'result has' : 'results have'} been dismissed for this session.
        </p>
      ) : null}

      {visibleRows.length === 0 ? (
        <p className="muted results-empty-text">{emptyStateText}</p>
      ) : null}

      {attentionRows.length > 0 ? (
        <div className="result-group">
          <div className="result-group-header">
            <h3>Needs attention</h3>
            <span className="group-count">{attentionRows.length}</span>
          </div>
          <ul className="result-list">
            {attentionRows.map((row) => {
              const isCurrentImage = row.candidate.id === focusTargetCandidateId || row.candidate.id === summary.focusedCandidateId;
              return (
                <ResultItem
                  key={row.candidate.id}
                  row={row}
                  autoInjectEnabled={autoInjectEnabled}
                  isDismissed={dismissedIds.includes(row.candidate.id)}
                  isCurrentImage={isCurrentImage}
                  cardRef={isCurrentImage ? (element) => { focusedCardRef.current = element; } : undefined}
                  editedCaption={editedCaptions[row.candidate.id] ?? row.result?.caption?.suggestedAlt ?? ''}
                  onChangeCaption={handleCaptionChange}
                  onCopyCaption={onCopyCaption}
                  onApplyCaption={onApplyCaption}
                  onDismiss={handleDismiss}
                />
              );
            })}
          </ul>
        </div>
      ) : null}

      {appliedRows.length > 0 ? (
        <div className="result-group">
          <div className="result-group-header">
            <h3>Applied</h3>
            <span className="group-count">{appliedRows.length}</span>
          </div>
          <ul className="result-list">
            {appliedRows.map((row) => {
              const isCurrentImage = row.candidate.id === focusTargetCandidateId || row.candidate.id === summary.focusedCandidateId;
              return (
                <ResultItem
                  key={row.candidate.id}
                  row={row}
                  autoInjectEnabled={autoInjectEnabled}
                  isDismissed={dismissedIds.includes(row.candidate.id)}
                  isCurrentImage={isCurrentImage}
                  cardRef={isCurrentImage ? (element) => { focusedCardRef.current = element; } : undefined}
                  editedCaption={editedCaptions[row.candidate.id] ?? row.result?.caption?.suggestedAlt ?? ''}
                  onChangeCaption={handleCaptionChange}
                  onCopyCaption={onCopyCaption}
                  onApplyCaption={onApplyCaption}
                  onDismiss={handleDismiss}
                />
              );
            })}
          </ul>
        </div>
      ) : null}

      {failedRows.length > 0 ? (
        <div className="result-group">
          <div className="result-group-header result-group-header-with-action">
            <div className="result-group-title-wrap">
              <h3>Failed</h3>
              <span className="group-count">{failedRows.length}</span>
            </div>
            <button className="tertiary-button" onClick={() => void onRetryFailed()}>
              Retry failed
            </button>
          </div>
          <ul className="result-list">
            {failedRows.map((row) => {
              const isCurrentImage = row.candidate.id === focusTargetCandidateId || row.candidate.id === summary.focusedCandidateId;
              return (
                <ResultItem
                  key={row.candidate.id}
                  row={row}
                  autoInjectEnabled={autoInjectEnabled}
                  isDismissed={dismissedIds.includes(row.candidate.id)}
                  isCurrentImage={isCurrentImage}
                  cardRef={isCurrentImage ? (element) => { focusedCardRef.current = element; } : undefined}
                  editedCaption={editedCaptions[row.candidate.id] ?? row.result?.caption?.suggestedAlt ?? ''}
                  onChangeCaption={handleCaptionChange}
                  onCopyCaption={onCopyCaption}
                  onApplyCaption={onApplyCaption}
                  onDismiss={handleDismiss}
                />
              );
            })}
          </ul>
        </div>
      ) : null}

      {skippedRows.length > 0 ? (
        <div className="result-group">
          <div className="result-group-header">
            <h3>Skipped</h3>
            <span className="group-count">{skippedRows.length}</span>
          </div>
          <ul className="result-list">
            {skippedRows.map((row) => {
              const isCurrentImage = row.candidate.id === focusTargetCandidateId || row.candidate.id === summary.focusedCandidateId;
              return (
                <ResultItem
                  key={row.candidate.id}
                  row={row}
                  autoInjectEnabled={autoInjectEnabled}
                  isDismissed={dismissedIds.includes(row.candidate.id)}
                  isCurrentImage={isCurrentImage}
                  cardRef={isCurrentImage ? (element) => { focusedCardRef.current = element; } : undefined}
                  editedCaption={editedCaptions[row.candidate.id] ?? row.result?.caption?.suggestedAlt ?? ''}
                  onChangeCaption={handleCaptionChange}
                  onCopyCaption={onCopyCaption}
                  onApplyCaption={onApplyCaption}
                  onDismiss={handleDismiss}
                />
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}