import type { CaptionMode, ExtensionSettings } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { CaptionList } from './components/CaptionList';
import { DeveloperModePanel } from './components/DeveloperModePanel';
import { SettingsPanel } from './components/SettingsPanel';
import { useExtensionData } from './hooks/useExtensionData';

function getAutoModeBannerText(settings: {
  autoScan: boolean;
  autoGenerate: boolean;
  autoInject: boolean;
}) {
  if (settings.autoScan && settings.autoGenerate && settings.autoInject) {
    return 'Hands-free mode is on. AllyVision will scan, generate, and apply captions automatically on page load.';
  }

  if (settings.autoScan && settings.autoGenerate) {
    return 'Auto scan and caption generation are on. Review results in the popup before applying them manually.';
  }

  if (settings.autoScan) {
    return 'Auto scan is on. This page will be scanned automatically when it loads.';
  }

  if (settings.autoInject) {
    return 'Auto apply is on. Generated captions will be applied to the page automatically.';
  }

  return null;
}

function getModeLabel(mode: CaptionMode): string {
  switch (mode) {
    case 'alt':
      return 'Concise';
    case 'detailed':
      return 'Detailed';
    case 'ocr':
      return 'Text-aware';
    default:
      return mode;
  }
}

function getModeDescription(mode: CaptionMode): string {
  switch (mode) {
    case 'alt':
      return 'Shorter, screen-reader-friendly descriptions.';
    case 'detailed':
      return 'Longer descriptions with more scene detail.';
    case 'ocr':
      return 'Pays extra attention to visible text inside images.';
    default:
      return '';
  }
}

type WorkspaceMode = 'assistant' | 'developer';

export default function App() {
  const {
    settings,
    activeHostname,
    siteAutomationPaused,
    activeProviderCooldown,
    summary,
    results,
    loading,
    statusMessage,
    a11yAnnouncement,
    error,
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
    applySingleCaption,
    openDeveloperWorkspace
  } = useExtensionData();

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('assistant');
  const generateButtonRef = useRef<HTMLButtonElement | null>(null);

  const hasScanned = Boolean(summary);
  const autoBannerText = settings ? getAutoModeBannerText(settings) : null;

  useEffect(() => {
    if (scanSequence > 0 && !focusTargetCandidateId) {
      generateButtonRef.current?.focus();
    }
  }, [scanSequence, focusTargetCandidateId]);

  const scanButtonClassName = hasScanned ? 'secondary-button action-button' : 'primary-button action-button';
  const generateButtonClassName = hasScanned ? 'primary-button action-button' : 'secondary-button action-button';

  const handleModeChange = (mode: CaptionMode) => {
    if (!settings || settings.mode === mode) return;
    void updateSettings({
      ...settings,
      mode
    } satisfies ExtensionSettings);
  };

  return (
    <main className="app-shell">
      <a className="skip-link" href="#results-section">
        Skip to results
      </a>

      <section className="hero-card">
        <p className="eyebrow">ALLYVISION</p>
        <h1>{workspaceMode === 'assistant' ? 'AI accessibility assistant' : 'Developer accessibility audit'}</h1>
        <p className="hero-copy">
          {workspaceMode === 'assistant'
            ? 'Scan the page, understand missing image context, or jump straight to the image you are currently on for a faster description.'
            : 'Use a compact audit view here, then open the full developer workspace in a new tab.'}
        </p>

        <div className="workspace-toggle" role="tablist" aria-label="AllyVision workspaces">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'assistant'}
            className={workspaceMode === 'assistant' ? 'workspace-tab workspace-tab-active' : 'workspace-tab'}
            onClick={() => setWorkspaceMode('assistant')}
          >
            User mode
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'developer'}
            className={workspaceMode === 'developer' ? 'workspace-tab workspace-tab-active' : 'workspace-tab'}
            onClick={() => setWorkspaceMode('developer')}
          >
            Developer mode
          </button>
        </div>

        {workspaceMode === 'assistant' && settings ? (
          <div className="mode-quick-picker" role="radiogroup" aria-label="Description style">
            {(['alt', 'detailed', 'ocr'] as const).map((mode) => {
              const active = settings.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={active ? 'mode-chip mode-chip-active' : 'mode-chip'}
                  onClick={() => handleModeChange(mode)}
                >
                  <span className="mode-chip-label">{getModeLabel(mode)}</span>
                  <span className="mode-chip-copy">{getModeDescription(mode)}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {workspaceMode === 'assistant' ? (
          <p className="muted-small assistant-guidance-text" id="allyvision-guidance-text">
            Use Describe current image when your keyboard focus or pointer is already on an image. Describe problem images scans the page for missing or weak descriptions.
          </p>
        ) : null}

        <div className="button-row hero-actions hero-actions-grid">
          <button
            className={scanButtonClassName}
            onClick={() => void scanPage()}
            disabled={loading}
            aria-describedby="allyvision-status-text allyvision-guidance-text"
          >
            {loading ? 'Working...' : 'Scan this page'}
          </button>

          {workspaceMode === 'assistant' ? (
            <button
              className="secondary-button action-button"
              onClick={() => void describeFocusedImage()}
              disabled={loading || Boolean(activeProviderCooldown)}
              aria-describedby="allyvision-status-text allyvision-guidance-text"
            >
              {loading ? 'Working...' : 'Describe current image'}
            </button>
          ) : null}

          <button
            ref={generateButtonRef}
            className={generateButtonClassName}
            onClick={() => void generateCaptions()}
            disabled={loading || !summary || summary.issues.length === 0 || Boolean(activeProviderCooldown)}
            aria-describedby="allyvision-status-text allyvision-guidance-text"
          >
            {loading ? 'Working...' : workspaceMode === 'developer' ? 'Generate fixes' : 'Describe problem images'}
          </button>
        </div>

        {assistantEmptyStateVariant === 'no-current-image' && workspaceMode === 'assistant' ? (
          <div className="assistant-empty-guidance" role="note" aria-label="Current image guidance">
            <p className="assistant-empty-guidance-title">No current image selected</p>
            <p className="assistant-empty-guidance-copy">
              Move keyboard focus onto an image, hover over one, or click an image on the page, then try again.
            </p>
          </div>
        ) : null}

        {activeProviderCooldown ? (
          <div className="auto-mode-banner auto-mode-banner-warning" role="note" aria-label="Provider cooldown active">
            <span className="auto-mode-dot auto-mode-dot-warning" aria-hidden="true" />
            <p>{activeProviderCooldown.reason}</p>
          </div>
        ) : autoBannerText ? (
          <div className="auto-mode-banner" role="note" aria-label="Automatic mode status">
            <span className="auto-mode-dot" aria-hidden="true" />
            <p>{autoBannerText}</p>
          </div>
        ) : null}
      </section>

      {error ? (
        <section className="error-banner" role="alert">
          {error}
        </section>
      ) : null}

      <section id="allyvision-status-text" className="status-region" role="note" aria-label="Current popup status">
        {statusMessage}
      </section>

      <section className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {a11yAnnouncement}
      </section>

      {workspaceMode === 'assistant' ? (
        <CaptionList
          summary={summary}
          results={results}
          autoInjectEnabled={Boolean(settings?.autoInject)}
          focusSignal={interactionSequence}
          focusTargetCandidateId={focusTargetCandidateId}
          emptyStateVariant={assistantEmptyStateVariant}
          onCopyCaption={copyCaption}
          onApplyCaption={applySingleCaption}
          onRetryFailed={retryFailedResults}
        />
      ) : (
        <DeveloperModePanel
          summary={summary}
          results={results}
          activeHostname={activeHostname}
          onOpenWorkspace={openDeveloperWorkspace}
        />
      )}

      {settings ? (
        <SettingsPanel
          settings={settings}
          activeHostname={activeHostname}
          siteAutomationPaused={siteAutomationPaused}
          onChange={updateSettings}
          onSetSiteAutomationEnabled={setSiteAutomationEnabled}
        />
      ) : null}
    </main>
  );
}