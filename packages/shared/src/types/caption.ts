export type CaptionMode = 'alt' | 'detailed' | 'ocr';
export type CaptionConfidence = 'high' | 'medium' | 'low';
export type CaptionProcessingStatus = 'generated' | 'applied' | 'failed' | 'skipped';

export interface CaptionResult {
  candidateId: string;
  suggestedAlt: string;
  detailedDescription?: string;
  confidence: CaptionConfidence;
  reason?: string;
}

export interface CaptionProcessingResult {
  candidateId: string;
  status: CaptionProcessingStatus;
  caption?: CaptionResult;
  message?: string;
}