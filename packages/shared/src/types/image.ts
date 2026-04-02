export type ImageRole = 'informative' | 'decorative' | 'unknown';

export interface ImageContext {
  pageTitle?: string;
  nearestHeading?: string;
  surroundingText?: string;
  figureCaption?: string;
  linkText?: string;
  ariaLabel?: string;
}

export interface ImageCandidate {
  id: string;
  src: string;
  alt: string | null;
  width: number;
  height: number;
  role: ImageRole;
  context: ImageContext;
}

export interface ScanIssue {
  candidateId: string;
  type: 'missing-alt' | 'weak-alt';
  message: string;
}

export interface ScanSummary {
  totalImages: number;
  missingAltCount: number;
  weakAltCount: number;
  candidates: ImageCandidate[];
  issues: ScanIssue[];
  focusedCandidateId?: string | null;
}