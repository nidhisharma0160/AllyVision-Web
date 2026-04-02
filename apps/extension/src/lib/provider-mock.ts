import type { CaptionProvider } from './provider';
import type { CaptionResult } from '@shared/types';
import { truncateText } from '@shared/utils';

export class MockCaptionProvider implements CaptionProvider {
  readonly name = 'gemini' as const;

  async generateCaption({ candidate, mode }: Parameters<CaptionProvider['generateCaption']>[0]): Promise<CaptionResult> {
    const heading = truncateText(candidate.context.nearestHeading, 70);
    const context = truncateText(candidate.context.surroundingText, 100);

    const suggestedAlt = heading
      ? `${heading}. ${context || 'Relevant page image.'}`
      : `${candidate.role === 'decorative' ? 'Decorative page icon.' : 'Relevant webpage image with contextual content.'}`;

    return {
      candidateId: candidate.id,
      suggestedAlt: mode === 'detailed' ? `${suggestedAlt} Additional detail mode enabled.` : suggestedAlt,
      detailedDescription: context || 'No detailed context was available on the page.',
      confidence: candidate.context.surroundingText ? 'medium' : 'low'
    };
  }
}