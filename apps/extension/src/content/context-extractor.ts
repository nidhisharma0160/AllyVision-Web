function normalizeText(value: string | null | undefined): string | undefined {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text : undefined;
}

function collectPreviousHeadings(el: Element): string[] {
  const headings: string[] = [];
  const selectors = 'h1, h2, h3, h4, h5, h6';

  let current: Element | null = el;

  while (current && headings.length < 3) {
    let sibling: Element | null = current.previousElementSibling;

    while (sibling && headings.length < 3) {
      if (sibling.matches(selectors)) {
        const text = normalizeText(sibling.textContent);
        if (text) headings.push(text);
      } else {
        const nestedHeading = sibling.querySelector(selectors);
        const text = normalizeText(nestedHeading?.textContent);
        if (text) headings.push(text);
      }

      sibling = sibling.previousElementSibling;
    }

    current = current.parentElement;
  }

  return headings;
}

function getNearestHeading(el: Element): string | undefined {
  const closestSection = el.closest('figure, article, section, main, div');
  const scopedHeading = closestSection?.querySelector('h1, h2, h3, h4, h5, h6');
  const scopedText = normalizeText(scopedHeading?.textContent);

  if (scopedText) {
    return scopedText;
  }

  const previousHeadings = collectPreviousHeadings(el);
  return previousHeadings[0];
}

function getFigureCaption(el: Element): string | undefined {
  const figure = el.closest('figure');
  if (!figure) return undefined;

  const caption = figure.querySelector('figcaption');
  return normalizeText(caption?.textContent);
}

function getLinkText(el: Element): string | undefined {
  const anchor = el.closest('a');
  if (!anchor) return undefined;

  const cloned = anchor.cloneNode(true) as HTMLElement;
  cloned.querySelectorAll('img, svg, picture').forEach((node) => node.remove());
  return normalizeText(cloned.textContent);
}

function getSurroundingText(el: Element): string | undefined {
  const containers = [
    el.closest('figure'),
    el.closest('article'),
    el.closest('section'),
    el.parentElement
  ].filter(Boolean) as Element[];

  for (const container of containers) {
    const cloned = container.cloneNode(true) as HTMLElement;
    cloned.querySelectorAll('img, svg, picture, button, nav, aside').forEach((node) => node.remove());

    const text = normalizeText(cloned.textContent);
    if (text) {
      return text.slice(0, 500);
    }
  }

  return undefined;
}

export function extractContext(el: HTMLImageElement) {
  return {
    pageTitle: normalizeText(document.title),
    nearestHeading: getNearestHeading(el),
    surroundingText: getSurroundingText(el),
    figureCaption: getFigureCaption(el),
    linkText: getLinkText(el),
    ariaLabel: normalizeText(el.getAttribute('aria-label'))
  };
}