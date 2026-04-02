import type { CaptionResult } from '@shared/types';

function shouldReplaceAlt(existingAlt: string | null): boolean {
  if (existingAlt == null) return true;

  const value = existingAlt.trim().toLowerCase();
  if (!value) return true;

  const weakPatterns = ['image', 'photo', 'picture', 'img', '.jpg', '.png', '.webp', '.gif'];
  return weakPatterns.some((pattern) => value === pattern || value.includes(pattern));
}

export function injectGeneratedAlt(captions: CaptionResult[]): string[] {
  const appliedIds: string[] = [];

  captions.forEach((caption) => {
    const img = document.querySelector<HTMLImageElement>(`img[data-allyvision-id="${caption.candidateId}"]`);

    if (!img) return;
    if (!shouldReplaceAlt(img.getAttribute('alt'))) return;

    img.setAttribute('alt', caption.suggestedAlt);
    img.setAttribute('data-allyvision-generated', 'true');

    if (img.getAttribute('role') === 'presentation') {
      img.removeAttribute('role');
    }

    appliedIds.push(caption.candidateId);
  });

  return appliedIds;
}