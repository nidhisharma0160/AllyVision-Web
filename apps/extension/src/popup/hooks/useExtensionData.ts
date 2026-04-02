import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ApplyCaptionsResponse,
  CaptionProcessingResult,
  CaptionResult,
  ContentResponse,
  ExtensionSettings,
  GenerateCaptionsResponse,
  GenerateSingleCaptionResponse,
  GetRecentScansResponse,
  GetSettingsResponse,
  ProviderCooldownRecord,
  RecentScanRecord,
  SaveSettingsResponse,
  ScanPageResponse,
  ScanSummary
} from '@shared/types';
import {
  createPageStateKey,
  getHostnameFromUrl,
  getPageState,
  getProviderCooldown,
  savePageState
} from '../../lib/storage';
import { sendMessageToActiveTab, sendRuntimeMessage } from '../../lib/messaging';

type AssistantEmptyStateVariant = 'default' | 'no-current-image';

async function copyTextToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textArea = document.createElement('textarea');
  textArea.value = value;
  textArea.setAttribute('readonly', 'true');
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();

  const success = document.execCommand('copy');
  document.body.removeChild(textArea);

  if (!success) {
    throw new Error('Clipboard copy is not available in this browser context.');
  }
}

async function getActivePageInfo(): Promise<{ pageKey: string | null; hostname: string | null }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url;

  if (!url || !/^https?:\/\//i.test(url)) {
    return { pageKey: null, hostname: null };
  }

  return {
    pageKey: createPageStateKey(url),
    hostname: getHostnameFromUrl(url)
  };
}

async function getActiveTabDetails(): Promise<{ id: number | null; url: string | null }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    return { id: null, url: null };
  }

  return {
    id: tab.id,
    url: tab.url
  };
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

function mergeProcessingResults(
  currentResults: CaptionProcessingResult[],
  replacementResults: CaptionProcessingResult[]
): CaptionProcessingResult[] {
  const replacementMap = new Map(replacementResults.map((result) => [result.candidateId, result]));
  const next = currentResults.map((result) => replacementMap.get(result.candidateId) ?? result);

  for (const replacement of replacementResults) {
    if (!currentResults.some((result) => result.candidateId === replacement.candidateId)) {
      next.push(replacement);
    }
  }

  return next;
}

function buildRetrySummary(summary: ScanSummary, results: CaptionProcessingResult[]): ScanSummary | null {
  const failedIds = new Set(
    results.filter((result) => result.status === 'failed').map((result) => result.candidateId)
  );

  if (failedIds.size === 0) {
    return null;
  }

  const candidates = summary.candidates.filter((candidate) => failedIds.has(candidate.id));
  const issues = summary.issues.filter((issue) => failedIds.has(issue.candidateId));

  return {
    totalImages: candidates.length,
    missingAltCount: issues.filter((issue) => issue.type === 'missing-alt').length,
    weakAltCount: issues.filter((issue) => issue.type === 'weak-alt').length,
    candidates,
    issues,
    focusedCandidateId:
      summary.focusedCandidateId && failedIds.has(summary.focusedCandidateId)
        ? summary.focusedCandidateId
        : null
  };
}

function buildA11yAnnouncement(
  statusMessage: string,
  summary: ScanSummary | null,
  results: CaptionProcessingResult[]
): string {
  if (!summary) {
    return statusMessage;
  }

  const readyCount = results.filter((result) => result.status === 'generated').length;
  const appliedCount = results.filter((result) => result.status === 'applied').length;
  const failedCount = results.filter((result) => result.status === 'failed').length;
  const skippedCount = results.filter((result) => result.status === 'skipped').length;

  const issueSummary =
    summary.issues.length === 0
      ? 'No missing or weak image descriptions were found.'
      : `${summary.issues.length} images need attention. ${summary.missingAltCount} missing alt and ${summary.weakAltCount} weak alt.`;

  const resultSummary =
    results.length === 0
      ? 'No generated captions yet.'
      : `${readyCount} ready to review. ${appliedCount} applied. ${failedCount} failed. ${skippedCount} skipped.`;

  return `${statusMessage} ${issueSummary} ${resultSummary}`;
}

export function useExtensionData() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [activeProviderCooldown, setActiveProviderCooldown] = useState<ProviderCooldownRecord | null>(null);
  const [summary, setSummary] = useState<ScanSummary | null>(null);
  const [results, setResults] = useState<CaptionProcessingResult[]>([]);
  const [recentScans, setRecentScans] = useState<RecentScanRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Ready to scan this page.');
  const [a11yAnnouncement, setA11yAnnouncement] = useState('Ready to scan this page.');
  const [error, setError] = useState<string | null>(null);
  const [activePageKey, setActivePageKey] = useState<string | null>(null);
  const [activeHostname, setActiveHostname] = useState<string | null>(null);
  const [scanSequence, setScanSequence] = useState(0);
  const [interactionSequence, setInteractionSequence] = useState(0);
  const [focusTargetCandidateId, setFocusTargetCandidateId] = useState<string | null>(null);
  const [assistantEmptyStateVariant, setAssistantEmptyStateVariant] =
    useState<AssistantEmptyStateVariant>('default');

  const issueCount = useMemo(() => summary?.issues.length ?? 0, [summary]);
  const siteAutomationPaused = Boolean(activeHostname && settings?.siteModes?.[activeHostname] === 'paused');

  const refreshProviderCooldown = useCallback(
    async (provider: ExtensionSettings['provider'] | null | undefined) => {
      if (!provider) {
        setActiveProviderCooldown(null);
        return;
      }

      const cooldown = await getProviderCooldown(provider);
      setActiveProviderCooldown(cooldown);
    },
    []
  );

  const updateStatus = useCallback(
    (message: string, nextSummary?: ScanSummary | null, nextResults?: CaptionProcessingResult[]) => {
      setStatusMessage(message);
      setA11yAnnouncement(buildA11yAnnouncement(message, nextSummary ?? summary, nextResults ?? results));
    },
    [results, summary]
  );

  const persistPageState = useCallback(
    async (nextSummary: ScanSummary | null, nextResults: CaptionProcessingResult[]) => {
      if (!activePageKey) return;

      await savePageState({
        pageKey: activePageKey,
        updatedAt: Date.now(),
        summary: nextSummary,
        results: nextResults
      });
    },
    [activePageKey]
  );

  const refreshPageState = useCallback(async () => {
    if (!activePageKey) return;

    const savedPageState = await getPageState(activePageKey);
    if (!savedPageState) return;

    setSummary(savedPageState.summary);
    setResults(savedPageState.results);
  }, [activePageKey]);

  const loadInitialData = useCallback(async () => {
    const [settingsResponse, scansResponse, pageInfo] = await Promise.all([
      sendRuntimeMessage<GetSettingsResponse>({ type: 'GET_SETTINGS' }),
      sendRuntimeMessage<GetRecentScansResponse>({ type: 'GET_RECENT_SCANS' }),
      getActivePageInfo()
    ]);

    setSettings(settingsResponse.payload);
    setRecentScans(scansResponse.payload);
    setActivePageKey(pageInfo.pageKey);
    setActiveHostname(pageInfo.hostname);
    await refreshProviderCooldown(settingsResponse.payload.provider);

    if (!pageInfo.pageKey) return;

    const savedPageState = await getPageState(pageInfo.pageKey);
    if (!savedPageState) return;

    setSummary(savedPageState.summary);
    setResults(savedPageState.results);
    setFocusTargetCandidateId(savedPageState.summary?.focusedCandidateId ?? null);

    if (savedPageState.summary) {
      updateStatus('Restored previous scan results for this page.', savedPageState.summary, savedPageState.results);
    }
  }, [refreshProviderCooldown, updateStatus]);

  useEffect(() => {
    void loadInitialData().catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load data.');
    });
  }, [loadInitialData]);

  useEffect(() => {
    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;

      if (changes.pageStates) {
        void refreshPageState();
      }

      if (changes.settings?.newValue) {
        const nextSettings = changes.settings.newValue as ExtensionSettings;
        setSettings(nextSettings);
        void refreshProviderCooldown(nextSettings.provider);
      }

      if (changes.providerCooldowns && settings?.provider) {
        void refreshProviderCooldown(settings.provider);
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);

    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, [refreshPageState, refreshProviderCooldown, settings?.provider]);

  const scanPage = useCallback(
    async (prioritizeFocused = false) => {
      if (!settings) return;

      setLoading(true);
      setError(null);
      setFocusTargetCandidateId(null);
      setAssistantEmptyStateVariant('default');
      updateStatus(
        prioritizeFocused
          ? 'Scanning the page and bringing the current image to the top...'
          : `Scanning ${
              settings.scope === 'main-content'
                ? 'main content'
                : settings.scope === 'strict-content'
                  ? 'strict content'
                  : 'all page images'
            }...`
      );

      try {
        const response = await sendMessageToActiveTab<ScanPageResponse>({
          type: 'SCAN_PAGE',
          payload: {
            scope: settings.scope,
            prioritizeFocused
          }
        });

        const nextSummary = response.payload;
        const nextResults: CaptionProcessingResult[] = [];

        setSummary(nextSummary);
        setResults(nextResults);
        setFocusTargetCandidateId(prioritizeFocused ? nextSummary.focusedCandidateId ?? null : null);
        setScanSequence((value) => value + 1);
        setInteractionSequence((value) => value + 1);

        const scanMessage =
          prioritizeFocused && nextSummary.focusedCandidateId
            ? `Scan complete. The current image has been moved to the top. Found ${nextSummary.issues.length} caption issues.`
            : `Scan complete. Found ${nextSummary.totalImages} images and ${nextSummary.issues.length} caption issues.`;

        updateStatus(scanMessage, nextSummary, nextResults);
        await persistPageState(nextSummary, nextResults);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Scan failed.');
        updateStatus('Scan failed.');
      } finally {
        setLoading(false);
      }
    },
    [persistPageState, settings, updateStatus]
  );

  const refreshRecentScans = useCallback(async () => {
    const scansResponse = await sendRuntimeMessage<GetRecentScansResponse>({ type: 'GET_RECENT_SCANS' });
    setRecentScans(scansResponse.payload);
  }, []);

  const generateCaptions = useCallback(async () => {
    if (!summary || !settings) return;

    if (activeProviderCooldown) {
      setError(activeProviderCooldown.reason);
      updateStatus(`${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} is temporarily paused due to quota.`);
      return;
    }

    if (!settings.apiKey.trim()) {
      setError(
        `Please add your ${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in Settings before generating captions.`
      );
      updateStatus('API key required.');
      return;
    }

    setLoading(true);
    setError(null);
    setFocusTargetCandidateId(null);
    setAssistantEmptyStateVariant('default');
    updateStatus(`Generating captions with ${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'}...`);

    try {
      const response = await sendRuntimeMessage<GenerateCaptionsResponse>({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary,
          mode: settings.mode
        }
      });

      let nextResults = response.payload;
      setResults(nextResults);

      let nextStatus = `Generated results for ${summary.issues.length} flagged images.`;

      if (settings.autoInject) {
        const generatedCaptions = getGeneratedCaptions(nextResults);

        if (generatedCaptions.length > 0) {
          const applyResponse = await sendMessageToActiveTab<ApplyCaptionsResponse>({
            type: 'APPLY_CAPTIONS',
            payload: generatedCaptions
          });

          nextResults = markAppliedResults(nextResults, applyResponse.payload.appliedIds);
          setResults(nextResults);

          nextStatus = `Processed ${summary.issues.length} flagged images and applied ${applyResponse.payload.appliedCount}.`;
        }
      }

      updateStatus(nextStatus, summary, nextResults);
      setInteractionSequence((value) => value + 1);
      await persistPageState(summary, nextResults);
      await refreshRecentScans();
      await refreshProviderCooldown(settings.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Caption generation failed.');
      updateStatus('Caption generation failed.');
    } finally {
      setLoading(false);
    }
  }, [activeProviderCooldown, persistPageState, refreshProviderCooldown, refreshRecentScans, settings, summary, updateStatus]);

  const describeFocusedImage = useCallback(async () => {
    if (!settings) return;

    if (activeProviderCooldown) {
      setError(activeProviderCooldown.reason);
      updateStatus(`${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} is temporarily paused due to quota.`);
      return;
    }

    if (!settings.apiKey.trim()) {
      setError(
        `Please add your ${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in Settings before generating descriptions.`
      );
      updateStatus('API key required.');
      return;
    }

    setLoading(true);
    setError(null);
    setFocusTargetCandidateId(null);
    setAssistantEmptyStateVariant('default');
    updateStatus('Looking for the image you are currently on...');

    try {
      const scanResponse = await sendMessageToActiveTab<ScanPageResponse>({
        type: 'SCAN_PAGE',
        payload: {
          scope: settings.scope,
          focusedOnly: true
        }
      });

      const focusedSummary = scanResponse.payload;
      const focusedCandidate = focusedSummary.candidates[0];

      if (!focusedCandidate) {
        setSummary(focusedSummary);
        setResults([]);
        setFocusTargetCandidateId(null);
        setAssistantEmptyStateVariant('no-current-image');
        updateStatus(
          'No current image was found. Move focus onto an image or hover over one, then try again.',
          focusedSummary,
          []
        );
        return;
      }

      const generateResponse = await sendRuntimeMessage<GenerateSingleCaptionResponse>({
        type: 'GENERATE_SINGLE_CAPTION',
        payload: {
          candidate: focusedCandidate,
          mode: settings.mode
        }
      });

      let nextResults: CaptionProcessingResult[] = [generateResponse.payload];
      setSummary(focusedSummary);
      setResults(nextResults);
      setFocusTargetCandidateId(focusedCandidate.id);
      setAssistantEmptyStateVariant('default');

      let nextStatus = 'Generated a description for the current image.';

      if (settings.autoInject && generateResponse.payload.caption) {
        const applyResponse = await sendMessageToActiveTab<ApplyCaptionsResponse>({
          type: 'APPLY_CAPTIONS',
          payload: [generateResponse.payload.caption]
        });

        nextResults = markAppliedResults(nextResults, applyResponse.payload.appliedIds);
        setResults(nextResults);
        nextStatus =
          applyResponse.payload.appliedCount > 0
            ? 'Generated and applied a description for the current image.'
            : 'Generated a description for the current image, but it could not be applied automatically.';
      }

      setScanSequence((value) => value + 1);
      setInteractionSequence((value) => value + 1);
      updateStatus(nextStatus, focusedSummary, nextResults);
      await persistPageState(focusedSummary, nextResults);
      await refreshRecentScans();
      await refreshProviderCooldown(settings.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not describe the current image.');
      updateStatus('Could not describe the current image.');
    } finally {
      setLoading(false);
    }
  }, [activeProviderCooldown, persistPageState, refreshProviderCooldown, refreshRecentScans, settings, updateStatus]);

  const retryFailedResults = useCallback(async () => {
    if (!summary || !settings) return;

    if (activeProviderCooldown) {
      setError(activeProviderCooldown.reason);
      updateStatus(`${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} is temporarily paused due to quota.`);
      return;
    }

    const retrySummary = buildRetrySummary(summary, results);
    if (!retrySummary) {
      updateStatus('No failed results to retry.');
      return;
    }

    setLoading(true);
    setError(null);
    setFocusTargetCandidateId(null);
    setAssistantEmptyStateVariant('default');
    updateStatus('Retrying failed images...');

    try {
      const response = await sendRuntimeMessage<GenerateCaptionsResponse>({
        type: 'GENERATE_CAPTIONS',
        payload: {
          summary: retrySummary,
          mode: settings.mode
        }
      });

      let mergedResults = mergeProcessingResults(results, response.payload);

      if (settings.autoInject) {
        const generatedCaptions = getGeneratedCaptions(response.payload);

        if (generatedCaptions.length > 0) {
          const applyResponse = await sendMessageToActiveTab<ApplyCaptionsResponse>({
            type: 'APPLY_CAPTIONS',
            payload: generatedCaptions
          });

          const retriedResults = markAppliedResults(response.payload, applyResponse.payload.appliedIds);
          mergedResults = mergeProcessingResults(results, retriedResults);
        }
      }

      setResults(mergedResults);
      updateStatus('Retried failed images.', summary, mergedResults);
      setInteractionSequence((value) => value + 1);
      await persistPageState(summary, mergedResults);
      await refreshProviderCooldown(settings.provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed.');
      updateStatus('Retry failed.');
    } finally {
      setLoading(false);
    }
  }, [activeProviderCooldown, persistPageState, refreshProviderCooldown, results, settings, summary, updateStatus]);

  const updateSettings = useCallback(
    async (next: ExtensionSettings) => {
      const previous = settings;

      const response = await sendRuntimeMessage<SaveSettingsResponse>({
        type: 'SAVE_SETTINGS',
        payload: next
      });

      setSettings(response.payload);
      await refreshProviderCooldown(response.payload.provider);
      updateStatus('Settings saved.');

      const shouldRunAutomationNow =
        response.payload.autoScan &&
        activeHostname &&
        response.payload.siteModes[activeHostname] !== 'paused' &&
        (!previous?.autoScan ||
          (!previous?.autoGenerate && response.payload.autoGenerate) ||
          (!previous?.autoInject && response.payload.autoInject) ||
          previous?.provider !== response.payload.provider ||
          previous?.scope !== response.payload.scope);

      if (shouldRunAutomationNow) {
        updateStatus('Auto mode updated. Processing the current page...');
        try {
          await sendMessageToActiveTab<ContentResponse>({
            type: 'RUN_AUTOMATION'
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not start automatic processing.');
        }
      }
    },
    [activeHostname, refreshProviderCooldown, settings, updateStatus]
  );

  const setSiteAutomationEnabled = useCallback(
    async (enabled: boolean) => {
      if (!settings || !activeHostname) return;

      const next: ExtensionSettings = {
        ...settings,
        siteModes: {
          ...settings.siteModes,
          [activeHostname]: enabled ? 'inherit' : 'paused'
        }
      };

      const response = await sendRuntimeMessage<SaveSettingsResponse>({
        type: 'SAVE_SETTINGS',
        payload: next
      });

      setSettings(response.payload);

      if (!enabled) {
        updateStatus(`Auto mode paused on ${activeHostname}.`);
        return;
      }

      updateStatus(`Auto mode enabled on ${activeHostname}. Processing this page...`);

      try {
        await sendMessageToActiveTab<ContentResponse>({
          type: 'RUN_AUTOMATION'
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not restart automatic processing.');
      }
    },
    [activeHostname, settings, updateStatus]
  );

  const copyTextValue = useCallback(
    async (value: string, successMessage: string) => {
      try {
        await copyTextToClipboard(value);
        updateStatus(successMessage);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not copy to the clipboard.');
        updateStatus('Copy failed.');
      }
    },
    [updateStatus]
  );

  const copyCaption = useCallback(
    async (value: string) => {
      try {
        await copyTextToClipboard(value);
        updateStatus('Caption copied to clipboard.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not copy the caption.');
        updateStatus('Copy failed.');
      }
    },
    [updateStatus]
  );

  const openDeveloperWorkspace = useCallback(async () => {
    try {
      const tab = await getActiveTabDetails();

      if (!tab.id || !tab.url) {
        setError('Open a regular website page first, then launch the developer workspace.');
        updateStatus('Developer workspace could not be opened.');
        return;
      }

      const pageKey = createPageStateKey(tab.url);
      const workspaceUrl =
        chrome.runtime.getURL('src/developer/index.html') +
        `?pageKey=${encodeURIComponent(pageKey)}&tabId=${tab.id}&url=${encodeURIComponent(tab.url)}`;

      await chrome.tabs.create({ url: workspaceUrl });
      updateStatus('Opened developer workspace in a new tab.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open developer workspace.');
      updateStatus('Developer workspace could not be opened.');
    }
  }, [updateStatus]);

  const copyMarkdownReport = useCallback(async (value: string) => {
    await copyTextValue(value, 'Markdown report copied to clipboard.');
  }, [copyTextValue]);

  const copyJsonReport = useCallback(async (value: string) => {
    await copyTextValue(value, 'JSON audit copied to clipboard.');
  }, [copyTextValue]);

  const copyIssueTemplate = useCallback(async (value: string) => {
    await copyTextValue(value, 'Issue template copied to clipboard.');
  }, [copyTextValue]);

  const applySingleCaption = useCallback(
    async (caption: CaptionResult) => {
      setError(null);

      try {
        const response = await sendMessageToActiveTab<ApplyCaptionsResponse>({
          type: 'APPLY_CAPTIONS',
          payload: [caption]
        });

        if (response.payload.appliedCount > 0) {
          const nextResults = markAppliedResults(results, response.payload.appliedIds);
          setResults(nextResults);
          updateStatus('Caption applied to the page image.', summary, nextResults);
          setInteractionSequence((value) => value + 1);
          await persistPageState(summary, nextResults);
          return;
        }

        updateStatus('Could not apply the caption. The page image may have changed after the scan.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not apply the caption.');
        updateStatus('Apply failed.');
      }
    },
    [persistPageState, results, summary, updateStatus]
  );

  return {
    settings,
    activeHostname,
    siteAutomationPaused,
    activeProviderCooldown,
    summary,
    results,
    recentScans,
    loading,
    statusMessage,
    a11yAnnouncement,
    error,
    issueCount,
    scanSequence,
    interactionSequence,
    focusTargetCandidateId,
    assistantEmptyStateVariant,
    scanPage,
    generateCaptions,
    describeFocusedImage,
    retryFailedResults,
    updateSettings,
    setSiteAutomationEnabled,
    copyCaption,
    copyMarkdownReport,
    copyJsonReport,
    copyIssueTemplate,
    applySingleCaption,
    openDeveloperWorkspace
  };
}