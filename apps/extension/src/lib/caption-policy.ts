export function isWeakAlt(alt: string | null): boolean {
  if (alt == null) return true;

  const value = alt.trim().toLowerCase();
  if (!value) return true;

  const exactWeakValues = new Set(['image', 'photo', 'picture', 'graphic', 'img']);
  if (exactWeakValues.has(value)) return true;

  const weakPatterns = [/\.(jpg|jpeg|png|gif|webp)$/i, /^img[_-]?\d+$/i, /^image[_-]?\d+$/i];
  return weakPatterns.some((pattern) => pattern.test(value));
}

export function inferImageRole(width: number, height: number): 'decorative' | 'unknown' | 'informative' {
  if (width <= 24 && height <= 24) return 'decorative';
  if (width <= 64 && height <= 64) return 'unknown';
  return 'informative';
}
