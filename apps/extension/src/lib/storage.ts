import { DEFAULT_SETTINGS, STORAGE_KEYS } from '@shared/constants';
import type {
  ExtensionSettings,
  PageStateRecord,
  ProviderCooldownRecord,
  ProviderName,
  RecentScanRecord,
  SiteAutomationMode
} from '@shared/types';

type PageStateStore = Record<string, PageStateRecord>;
type ProviderCooldownStore = Partial<Record<ProviderName, ProviderCooldownRecord>>;

function mergeSettings(raw: Partial<ExtensionSettings> | undefined): ExtensionSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    siteModes: {
      ...DEFAULT_SETTINGS.siteModes,
      ...(raw?.siteModes ?? {})
    }
  };
}

export function createPageStateKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

export function getHostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function getEffectiveAutoSettings(
  settings: ExtensionSettings,
  hostname: string
): Pick<ExtensionSettings, 'autoScan' | 'autoGenerate' | 'autoInject'> {
  const siteMode: SiteAutomationMode | undefined = settings.siteModes[hostname];

  if (siteMode === 'paused') {
    return {
      autoScan: false,
      autoGenerate: false,
      autoInject: false
    };
  }

  return {
    autoScan: settings.autoScan,
    autoGenerate: settings.autoGenerate,
    autoInject: settings.autoInject
  };
}

export async function getSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get([STORAGE_KEYS.settings]);
  return mergeSettings(result[STORAGE_KEYS.settings]);
}

export async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
  const merged = mergeSettings(settings);
  await chrome.storage.local.set({
    [STORAGE_KEYS.settings]: merged
  });
  return merged;
}

export async function getRecentScans(): Promise<RecentScanRecord[]> {
  const result = await chrome.storage.local.get([STORAGE_KEYS.recentScans]);
  return (result[STORAGE_KEYS.recentScans] as RecentScanRecord[] | undefined) ?? [];
}

export async function saveRecentScan(scan: RecentScanRecord): Promise<void> {
  const current = await getRecentScans();
  const next = [scan, ...current].slice(0, 20);

  await chrome.storage.local.set({
    [STORAGE_KEYS.recentScans]: next
  });
}

async function getAllPageStates(): Promise<PageStateStore> {
  const result = await chrome.storage.local.get([STORAGE_KEYS.pageStates]);
  return (result[STORAGE_KEYS.pageStates] as PageStateStore | undefined) ?? {};
}

export async function getPageState(pageKey: string): Promise<PageStateRecord | null> {
  const allStates = await getAllPageStates();
  return allStates[pageKey] ?? null;
}

export async function savePageState(record: PageStateRecord): Promise<void> {
  const allStates = await getAllPageStates();

  allStates[record.pageKey] = record;

  const entries = Object.entries(allStates)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, 25);

  const trimmed = Object.fromEntries(entries);

  await chrome.storage.local.set({
    [STORAGE_KEYS.pageStates]: trimmed
  });
}

export async function clearPageState(pageKey: string): Promise<void> {
  const allStates = await getAllPageStates();
  delete allStates[pageKey];

  await chrome.storage.local.set({
    [STORAGE_KEYS.pageStates]: allStates
  });
}

async function getAllProviderCooldowns(): Promise<ProviderCooldownStore> {
  const result = await chrome.storage.local.get([STORAGE_KEYS.providerCooldowns]);
  return (result[STORAGE_KEYS.providerCooldowns] as ProviderCooldownStore | undefined) ?? {};
}

export async function getProviderCooldown(provider: ProviderName): Promise<ProviderCooldownRecord | null> {
  const allCooldowns = await getAllProviderCooldowns();
  const cooldown = allCooldowns[provider] ?? null;

  if (!cooldown) return null;

  if (cooldown.until <= Date.now()) {
    await clearProviderCooldown(provider);
    return null;
  }

  return cooldown;
}

export async function setProviderCooldown(cooldown: ProviderCooldownRecord): Promise<void> {
  const allCooldowns = await getAllProviderCooldowns();
  allCooldowns[cooldown.provider] = cooldown;

  await chrome.storage.local.set({
    [STORAGE_KEYS.providerCooldowns]: allCooldowns
  });
}

export async function clearProviderCooldown(provider: ProviderName): Promise<void> {
  const allCooldowns = await getAllProviderCooldowns();
  delete allCooldowns[provider];

  await chrome.storage.local.set({
    [STORAGE_KEYS.providerCooldowns]: allCooldowns
  });
}