import type { CaptionProvider } from './provider';
import type { CaptionConfidence, CaptionMode, CaptionResult, ImageCandidate } from '@shared/types';

const OPENAI_MODEL = 'gpt-4.1-mini';

function buildPrompt(candidate: ImageCandidate, mode: CaptionMode): string {
  return [
    'You write accessible image captions for screen readers.',
    'Analyze BOTH the image and the surrounding webpage context.',
    'Return JSON only with keys: suggestedAlt, detailedDescription, confidence, reason.',
    'Rules:',
    '- suggestedAlt must be concise and useful for a screen reader.',
    '- Do not start with "image of" or "photo of" unless absolutely necessary.',
    '- If the image is decorative, keep suggestedAlt empty.',
    '- Use webpage context only when it improves correctness.',
    `Mode: ${mode}`,
    `Page title: ${candidate.context.pageTitle ?? ''}`,
    `Nearest heading: ${candidate.context.nearestHeading ?? ''}`,
    `Figure caption: ${candidate.context.figureCaption ?? ''}`,
    `Surrounding text: ${candidate.context.surroundingText ?? ''}`,
    `Link text: ${candidate.context.linkText ?? ''}`,
    `Aria label: ${candidate.context.ariaLabel ?? ''}`,
    `Existing alt text: ${candidate.alt ?? ''}`,
    `Inferred role: ${candidate.role}`,
    'Respond with valid JSON only.'
  ].join('\n');
}

function inferMimeType(url: string, blobType: string): string {
  if (blobType) return blobType;

  const normalizedUrl = url.toLowerCase();
  if (normalizedUrl.includes('.png')) return 'image/png';
  if (normalizedUrl.includes('.webp')) return 'image/webp';
  if (normalizedUrl.includes('.gif')) return 'image/gif';
  if (normalizedUrl.includes('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Could not convert image blob to base64.'));
        return;
      }

      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read image blob.'));
    reader.readAsDataURL(blob);
  });
}

async function fetchInlineImageData(candidate: ImageCandidate): Promise<{ mimeType: string; data: string }> {
  const response = await fetch(candidate.src, {
    method: 'GET',
    credentials: 'omit',
    cache: 'force-cache'
  });

  if (!response.ok) {
    if (response.status === 403) {
      throw new Error('This image is blocked by the site and could not be fetched.');
    }

    if (response.status === 404) {
      throw new Error('This image is no longer available on the page source.');
    }

    throw new Error(`Image fetch failed with status ${response.status}.`);
  }

  const blob = await response.blob();
  const mimeType = inferMimeType(candidate.src, blob.type);
  const data = await blobToBase64(blob);

  if (!data) {
    throw new Error('Fetched image data was empty.');
  }

  return { mimeType, data };
}

function normalizeConfidence(value: unknown): CaptionConfidence {
  if (value === 'high' || value === 'medium' || value === 'low') {
    return value;
  }
  return 'medium';
}

function extractFirstText(output: unknown): string {
  if (!output || typeof output !== 'object') {
    return '';
  }

  const outputObj = output as {
    output?: Array<{
      content?: Array<{
        type?: string;
        text?: string;
      }>;
    }>;
  };

  const items = outputObj.output ?? [];
  for (const item of items) {
    for (const content of item.content ?? []) {
      if (typeof content.text === 'string' && content.text.trim()) {
        return content.text;
      }
    }
  }

  return '';
}

function parseOpenAIPayload(text: string, candidateId: string): CaptionResult {
  const parsed = JSON.parse(text) as Partial<Omit<CaptionResult, 'candidateId'>>;

  if (!parsed.suggestedAlt || typeof parsed.suggestedAlt !== 'string') {
    throw new Error('OpenAI response did not include suggestedAlt.');
  }

  return {
    candidateId,
    suggestedAlt: parsed.suggestedAlt.trim(),
    detailedDescription:
      typeof parsed.detailedDescription === 'string' ? parsed.detailedDescription.trim() : undefined,
    confidence: normalizeConfidence(parsed.confidence),
    reason: typeof parsed.reason === 'string' ? parsed.reason.trim() : undefined
  };
}

export class OpenAICaptionProvider implements CaptionProvider {
  readonly name = 'openai' as const;

  constructor(private readonly apiKey: string) {}

  async generateCaption({ candidate, mode }: { candidate: ImageCandidate; mode: CaptionMode }): Promise<CaptionResult> {
    if (!this.apiKey.trim()) {
      throw new Error('OpenAI API key is missing.');
    }

    const imageData = await fetchInlineImageData(candidate);
    const dataUrl = `data:${imageData.mimeType};base64,${imageData.data}`;

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        input: [
          {
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: buildPrompt(candidate, mode)
              },
              {
                type: 'input_image',
                image_url: dataUrl
              }
            ]
          }
        ]
      })
    });

    if (!response.ok) {
      const errorText = await response.text();

      let parsedMessage = '';
      try {
        const parsed = JSON.parse(errorText) as {
          error?: { message?: string };
        };
        parsedMessage = parsed.error?.message?.trim() || '';
      } catch {
        parsedMessage = '';
      }

      if (response.status === 429) {
        throw new Error('OpenAI quota reached. Try again later or use a different API key.');
      }

      if (response.status === 401 || response.status === 403) {
        throw new Error('OpenAI API key is invalid or does not have access.');
      }

      if (response.status >= 500) {
        throw new Error('OpenAI is temporarily unavailable. Please try again shortly.');
      }

      throw new Error(parsedMessage || `OpenAI request failed with status ${response.status}.`);
    }

    const data = await response.json();
    const text = extractFirstText(data);

    if (!text) {
      throw new Error('OpenAI returned an empty caption response.');
    }

    return parseOpenAIPayload(text, candidate.id);
  }
}