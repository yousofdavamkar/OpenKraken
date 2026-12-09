import { useRef, useState } from 'react';
import {
  autoFetchIntervals,
  uiLanguages,
  type AutoFetchInterval,
  type UiLanguage,
  type UserPreferencesState,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { formatMessage, useMessages } from './messages.js';
import { refreshUserPreferences, saveUserPreferences } from './user-preferences.js';

function PreferencesDialog({
  initial,
  returnFocusTo,
  onClose,
}: {
  initial: UserPreferencesState;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}) {
  const { messages } = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(initial);
  const [reopenLastTab, setReopenLastTab] = useState(initial.reopenLastTabOnLaunch);
  const [autoFetchInterval, setAutoFetchInterval] = useState<AutoFetchInterval>(
    initial.autoFetchInterval,
  );
  const [language, setLanguage] = useState<UiLanguage>(initial.language);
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
      const updated = await saveUserPreferences({
        reopenLastTabOnLaunch: reopenLastTab,
        autoFetchInterval,
        language,
        revision: state.revision,
      });
      setState(updated);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const languageLabel = (code: UiLanguage) =>
    code === 'en'
      ? messages.languageEnglish
      : code === 'es'
        ? messages.languageSpanish
        : messages.languageSystem;

  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog preferences-dialog"
      aria-label={messages.preferencesTitle}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <h2>{messages.preferencesTitle}</h2>
      <label>
        {messages.languageLabel}
        <select
          aria-label={messages.languageLabel}
          value={language}
          disabled={saving}
          onChange={(event) => {
            setLanguage(event.target.value as UiLanguage);
            setSaved(false);
            setError('');
          }}
        >
          {uiLanguages.map((code) => (
            <option key={code} value={code}>
              {languageLabel(code)}
            </option>
          ))}
        </select>
      </label>
      <label className="preferences-checkbox">
        <input
          type="checkbox"
          checked={reopenLastTab}
          disabled={saving}
          onChange={(event) => {
            setReopenLastTab(event.target.checked);
            setSaved(false);
            setError('');
          }}
        />{' '}
        {messages.reopenLastTabLabel}
      </label>
      <p className="muted">{messages.reopenLastTabHelp}</p>
      <label>
        {messages.defaultAutoFetchLabel}
        <select
          aria-label={messages.defaultAutoFetchLabel}
          value={autoFetchInterval}
          disabled={saving}
          onChange={(event) => {
            setAutoFetchInterval(Number(event.target.value) as AutoFetchInterval);
            setSaved(false);
            setError('');
          }}
        >
          {autoFetchIntervals.map((minutes) => (
            <option key={minutes} value={minutes}>
              {minutes
                ? formatMessage(messages.autoFetchEveryMinutes, { minutes })
                : messages.autoFetchOff}
            </option>
          ))}
        </select>
      </label>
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
          {messages.preferencesSaved}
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

export function PreferencesControl() {
  const { messages } = useMessages();
  const [state, setState] = useState<UserPreferencesState>();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);

  const open = async () => {
    if (opening || document.querySelector('dialog[open]')) return;
    setOpening(true);
    setError('');
    try {
      const loaded = await refreshUserPreferences();
      if (!document.querySelector('dialog[open]')) setState(loaded);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <CommandButton
        command="app.preferences"
        disabled={opening}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void open();
        }}
      >
        {messages.preferencesButton}
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {state && (
        <PreferencesDialog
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
