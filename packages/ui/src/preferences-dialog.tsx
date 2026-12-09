import { useEffect, useRef, useState } from 'react';
import {
  autoFetchIntervals,
  type AutoFetchInterval,
  type UserPreferencesState,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { refreshUserPreferences, saveUserPreferences } from './user-preferences.js';

function PreferencesDialog({
  initial,
  onClose,
}: {
  initial: UserPreferencesState;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(initial);
  const [reopenLastTab, setReopenLastTab] = useState(initial.reopenLastTabOnLaunch);
  const [autoFetchInterval, setAutoFetchInterval] = useState<AutoFetchInterval>(
    initial.autoFetchInterval,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const updated = await saveUserPreferences({
        reopenLastTabOnLaunch: reopenLastTab,
        autoFetchInterval,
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

  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog preferences-dialog"
      aria-label="Preferences"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <h2>Preferences</h2>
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
        Reopen last active tab on launch
      </label>
      <p className="muted">
        When off, OpenKraken starts on the Welcome screen while keeping your saved tabs in the tab
        strip.
      </p>
      <label>
        Default automatic fetch interval
        <select
          aria-label="Default automatic fetch interval"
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
              {minutes ? `Every ${minutes} minutes` : 'Off'}
            </option>
          ))}
        </select>
      </label>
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
      {saved && <p role="status">Preferences saved.</p>}
      <div className="dialog-actions">
        <button type="button" disabled={saving} onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          disabled={
            saving || state.warning === 'unreadable' || state.warning === 'unsupported-version'
          }
          onClick={() => void save()}
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}

export function PreferencesControl() {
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
        Preferences
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {state && (
        <PreferencesDialog
          initial={state}
          onClose={() => {
            setState(undefined);
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}
