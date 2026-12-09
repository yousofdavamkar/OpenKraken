import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { AgentSession, AgentStatusState } from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import { subscribeDesktopEvents } from './desktop-events.js';
import { useRepository } from './store.js';

interface AgentStatusStore {
  state?: AgentStatusState;
  loaded: boolean;
  dialogOpen: boolean;
}

export const useAgentStatus = create<AgentStatusStore>(() => ({
  loaded: false,
  dialogOpen: false,
}));

let subscribed = false;

export async function refreshAgentStatus(repoId?: string): Promise<AgentStatusState | undefined> {
  try {
    const result = await window.openkraken.request({
      id: crypto.randomUUID(),
      method: 'agentStatusRead',
      ...(repoId ? { repoId } : {}),
    });
    if (result.kind === 'agentStatus') {
      useAgentStatus.setState({ state: result.state, loaded: true });
      return result.state;
    }
  } catch {
    /* Coding-agent status stays off when unavailable. */
  }
  useAgentStatus.setState({ loaded: true });
  return undefined;
}

export function initializeAgentStatus() {
  if (!subscribed) {
    subscribed = true;
    subscribeDesktopEvents((event) => {
      if (event.type !== 'agentStatusChanged') return;
      const currentRepoId = useRepository.getState().snapshot?.repository.id ?? null;
      if (event.repoId === currentRepoId || !event.state.enabled) {
        useAgentStatus.setState({ state: event.state, loaded: true });
      }
    });
  }
  if (!useAgentStatus.getState().loaded) {
    void refreshAgentStatus(useRepository.getState().snapshot?.repository.id);
  }
}

export function buildHookSetupSnippet(hookConfigPath: string | null, port: number | null): string {
  const pathPlaceholder = hookConfigPath ?? '<userData>/agent-hook.json';
  const portComment = port ? ` # Current loopback port: ${port}` : '';
  return [
    `# Read local port and per-session Bearer token from agent-hook.json (mode 0600)${portComment}`,
    `HOOK_FILE=${JSON.stringify(pathPlaceholder)}`,
    `PORT=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).port" "$HOOK_FILE")`,
    `TOKEN=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).token" "$HOOK_FILE")`,
    '',
    '# Report coding-agent status (state: idle | working | waiting | error):',
    'curl -fsS -X POST "http://127.0.0.1:${PORT}/v1/status" \\',
    '  -H "Authorization: Bearer ${TOKEN}" \\',
    '  -H "Content-Type: application/json" \\',
    '  -d \'{"agentName":"Coding Agent","sessionId":"session-1","repoPath":"/path/to/repo","state":"working","summary":"Running tests"}\'',
    '',
    '# Remove status when the session finishes:',
    'curl -fsS -X DELETE "http://127.0.0.1:${PORT}/v1/status/session-1" \\',
    '  -H "Authorization: Bearer ${TOKEN}"',
  ].join('\n');
}

export function formatAgentSummary(sessions: AgentSession[]): {
  label: string;
  tone: 'idle' | 'working' | 'waiting' | 'error';
} {
  if (!sessions.length) return { label: 'No active agents', tone: 'idle' };
  const working = sessions.filter((s) => s.state === 'working').length;
  const waiting = sessions.filter((s) => s.state === 'waiting').length;
  const errored = sessions.filter((s) => s.state === 'error').length;
  const idle = sessions.filter((s) => s.state === 'idle').length;
  if (errored > 0) {
    return {
      label: `${errored} ${errored === 1 ? 'agent' : 'agents'} error`,
      tone: 'error',
    };
  }
  if (working > 0) {
    return {
      label: `${working} ${working === 1 ? 'agent' : 'agents'} working`,
      tone: 'working',
    };
  }
  if (waiting > 0) {
    return {
      label: `${waiting} ${waiting === 1 ? 'agent' : 'agents'} waiting`,
      tone: 'waiting',
    };
  }
  return {
    label: `${idle} ${idle === 1 ? 'agent' : 'agents'} idle`,
    tone: 'idle',
  };
}

function AgentStatusDialog({
  initial,
  repoId,
  onClose,
}: {
  initial: AgentStatusState;
  repoId?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const liveState = useAgentStatus((store) => store.state) ?? initial;
  const [enabled, setEnabled] = useState(initial.enabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedMessage, setCopiedMessage] = useState('');

  const { messages } = useMessages();
  useDialogFocusRestore(dialog);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setStatusMessage('');
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'agentStatusSetEnabled',
        revision: liveState.revision,
        enabled,
        ...(repoId ? { repoId } : {}),
      });
      if (result.kind !== 'agentStatus') {
        throw new Error(
          result.kind === 'error'
            ? result.message
            : 'Coding-agent status settings could not be saved.',
        );
      }
      useAgentStatus.setState({ state: result.state, loaded: true });
      setEnabled(result.state.enabled);
      setStatusMessage(
        result.state.enabled ? 'Coding-agent status is on.' : 'Coding-agent status is off.',
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const snippet = buildHookSetupSnippet(liveState.hookConfigPath, liveState.port);

  const copySetup = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedMessage('Hook setup instructions copied.');
    } catch {
      setCopiedMessage('Could not copy hook setup instructions.');
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog appearance-dialog agent-status-dialog"
      aria-label="Coding-agent status"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <h2>Coding-agent status</h2>
      <p className="muted">
        Optional local-only status receiver. Disabled by default with zero open ports or disk
        watchers. When enabled, listens strictly on 127.0.0.1 with a per-session Bearer token saved
        in <code>agent-hook.json</code> (mode 0600) and automatically expires stale sessions after 5
        minutes.
      </p>

      <label className="preferences-checkbox">
        <input
          type="checkbox"
          checked={enabled}
          disabled={
            saving ||
            liveState.warning === 'unreadable' ||
            liveState.warning === 'unsupported-version'
          }
          onChange={(event) => {
            setEnabled(event.target.checked);
            setStatusMessage('');
            setError('');
          }}
        />{' '}
        Enable coding-agent status
      </label>

      {liveState.enabled && liveState.running && liveState.port && (
        <div className="agent-receiver-meta">
          <p>
            Listening on <code>http://127.0.0.1:{liveState.port}/v1/status</code>
          </p>
          {liveState.hookConfigPath && (
            <p className="muted">
              Hook metadata file (0600): <code>{liveState.hookConfigPath}</code>
            </p>
          )}
        </div>
      )}

      {liveState.runtimeError && <p role="alert">{liveState.runtimeError}</p>}

      {liveState.enabled && (
        <section className="agent-sessions" aria-label="Active coding agents">
          <h3>Active agents on this repository ({liveState.sessions.length})</h3>
          {!repoId ? (
            <p className="muted">
              Open a repository to view coding-agent sessions matching that checkout.
            </p>
          ) : liveState.sessions.length === 0 ? (
            <p className="muted">No coding agents have reported status for this repository.</p>
          ) : (
            <ul className="agent-session-list">
              {liveState.sessions.map((session) => (
                <li key={session.sessionId} className="agent-session-row">
                  <div className="agent-session-header">
                    <strong>{session.agentName}</strong>
                    <span className={`badge agent-state agent-state-${session.state}`}>
                      {session.state}
                    </span>
                    <small className="muted">
                      {new Date(session.updatedAt).toLocaleTimeString()}
                    </small>
                  </div>
                  {session.summary && <p className="agent-session-summary">{session.summary}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="agent-hook-setup" aria-label="Hook setup instructions">
        <div className="agent-hook-header">
          <h3>Local hook setup</h3>
          <button type="button" onClick={() => void copySetup()}>
            Copy hook setup
          </button>
        </div>
        <p className="muted">
          Tools read the ephemeral loopback port and per-session Bearer token directly from{' '}
          <code>agent-hook.json</code>. The token is never sent to the renderer.
        </p>
        <pre className="agent-hook-snippet">{snippet}</pre>
        {copiedMessage && <p role="status">{copiedMessage}</p>}
      </section>

      {liveState.warning && (
        <p role="alert">
          {liveState.warning === 'unsupported-version'
            ? 'Saved settings were written by a newer version of OpenKraken and are preserved read-only. Upgrade OpenKraken before saving changes.'
            : liveState.warning === 'corrupt'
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
            liveState.warning === 'unreadable' ||
            liveState.warning === 'unsupported-version'
          }
          onClick={() => void save()}
        >
          {messages.applyButton}
        </button>
      </div>
    </dialog>
  );
}

export function AgentStatusControl() {
  const { messages } = useMessages();
  const snapshot = useRepository((store) => store.snapshot);
  const { state, dialogOpen } = useAgentStatus();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const repoId = snapshot?.repository.id;

  useEffect(() => {
    void refreshAgentStatus(repoId);
  }, [repoId]);

  const open = async () => {
    if (opening || document.querySelector('dialog[open]')) return;
    setOpening(true);
    setError('');
    try {
      const loaded = await refreshAgentStatus(repoId);
      if (!loaded) throw new Error('Coding-agent status could not be loaded.');
      if (!document.querySelector('dialog[open]')) {
        useAgentStatus.setState({ dialogOpen: true });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <CommandButton
        command="settings.agentStatus"
        disabled={opening}
        onClick={(event) => {
          opener.current = event.currentTarget;
          void open();
        }}
      >
        {messages.agentStatusButton}
      </CommandButton>
      {error && <span role="alert">{error}</span>}
      {dialogOpen && state && (
        <AgentStatusDialog
          initial={state}
          repoId={repoId}
          onClose={() => {
            useAgentStatus.setState({ dialogOpen: false });
            queueMicrotask(() => opener.current?.focus());
          }}
        />
      )}
    </>
  );
}

export function AgentStatusFooterBadge() {
  const snapshot = useRepository((store) => store.snapshot);
  const state = useAgentStatus((store) => store.state);

  if (!snapshot || !state?.enabled) return null;

  const summary = formatAgentSummary(state.sessions);
  return (
    <button
      type="button"
      className={`agent-footer-badge agent-footer-${summary.tone}`}
      data-testid="agent-status-indicator"
      onClick={() => {
        if (!document.querySelector('dialog[open]')) {
          useAgentStatus.setState({ dialogOpen: true });
        }
      }}
    >
      {summary.label}
    </button>
  );
}
