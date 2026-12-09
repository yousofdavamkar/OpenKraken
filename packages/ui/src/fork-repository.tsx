import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerRepositoryNameSchema,
  type ProviderAccount,
  type ProviderNamespaceEntry,
  type ProviderPullOptions,
  type ProviderRepository,
} from '@openkraken/ipc-contract';

export function ForkRepositoryDialog({
  accountId,
  provider,
  origin,
  repository,
  close,
  onForked,
}: {
  accountId: string;
  provider: ProviderAccount['provider'];
  origin: string;
  repository: ProviderPullOptions['repository'];
  close: () => void;
  onForked?: (fork: ProviderRepository) => void;
}) {
  const isGitLab = provider === 'gitlab';
  const noun = isGitLab ? 'project' : 'repository';
  const namespaceNoun = isGitLab ? 'groups' : 'organizations';
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<string | undefined>(undefined);
  const alive = useRef(true);

  const [namespaces, setNamespaces] = useState<ProviderNamespaceEntry[]>([]);
  const [namespacesLoaded, setNamespacesLoaded] = useState(false);
  const [selectedNamespaceKey, setSelectedNamespaceKey] = useState('');
  const [customName, setCustomName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [receipt, setReceipt] = useState<ProviderRepository>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (active.current) void window.openkraken.cancel(active.current);
    };
  }, []);

  const selectedNamespace = namespaces.find(
    (entry) => `${entry.id}:${entry.path}` === selectedNamespaceKey,
  );
  const validName = customName === '' || providerRepositoryNameSchema.safeParse(customName).success;

  const loadNamespaces = async () => {
    if (busy || active.current) return;
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError('');
    try {
      const result = await window.openkraken.request({
        id,
        method: 'providerNamespaces',
        accountId,
        page: 1,
      });
      if (!alive.current) return;
      if (result.kind === 'providerNamespaces') {
        setNamespaces(result.page.namespaces);
        setNamespacesLoaded(true);
      } else if (result.kind === 'error') {
        setError(result.message);
      }
    } catch {
      if (alive.current) setError(`Target ${namespaceNoun} could not be loaded.`);
    } finally {
      active.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  const fork = async () => {
    if (busy || active.current || !validName || !confirmed || uncertain) return;
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError('');
    try {
      const result = await window.openkraken.request({
        id,
        method: 'providerForkRepository',
        accountId,
        options: {
          repository,
          ...(selectedNamespace
            ? {
                targetNamespace: selectedNamespace.path,
                ...(selectedNamespace.kind === 'group'
                  ? { targetNamespaceId: selectedNamespace.id }
                  : {}),
              }
            : {}),
          ...(customName ? { name: customName } : {}),
        },
      });
      if (!alive.current) return;
      if (result.kind === 'providerRepositoryForked') {
        setReceipt(result.repository);
        onForked?.(result.repository);
      } else if (result.kind === 'error') {
        setError(result.message);
        setConfirmed(false);
        if (result.code === 'PROVIDER_WRITE_UNCERTAIN') setUncertain(true);
      } else if (result.kind === 'cancelled') {
        setError('Fork cancelled before submission.');
        setConfirmed(false);
      }
    } catch {
      if (alive.current) {
        setError(
          `The fork result is unknown. Check your ${noun === 'project' ? 'projects' : 'repositories'} before trying again.`,
        );
        setConfirmed(false);
        setUncertain(true);
      }
    } finally {
      active.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog"
      aria-label={isGitLab ? 'Fork project' : 'Fork repository'}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
    >
      <h2>
        Fork {noun}: {repository.owner}/{repository.name}
      </h2>
      <p>{origin}</p>
      {receipt ? (
        <section aria-label="Fork created">
          <p role="status">
            Forked to{' '}
            <strong>
              {receipt.owner}/{receipt.name}
            </strong>
            .
          </p>
          <label>
            Clone URL
            <input readOnly value={receipt.cloneUrl} />
          </label>
        </section>
      ) : (
        <>
          <fieldset disabled={busy || confirmed || uncertain}>
            <legend>Fork destination</legend>
            <div>
              <button type="button" onClick={() => void loadNamespaces()}>
                {namespacesLoaded ? `Refresh ${namespaceNoun}` : `Load target ${namespaceNoun}`}
              </button>
              {namespacesLoaded && (
                <label>
                  Target namespace
                  <select
                    aria-label="Target namespace"
                    value={selectedNamespaceKey}
                    onChange={(event) => setSelectedNamespaceKey(event.target.value)}
                  >
                    <option value="">Personal account</option>
                    {namespaces.map((entry) => (
                      <option key={`${entry.id}:${entry.path}`} value={`${entry.id}:${entry.path}`}>
                        {entry.path}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <label>
              Fork name (optional)
              <input
                maxLength={100}
                placeholder={repository.name}
                value={customName}
                onChange={(event) => setCustomName(event.target.value)}
              />
            </label>
            {customName && !validName && <p>Use letters, numbers, dots, hyphens or underscores.</p>}
          </fieldset>
          {confirmed && (
            <section aria-label="Confirm fork">
              <p>
                Fork{' '}
                <strong>
                  {repository.owner}/{repository.name}
                </strong>{' '}
                into{' '}
                <strong>
                  {selectedNamespace ? selectedNamespace.path : 'your personal account'}
                </strong>
                {customName ? ` as ${customName}` : ''}?
              </p>
              <p>This creates a new remote {noun} under the selected destination.</p>
            </section>
          )}
          {uncertain && (
            <section aria-label="Uncertain fork">
              <p>
                The provider may have started creating this fork. Check your remote{' '}
                {isGitLab ? 'projects' : 'repositories'} before trying again.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setUncertain(false);
                  setError('');
                }}
              >
                I checked; edit fork request
              </button>
            </section>
          )}
        </>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={close}>
          Close fork
        </button>
        {!receipt &&
          !uncertain &&
          (confirmed ? (
            <>
              <button type="button" disabled={busy} onClick={() => setConfirmed(false)}>
                Edit fork
              </button>
              <button type="button" disabled={busy} onClick={() => void fork()}>
                Confirm fork
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy || !validName}
              onClick={() => {
                setError('');
                setConfirmed(true);
              }}
            >
              Review fork
            </button>
          ))}
      </div>
    </dialog>
  );
}
