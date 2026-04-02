export const STORAGE_KEYS = {
  settings: 'settings',
  recentScans: 'recentScans',
  pageStates: 'pageStates',
  providerCooldowns: 'providerCooldowns'
} as const;

export const DEFAULT_SETTINGS = {
  autoInject: false,
  autoScan: false,
  autoGenerate: false,
  mode: 'alt',
  provider: 'gemini',
  apiKey: '',
  scope: 'main-content',
  siteModes: {}
} as const;