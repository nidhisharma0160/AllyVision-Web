import type { ExtensionSettings } from '@shared/types';
import type { CaptionProvider } from './provider';
import { GeminiCaptionProvider } from './provider-gemini';
import { OpenAICaptionProvider } from './provider-openai';

export function createProvider(settings: ExtensionSettings): CaptionProvider {
  if (!settings.apiKey.trim()) {
    throw new Error(`Please add and save a ${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in Settings before generating captions.`);
  }

  if (settings.provider === 'openai') {
    return new OpenAICaptionProvider(settings.apiKey.trim());
  }

  return new GeminiCaptionProvider(settings.apiKey.trim());
}