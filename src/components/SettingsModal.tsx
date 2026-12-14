import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Save,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { testAiConnection } from '../services/brewAiClient';
import { DEFAULT_APP_SETTINGS } from '../storage/db';
import { AppSettings, AuthMode } from '../types/coffee';

interface SettingsModalProps {
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onSaveSettings,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>(() => ({ ...settings }));
  const [showKey, setShowKey] = useState<boolean>(false);
  const [testing, setTesting] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testAiConnection(draft);
    setTestResult({ ok: res.ok, message: res.message });
    setTesting(false);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings({
      ...draft,
      apiKey: draft.apiKey.trim(),
      lookupModel: draft.lookupModel.trim() || DEFAULT_APP_SETTINGS.lookupModel,
      tuningModel: draft.tuningModel.trim() || DEFAULT_APP_SETTINGS.tuningModel,
      hostedEndpoint: draft.hostedEndpoint?.trim() || '',
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="AI & App Settings">
      <form className="modal-card" onSubmit={handleSave}>
        <div className="modal-header-row">
          <div>
            <h3>
              <KeyRound size={17} /> AI Connection &amp; Model Settings
            </h3>
            <p className="micro-hint">
              Keys stay in your browser&apos;s localStorage. Ready for future hosted proxy without changing brew screens.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="form-group">
          <label>AI Auth Mode</label>
          <div className="segmented-tabs">
            {(['byok', 'hosted'] as AuthMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={draft.authMode === mode ? 'active' : ''}
                onClick={() => setDraft({ ...draft, authMode: mode })}
              >
                {mode === 'byok' ? 'BYOK (Local API Key)' : 'Hosted Proxy (Future)'}
              </button>
            ))}
          </div>
        </div>

        {draft.authMode === 'byok' ? (
          <div className="form-group">
            <label>Google AI Studio API Key</label>
            <div className="key-input-with-toggle">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                placeholder="AIza..."
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
            <span className="micro-hint">
              Leave blank to use the built-in offline deterministic barista engine for all features.
            </span>
          </div>
        ) : (
          <div className="form-group">
            <label>Hosted Proxy Endpoint URL</label>
            <input
              type="url"
              value={draft.hostedEndpoint ?? ''}
              placeholder="https://your-api.example.com/v1/gemini"
              onChange={(e) =>
                setDraft({ ...draft, hostedEndpoint: e.target.value })
              }
            />
            <span className="micro-hint">
              Receives the standard Gemini generateContent payload with model selection.
            </span>
          </div>
        )}

        <div className="editor-grid-2">
          <div className="form-group">
            <label>New-Bag Search Lookup Model</label>
            <input
              type="text"
              value={draft.lookupModel}
              placeholder={DEFAULT_APP_SETTINGS.lookupModel}
              onChange={(e) => setDraft({ ...draft, lookupModel: e.target.value })}
            />
            <span className="micro-hint">Uses google_search grounding once per bag</span>
          </div>

          <div className="form-group">
            <label>Stateless Brew Tuning Model</label>
            <input
              type="text"
              value={draft.tuningModel}
              placeholder={DEFAULT_APP_SETTINGS.tuningModel}
              onChange={(e) => setDraft({ ...draft, tuningModel: e.target.value })}
            />
            <span className="micro-hint">JSON schema structured output (no search)</span>
          </div>
        </div>

        <div className="settings-test-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={testing}
            onClick={() => void handleTest()}
          >
            <Sparkles size={14} /> {testing ? 'Testing...' : 'Test Connection'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() =>
              setDraft({
                ...draft,
                lookupModel: DEFAULT_APP_SETTINGS.lookupModel,
                tuningModel: DEFAULT_APP_SETTINGS.tuningModel,
              })
            }
          >
            Reset Default Models
          </button>
        </div>

        {testResult && (
          <div
            className={`test-result-box ${testResult.ok ? 'ok' : 'err'}`}
            role="status"
          >
            {testResult.ok ? <CheckCircle2 size={15} /> : <ShieldAlert size={15} />}
            <span>{testResult.message}</span>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            <Save size={15} /> Save Settings
          </button>
        </div>
      </form>
    </div>
  );
};
