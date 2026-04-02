import type { ImageCandidate, ScanIssue, ScanSummary, ScanScope } from '@shared/types';
import { createRecordId } from '@shared/utils';
import { extractContext } from './context-extractor';
import { inferImageRole, isWeakAlt } from '../lib/caption-policy';

const STRUCTURAL_EXCLUDE_SELECTOR = [
  'header',
  'nav',
  'footer',
  'aside',
  '[role="banner"]',
  '[role="navigation"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[aria-hidden="true"]',
  '[hidden]',
  'dialog',
  '[role="dialog"]'
].join(', ');

const KEYWORD_EXCLUDE_PATTERN =
  /(avatar|profile|author|sidebar|footer|header|nav|menu|comment|reaction|social|share|related|recommend|suggest|promo|advert|sponsor|more-from|newsletter|subscribe|signup|sign-up|cta|cookie|consent|rail|toolbar|breadcrumb)/i;

const RELATED_SECTION_HEADING_PATTERN =
  /^(more from|related|recommended|you may also like|more like this|read more|latest|trending|popular|similar stories|more stories|explore more)$/i;

const AD_PATTERN =
  /(ad-|ads-|advert|sponsor|promo|outbrain|taboola|doubleclick|gpt-ad|google_ads|ad-container|advertisement)/i;

let lastFocusedImageId: string | null = null;

function ensureCandidateId(img: HTMLImageElement, index: number): string {
  const existingId = img.dataset.allyvisionId?.trim();
  if (existingId) return existingId;

  const nextId = createRecordId(`img-${index}`);
  img.dataset.allyvisionId = nextId;
  return nextId;
}

function getMainContentRoot(): Element | null {
  return document.querySelector('article, main, [role="main"], [data-testid="storyContent"]');
}

function getSignalText(el: Element | null): string {
  if (!el) return '';

  return [
    el.id,
    typeof el.className === 'string' ? el.className : '',
    el.getAttribute('data-testid'),
    el.getAttribute('data-test-id'),
    el.getAttribute('data-component'),
    el.getAttribute('aria-label'),
    el.getAttribute('role')
  ]
    .filter(Boolean)
    .join(' ');
}

function hasKeywordMatch(el: Element | null): boolean {
  let current: Element | null = el;

  while (current) {
    if (KEYWORD_EXCLUDE_PATTERN.test(getSignalText(current))) {
      return true;
    }

    current = current.parentElement;
  }

  return false;
}

function isAdLike(el: Element | null, src: string): boolean {
  if (AD_PATTERN.test(src)) return true;

  let current: Element | null = el;
  while (current) {
    if (AD_PATTERN.test(getSignalText(current))) {
      return true;
    }
    current = current.parentElement;
  }

  return false;
}

function isLikelyAvatar(img: HTMLImageElement, width: number, height: number): boolean {
  const alt = (img.getAttribute('alt') || '').trim();
  const src = img.currentSrc || img.src || '';

  if (width <= 96 && height <= 96 && (hasKeywordMatch(img) || /avatar|profile/i.test(src))) {
    return true;
  }

  if (alt && width <= 96 && height <= 96 && /^[a-z0-9._-]{2,40}$/i.test(alt)) {
    return true;
  }

  return false;
}

function isLogoLike(img: HTMLImageElement, width: number, height: number): boolean {
  const src = img.currentSrc || img.src || '';
  const alt = (img.getAttribute('alt') || '').trim();

  if (/logo/i.test(src)) return true;
  if (/logo/i.test(alt)) return true;
  if (width <= 140 && height <= 70 && hasKeywordMatch(img)) return true;

  return false;
}

function isInsideRelatedSection(img: HTMLImageElement): boolean {
  const container = img.closest('section, aside, div, article');
  if (!container) return false;

  const heading = container.querySelector('h1, h2, h3, h4, h5, h6');
  const headingText = heading?.textContent?.replace(/\s+/g, ' ').trim() || '';

  return RELATED_SECTION_HEADING_PATTERN.test(headingText) || hasKeywordMatch(container);
}

function isHeroOrFigureImage(img: HTMLImageElement): boolean {
  if (img.closest('figure')) return true;
  if (img.closest('article')) return true;

  const signalText = getSignalText(img.closest('section, div, article'));
  return /(hero|lead|featured|story|article-body|content-body|post-content)/i.test(signalText);
}

function isInsideMainRoot(img: HTMLImageElement, mainRoot: Element | null): boolean {
  if (!mainRoot) return true;
  return mainRoot.contains(img);
}

function shouldIncludeImage(
  img: HTMLImageElement,
  scope: ScanScope,
  width: number,
  height: number
): boolean {
  const src = img.currentSrc || img.src || '';

  if (!img.isConnected) return false;
  if (!src) return false;
  if (width < 24 || height < 24) return false;
  if (img.closest(STRUCTURAL_EXCLUDE_SELECTOR)) return false;
  if (isLikelyAvatar(img, width, height)) return false;
  if (isAdLike(img, src)) return false;
  if (isInsideRelatedSection(img)) return false;

  const mainRoot = getMainContentRoot();

  if (scope === 'all-images') {
    return !isLogoLike(img, width, height);
  }

  if (!isInsideMainRoot(img, mainRoot)) {
    return false;
  }

  if (scope === 'main-content') {
    return !isLogoLike(img, width, height);
  }

  if (scope === 'strict-content') {
    if (isLogoLike(img, width, height)) return false;
    if (!isHeroOrFigureImage(img) && width < 120) return false;
    if (hasKeywordMatch(img.closest('section, div, article'))) return false;

    const context = extractContext(img);
    const hasStrongContext = Boolean(
      context.nearestHeading || context.figureCaption || context.surroundingText || context.linkText
    );

    return hasStrongContext;
  }

  return true;
}

function getTrackedImageFromTarget(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof Element)) return null;

  if (target instanceof HTMLImageElement) {
    return target;
  }

  const image = target.closest('img');
  return image instanceof HTMLImageElement ? image : null;
}

function trackFocusedImage(target: EventTarget | null): void {
  const img = getTrackedImageFromTarget(target);
  if (!img) return;

  lastFocusedImageId = ensureCandidateId(img, Date.now());
}

export function initializeFocusedImageTracking(): void {
  const root = document.documentElement;

  if (root.dataset.allyvisionFocusTracking === 'true') {
    return;
  }

  root.dataset.allyvisionFocusTracking = 'true';

  document.addEventListener(
    'focusin',
    (event) => {
      trackFocusedImage(event.target);
    },
    true
  );

  document.addEventListener(
    'pointerenter',
    (event) => {
      trackFocusedImage(event.target);
    },
    true
  );

  document.addEventListener(
    'click',
    (event) => {
      trackFocusedImage(event.target);
    },
    true
  );
}

function buildIssue(candidateId: string, alt: string | null): ScanIssue | null {
  if (alt == null || alt.trim() === '') {
    return {
      candidateId,
      type: 'missing-alt',
      message: 'Image is missing alt text.'
    };
  }

  if (isWeakAlt(alt)) {
    return {
      candidateId,
      type: 'weak-alt',
      message: 'Image alt text appears too generic or low-value.'
    };
  }

  return null;
}

export function scanImages(
  scope: ScanScope = 'main-content',
  options: { prioritizeFocused?: boolean; focusedOnly?: boolean } = {}
): ScanSummary {
  const images = Array.from(document.querySelectorAll('img'));
  const scannedCandidates: ImageCandidate[] = [];
  const focusedCandidateId = lastFocusedImageId;

  images.forEach((img, index) => {
    const rect = img.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);

    if (!shouldIncludeImage(img, scope, width, height)) {
      return;
    }

    const alt = img.getAttribute('alt');
    const candidateId = ensureCandidateId(img, index);

    scannedCandidates.push({
      id: candidateId,
      src: img.currentSrc || img.src,
      alt,
      width,
      height,
      role: inferImageRole(width, height),
      context: extractContext(img)
    });
  });

  let candidates = scannedCandidates;

  if (options.focusedOnly) {
    candidates = focusedCandidateId
      ? scannedCandidates.filter((candidate) => candidate.id === focusedCandidateId)
      : [];
  } else if (options.prioritizeFocused && focusedCandidateId) {
    candidates = [
      ...scannedCandidates.filter((candidate) => candidate.id === focusedCandidateId),
      ...scannedCandidates.filter((candidate) => candidate.id !== focusedCandidateId)
    ];
  }

  const issues = candidates
    .map((candidate) => buildIssue(candidate.id, candidate.alt))
    .filter((issue): issue is ScanIssue => Boolean(issue));

  return {
    totalImages: candidates.length,
    missingAltCount: issues.filter((issue) => issue.type === 'missing-alt').length,
    weakAltCount: issues.filter((issue) => issue.type === 'weak-alt').length,
    candidates,
    issues,
    focusedCandidateId: candidates.some((candidate) => candidate.id === focusedCandidateId)
      ? focusedCandidateId
      : null
  };
}