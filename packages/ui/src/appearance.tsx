import { useRef, useState } from 'react';
import {
  parseUserTheme,
  themeColorNames,
  type AppearancePreferences,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import { acceptAppearance } from './theme.js';

function AppearanceDialog({
  initial,
  returnFocusTo,
  onClose,
}: {
  initial: AppearancePreferences;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}) {
  const { messages } = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(initial);
  const [mode, setMode] = useState(initial.mode);
  const [custom, setCustom] = useState(
    JSON.stringify(
      initial.custom ?? {
        version: 1,
        name: 'My theme',
        base: 'dark',
        colors: { accent: '#6bdfc2' },
      },
      null,
      2,
    ),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useDialogFocusRestore(dialog, { returnFocusTo });

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'appearanceSave',
        revision: state.revision,
        mode,
        custom: mode === 'custom' ? parseUserTheme(custom) : state.custom,
      });
      if (result.kind !== 'appearancePreferences')
        throw new Error(
          result.kind === 'error' ? result.message : 'Appearance could not be saved.',
        );
      acceptAppearance(result.state);
      setState(result.state);
      setSaved(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog"
      aria-label={messages.appearanceTitle}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <h2>{messages.appearanceTitle}</h2>
      <label>
        {messages.colorThemeLabel}
        <select
          value={mode}
          disabled={saving}
          onChange={(event) => {
            setMode(event.target.value as AppearancePreferences['mode']);
            setSaved(false);
          }}
        >
          <option value="dark">{messages.themeDark}</option>
          <option value="light">{messages.themeLight}</option>
          <option value="system">{messages.themeSystem}</option>
          <option value="custom">{messages.themeCustom}</option>
        </select>
      </label>
      {mode === 'system' && <p>{messages.themeSystemHelp}</p>}
      {mode === 'custom' && (
        <>
          <p>{messages.themeCustomHelp}</p>
          <label>
            {messages.customThemeJsonLabel}
            <textarea
              rows={12}
              spellCheck={false}
              disabled={saving}
              maxLength={32768}
              value={custom}
              onChange={(event) => {
                setCustom(event.target.value);
                setSaved(false);
              }}
            />
          </label>
          <details>
            <summary>{messages.availableColorTokens}</summary>
            <p className="theme-token-names">{themeColorNames.join(', ')}</p>
          </details>
        </>
      )}
      {state.warning && (
        <p role="alert">
          {state.warning === 'unsupported-version'
            ? 'Saved settings were written by a newer version of OpenKraken and are preserved read-only. Upgrade OpenKraken before saving changes.'
            : state.warning === 'corrupt'
              ? messages.settingsCorruptWarning
              : messages.settingsUnreadableWarning}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {saved && (
        <p role="status" aria-live="polite">
          {messages.appearanceSaved}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={saving} onClick={onClose}>
          {messages.closeButton}
        </button>
        <button
          type="button"
          disabled={
            saving || state.warning === 'unreadable' || state.warning === 'unsupported-version'
          }
          onClick={() => void save()}
        >
          {messages.applyButton}
        </button>
      </div>
    </dialog>
  );
}

export function Appearance() {
  const { messages } = useMessages();
  const [state, setState] = useState<AppearancePreferences>();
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
        method: 'appearancePreferences',
      });
      if (result.kind !== 'appearancePreferences')
        throw new Error('Appearance could not be loaded. Try again.');
      acceptAppearance(result.state);
      if (!document.querySelector('dialog[open]')) setState(result.state);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setOpening(false);
    }
  };
  return (
    <>
      <CommandButton
        command="app.appearance"
        disabled={opening}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void open();
        }}
      >
        {messages.appearanceButton}
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {state && (
        <AppearanceDialog
          initial={state}
          returnFocusTo={opener.current}
          onClose={() => {
            setState(undefined);
            queueMicrotask(() => {
              if (opener.current?.isConnected) opener.current.focus();
            });
          }}
        />
      )}
    </>
  );
}
