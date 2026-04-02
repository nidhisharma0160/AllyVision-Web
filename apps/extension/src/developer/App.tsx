import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplyCaptionsResponse,
  CaptionProcessingResult,
  CaptionResult,
  ExtensionSettings,
  GenerateCaptionsResponse,
  ImageCandidate,
  ScanIssue,
  ScanSummary
} from '@shared/types';
import { getPageState, savePageState } from '../lib/storage';
import { sendMessageToTab, sendRuntimeMessage } from '../lib/messaging';

type DeveloperRow = {
  candidate: ImageCandidate;
  issue?: ScanIssue;
  result?: CaptionProcessingResult;
  severity: 'critical' | 'moderate' | 'review' | 'resolved';
  statusLabel: string;
  recommendation: string;
};

type ReviewDecision = 'approved' | 'rejected' | 'pending';
type CaptionSourceType = 'ai' | 'manual' | 'existing' | 'none';
type SidebarFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'applied' | 'failed';
type SortMode = 'severity' | 'status' | 'title' | 'confidence';
type AlertTone = 'info' | 'success' | 'warning' | 'error';

type ReviewState = {
  decision: ReviewDecision;
  source: CaptionSourceType;
  lastEditedAlt: string;
};

type HistoryEntry = {
  id: string;
  candidateId: string;
  timestamp: number;
  type: 'approved' | 'rejected' | 'applied' | 'regenerated' | 'manual-edit' | 'undo-applied';
  label: string;
  detail: string;
};

type UndoState = {
  previousAlt: string;
  canUndo: boolean;
};

type AlertState = {
  id: number;
  tone: AlertTone;
  message: string;
};

type PersistedWorkspaceState = {
  reviewState: Record<string, ReviewState>;
  selectedForBatch: Record<string, boolean>;
  sidebarFilter: SidebarFilter;
  searchQuery: string;
  changedOnly: boolean;
  sortMode: SortMode;
  selectedId: string | null;
  history: HistoryEntry[];
  undoState: Record<string, UndoState>;
  appliedAltState: Record<string, string>;
};

type DeveloperCategory =
  | 'content-image'
  | 'decorative-candidate'
  | 'branding-or-navigation'
  | 'text-heavy'
  | 'review-required';

type RecommendedAction =
  | 'apply-caption'
  | 'review-ai-caption'
  | 'retry-generation'
  | 'use-empty-alt'
  | 'keep-existing-alt';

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
      return {
        candidate,
        issue,
        result,
        severity: 'resolved',
        statusLabel: 'Resolved',
        recommendation: 'Caption has already been applied on the page.'
      };
    }

    if (result?.status === 'generated') {
      return {
        candidate,
        issue,
        result,
        severity: result.caption?.confidence === 'low' ? 'review' : 'moderate',
        statusLabel: result.caption?.confidence === 'low' ? 'Needs review' : 'Ready to fix',
        recommendation:
          result.caption?.confidence === 'low'
            ? 'Review the AI suggestion before using it in production.'
            : 'Apply the suggestion or refine it manually.'
      };
    }

    if (result?.status === 'failed') {
      return {
        candidate,
        issue,
        result,
        severity: issue?.type === 'missing-alt' ? 'critical' : 'moderate',
        statusLabel: 'Generation failed',
        recommendation: 'Write a manual caption or try generating again.'
      };
    }

    if (issue?.type === 'missing-alt') {
      return {
        candidate,
        issue,
        result,
        severity: 'critical',
        statusLabel: 'Missing alt text',
        recommendation: 'Add alt text before publishing.'
      };
    }

    if (issue?.type === 'weak-alt') {
      return {
        candidate,
        issue,
        result,
        severity: 'moderate',
        statusLabel: 'Weak alt text',
        recommendation: 'Improve the current alt text.'
      };
    }

    return {
      candidate,
      issue,
      result,
      severity: 'resolved',
      statusLabel: 'Looks okay',
      recommendation: 'No immediate action needed.'
    };
  });
}

function buildMarkdownReport(
  pageUrl: string | null,
  summary: ScanSummary,
  rows: DeveloperRow[],
  score: number,
  reviewState: Record<string, ReviewState>,
  history: HistoryEntry[]
): string {
  const pageRecommendations = getPageRecommendations(rows, reviewState);

  const lines = [
    '# AllyVision developer audit',
    '',
    '## Audit metadata',
    `- Page: ${pageUrl ?? 'Unknown page'}`,
    `- Generated at: ${new Date().toLocaleString()}`,
    `- Accessibility score: ${score}/100`,
    `- Images scanned: ${summary.totalImages}`,
    `- Missing alt: ${summary.missingAltCount}`,
    `- Weak alt: ${summary.weakAltCount}`,
    `- Findings in report: ${rows.length}`,
    `- Recent activity entries: ${history.length}`,
    '',
    '## Recommended next steps',
    ...pageRecommendations.map((item) => `- ${item}`),
    '',
    '## Findings'
  ];

  rows.forEach((row, index) => {
    const review = reviewState[row.candidate.id];
    const category = getRowCategory(row);
    const action = getRecommendedAction(row, review);

    lines.push(
      '',
      `${index + 1}. ${row.statusLabel}`,
      `   - Severity: ${row.severity}`,
      `   - Category: ${getRowCategoryLabel(category)}`,
      `   - Recommended action: ${getRecommendedActionLabel(action)}`,
      `   - Review decision: ${review?.decision ?? 'pending'}`,
      `   - Caption source: ${review?.source ?? 'none'}`,
      `   - Context: ${formatContextLine(row.candidate)}`,
      `   - Current alt: ${row.candidate.alt?.trim() || 'None'}`,
      `   - Suggested alt: ${row.result?.caption?.suggestedAlt || 'None'}`,
      `   - Latest edited alt: ${(review?.lastEditedAlt ?? '') || 'None'}`,
      `   - Recommendation: ${row.recommendation}`
    );
  });

  return lines.join('\n');
}

function buildJsonReport(
  pageUrl: string | null,
  summary: ScanSummary,
  rows: DeveloperRow[],
  score: number,
  reviewState: Record<string, ReviewState>,
  history: HistoryEntry[]
): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      tool: 'AllyVision',
      reportType: 'developer-audit',
      pageUrl,
      score,
      totals: {
        imagesScanned: summary.totalImages,
        missingAlt: summary.missingAltCount,
        weakAlt: summary.weakAltCount,
        findings: rows.length
      },
      recommendations: getPageRecommendations(rows, reviewState),
      findings: rows.map((row) => {
        const review = reviewState[row.candidate.id];
        const category = getRowCategory(row);
        const action = getRecommendedAction(row, review);

        return {
          id: row.candidate.id,
          severity: row.severity,
          status: row.statusLabel,
          category,
          categoryLabel: getRowCategoryLabel(category),
          recommendedAction: action,
          recommendedActionLabel: getRecommendedActionLabel(action),
          recommendation: row.recommendation,
          reviewDecision: review?.decision ?? 'pending',
          captionSource: review?.source ?? 'none',
          lastEditedAlt: review?.lastEditedAlt ?? '',
          currentAlt: row.candidate.alt?.trim() || null,
          suggestedAlt: row.result?.caption?.suggestedAlt ?? null,
          runStatus: row.result?.status || null,
          runMessage: row.result?.message || null,
          confidence: row.result?.caption?.confidence || null,
          context: row.candidate.context,
          dimensions: {
            width: row.candidate.width,
            height: row.candidate.height
          },
          role: row.candidate.role,
          src: row.candidate.src
        };
      }),
      history
    },
    null,
    2
  );
}

function buildGithubTemplate(
  pageUrl: string | null,
  summary: ScanSummary,
  rows: DeveloperRow[],
  score: number,
  reviewState: Record<string, ReviewState>
): string {
  const priorityRows = rows.filter((row) => row.severity !== 'resolved');
  const recommendations = getPageRecommendations(rows, reviewState);

  const lines = [
    `Title: Accessibility image audit - ${pageUrl ?? 'current page'}`,
    '',
    '## Summary',
    `- Accessibility score: ${score}/100`,
    `- Images scanned: ${summary.totalImages}`,
    `- Missing alt: ${summary.missingAltCount}`,
    `- Weak alt: ${summary.weakAltCount}`,
    '',
    '## Recommended next steps',
    ...recommendations.map((item) => `- ${item}`),
    '',
    '## Action items'
  ];

  if (priorityRows.length === 0) {
    lines.push('- [ ] No outstanding image issues found.');
  } else {
    priorityRows.forEach((row) => {
      const review = reviewState[row.candidate.id];
      const category = getRowCategory(row);
      const action = getRecommendedAction(row, review);

      lines.push(
        `- [ ] ${row.statusLabel} — ${formatContextLine(row.candidate)}`,
        `  - Severity: ${row.severity}`,
        `  - Category: ${getRowCategoryLabel(category)}`,
        `  - Recommended action: ${getRecommendedActionLabel(action)}`,
        `  - Review decision: ${review?.decision ?? 'pending'}`,
        `  - Caption source: ${review?.source ?? 'none'}`,
        `  - Current alt: ${row.candidate.alt?.trim() || 'None'}`,
        `  - Suggested alt: ${row.result?.caption?.suggestedAlt || 'None'}`,
        `  - Edited alt: ${review?.lastEditedAlt || 'None'}`,
        `  - Recommendation: ${row.recommendation}`
      );
    });
  }

  return lines.join('\n');
}

async function copyText(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
}

async function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): Promise<void> {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);

  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-z0-9-_]+/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}

function getDeveloperWorkspaceStorageKey(pageKey: string): string {
  return `developerWorkspaceState:${pageKey}`;
}

async function loadDeveloperWorkspaceState(pageKey: string): Promise<PersistedWorkspaceState | null> {
  const storageKey = getDeveloperWorkspaceStorageKey(pageKey);
  const stored = await chrome.storage.local.get([storageKey]);
  return stored[storageKey] ?? null;
}

async function saveDeveloperWorkspaceState(pageKey: string, state: PersistedWorkspaceState): Promise<void> {
  const storageKey = getDeveloperWorkspaceStorageKey(pageKey);
  await chrome.storage.local.set({ [storageKey]: state });
}

function getConfidenceLabel(confidence?: CaptionResult['confidence']): string | null {
  if (!confidence) return null;

  switch (confidence) {
    case 'high':
      return 'High confidence';
    case 'medium':
      return 'Medium confidence';
    case 'low':
      return 'Low confidence';
    default:
      return null;
  }
}

function getConfidenceBadgeClassName(confidence?: CaptionResult['confidence']): string {
  switch (confidence) {
    case 'high':
      return 'confidence-badge confidence-badge-high';
    case 'medium':
      return 'confidence-badge confidence-badge-medium';
    case 'low':
      return 'confidence-badge confidence-badge-low';
    default:
      return 'confidence-badge confidence-badge-none';
  }
}

function markAppliedResults(
  results: CaptionProcessingResult[],
  appliedIds: string[],
  manualCaption?: CaptionResult
): CaptionProcessingResult[] {
  const appliedSet = new Set(appliedIds);

  return results.map((result) => {
    if (appliedSet.has(result.candidateId)) {
      return {
        ...result,
        status: 'applied',
        caption: manualCaption && manualCaption.candidateId === result.candidateId ? manualCaption : result.caption,
        message: 'Caption applied to the page.'
      };
    }

    return result;
  });
}

function createHistoryEntry(
  candidateId: string,
  type: HistoryEntry['type'],
  label: string,
  detail: string
): HistoryEntry {
  return {
    id: `${candidateId}-${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    candidateId,
    timestamp: Date.now(),
    type,
    label,
    detail
  };
}

function getInitialReviewState(results: CaptionProcessingResult[], summary: ScanSummary): Record<string, ReviewState> {
  const state: Record<string, ReviewState> = {};

  summary.candidates.forEach((candidate) => {
    const result = results.find((item) => item.candidateId === candidate.id);

    state[candidate.id] = {
      decision: 'pending',
      source: result?.caption?.suggestedAlt?.trim()
        ? 'ai'
        : candidate.alt?.trim()
          ? 'existing'
          : 'none',
      lastEditedAlt: result?.caption?.suggestedAlt || candidate.alt || ''
    };
  });

  return state;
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

function getSourceBadgeLabel(source: CaptionSourceType): string {
  switch (source) {
    case 'ai':
      return 'AI suggestion';
    case 'manual':
      return 'Manual edit';
    case 'existing':
      return 'Existing alt';
    default:
      return 'No caption';
  }
}

function getSourceBadgeClassName(source: CaptionSourceType): string {
  switch (source) {
    case 'manual':
      return 'source-badge source-badge-manual';
    case 'ai':
      return 'source-badge source-badge-ai';
    case 'existing':
      return 'source-badge source-badge-existing';
    default:
      return 'source-badge source-badge-none';
  }
}

function getDecisionBadgeClassName(decision: ReviewDecision): string {
  switch (decision) {
    case 'approved':
      return 'decision-badge decision-badge-approved';
    case 'rejected':
      return 'decision-badge decision-badge-rejected';
    default:
      return 'decision-badge decision-badge-pending';
  }
}

function canRowParticipateInBatch(row: DeveloperRow, review: ReviewState | undefined): boolean {
  const isDecorativeEmptyAlt =
    review?.decision === 'approved' &&
    review?.source === 'manual' &&
    !review.lastEditedAlt.trim();

  return Boolean(review?.lastEditedAlt?.trim() || row.result?.caption?.suggestedAlt?.trim() || isDecorativeEmptyAlt);
}

function getDisplayedCurrentAlt(candidate: ImageCandidate, appliedAltState: Record<string, string>): string {
  return appliedAltState[candidate.id] ?? candidate.alt ?? '';
}

function getVisibleRows(
  rows: DeveloperRow[],
  reviewState: Record<string, ReviewState>,
  sidebarFilter: SidebarFilter,
  searchQuery: string,
  changedOnly: boolean,
  sortMode: SortMode
): DeveloperRow[] {
  let filtered = rows;

  switch (sidebarFilter) {
    case 'approved':
      filtered = filtered.filter((row) => reviewState[row.candidate.id]?.decision === 'approved');
      break;
    case 'rejected':
      filtered = filtered.filter((row) => reviewState[row.candidate.id]?.decision === 'rejected');
      break;
    case 'pending':
      filtered = filtered.filter((row) => (reviewState[row.candidate.id]?.decision ?? 'pending') === 'pending');
      break;
    case 'applied':
      filtered = filtered.filter((row) => row.result?.status === 'applied');
      break;
    case 'failed':
      filtered = filtered.filter((row) => row.result?.status === 'failed');
      break;
    default:
      break;
  }

  if (changedOnly) {
    filtered = filtered.filter((row) => {
      const review = reviewState[row.candidate.id];
      return Boolean(review?.source === 'manual' || review?.decision !== 'pending');
    });
  }

  if (searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    filtered = filtered.filter((row) => {
      const title = formatContextLine(row.candidate).toLowerCase();
      const alt = (row.candidate.alt || '').toLowerCase();
      const suggestion = (row.result?.caption?.suggestedAlt || '').toLowerCase();
      return title.includes(q) || alt.includes(q) || suggestion.includes(q);
    });
  }

  const severityRank: Record<DeveloperRow['severity'], number> = {
    critical: 0,
    moderate: 1,
    review: 2,
    resolved: 3
  };

  const confidenceRank: Record<'high' | 'medium' | 'low' | 'none', number> = {
    high: 0,
    medium: 1,
    low: 2,
    none: 3
  };

  filtered = [...filtered].sort((a, b) => {
    if (sortMode === 'title') {
      return formatContextLine(a.candidate).localeCompare(formatContextLine(b.candidate));
    }

    if (sortMode === 'status') {
      return a.statusLabel.localeCompare(b.statusLabel);
    }

    if (sortMode === 'confidence') {
      const aConfidence = a.result?.caption?.confidence ?? 'none';
      const bConfidence = b.result?.caption?.confidence ?? 'none';
      return confidenceRank[aConfidence] - confidenceRank[bConfidence];
    }

    return severityRank[a.severity] - severityRank[b.severity];
  });

  return filtered;
}

function getIssueInfoText(row: DeveloperRow, review: ReviewState | undefined): string | null {
  const hasCaption = Boolean(review?.lastEditedAlt?.trim() || row.result?.caption?.suggestedAlt?.trim());

  if (row.recommendation === 'Write a manual caption or try generating again.' && hasCaption) {
    return null;
  }

  return row.recommendation || null;
}

function getRowCategory(row: DeveloperRow): DeveloperCategory {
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

function getRowCategoryLabel(category: DeveloperCategory): string {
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

function getRowCategoryClassName(category: DeveloperCategory): string {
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

function getRecommendedAction(row: DeveloperRow, review?: ReviewState): RecommendedAction {
  const category = getRowCategory(row);

  if (review?.decision === 'approved' && review.source === 'manual' && !review.lastEditedAlt.trim()) {
    return 'use-empty-alt';
  }

  if (row.result?.status === 'failed') {
    return 'retry-generation';
  }

  if (category === 'decorative-candidate') {
    return 'use-empty-alt';
  }

  if (row.result?.caption?.confidence === 'low' || row.severity === 'review') {
    return 'review-ai-caption';
  }

  if (row.severity === 'resolved') {
    return 'keep-existing-alt';
  }

  return 'apply-caption';
}

function getRecommendedActionLabel(action: RecommendedAction): string {
  switch (action) {
    case 'use-empty-alt':
      return 'Use empty alt';
    case 'review-ai-caption':
      return 'Review caption';
    case 'retry-generation':
      return 'Retry generation';
    case 'keep-existing-alt':
      return 'Keep existing alt';
    default:
      return 'Apply caption';
  }
}

function getPageRecommendations(rows: DeveloperRow[], reviewState: Record<string, ReviewState>): string[] {
  const recommendations: string[] = [];

  const missingCount = rows.filter((row) => row.issue?.type === 'missing-alt').length;
  const lowConfidenceCount = rows.filter((row) => row.result?.caption?.confidence === 'low').length;
  const decorativeCount = rows.filter((row) => getRecommendedAction(row, reviewState[row.candidate.id]) === 'use-empty-alt').length;
  const failedCount = rows.filter((row) => row.result?.status === 'failed').length;

  if (missingCount > 0) {
    recommendations.push(`Prioritize ${missingCount} image${missingCount === 1 ? '' : 's'} with missing alt text first.`);
  }

  if (lowConfidenceCount > 0) {
    recommendations.push(`${lowConfidenceCount} AI suggestion${lowConfidenceCount === 1 ? '' : 's'} should be manually reviewed before applying.`);
  }

  if (decorativeCount > 0) {
    recommendations.push(`${decorativeCount} image${decorativeCount === 1 ? '' : 's'} may be better served with empty alt instead of a descriptive caption.`);
  }

  if (failedCount > 0) {
    recommendations.push(`${failedCount} generation failure${failedCount === 1 ? '' : 's'} can be retried or edited manually.`);
  }

  if (recommendations.length === 0) {
    recommendations.push('No major image issues stand out. Use the detail panel to validate remaining items.');
  }

  return recommendations.slice(0, 4);
}

function getSelectedAdvisory(row: DeveloperRow, review?: ReviewState): { title: string; body: string } {
  const action = getRecommendedAction(row, review);

  if (action === 'use-empty-alt') {
    return {
      title: 'Decorative image candidate',
      body: 'This image looks decorative or low-value for screen readers. Consider using empty alt text rather than a descriptive caption.'
    };
  }

  if (action === 'retry-generation') {
    return {
      title: 'Generation fallback needed',
      body: 'This item failed generation. Retry it or write the caption manually before applying.'
    };
  }

  if (action === 'review-ai-caption') {
    return {
      title: 'Human review recommended',
      body: 'This AI suggestion should be checked before being used in production.'
    };
  }

  if (action === 'keep-existing-alt') {
    return {
      title: 'Looks stable',
      body: 'This image does not appear to need urgent remediation. Keep validating in context.'
    };
  }

  return {
    title: 'Ready for remediation',
    body: 'This image looks straightforward. Approve or refine the caption, then apply it to the page.'
  };
}

export default function DeveloperWorkspaceApp() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const pageKey = params.get('pageKey');
  const pageUrl = params.get('url');
  const tabId = Number(params.get('tabId') || 0);

  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [summary, setSummary] = useState<ScanSummary | null>(null);
  const [results, setResults] = useState<CaptionProcessingResult[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manualCaption, setManualCaption] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedForBatch, setSelectedForBatch] = useState<Record<string, boolean>>({});
  const [reviewState, setReviewState] = useState<Record<string, ReviewState>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [undoState, setUndoState] = useState<Record<string, UndoState>>({});
  const [appliedAltState, setAppliedAltState] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('severity');
  const [batchMenuOpen, setBatchMenuOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [pageAlert, setPageAlert] = useState<AlertState | null>(null);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const batchMenuRef = useRef<HTMLDivElement | null>(null);
  const [issueAlert, setIssueAlert] = useState<AlertState | null>(null);
  const [detailAlert, setDetailAlert] = useState<AlertState | null>(null);

  const rows = useMemo(() => (summary ? buildDeveloperRows(summary, results) : []), [summary, results]);
  const visibleRows = useMemo(
    () => getVisibleRows(rows, reviewState, sidebarFilter, searchQuery, changedOnly, sortMode),
    [rows, reviewState, sidebarFilter, searchQuery, changedOnly, sortMode]
  );
  const selectedRow = rows.find((row) => row.candidate.id === selectedId) ?? rows[0] ?? null;
  const score = summary ? getDeveloperScore(summary, results) : 0;
  const scoreTone = getScoreTone(score);

  const showPageAlert = useCallback((tone: AlertTone, message: string) => {
    setPageAlert({ id: Date.now(), tone, message });
  }, []);

  const showIssueAlert = useCallback((tone: AlertTone, message: string) => {
    setIssueAlert({ id: Date.now(), tone, message });
  }, []);

  const showDetailAlert = useCallback((tone: AlertTone, message: string) => {
    setDetailAlert({ id: Date.now(), tone, message });
  }, []);

  useEffect(() => {
    if (!pageAlert) return;
    const t = window.setTimeout(() => setPageAlert(null), 3200);
    return () => window.clearTimeout(t);
  }, [pageAlert]);

  useEffect(() => {
    if (!issueAlert) return;
    const t = window.setTimeout(() => setIssueAlert(null), 3200);
    return () => window.clearTimeout(t);
  }, [issueAlert]);

  useEffect(() => {
    if (!detailAlert) return;
    const t = window.setTimeout(() => setDetailAlert(null), 3200);
    return () => window.clearTimeout(t);
  }, [detailAlert]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;

      if (pageMenuRef.current && !pageMenuRef.current.contains(target)) {
        setPageMenuOpen(false);
      }

      if (batchMenuRef.current && !batchMenuRef.current.contains(target)) {
        setBatchMenuOpen(false);
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  useEffect(() => {
    async function load() {
      if (!pageKey) {
        setError('No page key was provided. Open this workspace from the extension popup.');
        return;
      }

      const [pageState, currentSettings] = await Promise.all([
        getPageState(pageKey),
        chrome.storage.local.get(['settings'])
      ]);

      setSettings(currentSettings.settings ?? null);

      if (!pageState?.summary) {
        setError('No saved scan was found for this page yet. Run a scan from the popup first.');
        return;
      }

      setSummary(pageState.summary);
      setResults(pageState.results);

      const firstId = pageState.summary.candidates[0]?.id ?? null;
      setSelectedId(firstId);

      const initialBatchState: Record<string, boolean> = {};
      pageState.summary.candidates.forEach((candidate) => {
        initialBatchState[candidate.id] = false;
      });

      const initialReviewState = getInitialReviewState(pageState.results, pageState.summary);

      const initialAppliedAltState: Record<string, string> = {};
      pageState.summary.candidates.forEach((candidate) => {
        initialAppliedAltState[candidate.id] = candidate.alt || '';
      });

      const persistedState = await loadDeveloperWorkspaceState(pageKey);

      if (persistedState) {
        setSelectedForBatch({ ...initialBatchState, ...persistedState.selectedForBatch });
        setReviewState({ ...initialReviewState, ...persistedState.reviewState });
        setSidebarFilter(persistedState.sidebarFilter ?? 'all');
        setSearchQuery(persistedState.searchQuery ?? '');
        setChangedOnly(Boolean(persistedState.changedOnly));
        setSortMode(persistedState.sortMode ?? 'severity');
        setSelectedId(persistedState.selectedId ?? firstId);
        setHistory(persistedState.history ?? []);
        setUndoState(persistedState.undoState ?? {});
        setAppliedAltState({ ...initialAppliedAltState, ...(persistedState.appliedAltState ?? {}) });

        showPageAlert('success', 'Developer workspace restored.');
      } else {
        setSelectedForBatch(initialBatchState);
        setReviewState(initialReviewState);
        setAppliedAltState(initialAppliedAltState);

        showPageAlert('success', 'Developer workspace ready.');
      }
    }

    void load().catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load developer workspace.');
    });
  }, [pageKey, showPageAlert]);

  useEffect(() => {
    if (!selectedRow) return;
    const review = reviewState[selectedRow.candidate.id];
    setManualCaption(
      review?.lastEditedAlt || selectedRow.result?.caption?.suggestedAlt || selectedRow.candidate.alt || ''
    );
  }, [selectedRow?.candidate.id, reviewState]);

  useEffect(() => {
    if (!selectedRow && visibleRows.length > 0) {
      setSelectedId(visibleRows[0].candidate.id);
    }
  }, [selectedRow, visibleRows]);

  const persistState = useCallback(
    async (nextResults: CaptionProcessingResult[]) => {
      if (!pageKey || !summary) return;

      await savePageState({
        pageKey,
        updatedAt: Date.now(),
        summary,
        results: nextResults
      });
    },
    [pageKey, summary]
  );

  useEffect(() => {
    if (!pageKey || !summary) return;

    const timeout = window.setTimeout(() => {
      void saveDeveloperWorkspaceState(pageKey, {
        reviewState,
        selectedForBatch,
        sidebarFilter,
        searchQuery,
        changedOnly,
        sortMode,
        selectedId,
        history,
        undoState,
        appliedAltState
      });
    }, 180);

    return () => window.clearTimeout(timeout);
  }, [
    pageKey,
    summary,
    reviewState,
    selectedForBatch,
    sidebarFilter,
    searchQuery,
    changedOnly,
    sortMode,
    selectedId,
    history,
    undoState,
    appliedAltState
  ]);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    setHistory((current) => [entry, ...current].slice(0, 40));
  }, []);

  const updateReviewForCandidate = useCallback(
    (candidateId: string, updater: (current: ReviewState) => ReviewState) => {
      setReviewState((current) => {
        const existing = current[candidateId] ?? {
          decision: 'pending' as ReviewDecision,
          source: 'none' as CaptionSourceType,
          lastEditedAlt: ''
        };

        return {
          ...current,
          [candidateId]: updater(existing)
        };
      });
    },
    []
  );

  const handleGenerate = useCallback(async () => {
    if (!summary || !settings) return;

    if (!settings.apiKey?.trim()) {
      setError('Add your API key in Settings before generating captions.');
      showPageAlert('error', 'Add your API key in Settings before generating captions.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await sendRuntimeMessage<GenerateCaptionsResponse>({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary,
          mode: settings.mode
        }
      });

      setResults(response.payload);
      await persistState(response.payload);

      setReviewState((current) => {
        const next = { ...current };
        response.payload.forEach((result) => {
          next[result.candidateId] = {
            decision: current[result.candidateId]?.decision ?? 'pending',
            source: result.caption?.suggestedAlt?.trim()
              ? 'ai'
              : current[result.candidateId]?.source ?? 'none',
            lastEditedAlt:
              current[result.candidateId]?.source === 'manual'
                ? current[result.candidateId].lastEditedAlt
                : (result.caption?.suggestedAlt || current[result.candidateId]?.lastEditedAlt || '')
          };
        });
        return next;
      });

      showPageAlert('success', 'Suggestions generated.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Generation failed.';
      setError(message);
      showPageAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [persistState, settings, showPageAlert, summary]);

  const handleRegenerateSelected = useCallback(async () => {
    if (!summary || !settings || !selectedRow) return;

    if (!settings.apiKey?.trim()) {
      setError('Add your API key in Settings before generating captions.');
      showDetailAlert('error', 'Add your API key in Settings before generating captions.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const partialSummary: ScanSummary = {
        ...summary,
        totalImages: 1,
        candidates: [selectedRow.candidate],
        issues: selectedRow.issue ? [selectedRow.issue] : [],
        missingAltCount: selectedRow.issue?.type === 'missing-alt' ? 1 : 0,
        weakAltCount: selectedRow.issue?.type === 'weak-alt' ? 1 : 0,
        focusedCandidateId: selectedRow.candidate.id
      };

      const response = await sendRuntimeMessage<GenerateCaptionsResponse>({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary: partialSummary,
          mode: settings.mode
        }
      });

      const regenerated = response.payload[0];
      const nextResults = results.map((result) =>
        result.candidateId === selectedRow.candidate.id ? regenerated : result
      );

      setResults(nextResults);
      await persistState(nextResults);

      updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
        ...current,
        source: regenerated.caption?.suggestedAlt?.trim() ? 'ai' : current.source,
        lastEditedAlt: regenerated.caption?.suggestedAlt || current.lastEditedAlt,
        decision: 'pending'
      }));

      pushHistory(
        createHistoryEntry(
          selectedRow.candidate.id,
          'regenerated',
          'Regenerated suggestion',
          `Generated a new AI suggestion for "${formatContextLine(selectedRow.candidate)}".`
        )
      );

      setManualCaption(regenerated.caption?.suggestedAlt || selectedRow.candidate.alt || '');
      showDetailAlert('success', 'Selected image regenerated.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Regeneration failed.';
      setError(message);
      showDetailAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [persistState, pushHistory, results, selectedRow, settings, showDetailAlert, summary, updateReviewForCandidate]);

  const handleRegenerateFailed = useCallback(async () => {
    if (!summary || !settings) return;

    if (!settings.apiKey?.trim()) {
      setError('Add your API key in Settings before generating captions.');
      showIssueAlert('error', 'Add your API key in Settings before generating captions.');
      return;
    }

    const failedRows = rows.filter((row) => row.result?.status === 'failed' || row.result?.status === 'skipped');

    if (failedRows.length === 0) {
      setBatchMenuOpen(false);
      showIssueAlert('warning', 'No failed items were found to regenerate.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const failedSummary: ScanSummary = {
        totalImages: failedRows.length,
        candidates: failedRows.map((row) => row.candidate),
        issues: failedRows.flatMap((row) => (row.issue ? [row.issue] : [])),
        missingAltCount: failedRows.filter((row) => row.issue?.type === 'missing-alt').length,
        weakAltCount: failedRows.filter((row) => row.issue?.type === 'weak-alt').length,
        focusedCandidateId: null
      };

      const response = await sendRuntimeMessage<GenerateCaptionsResponse>({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary: failedSummary,
          mode: settings.mode
        }
      });

      const regeneratedMap = new Map(response.payload.map((item) => [item.candidateId, item]));
      const nextResults = results.map((result) => regeneratedMap.get(result.candidateId) ?? result);

      setResults(nextResults);
      await persistState(nextResults);

      setReviewState((current) => {
        const next = { ...current };
        response.payload.forEach((result) => {
          const existing = current[result.candidateId];
          next[result.candidateId] = {
            decision: 'pending',
            source: result.caption?.suggestedAlt?.trim() ? 'ai' : (existing?.source ?? 'none'),
            lastEditedAlt:
              existing?.source === 'manual'
                ? existing.lastEditedAlt
                : (result.caption?.suggestedAlt || existing?.lastEditedAlt || '')
          };
        });
        return next;
      });

      response.payload.forEach((item) => {
        const row = failedRows.find((candidateRow) => candidateRow.candidate.id === item.candidateId);
        if (!row) return;

        pushHistory(
          createHistoryEntry(
            item.candidateId,
            'regenerated',
            'Regenerated failed item',
            `Regenerated previously failed item "${formatContextLine(row.candidate)}".`
          )
        );
      });

      setBatchMenuOpen(false);
      showIssueAlert('success', 'Failed items regenerated.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bulk regeneration failed.';
      setError(message);
      showIssueAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [persistState, pushHistory, results, rows, settings, showIssueAlert, summary]);

  const handleManualCaptionChange = useCallback(
    (value: string) => {
      setManualCaption(value);

      if (!selectedRow) return;

      updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
        ...current,
        source: value.trim() ? 'manual' : current.source,
        lastEditedAlt: value,
        decision: current.decision
      }));
    },
    [selectedRow, updateReviewForCandidate]
  );

  const handleApproveSelected = useCallback(() => {
    if (!selectedRow) return;

    updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
      ...current,
      decision: 'approved',
      source: manualCaption.trim()
        ? 'manual'
        : selectedRow.result?.caption?.suggestedAlt?.trim()
          ? 'ai'
          : selectedRow.candidate.alt?.trim()
            ? 'existing'
            : 'none',
      lastEditedAlt: manualCaption
    }));

    pushHistory(
      createHistoryEntry(
        selectedRow.candidate.id,
        'approved',
        'Approved caption',
        `Approved caption for "${formatContextLine(selectedRow.candidate)}".`
      )
    );

    showDetailAlert('success', 'Caption approved for this image.');
  }, [manualCaption, pushHistory, selectedRow, showDetailAlert, updateReviewForCandidate]);

  const handleRejectSelected = useCallback(() => {
    if (!selectedRow) return;

    updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
      ...current,
      decision: 'rejected'
    }));

    pushHistory(
      createHistoryEntry(
        selectedRow.candidate.id,
        'rejected',
        'Rejected suggestion',
        `Rejected caption suggestion for "${formatContextLine(selectedRow.candidate)}".`
      )
    );

    showDetailAlert('warning', 'Caption rejected for this image.');
  }, [pushHistory, selectedRow, showDetailAlert, updateReviewForCandidate]);

  const handleMarkSelectedDecorative = useCallback(() => {
    if (!selectedRow) return;

    updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
      ...current,
      decision: 'approved',
      source: 'manual',
      lastEditedAlt: ''
    }));

    setManualCaption('');

    pushHistory(
      createHistoryEntry(
        selectedRow.candidate.id,
        'approved',
        'Marked decorative',
        `Marked "${formatContextLine(selectedRow.candidate)}" as decorative and recommended empty alt.`
      )
    );

    showDetailAlert('info', 'Marked as decorative. This item now recommends empty alt.');
  }, [pushHistory, selectedRow, showDetailAlert, updateReviewForCandidate]);

  const handleApplyManualCaption = useCallback(async () => {
    if (!selectedRow) {
      return;
    }

    const selectedReview = reviewState[selectedRow.candidate.id];
    const isDecorativeEmptyAlt =
      selectedReview?.decision === 'approved' &&
      selectedReview?.source === 'manual' &&
      !manualCaption.trim();

    if (!manualCaption.trim() && !isDecorativeEmptyAlt) {
      showDetailAlert('warning', 'Enter a caption before applying it, or mark this image as decorative.');
      return;
    }

    if (!tabId) {
      showDetailAlert('error', 'The original page tab could not be found.');
      return;
    }

    setLoading(true);
    setError(null);

    const finalAlt = isDecorativeEmptyAlt ? '' : manualCaption.trim();

    const caption: CaptionResult = {
      candidateId: selectedRow.candidate.id,
      suggestedAlt: finalAlt,
      confidence: 'high',
      reason: isDecorativeEmptyAlt
        ? 'Decorative image marked in developer workspace.'
        : 'Manual caption added in developer workspace.'
    };

    try {
      const currentAltBeforeApply = getDisplayedCurrentAlt(selectedRow.candidate, appliedAltState);

      const response = await sendMessageToTab<ApplyCaptionsResponse>(tabId, {
        type: 'APPLY_CAPTIONS',
        payload: [caption]
      });

      const nextResults = markAppliedResults(results, response.payload.appliedIds, caption);
      setResults(nextResults);
      await persistState(nextResults);

      setUndoState((current) => ({
        ...current,
        [selectedRow.candidate.id]: {
          previousAlt: currentAltBeforeApply,
          canUndo: true
        }
      }));

      setAppliedAltState((current) => ({
        ...current,
        [selectedRow.candidate.id]: finalAlt
      }));

      updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
        ...current,
        decision: 'approved',
        source: 'manual',
        lastEditedAlt: finalAlt
      }));

      pushHistory(
        createHistoryEntry(
          selectedRow.candidate.id,
          'applied',
          isDecorativeEmptyAlt ? 'Applied empty alt' : 'Applied caption',
          isDecorativeEmptyAlt
            ? `Applied empty alt to "${formatContextLine(selectedRow.candidate)}".`
            : `Applied caption to the live page for "${formatContextLine(selectedRow.candidate)}".`
        )
      );

      showDetailAlert(
        'success',
        isDecorativeEmptyAlt ? 'Empty alt applied to the page.' : 'Caption applied to the page.'
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not apply the caption.';
      setError(message);
      showDetailAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [
    appliedAltState,
    manualCaption,
    persistState,
    pushHistory,
    results,
    reviewState,
    selectedRow,
    showDetailAlert,
    tabId,
    updateReviewForCandidate
  ]);

  const handleUndoLastApply = useCallback(async () => {
    if (!selectedRow || !tabId) {
      showDetailAlert('error', 'The original page tab could not be found.');
      return;
    }

    const undo = undoState[selectedRow.candidate.id];
    if (!undo?.canUndo) {
      showDetailAlert('warning', 'No undo is available yet for this image.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const undoCaption: CaptionResult = {
        candidateId: selectedRow.candidate.id,
        suggestedAlt: undo.previousAlt,
        confidence: 'high',
        reason: 'Undo last applied caption from developer workspace.'
      };

      await sendMessageToTab<ApplyCaptionsResponse>(tabId, {
        type: 'APPLY_CAPTIONS',
        payload: [undoCaption]
      });

      setAppliedAltState((current) => ({
        ...current,
        [selectedRow.candidate.id]: undo.previousAlt
      }));

      setUndoState((current) => ({
        ...current,
        [selectedRow.candidate.id]: {
          ...current[selectedRow.candidate.id],
          canUndo: false
        }
      }));

      updateReviewForCandidate(selectedRow.candidate.id, (current) => ({
        ...current,
        lastEditedAlt: undo.previousAlt,
        source: undo.previousAlt.trim() ? 'existing' : 'none',
        decision: 'pending'
      }));

      pushHistory(
        createHistoryEntry(
          selectedRow.candidate.id,
          'undo-applied',
          'Undid last apply',
          `Reverted the last applied caption for "${formatContextLine(selectedRow.candidate)}".`
        )
      );

      setManualCaption(undo.previousAlt);
      showDetailAlert('success', 'Last applied caption was undone.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Undo failed.';
      setError(message);
      showDetailAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [pushHistory, selectedRow, showDetailAlert, tabId, undoState, updateReviewForCandidate]);

  const handleToggleBatch = useCallback((candidateId: string) => {
    setSelectedForBatch((current) => ({
      ...current,
      [candidateId]: !current[candidateId]
    }));
  }, []);

  const handleApproveBatch = useCallback(() => {
    const selectedIds = Object.entries(selectedForBatch)
      .filter(([, checked]) => checked)
      .map(([candidateId]) => candidateId);

    if (selectedIds.length === 0) {
      showIssueAlert('warning', 'Select at least one item to approve.');
      return;
    }

    setReviewState((current) => {
      const next = { ...current };

      selectedIds.forEach((candidateId) => {
        const row = rows.find((item) => item.candidate.id === candidateId);
        if (!row) return;

        next[candidateId] = {
          decision: 'approved',
          source: current[candidateId]?.source ?? (row.result?.caption?.suggestedAlt ? 'ai' : 'none'),
          lastEditedAlt:
            current[candidateId]?.lastEditedAlt ||
            row.result?.caption?.suggestedAlt ||
            row.candidate.alt ||
            ''
        };
      });

      return next;
    });

    selectedIds.forEach((candidateId) => {
      const row = rows.find((item) => item.candidate.id === candidateId);
      if (!row) return;

      pushHistory(
        createHistoryEntry(
          candidateId,
          'approved',
          'Approved in batch',
          `Approved selected caption for "${formatContextLine(row.candidate)}".`
        )
      );
    });

    setBatchMenuOpen(false);
    showIssueAlert('success', 'Selected items approved.');
  }, [pushHistory, rows, selectedForBatch, showIssueAlert]);

  const handleApplyBatch = useCallback(async () => {
    if (!tabId) {
      showIssueAlert('error', 'The original page tab could not be found.');
      return;
    }

    const rowsToApply = rows.filter((row) => selectedForBatch[row.candidate.id]);
    const captionsToApply: CaptionResult[] = rowsToApply
      .filter((row) => reviewState[row.candidate.id]?.decision !== 'rejected')
      .map((row) => {
        const review = reviewState[row.candidate.id];
        const editedAltRaw = review?.lastEditedAlt ?? '';
        const editedAlt = editedAltRaw.trim();
        const isDecorativeEmptyAlt =
          review?.decision === 'approved' &&
          review?.source === 'manual' &&
          !editedAlt;

        if (review?.source === 'manual') {
          return {
            candidateId: row.candidate.id,
            suggestedAlt: isDecorativeEmptyAlt ? '' : editedAlt,
            confidence: 'high',
            reason: isDecorativeEmptyAlt
              ? 'Decorative image marked in developer workspace.'
              : 'Manual caption approved in developer workspace.'
          } as CaptionResult;
        }

        return row.result?.caption ?? null;
      })
      .filter((caption): caption is CaptionResult => caption !== null);

    if (captionsToApply.length === 0) {
      showIssueAlert('warning', 'Select at least one approved caption, manual edit, or decorative empty-alt item to batch apply.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const previousAltMap: Record<string, string> = {};
      rowsToApply.forEach((row) => {
        previousAltMap[row.candidate.id] = getDisplayedCurrentAlt(row.candidate, appliedAltState);
      });

      const response = await sendMessageToTab<ApplyCaptionsResponse>(tabId, {
        type: 'APPLY_CAPTIONS',
        payload: captionsToApply
      });

      const nextResults = markAppliedResults(results, response.payload.appliedIds);
      setResults(nextResults);
      await persistState(nextResults);

      setAppliedAltState((current) => {
        const next = { ...current };
        captionsToApply.forEach((caption) => {
          next[caption.candidateId] = caption.suggestedAlt;
        });
        return next;
      });

      setUndoState((current) => {
        const next = { ...current };
        response.payload.appliedIds.forEach((candidateId) => {
          next[candidateId] = {
            previousAlt: previousAltMap[candidateId] ?? '',
            canUndo: true
          };
        });
        return next;
      });

      response.payload.appliedIds.forEach((candidateId) => {
        updateReviewForCandidate(candidateId, (current) => ({
          ...current,
          decision: 'approved',
          source: current.source,
          lastEditedAlt: current.lastEditedAlt
        }));

        const row = rows.find((item) => item.candidate.id === candidateId);
        if (!row) return;

        pushHistory(
          createHistoryEntry(
            candidateId,
            'applied',
            'Applied in batch',
            `Applied selected caption to the live page for "${formatContextLine(row.candidate)}".`
          )
        );
      });

      setBatchMenuOpen(false);
      showIssueAlert('success', 'Selected captions applied.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Batch apply failed.';
      setError(message);
      showIssueAlert('error', message);
    } finally {
      setLoading(false);
    }
  }, [appliedAltState, persistState, pushHistory, results, reviewState, rows, selectedForBatch, showIssueAlert, tabId, updateReviewForCandidate]);

  const handleSelectReadyItems = useCallback(() => {
    const readyIds = rows
      .filter((row) => canRowParticipateInBatch(row, reviewState[row.candidate.id]))
      .map((row) => row.candidate.id);

    const allReadyAlreadySelected = readyIds.length > 0 && readyIds.every((id) => selectedForBatch[id]);

    setSelectedForBatch((current) => {
      const next = { ...current };
      readyIds.forEach((id) => {
        next[id] = !allReadyAlreadySelected;
      });
      return next;
    });

    setBatchMenuOpen(false);
    showIssueAlert(
      'info',
      allReadyAlreadySelected ? 'Ready selection removed.' : 'Ready items selected for batch actions.'
    );
  }, [reviewState, rows, selectedForBatch, showIssueAlert]);

  const handleClearSelection = useCallback(() => {
    setSelectedForBatch((current) => {
      const next = { ...current };
      Object.keys(next).forEach((key) => {
        next[key] = false;
      });
      return next;
    });
    setBatchMenuOpen(false);
    showIssueAlert('info', 'Batch selection cleared.');
  }, [showIssueAlert]);

  const handleCopyReport = useCallback(
    async (format: 'markdown' | 'json' | 'github') => {
      if (!summary) return;

      const content =
        format === 'json'
          ? buildJsonReport(pageUrl, summary, rows, score, reviewState, history)
          : format === 'github'
            ? buildGithubTemplate(pageUrl, summary, rows, score, reviewState)
            : buildMarkdownReport(pageUrl, summary, rows, score, reviewState, history);

      await copyText(content);
      setPageMenuOpen(false);
      showPageAlert(
        'success',
        format === 'json'
          ? 'JSON report copied.'
          : format === 'github'
            ? 'GitHub issue report copied.'
            : 'Markdown report copied.'
      );
    },
    [history, pageUrl, reviewState, rows, score, showPageAlert, summary]
  );

  const handleExportReport = useCallback(
    async (format: 'markdown' | 'json' | 'github') => {
      if (!summary) return;

      const hostnamePart = sanitizeFilenamePart(new URL(pageUrl || 'https://page.local').hostname || 'page');
      const timestampPart = sanitizeFilenamePart(new Date().toISOString().replace(/[:.]/g, '-'));

      const content =
        format === 'json'
          ? buildJsonReport(pageUrl, summary, rows, score, reviewState, history)
          : format === 'github'
            ? buildGithubTemplate(pageUrl, summary, rows, score, reviewState)
            : buildMarkdownReport(pageUrl, summary, rows, score, reviewState, history);

      const filename =
        format === 'json'
          ? `allyvision-audit-${hostnamePart}-${timestampPart}.json`
          : format === 'github'
            ? `allyvision-github-issue-${hostnamePart}-${timestampPart}.md`
            : `allyvision-audit-${hostnamePart}-${timestampPart}.md`;

      await downloadTextFile(
        filename,
        content,
        format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8'
      );

      showPageAlert(
        'success',
        format === 'json'
          ? 'JSON report exported.'
          : format === 'github'
            ? 'GitHub issue file exported.'
            : 'Markdown report exported.'
      );
    },
    [history, pageUrl, reviewState, rows, score, showPageAlert, summary]
  );

  const handleOpenSourcePage = useCallback(async () => {
    if (pageUrl) {
      await chrome.tabs.create({ url: pageUrl });
      setPageMenuOpen(false);
      showPageAlert('info', 'Opened source page in a new tab.');
    }
  }, [pageUrl, showPageAlert]);

  const selectedBatchCount = Object.values(selectedForBatch).filter(Boolean).length;

  if (!summary) {
    return (
      <main className="developer-page-shell">
        <section className="developer-page-header-card">
          <p className="eyebrow">ALLYVISION WORKSPACE</p>
          <h1>Developer workspace</h1>
          <p className="hero-copy">Load a scanned page from the popup to use the detailed audit workspace.</p>
          {error ? <div className="error-banner" role="alert">{error}</div> : null}
        </section>
      </main>
    );
  }

  const selectedReview = selectedRow ? reviewState[selectedRow.candidate.id] : undefined;
  const selectedDisplayedCurrentAlt = selectedRow ? getDisplayedCurrentAlt(selectedRow.candidate, appliedAltState) : '';
  const canUndoSelected = selectedRow ? Boolean(undoState[selectedRow.candidate.id]?.canUndo) : false;
  const selectedIssueInfoText = selectedRow ? getIssueInfoText(selectedRow, selectedReview) : null;
  const selectedCategory = selectedRow ? getRowCategory(selectedRow) : null;
  const selectedAdvisory = selectedRow ? getSelectedAdvisory(selectedRow, selectedReview) : null;
  const pageRecommendations = getPageRecommendations(rows, reviewState);
  const criticalCount = rows.filter((row) => row.severity === 'critical').length;
  const moderateCount = rows.filter((row) => row.severity === 'moderate').length;
  const reviewCount = rows.filter((row) => row.severity === 'review').length;
  const resolvedCount = rows.filter((row) => row.severity === 'resolved').length;

  return (
    <main className="developer-page-shell">
      {pageAlert ? (
        <div className={`floating-alert floating-alert-${pageAlert.tone}`} role="status" aria-live="polite">
          <p>{pageAlert.message}</p>
          <button type="button" className="floating-alert-close" onClick={() => setPageAlert(null)} aria-label="Close page alert">
            ×
          </button>
        </div>
      ) : null}

      <section className="developer-page-header-card">
        <div className="developer-page-header-top">
          <div>
            <p className="eyebrow">ALLYVISION WORKSPACE</p>
            <h1>Developer accessibility workspace</h1>
            <p className="hero-copy">
              Review image issues, approve or reject suggestions, edit captions manually, and apply changes to the page.
            </p>
          </div>

          <div className="developer-header-utility">
            <button className="secondary-button" onClick={() => void handleGenerate()} disabled={loading}>
              {loading ? 'Working...' : 'Generate suggestions'}
            </button>

            <button className="secondary-button" onClick={() => void handleOpenSourcePage()}>
              Open source page
            </button>

            <div className="developer-menu-wrap" ref={pageMenuRef}>
              <button
                type="button"
                className="secondary-button developer-copy-report-button"
                aria-expanded={pageMenuOpen}
                aria-haspopup="menu"
                onClick={() => setPageMenuOpen((current) => !current)}
              >
                Copy report
              </button>

              {pageMenuOpen ? (
                <div className="developer-dropdown-menu" role="menu">
                  <button type="button" className="developer-dropdown-item" onClick={() => void handleCopyReport('markdown')}>
                    Copy markdown
                  </button>
                  <button type="button" className="developer-dropdown-item" onClick={() => void handleCopyReport('json')}>
                    Copy JSON
                  </button>
                  <button type="button" className="developer-dropdown-item" onClick={() => void handleCopyReport('github')}>
                    Copy GitHub issue
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className={`workspace-score-card workspace-score-card-${scoreTone}`}>
          <div className="workspace-score-row">
            <div>
              <p className="score-meter-label">Accessibility score</p>
              <p className={`score-meter-value score-meter-value-${scoreTone}`}>
                {score}
                <span>/100</span>
              </p>
            </div>
            <div className="workspace-score-chips">
              <span className="workspace-chip">Images {summary.totalImages}</span>
              <span className="workspace-chip">Missing alt {summary.missingAltCount}</span>
              <span className="workspace-chip">Weak alt {summary.weakAltCount}</span>
            </div>
          </div>

          <div className="score-meter-track" aria-hidden="true">
            <span className={`score-meter-fill score-meter-fill-${scoreTone}`} style={{ width: `${score}%` }} />
          </div>
        </div>

        <div className="developer-export-actions">
          <button className="tertiary-button" onClick={() => void handleExportReport('markdown')}>
            Export markdown
          </button>
          <button className="tertiary-button" onClick={() => void handleExportReport('json')}>
            Export JSON
          </button>
          <button className="tertiary-button" onClick={() => void handleExportReport('github')}>
            Export GitHub issue
          </button>
        </div>

        <div className="developer-recommendation-panel">
          <div className="developer-recommendation-panel-top">
            <div>
              <p className="developer-recommendation-kicker">Audit recommendations</p>
              <h2 className="developer-recommendation-title">What to fix next</h2>
            </div>

            <div className="workspace-score-chips">
              <span className="workspace-chip">Critical {criticalCount}</span>
              <span className="workspace-chip">Moderate {moderateCount}</span>
              <span className="workspace-chip">Review {reviewCount}</span>
              <span className="workspace-chip">Resolved {resolvedCount}</span>
            </div>
          </div>

          <ul className="developer-recommendation-list">
            {pageRecommendations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        {error ? <div className="error-banner" role="alert">{error}</div> : null}
      </section>

      <section className="developer-workspace-layout">
        <aside className="developer-sidebar card" aria-label="Detected image issues">
          <div className="section-header">
            <h2>Issue list</h2>
          </div>

          <div className="developer-sidebar-toolbar">
            <label className="developer-inline-field developer-search-field developer-search-field-full">
              <span className="developer-inline-label">Search</span>
              <input
                className="developer-inline-input"
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search title or caption"
              />
            </label>

            <div className="developer-search-sort-row">
              <label className="developer-inline-field developer-compact-field">
                <span className="developer-inline-label">Filter</span>
                <select
                  className="developer-inline-select"
                  value={sidebarFilter}
                  onChange={(event) => setSidebarFilter(event.target.value as SidebarFilter)}
                >
                  <option value="all">All</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="applied">Applied</option>
                  <option value="failed">Failed</option>
                </select>
              </label>

              <label className="developer-inline-field developer-compact-field">
                <span className="developer-inline-label">Sort</span>
                <select
                  className="developer-inline-select"
                  value={sortMode}
                  onChange={(event) => setSortMode(event.target.value as SortMode)}
                >
                  <option value="severity">Severity</option>
                  <option value="status">Status</option>
                  <option value="title">Title</option>
                  <option value="confidence">Confidence</option>
                </select>
              </label>
            </div>

            <div className="developer-toggle-row developer-toggle-row-left">
              <label className="developer-checkbox-inline">
                <input
                  type="checkbox"
                  checked={changedOnly}
                  onChange={(event) => setChangedOnly(event.target.checked)}
                />
                <span>Show only changed items</span>
              </label>
            </div>
          </div>

          {issueAlert ? (
            <div className={`inline-alert inline-alert-${issueAlert.tone}`}>
              <p>{issueAlert.message}</p>
              <button type="button" className="inline-alert-close" onClick={() => setIssueAlert(null)} aria-label="Close issue alert">
                ×
              </button>
            </div>
          ) : null}

          <div className="issue-card-container">
            {selectedBatchCount > 0 ? (
              <div className="issue-selected-actions-row">
                <div className="issue-selected-actions-copy">
                  <p className="issue-selected-actions-title">
                    {selectedBatchCount} item{selectedBatchCount === 1 ? '' : 's'} selected
                  </p>
                  <p className="issue-selected-actions-subtitle">
                    Approve, apply, or clear the current batch selection.
                  </p>
                </div>

                <div className="issue-selected-actions-buttons">
                  <button className="secondary-button secondary-button-small" onClick={() => void handleApproveBatch()}>
                    Approve selected
                  </button>
                  <button className="primary-button secondary-button-small" onClick={() => void handleApplyBatch()} disabled={loading}>
                    Apply selected
                  </button>
                  <button
                    type="button"
                    className="secondary-button secondary-button-small issue-clear-button"
                    onClick={() => void handleClearSelection()}
                    aria-label="Clear selected"
                    title="Clear selected"
                  >
                    Clear
                  </button>
                </div>
              </div>
            ) : null}

            <div className="issue-card-container-top">
              <p className="issue-selection-count">
                {selectedBatchCount > 0
                  ? `${selectedBatchCount} item${selectedBatchCount === 1 ? '' : 's'} selected`
                  : 'No items selected.'}
              </p>

              <div className="developer-menu-wrap" ref={batchMenuRef}>
                <button
                  type="button"
                  className="secondary-button developer-icon-button issue-card-menu-button"
                  aria-expanded={batchMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setBatchMenuOpen((current) => !current)}
                >
                  ⋯
                </button>

                {batchMenuOpen ? (
                  <div className="developer-dropdown-menu" role="menu">
                    <button type="button" className="developer-dropdown-item" onClick={() => void handleSelectReadyItems()}>
                      Select ready
                    </button>
                    <button type="button" className="developer-dropdown-item" onClick={() => void handleRegenerateFailed()}>
                      Regenerate failed
                    </button>
                    <button type="button" className="developer-dropdown-item" onClick={() => void handleClearSelection()}>
                      Clear selection
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="developer-sidebar-list">
              {visibleRows.map((row) => {
                const review = reviewState[row.candidate.id];
                const isBatchSelectable = canRowParticipateInBatch(row, review);
                const infoNoteText = getIssueInfoText(row, review);
                const rowCategory = getRowCategory(row);

                return (
                  <button
                    key={row.candidate.id}
                    type="button"
                    className={
                      selectedRow?.candidate.id === row.candidate.id
                        ? 'developer-sidebar-item developer-sidebar-item-active'
                        : 'developer-sidebar-item'
                    }
                    onClick={() => setSelectedId(row.candidate.id)}
                  >
                    <img className="developer-sidebar-thumb" src={row.candidate.src} alt="" />

                    <div className="developer-sidebar-main">
                      <div className="developer-sidebar-main-top">
                        <div className="developer-sidebar-meta-badges">
                          <span className={getSourceBadgeClassName(review?.source ?? 'none')}>
                            {getSourceBadgeLabel(review?.source ?? 'none')}
                          </span>
                          <span className={getDecisionBadgeClassName(review?.decision ?? 'pending')}>
                            {(review?.decision ?? 'pending').charAt(0).toUpperCase() + (review?.decision ?? 'pending').slice(1)}
                          </span>
                        </div>

                        <input
                          type="checkbox"
                          className="developer-batch-checkbox"
                          checked={Boolean(selectedForBatch[row.candidate.id])}
                          disabled={!isBatchSelectable}
                          title={isBatchSelectable ? 'Select for batch actions' : 'Generate or write a caption first'}
                          onChange={() => handleToggleBatch(row.candidate.id)}
                          onClick={(event) => event.stopPropagation()}
                          aria-label={
                            isBatchSelectable
                              ? `Select ${formatContextLine(row.candidate)} for batch actions`
                              : `${formatContextLine(row.candidate)} is not ready for batch actions yet`
                          }
                        />
                      </div>

                      <p className="developer-sidebar-title developer-sidebar-title-wide">
                        {formatContextLine(row.candidate)}
                      </p>

                      <div className="developer-sidebar-badges">
                        <span className={getSeverityBadgeClassName(row.severity)}>{row.statusLabel}</span>
                        <span className={getRowCategoryClassName(rowCategory)}>
                          {getRowCategoryLabel(rowCategory)}
                        </span>
                        {getConfidenceLabel(row.result?.caption?.confidence) ? (
                          <span className={getConfidenceBadgeClassName(row.result?.caption?.confidence)}>
                            {getConfidenceLabel(row.result?.caption?.confidence)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {infoNoteText ? (
                      <div className="developer-info-note developer-info-note-span">
                        <span className="developer-info-note-icon" aria-hidden="true">i</span>
                        <p className="developer-info-note-text">{infoNoteText}</p>
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        <section className="developer-main card" aria-label="Selected issue details">
          {detailAlert ? (
            <div className={`inline-alert inline-alert-${detailAlert.tone}`}>
              <p>{detailAlert.message}</p>
              <button type="button" className="inline-alert-close" onClick={() => setDetailAlert(null)} aria-label="Close detail alert">
                ×
              </button>
            </div>
          ) : null}

          {selectedRow ? (
            <>
              <div className="developer-detail-hero">
                <img className="developer-detail-image" src={selectedRow.candidate.src} alt="" />
                <div className="developer-detail-copy">
                  <div className="developer-detail-toprow">
                    <div className="developer-detail-badge-row detail-top-right-badges">
                      <span className={getSourceBadgeClassName(selectedReview?.source ?? 'none')}>
                        {getSourceBadgeLabel(selectedReview?.source ?? 'none')}
                      </span>
                      <span className={getDecisionBadgeClassName(selectedReview?.decision ?? 'pending')}>
                        {(selectedReview?.decision ?? 'pending').charAt(0).toUpperCase() +
                          (selectedReview?.decision ?? 'pending').slice(1)}
                      </span>
                      <span className={getSeverityBadgeClassName(selectedRow.severity)}>
                        {selectedRow.statusLabel}
                      </span>
                      {selectedCategory ? (
                        <span className={getRowCategoryClassName(selectedCategory)}>
                          {getRowCategoryLabel(selectedCategory)}
                        </span>
                      ) : null}
                      {getConfidenceLabel(selectedRow.result?.caption?.confidence) ? (
                        <span className={getConfidenceBadgeClassName(selectedRow.result?.caption?.confidence)}>
                          {getConfidenceLabel(selectedRow.result?.caption?.confidence)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="developer-detail-title-row">
                    <h2>{formatContextLine(selectedRow.candidate)}</h2>
                  </div>

                  {selectedIssueInfoText ? (
                    <div className="developer-info-note developer-info-note-detail">
                      <span className="developer-info-note-icon" aria-hidden="true">i</span>
                      <p className="developer-info-note-text">{selectedIssueInfoText}</p>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="developer-detail-grid">
                <div className="developer-detail-card">
                  <p className="developer-content-label">Current alt</p>
                  <p className="developer-detail-value">{selectedDisplayedCurrentAlt.trim() || 'None'}</p>
                </div>
                <div className="developer-detail-card">
                  <p className="developer-content-label">AI suggested alt</p>
                  <p className="developer-detail-value">{selectedRow.result?.caption?.suggestedAlt || 'No suggestion yet.'}</p>
                </div>
                <div className="developer-detail-card">
                  <p className="developer-content-label">Role</p>
                  <p className="developer-detail-value">{selectedRow.candidate.role}</p>
                </div>
                <div className="developer-detail-card">
                  <p className="developer-content-label">Run status</p>
                  <p className="developer-detail-value">{selectedRow.result?.message || selectedRow.statusLabel}</p>
                </div>
                <div className="developer-detail-card">
                  <p className="developer-content-label">Confidence</p>
                  <p className="developer-detail-value">
                    {getConfidenceLabel(selectedRow.result?.caption?.confidence) || 'Not available'}
                  </p>
                </div>
              </div>

              {selectedAdvisory ? (
                <div className="developer-advisory-card">
                  <p className="developer-advisory-kicker">Selected item guidance</p>
                  <h3 className="developer-advisory-title">{selectedAdvisory.title}</h3>
                  <p className="developer-advisory-copy">{selectedAdvisory.body}</p>
                </div>
              ) : null}

              <div className="developer-comparison-card">
                <div className="section-header">
                  <div>
                    <h2>Review actions</h2>
                    <p className="muted developer-editor-helper">
                      Approve, reject, mark decorative, or regenerate before applying a caption to the page.
                    </p>
                  </div>
                  <button className="secondary-button" onClick={() => void handleRegenerateSelected()} disabled={loading}>
                    Regenerate this image
                  </button>
                </div>

                <div className="developer-comparison-grid">
                  <div className="developer-detail-card">
                    <p className="developer-content-label">Before</p>
                    <p className="developer-detail-value">{selectedRow.candidate.alt?.trim() || 'None'}</p>
                  </div>
                  <div className="developer-detail-card">
                    <p className="developer-content-label">After</p>
                    <p className="developer-detail-value">
                      {manualCaption.trim() || (selectedReview?.source === 'manual' && selectedReview.decision === 'approved' ? 'Empty alt selected.' : 'No edited caption yet.')}
                    </p>
                  </div>
                </div>

                <div className="developer-review-actions">
                  <button className="secondary-button" onClick={() => void handleApproveSelected()}>
                    Approve
                  </button>
                  <button className="secondary-button" onClick={() => void handleRejectSelected()}>
                    Reject
                  </button>
                  <button className="secondary-button" onClick={() => void handleMarkSelectedDecorative()}>
                    Mark decorative
                  </button>
                  <button className="secondary-button" onClick={() => void handleUndoLastApply()} disabled={!canUndoSelected || loading}>
                    Undo last apply
                  </button>
                </div>
              </div>

              <div className="developer-editor-card">
                <div className="section-header">
                  <div>
                    <h2>Manual caption editor</h2>
                    <p className="muted developer-editor-helper">
                      Edit the AI suggestion or write a caption manually, then apply it directly to the page.
                    </p>
                  </div>
                </div>

                <label className="field">
                  <span className="developer-content-label">Editable alt text</span>
                  <textarea
                    className="developer-textarea"
                    rows={5}
                    value={manualCaption}
                    onChange={(event) => handleManualCaptionChange(event.target.value)}
                    placeholder="Write a concise, descriptive alt text for this image."
                  />
                </label>

                <div className="button-row">
                  <button className="primary-button" onClick={() => void handleApplyManualCaption()} disabled={loading}>
                    Apply caption
                  </button>
                  <button
                    className="secondary-button"
                    onClick={async () => {
                      await copyText(manualCaption);
                      if (selectedRow) {
                        pushHistory(
                          createHistoryEntry(
                            selectedRow.candidate.id,
                            'manual-edit',
                            'Copied edited caption',
                            `Copied edited caption for "${formatContextLine(selectedRow.candidate)}".`
                          )
                        );
                      }
                      showDetailAlert('success', 'Caption copied.');
                    }}
                    disabled={!manualCaption.trim()}
                  >
                    Copy caption
                  </button>
                </div>
              </div>

              <div className="developer-context-card">
                <div className="section-header">
                  <h2>Context captured</h2>
                </div>
                <div className="developer-context-grid">
                  <div className="developer-detail-card">
                    <p className="developer-content-label">Heading</p>
                    <p className="developer-detail-value">{selectedRow.candidate.context.nearestHeading || 'None'}</p>
                  </div>
                  <div className="developer-detail-card">
                    <p className="developer-content-label">Link text</p>
                    <p className="developer-detail-value">{selectedRow.candidate.context.linkText || 'None'}</p>
                  </div>
                  <div className="developer-detail-card developer-detail-card-wide">
                    <p className="developer-content-label">Page title</p>
                    <p className="developer-detail-value">{selectedRow.candidate.context.pageTitle || 'None'}</p>
                  </div>
                  <div className="developer-detail-card developer-detail-card-wide">
                    <p className="developer-content-label">Surrounding text</p>
                    <p className="developer-detail-value developer-scroll-region">
                      {selectedRow.candidate.context.surroundingText || 'None'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="developer-history-card">
                <div className="section-header">
                  <h2>Recent activity</h2>
                </div>

                {history.filter((entry) => entry.candidateId === selectedRow.candidate.id).length === 0 ? (
                  <p className="muted">No activity recorded yet in this session.</p>
                ) : (
                  <div className="developer-history-list">
                    {history
                      .filter((entry) => entry.candidateId === selectedRow.candidate.id)
                      .slice(0, 8)
                      .map((entry) => {
                        return (
                          <div key={entry.id} className="developer-history-item">
                            <div>
                              <p className="developer-history-label">{entry.label}</p>
                              <p className="developer-history-detail">{entry.detail}</p>
                            </div>
                            <time className="developer-history-time">
                              {new Date(entry.timestamp).toLocaleTimeString([], {
                                hour: 'numeric',
                                minute: '2-digit'
                              })}
                            </time>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="muted">No items match the current filter.</p>
          )}
        </section>
      </section>
    </main>
  );
}