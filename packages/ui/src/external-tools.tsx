import { useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import {
  externalDiffLabels,
  externalDiffPresetIds,
  externalEditorLabels,
  externalEditorPresetIds,
  type ExternalDiffPresetId,
  type ExternalDiffSelection,
  type ExternalEditorPresetId,
  type ExternalEditorSelection,
  type ExternalToolsState,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';

function editorSelectValue(selection: ExternalEditorSelection): string {
  if (selection.kind === 'auto') return 'auto';
  if (selection.kind === 'custom') return 'custom';
  return `preset:${selection.id}`;
}

function diffSelectValue(selection: ExternalDiffSelection): string {
  if (selection.kind === 'auto') return 'auto';
  if (selection.kind === 'custom') return 'custom';
  return `preset:${selection.id}`;
}

function ExternalToolsDialog({
  initial,
  onClose,
}: {
  initial: ExternalToolsState;
  onClose: () => void;
}) {
  const { messages } = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(initial);
  const [editorMode, setEditorMode] = useState(() => editorSelectValue(initial.editor));
  const [editorCustomPath, setEditorCustomPath] = useState(
    initial.editor.kind === 'custom' ? initial.editor.path : '',
  );
  const [diffMode, setDiffMode] = useState(() => diffSelectValue(initial.diff));
  const [diffCustomPath, setDiffCustomPath] = useState(
    initial.diff.kind === 'custom' ? initial.diff.path : '',
  );
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState<'editor' | 'diff' | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useDialogFocusRestore(dialog);

  const pickExecutable = async (tool: 'editor' | 'diff') => {
    if (saving || picking) return;
    setPicking(tool);
    setError('');
    setSaved(false);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'externalToolsPickExecutable',
        tool,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'externalToolPicked' && result.path) {
        if (tool === 'editor') {
          setEditorCustomPath(result.path);
          setEditorMode('custom');
        } else {
          setDiffCustomPath(result.path);
          setDiffMode('custom');
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPicking(null);
    }
  };

  const buildEditorSelection = (): ExternalEditorSelection => {
    if (editorMode === 'auto') return { kind: 'auto' };
    if (editorMode === 'custom') {
      if (!editorCustomPath) throw new Error('Choose a custom editor executable before applying.');
      return { kind: 'custom', path: editorCustomPath };
    }
    return { kind: 'preset', id: editorMode.slice('preset:'.length) as ExternalEditorPresetId };
  };

  const buildDiffSelection = (): ExternalDiffSelection => {
    if (diffMode === 'auto') return { kind: 'auto' };
    if (diffMode === 'custom') {
      if (!diffCustomPath) throw new Error('Choose a custom diff tool executable before applying.');
      return { kind: 'custom', path: diffCustomPath };
    }
    return { kind: 'preset', id: diffMode.slice('preset:'.length) as ExternalDiffPresetId };
  };

  const save = async () => {
    if (saving || picking) return;
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const editor = buildEditorSelection();
      const diff = buildDiffSelection();
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'externalToolsSave',
        revision: state.revision,
        editor,
        diff,
      });
      if (result.kind !== 'externalTools')
        throw new Error(
          result.kind === 'error' ? result.message : 'External tools settings could not be saved.',
        );
      setState(result.state);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const detectedEditorCount = state.detectedEditors.filter((item) => item.available).length;
  const detectedDiffCount = state.detectedDiffTools.filter((item) => item.available).length;

  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog external-tools-dialog"
      aria-label="External tools"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving && !picking) onClose();
      }}
    >
      <h2>External tools</h2>
      <p>
        Configure the editor and diff tool launched directly without a shell. Custom executables are
        chosen through the native file picker.
      </p>

      <label>
        External editor
        <select
          aria-label="External editor"
          value={editorMode}
          disabled={saving || !!picking}
          onChange={(event) => {
            setEditorMode(event.target.value);
            setSaved(false);
            setError('');
          }}
        >
          <option value="auto">
            Auto-detect ({detectedEditorCount > 0 ? `${detectedEditorCount} found` : 'none on PATH'}
            )
          </option>
          {externalEditorPresetIds.map((id) => {
            const detected = state.detectedEditors.find((item) => item.id === id);
            return (
              <option key={id} value={`preset:${id}`}>
                {externalEditorLabels[id]}
                {detected?.available ? ' (detected)' : ' (not found on PATH)'}
              </option>
            );
          })}
          <option value="custom">Custom executable…</option>
        </select>
      </label>

      {editorMode === 'custom' && (
        <div className="external-tool-custom">
          <input
            type="text"
            readOnly
            aria-label="Custom editor executable"
            value={editorCustomPath || 'No executable selected'}
          />
          <button
            type="button"
            disabled={saving || !!picking}
            onClick={() => void pickExecutable('editor')}
          >
            {picking === 'editor' ? 'Choosing…' : 'Choose editor executable'}
          </button>
        </div>
      )}

      <label>
        External diff tool
        <select
          aria-label="External diff tool"
          value={diffMode}
          disabled={saving || !!picking}
          onChange={(event) => {
            setDiffMode(event.target.value);
            setSaved(false);
            setError('');
          }}
        >
          <option value="auto">
            Auto-detect ({detectedDiffCount > 0 ? `${detectedDiffCount} found` : 'Git difftool'})
          </option>
          {externalDiffPresetIds.map((id) => {
            const detected = state.detectedDiffTools.find((item) => item.id === id);
            return (
              <option key={id} value={`preset:${id}`}>
                {externalDiffLabels[id]}
                {detected?.available ? ' (detected)' : ' (not found on PATH)'}
              </option>
            );
          })}
          <option value="custom">Custom executable…</option>
        </select>
      </label>

      {diffMode === 'custom' && (
        <div className="external-tool-custom">
          <input
            type="text"
            readOnly
            aria-label="Custom diff tool executable"
            value={diffCustomPath || 'No executable selected'}
          />
          <button
            type="button"
            disabled={saving || !!picking}
            onClick={() => void pickExecutable('diff')}
          >
            {picking === 'diff' ? 'Choosing…' : 'Choose diff tool executable'}
          </button>
        </div>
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
      {saved && <p role="status">External tools saved.</p>}

      <div className="dialog-actions">
        <button type="button" disabled={saving || !!picking} onClick={onClose}>
          {messages.closeButton}
        </button>
        <button
          type="button"
          disabled={
            saving ||
            !!picking ||
            state.warning === 'unreadable' ||
            state.warning === 'unsupported-version'
          }
          onClick={() => void save()}
        >
          {messages.applyButton}
        </button>
      </div>
    </dialog>
  );
}

export function ExternalToolsControl() {
  const { messages } = useMessages();
  const [state, setState] = useState<ExternalToolsState>();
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
        method: 'externalToolsRead',
      });
      if (result.kind !== 'externalTools')
        throw new Error(
          result.kind === 'error' ? result.message : 'External tools could not be loaded.',
        );
      if (!document.querySelector('dialog[open]')) setState(result.state);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <CommandButton
        command="settings.externalTools"
        disabled={opening}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void open();
        }}
      >
        {messages.externalToolsButton}
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {state && (
        <ExternalToolsDialog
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
