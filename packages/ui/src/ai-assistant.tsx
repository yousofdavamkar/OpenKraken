import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import {
  aiActionLabels,
  defaultAiBaseUrls,
  defaultAiModels,
  type AiOutput,
  type AiPreview,
  type AiPreviewTarget,
  type AiProvider,
  type AiState,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import { useRepository } from './store.js';

interface AiAssistantStore {
  state?: AiState;
  loaded: boolean;
}

export const useAiAssistant = create<AiAssistantStore>(() => ({
  loaded: false,
}));

export function isAiReady(state?: AiState): boolean {
  return !!state?.enabled && state.hasKey && state.keychainAvailable;
}

export async function refreshAiState(): Promise<AiState | undefined> {
  try {
    const result = await window.openkraken.request({
      id: crypto.randomUUID(),
      method: 'aiRead',
    });
    if (result.kind === 'aiState') {
      useAiAssistant.setState({ state: result.state, loaded: true });
      return result.state;
    }
  } catch {
    /* AI assistant stays disabled when settings cannot be read. */
  }
  useAiAssistant.setState({ loaded: true });
  return undefined;
}

export function initializeAiAssistant() {
  if (!useAiAssistant.getState().loaded) {
    void refreshAiState();
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function AiActionDialog({
  target,
  onClose,
  applyLabel,
  onApply,
}: {
  target: AiPreviewTarget;
  onClose: () => void;
  applyLabel?: string;
  onApply?: (output: AiOutput) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeRequestId = useRef<string | null>(null);
  const consentTokenRef = useRef<string | null>(null);
  const [phase, setPhase] = useState<'previewing' | 'consent' | 'sending' | 'done' | 'error'>(
    'previewing',
  );
  const [preview, setPreview] = useState<AiPreview>();
  const [output, setOutput] = useState<AiOutput>();
  const [error, setError] = useState('');
  const [copiedNotice, setCopiedNotice] = useState('');

  const targetKey = JSON.stringify(target);
  const targetRef = useRef(target);
  targetRef.current = target;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useDialogFocusRestore(dialog);

  useEffect(() => {
    let alive = true;
    const requestId = crypto.randomUUID();
    activeRequestId.current = requestId;
    setPhase('previewing');
    setError('');
    setPreview(undefined);
    setOutput(undefined);

    void window.openkraken
      .request({
        id: requestId,
        method: 'aiPreview',
        target: targetRef.current,
      })
      .then((result) => {
        if (!alive) return;
        activeRequestId.current = null;
        if (result.kind === 'aiPreview') {
          consentTokenRef.current = result.preview.consentToken;
          setPreview(result.preview);
          setPhase('consent');
        } else if (result.kind === 'error') {
          setError(result.message);
          setPhase('error');
        } else if (result.kind === 'cancelled') {
          onCloseRef.current();
        }
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        activeRequestId.current = null;
        setError(reason instanceof Error ? reason.message : String(reason));
        setPhase('error');
      });

    return () => {
      alive = false;
      if (activeRequestId.current) {
        void window.openkraken.cancel(activeRequestId.current);
        activeRequestId.current = null;
      }
      if (consentTokenRef.current) {
        const token = consentTokenRef.current;
        consentTokenRef.current = null;
        void window.openkraken
          .request({ id: crypto.randomUUID(), method: 'aiDiscardPreview', consentToken: token })
          .catch(() => {});
      }
    };
  }, [targetKey]);

  const cancelAndClose = () => {
    if (activeRequestId.current) {
      void window.openkraken.cancel(activeRequestId.current);
      activeRequestId.current = null;
    }
    if (consentTokenRef.current) {
      const token = consentTokenRef.current;
      consentTokenRef.current = null;
      void window.openkraken
        .request({ id: crypto.randomUUID(), method: 'aiDiscardPreview', consentToken: token })
        .catch(() => {});
    }
    onClose();
  };

  const sendToAi = async () => {
    if (!preview || phase !== 'consent') return;
    const token = preview.consentToken;
    consentTokenRef.current = null;
    const requestId = crypto.randomUUID();
    activeRequestId.current = requestId;
    setPhase('sending');
    setError('');
    try {
      const result = await window.openkraken.request({
        id: requestId,
        method: 'aiExecute',
        consentToken: token,
      });
      activeRequestId.current = null;
      if (result.kind === 'aiOutput') {
        setOutput(result.output);
        setPhase('done');
      } else if (result.kind === 'cancelled') {
        onClose();
      } else if (result.kind === 'error') {
        setError(result.message);
        setPhase('error');
      } else {
        setError('Unexpected response from AI assistant.');
        setPhase('error');
      }
    } catch (reason) {
      activeRequestId.current = null;
      setError(reason instanceof Error ? reason.message : String(reason));
      setPhase('error');
    }
  };

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyText(text);
    setCopiedNotice(ok ? `Copied ${label}.` : 'Clipboard copy failed.');
  };

  const title = aiActionLabels[target.action];

  return (
    <dialog
      ref={dialog}
      className="reference-dialog ai-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        cancelAndClose();
      }}
    >
      <h2>{title}</h2>

      {phase === 'previewing' && <p role="status">Preparing bounded preview…</p>}

      {phase === 'consent' && preview && (
        <div className="ai-consent">
          <p className="ai-consent-notice">
            Nothing has been sent yet. Review the exact destination and redacted payload before
            sending directly to your configured HTTPS endpoint.
          </p>
          <dl className="ai-meta">
            <div>
              <dt>Provider</dt>
              <dd>{preview.provider === 'anthropic' ? 'Anthropic' : 'OpenAI-compatible'}</dd>
            </div>
            <div>
              <dt>Host</dt>
              <dd>
                <code>{preview.host}</code>
              </dd>
            </div>
            <div>
              <dt>Model</dt>
              <dd>
                <code>{preview.model}</code>
              </dd>
            </div>
            <div>
              <dt>Action</dt>
              <dd>{preview.contextSummary}</dd>
            </div>
            <div>
              <dt>Payload size</dt>
              <dd>{preview.payloadBytes.toLocaleString()} bytes</dd>
            </div>
          </dl>
          {preview.redactedCount > 0 && (
            <p role="status" className="ai-badge-note">
              Redacted {preview.redactedCount} potential{' '}
              {preview.redactedCount === 1 ? 'secret' : 'secrets'} from the preview.
            </p>
          )}
          {preview.truncated && (
            <p role="status" className="ai-badge-note">
              Context exceeded the maximum payload size and was truncated.
            </p>
          )}
          <label>
            Exact payload to send
            <textarea
              className="ai-payload-preview"
              aria-label="Exact payload to send"
              readOnly
              rows={12}
              value={preview.payloadText}
              spellCheck={false}
            />
          </label>
        </div>
      )}

      {phase === 'sending' && <p role="status">Waiting for response from {preview?.host}…</p>}

      {phase === 'done' && output && (
        <div className="ai-result">
          {output.action === 'commitMessage' && (
            <>
              <label>
                Generated commit message
                <textarea
                  className="ai-output-text"
                  aria-label="Generated commit message"
                  readOnly
                  rows={8}
                  value={output.message}
                  spellCheck={false}
                />
              </label>
              <div className="ai-result-actions">
                <button
                  type="button"
                  onClick={() => void handleCopy(output.message, 'commit message')}
                >
                  Copy message
                </button>
                {onApply && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      onApply(output);
                      onClose();
                    }}
                  >
                    {applyLabel ?? 'Insert into commit message'}
                  </button>
                )}
              </div>
            </>
          )}

          {output.action === 'explainCommit' && (
            <>
              <div className="ai-explanation" aria-label="Commit explanation">
                <pre className="ai-result-pre">{output.explanation}</pre>
              </div>
              <div className="ai-result-actions">
                <button
                  type="button"
                  onClick={() => void handleCopy(output.explanation, 'explanation')}
                >
                  Copy explanation
                </button>
              </div>
            </>
          )}

          {output.action === 'resolveConflict' && (
            <>
              {output.explanation && <p className="ai-conflict-note">{output.explanation}</p>}
              <label>
                Suggested merged output
                <textarea
                  className="ai-output-text"
                  aria-label="Suggested merged output"
                  readOnly
                  rows={12}
                  value={output.resolvedText}
                  spellCheck={false}
                />
              </label>
              <div className="ai-result-actions">
                <button
                  type="button"
                  onClick={() => void handleCopy(output.resolvedText, 'merged output')}
                >
                  Copy output
                </button>
                {onApply && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      onApply(output);
                      onClose();
                    }}
                  >
                    {applyLabel ?? 'Apply to output'}
                  </button>
                )}
              </div>
            </>
          )}

          {output.action === 'draftPullRequest' && (
            <>
              <label>
                Suggested title
                <input
                  type="text"
                  aria-label="Suggested PR/MR title"
                  readOnly
                  value={output.title}
                />
              </label>
              <label>
                Suggested description
                <textarea
                  className="ai-output-text"
                  aria-label="Suggested PR/MR description"
                  readOnly
                  rows={10}
                  value={output.description}
                  spellCheck={false}
                />
              </label>
              <div className="ai-result-actions">
                <button type="button" onClick={() => void handleCopy(output.title, 'title')}>
                  Copy title
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(output.description, 'description')}
                >
                  Copy description
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(`${output.title}\n\n${output.description}`, 'PR/MR draft')
                  }
                >
                  Copy all
                </button>
                {onApply && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      onApply(output);
                      onClose();
                    }}
                  >
                    {applyLabel ?? 'Insert into PR/MR'}
                  </button>
                )}
              </div>
            </>
          )}
          {copiedNotice && <p role="status">{copiedNotice}</p>}
        </div>
      )}

      {error && <p role="alert">{error}</p>}

      <div className="dialog-actions">
        <button type="button" onClick={cancelAndClose}>
          {phase === 'done' || phase === 'error' ? 'Close' : 'Cancel'}
        </button>
        {phase === 'consent' && preview && (
          <button type="button" className="primary" onClick={() => void sendToAi()}>
            Send to AI
          </button>
        )}
      </div>
    </dialog>
  );
}

function AiAssistantSettingsDialog({
  initial,
  onClose,
}: {
  initial: AiState;
  onClose: () => void;
}) {
  const { messages } = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const snapshot = useRepository((store) => store.snapshot);
  const [state, setState] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [provider, setProvider] = useState<AiProvider>(initial.provider);
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [model, setModel] = useState(initial.model);
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [baseRef, setBaseRef] = useState('');
  const [draftTarget, setDraftTarget] = useState<AiPreviewTarget>();

  useDialogFocusRestore(dialog);

  const handleProviderChange = (nextProvider: AiProvider) => {
    const prevDefaultUrl = defaultAiBaseUrls[provider];
    const prevDefaultModel = defaultAiModels[provider];
    setProvider(nextProvider);
    if (!baseUrl.trim() || baseUrl === prevDefaultUrl) {
      setBaseUrl(defaultAiBaseUrls[nextProvider]);
    }
    if (!model.trim() || model === prevDefaultModel) {
      setModel(defaultAiModels[nextProvider]);
    }
    setStatusMessage('');
    setError('');
  };

  const save = async (clearKey = false) => {
    if (saving) return;
    setSaving(true);
    setError('');
    setStatusMessage('');
    const enteredKey = apiKey.trim();
    try {
      const nextEnabled = clearKey ? false : enabled;
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'aiSaveConfig',
        config: {
          revision: state.revision,
          enabled: nextEnabled,
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          ...(clearKey ? { clearKey: true } : enteredKey ? { apiKey: enteredKey } : {}),
        },
      });
      if (result.kind !== 'aiState') {
        throw new Error(
          result.kind === 'error' ? result.message : 'AI assistant settings could not be saved.',
        );
      }
      setState(result.state);
      setEnabled(result.state.enabled);
      setProvider(result.state.provider);
      setBaseUrl(result.state.baseUrl);
      setModel(result.state.model);
      setApiKey('');
      useAiAssistant.setState({ state: result.state, loaded: true });
      setStatusMessage(
        clearKey
          ? 'Saved API key removed and AI assistant disabled.'
          : 'AI assistant settings saved.',
      );
    } catch (reason) {
      setApiKey('');
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const ready = isAiReady(state);

  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog ai-settings-dialog"
      aria-label="AI assistant"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving && !draftTarget) onClose();
      }}
    >
      <h2>AI assistant</h2>
      <p className="muted">
        Optional bring-your-own-key assistant. Disabled by default with zero proxy. Requests go
        directly from the main process to your configured HTTPS endpoint only after you review and
        approve each payload.
      </p>

      {!state.keychainAvailable && (
        <p role="alert">Unlock or enable your operating-system keychain to store an AI API key.</p>
      )}

      <label className="preferences-checkbox">
        <input
          type="checkbox"
          checked={enabled}
          disabled={saving || (!state.keychainAvailable && !enabled)}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setStatusMessage('');
            setError('');
          }}
        />{' '}
        Enable AI assistant
      </label>

      <label>
        Provider
        <select
          aria-label="AI provider"
          value={provider}
          disabled={saving}
          onChange={(event) => handleProviderChange(event.target.value as AiProvider)}
        >
          <option value="openai-compatible">OpenAI-compatible (HTTPS)</option>
          <option value="anthropic">Anthropic (HTTPS)</option>
        </select>
      </label>

      <label>
        HTTPS endpoint URL
        <input
          type="url"
          aria-label="HTTPS endpoint URL"
          value={baseUrl}
          disabled={saving}
          placeholder={defaultAiBaseUrls[provider]}
          onChange={(event) => {
            setBaseUrl(event.target.value);
            setStatusMessage('');
            setError('');
          }}
        />
      </label>

      <label>
        Model
        <input
          type="text"
          aria-label="AI model"
          value={model}
          disabled={saving}
          placeholder={defaultAiModels[provider]}
          onChange={(event) => {
            setModel(event.target.value);
            setStatusMessage('');
            setError('');
          }}
        />
      </label>

      <label>
        API key
        <input
          type="password"
          aria-label="API key"
          autoComplete="off"
          value={apiKey}
          disabled={saving || !state.keychainAvailable}
          placeholder={
            state.hasKey ? 'Saved in OS keychain (enter a new key to replace)' : 'Enter API key'
          }
          onChange={(event) => {
            setApiKey(event.target.value);
            setStatusMessage('');
            setError('');
          }}
        />
      </label>

      <div className="ai-key-status">
        <span>
          {state.hasKey
            ? 'API key is stored securely in your operating-system keychain.'
            : 'No API key stored.'}
        </span>
        {state.hasKey && (
          <button
            type="button"
            className="danger"
            disabled={saving}
            onClick={() => void save(true)}
          >
            Forget API key
          </button>
        )}
      </div>

      {ready && snapshot && (
        <section className="ai-quick-actions" aria-label="AI repository actions">
          <h3>Draft PR/MR description</h3>
          <p className="muted">
            Inspect bounded branch commits and diff, preview the exact payload, and draft a PR/MR
            title and description.
          </p>
          <div className="ai-pr-row">
            <input
              type="text"
              aria-label="Base branch (optional)"
              placeholder="Base branch (auto-detect upstream/main)"
              value={baseRef}
              disabled={saving}
              onChange={(event) => setBaseRef(event.target.value)}
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const trimmed = baseRef.trim();
                setDraftTarget({
                  action: 'draftPullRequest',
                  repoId: snapshot.repository.id,
                  ...(trimmed ? { baseRef: trimmed } : {}),
                });
              }}
            >
              Draft PR/MR description
            </button>
          </div>
        </section>
      )}

      {state.warning && (
        <p role="alert">
          {state.warning === 'unsupported-version'
            ? 'Saved settings were written by a newer version of OpenKraken and are preserved read-only. Upgrade OpenKraken before saving changes.'
            : state.warning === 'corrupt'
              ? 'Saved settings are damaged. Apply will preserve a backup before repairing them.'
              : 'Saved settings cannot be read. Check the settings file and restart before saving.'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {statusMessage && <p role="status">{statusMessage}</p>}

      <div className="dialog-actions">
        <button type="button" disabled={saving} onClick={onClose}>
          {messages.closeButton}
        </button>
        <button
          type="button"
          className="primary"
          disabled={
            saving ||
            state.warning === 'unreadable' ||
            state.warning === 'unsupported-version' ||
            (!state.keychainAvailable && (enabled || apiKey.trim().length > 0))
          }
          onClick={() => void save(false)}
        >
          {messages.applyButton}
        </button>
      </div>

      {draftTarget && (
        <AiActionDialog target={draftTarget} onClose={() => setDraftTarget(undefined)} />
      )}
    </dialog>
  );
}

export function AiAssistantControl() {
  const { messages } = useMessages();
  const [dialogState, setDialogState] = useState<AiState>();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);

  const open = async () => {
    if (opening || document.querySelector('dialog[open]')) return;
    setOpening(true);
    setError('');
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'aiRead',
      });
      if (result.kind !== 'aiState') {
        throw new Error(
          result.kind === 'error' ? result.message : 'AI assistant settings could not be loaded.',
        );
      }
      useAiAssistant.setState({ state: result.state, loaded: true });
      if (!document.querySelector('dialog[open]')) setDialogState(result.state);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <CommandButton
        command="settings.ai"
        disabled={opening}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void open();
        }}
      >
        {messages.aiAssistantButton}
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {dialogState && (
        <AiAssistantSettingsDialog
          initial={dialogState}
          onClose={() => {
            setDialogState(undefined);
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}

export function AiExplainCommitButton({ repoId, oid }: { repoId: string; oid: string }) {
  const aiState = useAiAssistant((store) => store.state);
  const [open, setOpen] = useState(false);

  if (!isAiReady(aiState)) return null;

  return (
    <>
      <CommandButton
        command="ai.explainCommit"
        type="button"
        onClick={() => {
          if (!document.querySelector('dialog[open]')) setOpen(true);
        }}
      >
        Explain commit with AI
      </CommandButton>
      {open && (
        <AiActionDialog
          target={{ action: 'explainCommit', repoId, oid }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
