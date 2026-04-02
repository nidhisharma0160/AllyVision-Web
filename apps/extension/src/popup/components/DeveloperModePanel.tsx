import { useMemo } from 'react';
import type { CaptionProcessingResult, ImageCandidate, ScanIssue, ScanSummary } from '@shared/types';

type DeveloperRow = {
  candidate: ImageCandidate;
  issue?: ScanIssue;
  result?: CaptionProcessingResult;
  severity: 'critical' | 'moderate' | 'review' | 'resolved';
  statusLabel: string;
};

type DeveloperCategory =
  | 'content-image'
  | 'decorative-candidate'
  | 'branding-or-navigation'
  | 'text-heavy'
  | 'review-required';

interface DeveloperModePanelProps {
  summary: ScanSummary | null;
  results: CaptionProcessingResult[];
  activeHostname: string | null;
  onOpenWorkspace: () => Promise<void>;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function getDeveloperScore(summary: ScanSummary, results: CaptionProcessingResult[]): number {
  const appliedCount = results.filter((result) => result.status === 'applied').length;
  const generatedCount = results.filter((result) => result.status === 'generated').length;
  const failedCount = results.filter((result) => result.status === 'failed').length;

  const rawScore =
    100 -
    summary.missingAltCount * 18 -
    summary.weakAltCount * 10 -
    failedCount * 6 +
    appliedCount * 4 +
    generatedCount * 2;

  return clampScore(rawScore);
}

function getScoreTone(score: number): 'good' | 'fair' | 'poor' {
  if (score >= 80) return 'good';
  if (score >= 60) return 'fair';
  return 'poor';
}

function formatContextLine(candidate: ImageCandidate): string {
  return (
    candidate.context.nearestHeading ||
    candidate.context.linkText ||
    candidate.context.figureCaption ||
    candidate.context.pageTitle ||
    'No nearby context captured'
  );
}

function buildDeveloperRows(summary: ScanSummary, results: CaptionProcessingResult[]): DeveloperRow[] {
  const issueMap = new Map(summary.issues.map((issue) => [issue.candidateId, issue]));
  const resultMap = new Map(results.map((result) => [result.candidateId, result]));

  return summary.candidates.map((candidate) => {
    const issue = issueMap.get(candidate.id);
    const result = resultMap.get(candidate.id);

    if (result?.status === 'applied') {
      return { candidate, issue, result, severity: 'resolved', statusLabel: 'Resolved' };
    }

    if (result?.status === 'failed') {
      return { candidate, issue, result, severity: 'critical', statusLabel: 'Generation failed' };
    }

    if (result?.status === 'generated') {
      return {
        candidate,
        issue,
        result,
        severity: result.caption?.confidence === 'low' ? 'review' : 'moderate',
        statusLabel: result.caption?.confidence === 'low' ? 'Needs review' : 'Ready to fix'
      };
    }

    if (issue?.type === 'missing-alt') {
      return { candidate, issue, result, severity: 'critical', statusLabel: 'Missing alt text' };
    }

    if (issue?.type === 'weak-alt') {
      return { candidate, issue, result, severity: 'moderate', statusLabel: 'Weak alt text' };
    }

    return { candidate, issue, result, severity: 'resolved', statusLabel: 'Looks okay' };
  });
}

function getSeverityBadgeClassName(severity: DeveloperRow['severity']): string {
  switch (severity) {
    case 'critical':
      return 'status-badge status-badge-error';
    case 'moderate':
      return 'status-badge status-badge-warning';
    case 'review':
      return 'status-badge status-badge-info';
    default:
      return 'status-badge status-badge-success';
  }
}

function getCategory(row: DeveloperRow): DeveloperCategory {
  const candidate = row.candidate;
  const hasLongContext = Boolean(candidate.context.surroundingText && candidate.context.surroundingText.length > 100);

  if (
    row.issue?.type === 'missing-alt' &&
    candidate.role === 'decorative' &&
    !candidate.context.nearestHeading &&
    !candidate.context.figureCaption &&
    !candidate.context.linkText
  ) {
    return 'decorative-candidate';
  }

  if (
    (candidate.width <= 160 && candidate.height <= 80) ||
    /logo|icon|brand/i.test(candidate.alt || '') ||
    /logo|icon|brand/i.test(candidate.src)
  ) {
    return 'branding-or-navigation';
  }

  if (hasLongContext && row.result?.caption?.confidence === 'low') {
    return 'text-heavy';
  }

  if (row.severity === 'review' || row.result?.caption?.confidence === 'low') {
    return 'review-required';
  }

  return 'content-image';
}

function getCategoryLabel(category: DeveloperCategory): string {
  switch (category) {
    case 'decorative-candidate':
      return 'Decorative candidate';
    case 'branding-or-navigation':
      return 'Branding/navigation';
    case 'text-heavy':
      return 'Text-heavy image';
    case 'review-required':
      return 'Manual review';
    default:
      return 'Content image';
  }
}

function getCategoryClassName(category: DeveloperCategory): string {
  switch (category) {
    case 'decorative-candidate':
      return 'dev-category-badge dev-category-badge-neutral';
    case 'branding-or-navigation':
      return 'dev-category-badge dev-category-badge-brand';
    case 'text-heavy':
      return 'dev-category-badge dev-category-badge-text';
    case 'review-required':
      return 'dev-category-badge dev-category-badge-review';
    default:
      return 'dev-category-badge dev-category-badge-content';
  }
}

function getRecommendation(row: DeveloperRow): string {
  const category = getCategory(row);

  if (row.result?.status === 'failed') {
    return 'AI generation failed here. Manually review or retry in the full workspace.';
  }

  if (category === 'decorative-candidate') {
    return 'This may be decorative. Consider empty alt text instead of a descriptive caption.';
  }

  if (category === 'branding-or-navigation') {
    return 'Check whether this is a logo or navigation image. Keep alt short and functional.';
  }

  if (category === 'text-heavy') {
    return 'This image may contain important text. Verify that the generated caption captures the visible wording.';
  }

  if (row.severity === 'critical') {
    return 'Prioritize this image first because it is missing alt text.';
  }

  if (row.severity === 'review') {
    return 'Review the AI suggestion before applying it in production.';
  }

  return 'This image looks actionable and can usually be fixed quickly in the workspace.';
}

function getPageRecommendations(rows: DeveloperRow[]): string[] {
  const recommendations: string[] = [];

  const missingCount = rows.filter((row) => row.issue?.type === 'missing-alt').length;
  const lowConfidenceCount = rows.filter((row) => row.result?.caption?.confidence === 'low').length;
  const decorativeCount = rows.filter((row) => getCategory(row) === 'decorative-candidate').length;

  if (missingCount > 0) {
    recommendations.push(`Prioritize ${missingCount} image${missingCount === 1 ? '' : 's'} with missing alt text first.`);
  }

  if (lowConfidenceCount > 0) {
    recommendations.push(`${lowConfidenceCount} AI suggestion${lowConfidenceCount === 1 ? '' : 's'} should be manually reviewed before applying.`);
  }

  if (decorativeCount > 0) {
    recommendations.push(`${decorativeCount} image${decorativeCount === 1 ? '' : 's'} may be decorative and may need empty alt instead of description.`);
  }

  if (recommendations.length === 0) {
    recommendations.push('No major image issues stand out in this compact audit. Use the full workspace for deeper review.');
  }

  return recommendations.slice(0, 3);
}

export function DeveloperModePanel({
  summary,
  results,
  activeHostname,
  onOpenWorkspace
}: DeveloperModePanelProps) {
  const rows = useMemo(() => (summary ? buildDeveloperRows(summary, results) : []), [results, summary]);

  if (!summary) {
    return (
      <section className="card" aria-labelledby="developer-mode-heading">
        <div className="section-header developer-mode-header">
          <div>
            <h2 id="developer-mode-heading">Developer mode</h2>
            <p className="muted developer-mode-copy">
              Run a scan first, then open the full workspace for manual editing and exports.
            </p>
          </div>
          <button className="tertiary-button" onClick={() => void onOpenWorkspace()}>
            Open workspace
          </button>
        </div>
      </section>
    );
  }

  const score = getDeveloperScore(summary, results);
  const scoreTone = getScoreTone(score);
  const criticalCount = rows.filter((row) => row.severity === 'critical').length;
  const moderateCount = rows.filter((row) => row.severity === 'moderate').length;
  const reviewCount = rows.filter((row) => row.severity === 'review').length;
  const resolvedCount = rows.filter((row) => row.severity === 'resolved').length;

  const priorityRows = rows
    .filter((row) => row.severity === 'critical' || row.severity === 'moderate' || row.severity === 'review')
    .slice(0, 4);

  const pageRecommendations = getPageRecommendations(rows);

  return (
    <section className="card" aria-labelledby="developer-mode-heading">
      <div className="section-header developer-mode-header">
        <div>
          <h2 id="developer-mode-heading">Developer mode</h2>
          <p className="muted developer-mode-copy">
            Compact audit for {activeHostname ?? 'this page'}. Open the full workspace for details, edits, batch actions, and exports.
          </p>
        </div>
        <button className="tertiary-button" onClick={() => void onOpenWorkspace()}>
          Open workspace
        </button>
      </div>

      <div className={`score-meter-card score-meter-card-${scoreTone}`}>
        <div className="score-meter-top">
          <div>
            <p className="score-meter-label">Accessibility score</p>
            <p className={`score-meter-value score-meter-value-${scoreTone}`}>
              {score}
              <span>/100</span>
            </p>
          </div>
          <p className="score-meter-copy">
            {score >= 80 ? 'Healthy page' : score >= 60 ? 'Some fixes needed' : 'Needs attention'}
          </p>
        </div>

        <div className="score-meter-track" aria-hidden="true">
          <span className={`score-meter-fill score-meter-fill-${scoreTone}`} style={{ width: `${score}%` }} />
        </div>
      </div>

      <div className="results-summary-inline developer-summary-grid">
        <div className="results-summary-chip">
          <span className="results-summary-chip-label">Critical</span>
          <span className="results-summary-chip-value">{criticalCount}</span>
        </div>
        <div className="results-summary-chip">
          <span className="results-summary-chip-label">Moderate</span>
          <span className="results-summary-chip-value">{moderateCount}</span>
        </div>
        <div className="results-summary-chip">
          <span className="results-summary-chip-label">Review</span>
          <span className="results-summary-chip-value">{reviewCount}</span>
        </div>
        <div className="results-summary-chip">
          <span className="results-summary-chip-label">Resolved</span>
          <span className="results-summary-chip-value">{resolvedCount}</span>
        </div>
      </div>

      <div className="developer-rec-panel">
        <p className="developer-rec-title">Recommended next steps</p>
        <ul className="developer-rec-list">
          {pageRecommendations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <div className="developer-mini-list">
        {priorityRows.length === 0 ? (
          <p className="muted results-empty-text">No priority issues. Use the workspace for full validation.</p>
        ) : (
          priorityRows.map((row) => {
            const category = getCategory(row);

            return (
              <div key={row.candidate.id} className="developer-mini-item">
                <img className="developer-mini-thumb" src={row.candidate.src} alt="" />
                <div className="developer-mini-copy">
                  <p className="developer-mini-title">{formatContextLine(row.candidate)}</p>
                  <div className="developer-mini-badges">
                    <span className={getSeverityBadgeClassName(row.severity)}>{row.statusLabel}</span>
                    <span className={getCategoryClassName(category)}>{getCategoryLabel(category)}</span>
                  </div>
                  <p className="developer-mini-subtitle">{getRecommendation(row)}</p>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}