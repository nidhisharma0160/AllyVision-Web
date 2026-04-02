import type {
  ApplyCaptionsRequest,
  ApplyCaptionsResponse,
  CaptionProcessingResult,
  CaptionResult,
  ContentRequest,
  GenerateCaptionsResponse,
  RunAutomationResponse,
  ScanPageResponse
} from '@shared/types';
import {
  clearProviderCooldown,
  createPageStateKey,
  getEffectiveAutoSettings,
  getHostnameFromUrl,
  getPageState,
  getProviderCooldown,
  getSettings,
  savePageState,
  setProviderCooldown
} from '../lib/storage';
import { injectGeneratedAlt } from './alt-injector';
import { initializeFocusedImageTracking, scanImages } from './dom-scan';

const AUTO_PROCESS_DEBOUNCE_MS = 1200;
const REHYDRATE_DELAY_MS = 900;
const PROVIDER_COOLDOWN_MS = 10 * 60 * 1000;

let automationTimer: number | null = null;
let automationInFlight = false;
let lastAutomationHash = '';
let observerStarted = false;
let lastKnownRouteKey = '';

function getPageKey(): string {
  return createPageStateKey(window.location.href);
}

function getCurrentHostname(): string {
  return getHostnameFromUrl(window.location.href);
}

function buildAutomationHash(summary: ReturnType<typeof scanImages>, mode: string): string {
  const candidateSignature = summary.candidates
    .map((candidate) => `${candidate.src}|${candidate.alt ?? ''}|${candidate.width}x${candidate.height}`)
    .join('||');

  const issueSignature = summary.issues
    .map((issue) => `${issue.candidateId}:${issue.type}:${issue.message}`)
    .join('||');

  return [
    mode,
    summary.totalImages,
    summary.missingAltCount,
    summary.weakAltCount,
    candidateSignature,
    issueSignature
  ].join('###');
}

function isGenerateCaptionsSuccessResponse(
  response: GenerateCaptionsResponse | { error?: string }
): response is GenerateCaptionsResponse {
  return (response as GenerateCaptionsResponse).type === 'GENERATE_CAPTIONS_RESULT';
}

function getGeneratedCaptions(results: CaptionProcessingResult[]): CaptionResult[] {
  return results.flatMap((result) => (result.caption ? [result.caption] : []));
}

function markAppliedResults(
  results: CaptionProcessingResult[],
  appliedIds: string[]
): CaptionProcessingResult[] {
  const appliedSet = new Set(appliedIds);

  return results.map((result) => {
    if (appliedSet.has(result.candidateId) && result.caption) {
      return {
        ...result,
        status: 'applied' as const,
        message: 'Caption applied to the page.'
      };
    }

    return result;
  });
}

function isQuotaMessage(message: string): boolean {
  return /quota reached|rate limit|too many requests|exceeded your current quota/i.test(message);
}

function createCooldownResults(summary: ReturnType<typeof scanImages>, providerName: string): CaptionProcessingResult[] {
  const issueIds = new Set(summary.issues.map((issue) => issue.candidateId));

  return summary.candidates
    .filter((candidate) => issueIds.has(candidate.id))
    .map((candidate) => ({
      candidateId: candidate.id,
      status: 'failed' as const,
      message: `${providerName} is temporarily paused because the quota was reached. Try again later or use another provider.`
    }));
}

async function rehydrateSavedCaptions(): Promise<void> {
  const savedPageState = await getPageState(getPageKey());

  if (!savedPageState) return;
  if (!savedPageState.results.length) return;

  const captionsToReapply = getGeneratedCaptions(savedPageState.results).filter((caption) =>
    savedPageState.results.some(
      (result) => result.candidateId === caption.candidateId && result.status === 'applied'
    )
  );

  if (!captionsToReapply.length) return;

  injectGeneratedAlt(captionsToReapply);
}

async function runAutomaticProcessing(force = false): Promise<void> {
  if (automationInFlight) return;

  const settings = await getSettings();
  const effectiveAuto = getEffectiveAutoSettings(settings, getCurrentHostname());

  if (!effectiveAuto.autoScan) return;

  automationInFlight = true;

  try {
    const summary = scanImages(settings.scope);
    const automationHash = buildAutomationHash(summary, settings.mode);

    if (!force && automationHash === lastAutomationHash) {
      return;
    }

    let results: CaptionProcessingResult[] = [];
    const cooldown = await getProviderCooldown(settings.provider);

    if (cooldown && effectiveAuto.autoGenerate) {
      results = createCooldownResults(summary, settings.provider === 'openai' ? 'OpenAI' : 'Gemini');

      await savePageState({
        pageKey: getPageKey(),
        updatedAt: Date.now(),
        summary,
        results
      });

      lastAutomationHash = automationHash;
      return;
    }

    if (effectiveAuto.autoGenerate && summary.issues.length > 0) {
      if (!settings.apiKey.trim()) {
        await savePageState({
          pageKey: getPageKey(),
          updatedAt: Date.now(),
          summary,
          results
        });
        lastAutomationHash = automationHash;
        return;
      }

      const response = (await chrome.runtime.sendMessage({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary,
          mode: settings.mode
        }
      })) as GenerateCaptionsResponse | { error?: string };

      if (!isGenerateCaptionsSuccessResponse(response)) {
        throw new Error(response.error || 'Caption generation failed.');
      }

      results = response.payload;

      const quotaFailure = results.find(
        (result) => result.status === 'failed' && result.message && isQuotaMessage(result.message)
      );

      if (quotaFailure) {
        await setProviderCooldown({
          provider: settings.provider,
          until: Date.now() + PROVIDER_COOLDOWN_MS,
          reason: quotaFailure.message || 'Provider quota reached.'
        });
      } else {
        await clearProviderCooldown(settings.provider);
      }

      const generatedCaptions = getGeneratedCaptions(results);

      if (effectiveAuto.autoInject && generatedCaptions.length > 0) {
        const appliedIds = injectGeneratedAlt(generatedCaptions);
        results = markAppliedResults(results, appliedIds);
      }
    }

    await savePageState({
      pageKey: getPageKey(),
      updatedAt: Date.now(),
      summary,
      results
    });

    lastAutomationHash = automationHash;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Automatic processing failed.';

    if (isQuotaMessage(message)) {
      const settings = await getSettings();
      await setProviderCooldown({
        provider: settings.provider,
        until: Date.now() + PROVIDER_COOLDOWN_MS,
        reason: message
      });
    }

    console.error('AllyVision automatic processing failed:', error);
  } finally {
    automationInFlight = false;
  }
}

function scheduleAutomaticProcessing(): void {
  if (automationTimer !== null) {
    window.clearTimeout(automationTimer);
  }

  automationTimer = window.setTimeout(() => {
    void runAutomaticProcessing();
  }, AUTO_PROCESS_DEBOUNCE_MS);
}

function handleMutations(mutations: MutationRecord[]): void {
  let shouldProcess = false;

  for (const mutation of mutations) {
    if (mutation.type === 'childList') {
      const addedElements = Array.from(mutation.addedNodes).filter(
        (node): node is Element => node instanceof Element
      );

      if (
        addedElements.some(
          (element) => element.matches?.('img, picture') || element.querySelector?.('img, picture')
        )
      ) {
        shouldProcess = true;
        break;
      }
    }

    if (
      mutation.type === 'attributes' &&
      mutation.target instanceof HTMLImageElement &&
      (mutation.attributeName === 'src' ||
        mutation.attributeName === 'srcset' ||
        mutation.attributeName === 'alt')
    ) {
      shouldProcess = true;
      break;
    }
  }

  if (shouldProcess) {
    scheduleAutomaticProcessing();
  }
}

function handleRouteChange(): void {
  const currentRouteKey = getPageKey();

  if (currentRouteKey === lastKnownRouteKey) {
    return;
  }

  lastKnownRouteKey = currentRouteKey;
  lastAutomationHash = '';
  scheduleAutomaticProcessing();
}

function installRouteObservers(): void {
  if ((window as Window & { __allyvisionHistoryPatched?: boolean }).__allyvisionHistoryPatched) {
    return;
  }

  const originalPushState = history.pushState.bind(history);
  const originalReplaceState = history.replaceState.bind(history);

  history.pushState = (...args) => {
    originalPushState(...args);
    window.setTimeout(handleRouteChange, 0);
  };

  history.replaceState = (...args) => {
    originalReplaceState(...args);
    window.setTimeout(handleRouteChange, 0);
  };

  window.addEventListener('popstate', handleRouteChange);
  window.addEventListener('hashchange', handleRouteChange);

  (window as Window & { __allyvisionHistoryPatched?: boolean }).__allyvisionHistoryPatched = true;
}

async function initializeAutomaticMode(): Promise<void> {
  lastKnownRouteKey = getPageKey();
  initializeFocusedImageTracking();

  const settings = await getSettings();
  const effectiveAuto = getEffectiveAutoSettings(settings, getCurrentHostname());

  installRouteObservers();

  if (!effectiveAuto.autoScan) {
    window.setTimeout(() => {
      void rehydrateSavedCaptions();
    }, REHYDRATE_DELAY_MS);
    return;
  }

  scheduleAutomaticProcessing();

  if (!observerStarted) {
    const observer = new MutationObserver(handleMutations);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'alt']
    });
    observerStarted = true;
  }
}

void initializeAutomaticMode();

window.addEventListener('load', () => {
  void initializeAutomaticMode();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes.settings) return;

  lastAutomationHash = '';
  void initializeAutomaticMode();
});

chrome.runtime.onMessage.addListener((message: ContentRequest, _sender, sendResponse) => {
  if (message.type === 'SCAN_PAGE') {
    const payload = scanImages(message.payload?.scope ?? 'main-content', {
      prioritizeFocused: message.payload?.prioritizeFocused,
      focusedOnly: message.payload?.focusedOnly
    });
    const response: ScanPageResponse = {
      type: 'SCAN_PAGE_RESULT',
      payload
    };
    sendResponse(response);
    return true;
  }

  if (message.type === 'RUN_AUTOMATION') {
    void runAutomaticProcessing(true).then(() => {
      const response: RunAutomationResponse = {
        type: 'RUN_AUTOMATION_RESULT',
        payload: {
          started: true
        }
      };
      sendResponse(response);
    });

    return true;
  }

  if (message.type === 'APPLY_CAPTIONS') {
    const applyMessage = message as ApplyCaptionsRequest;
    const appliedIds = injectGeneratedAlt(applyMessage.payload);

    const response: ApplyCaptionsResponse = {
      type: 'APPLY_CAPTIONS_RESULT',
      payload: {
        appliedCount: appliedIds.length,
        appliedIds
      }
    };

    sendResponse(response);
    return true;
  }

  return false;
});