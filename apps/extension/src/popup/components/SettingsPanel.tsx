import type { ChangeEvent, ReactNode } from 'react';
import type { ExtensionSettings } from '@shared/types';

interface SettingsPanelProps {
  settings: ExtensionSettings;
  activeHostname: string | null;
  siteAutomationPaused: boolean;
  onChange: (next: ExtensionSettings) => void;
  onSetSiteAutomationEnabled: (enabled: boolean) => Promise<void>;
}

interface ToggleFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

interface FieldLabelProps {
  children: ReactNode;
  info?: string;
}

function ToggleField({ label, checked, onChange }: ToggleFieldProps) {
  return (
    <label className="toggle-field">
      <span>{label}</span>
      <span className="toggle-control">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="toggle-slider" aria-hidden="true" />
      </span>
    </label>
  );
}

function FieldLabel({ children, info }: FieldLabelProps) {
  return (
    <span className="field-label-row">
      <span>{children}</span>
      {info ? (
        <span className="info-hint" tabIndex={0} aria-label={info}>
          i
          <span className="info-tooltip" role="tooltip">
            {info}
          </span>
        </span>
      ) : null}
    </span>
  );
}

export function SettingsPanel({
  settings,
  activeHostname,
  siteAutomationPaused,
  onChange,
  onSetSiteAutomationEnabled
}: SettingsPanelProps) {
  const updateField = <K extends keyof ExtensionSettings>(key: K, value: ExtensionSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const providerLabel = settings.provider === 'openai' ? 'OpenAI' : 'Gemini';
  const apiPlaceholder =
    settings.provider === 'openai' ? 'Paste your OpenAI API key' : 'Paste your Gemini key';

  const siteAutomationEnabled = !siteAutomationPaused;

  return (
    <section className="card" aria-labelledby="settings-heading">
      <div className="section-header">
        <h2 id="settings-heading">Settings</h2>
      </div>

      {activeHostname ? (
        <div className="site-toggle-section">
          <ToggleField
            label={`Enable auto mode on ${activeHostname}`}
            checked={siteAutomationEnabled}
            onChange={(checked) => void onSetSiteAutomationEnabled(checked)}
          />
          <p className="muted-small site-toggle-helper">
            {siteAutomationEnabled
              ? 'Switch off to pause auto mode for this site.'
              : 'Switch on to enable auto mode for this site.'}
          </p>
        </div>
      ) : null}

      <label className="field">
        <FieldLabel children="Provider" />
        <select
          value={settings.provider}
          onChange={(event: ChangeEvent<HTMLSelectElement>) =>
            updateField('provider', event.target.value as ExtensionSettings['provider'])
          }
        >
          <option value="gemini">Gemini</option>
          <option value="openai">OpenAI</option>
        </select>
      </label>

      <label className="field">
        <FieldLabel children="API key" />
        <input
          type="password"
          value={settings.apiKey}
          onChange={(event) => updateField('apiKey', event.target.value)}
          placeholder={apiPlaceholder}
        />
      </label>

      <label className="field">
        <FieldLabel
          children="Caption mode"
          info="Alt text creates concise screen-reader-friendly captions. Detailed description is longer and more descriptive. OCR-aware gives extra attention to visible text inside the image."
        />
        <select
          value={settings.mode}
          onChange={(event: ChangeEvent<HTMLSelectElement>) =>
            updateField('mode', event.target.value as ExtensionSettings['mode'])
          }
        >
          <option value="alt">Alt text</option>
          <option value="detailed">Detailed description</option>
          <option value="ocr">OCR-aware</option>
        </select>
      </label>

      <label className="field">
        <FieldLabel
          children="Page scope"
          info="Main content focuses on the primary content area. Strict content is more selective and skips more supporting images. All images includes most eligible page images except clearly decorative or blocked items."
        />
        <select
          value={settings.scope}
          onChange={(event: ChangeEvent<HTMLSelectElement>) =>
            updateField('scope', event.target.value as ExtensionSettings['scope'])
          }
        >
          <option value="main-content">Main content only</option>
          <option value="strict-content">Strict content only</option>
          <option value="all-images">All page images</option>
        </select>
      </label>

      <div className="settings-info-banner" role="note" aria-label="Automation info">
        <span className="settings-info-icon" aria-hidden="true">
          i
        </span>
        <p>Turn on all three below for a hands-free accessibility flow.</p>
      </div>

      <ToggleField
        label="Auto-scan pages on load"
        checked={settings.autoScan}
        onChange={(checked) => updateField('autoScan', checked)}
      />

      <ToggleField
        label={`Auto-generate captions with ${providerLabel}`}
        checked={settings.autoGenerate}
        onChange={(checked) => updateField('autoGenerate', checked)}
      />

      <ToggleField
        label="Auto-apply generated captions"
        checked={settings.autoInject}
        onChange={(checked) => updateField('autoInject', checked)}
      />
    </section>
  );
}