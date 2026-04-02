import type { CaptionMode, CaptionResult, ImageCandidate, ProviderName } from '@shared/types';

export interface CaptionProvider {
  readonly name: ProviderName;
  generateCaption(input: { candidate: ImageCandidate; mode: CaptionMode }): Promise<CaptionResult>;
}