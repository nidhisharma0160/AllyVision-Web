import type { CaptionMode, CaptionProcessingResult } from './caption';
import type { ScanSummary } from './image';

export type ProviderName = 'gemini' | 'openai';
export type ScanScope = 'main-content' | 'strict-content' | 'all-images';
export type SiteAutomationMode = 'inherit' | 'paused';

export interface ExtensionSettings {
  autoInject: boolean;
  autoScan: boolean;
  autoGenerate: boolean;
  mode: CaptionMode;
  provider: ProviderName;
  apiKey: string;
  scope: ScanScope;
  siteModes: Record<string, SiteAutomationMode>;
}

export interface ProviderCooldownRecord {
  provider: ProviderName;
  until: number;
  reason: string;
}

export interface RecentScanRecord {
  id: string;
  savedAt: number;
  summary: ScanSummary;
  results: CaptionProcessingResult[];
}

export interface PageStateRecord {
  pageKey: string;
  updatedAt: number;
  summary: ScanSummary | null;
  results: CaptionProcessingResult[];
}