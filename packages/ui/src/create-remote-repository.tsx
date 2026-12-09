import { useEffect, useRef, useState } from 'react';
import {
  providerRepositoryNameSchema,
  type ProviderAccount,
  type ProviderNamespaceEntry,
  type ProviderRepository,
} from '@openkraken/ipc-contract';

export function CreateRemoteRepository({
  account,
  disabled,
}: {
  account: ProviderAccount;
  disabled: boolean;
}) {
  const isGitLab = account.provider === 'gitlab';
  const namespaceNoun = isGitLab ? 'groups' : 'organizations';
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setPrivate] = useState(true);
  const [readme, setReadme] = useState(false);
  const [namespaces, setNamespaces] = useState<ProviderNamespaceEntry[]>([]);
  const [namespacesLoaded, setNamespacesLoaded] = useState(false);
  const [namespacesNextPage, setNamespacesNextPage] = useState<number | null>(null);
  const [selectedNamespaceKey, setSelectedNamespaceKey] = useState('');
  const [pendingAction, setPendingAction] = useState<'create' | 'inspect' | 'namespaces'>();
  const pending = pendingAction !== undefined;
  const [receipt, setReceipt] = useState<{ repository: ProviderRepository; inspected: boolean }>();
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      const id = active.current;
      active.current = undefined;
      if (id) void window.openkraken.cancel(id);
    },
    [],
  );
  const selectedNamespace = namespaces.find(
    (entry) => `${entry.id}:${entry.path}` === selectedNamespaceKey,
  );
  const targetOwner = selectedNamespace?.path ?? account.login;
  const validName = providerRepositoryNameSchema.safeParse(name).success;

  async function loadNamespaces(page = 1) {
    if (active.current || disabled || uncertain) return;
    const id = crypto.randomUUID();
    active.current = id;
    setPendingAction('namespaces');
    setError('');
    try {
      const result = await window.openkraken.request({
        id,
        method: 'providerNamespaces',
        accountId: account.id,
        page,
      });
      if (active.current !== id) return;
      if (result.kind === 'providerNamespaces') {
        setNamespaces((current) => {
          const map = new Map(
            (page === 1 ? [] : current).map((entry) => [`${entry.id}:${entry.path}`, entry]),
          );
          for (const entry of result.page.namespaces) map.set(`${entry.id}:${entry.path}`, entry);
          return [...map.values()];
        });
        setNamespacesNextPage(result.page.nextPage);
        setNamespacesLoaded(true);
      } else if (result.kind === 'error') {
        setError(result.message);
      }
    } catch {
      if (active.current === id) setError(`Writable ${namespaceNoun} could not be loaded.`);
    } finally {
      if (active.current === id) {
        active.current = undefined;
        setPendingAction(undefined);
      }
    }
  }

  async function submit(action: 'create' | 'inspect') {
    const inspect = action === 'inspect';
    if (active.current || !validName || disabled || (uncertain && !inspect)) return;
    const id = crypto.randomUUID();
    active.current = id;
    setPendingAction(action);
    setError('');
    const namespaceMeta = selectedNamespace
      ? {
          namespaceKind: selectedNamespace.kind,
          ...(selectedNamespace.kind === 'group' ? { namespaceId: selectedNamespace.id } : {}),
        }
      : {};
    try {
      const result = await window.openkraken.request(
        inspect
          ? {
              id,
              method: 'providerInspectRepository',
              accountId: account.id,
              target: {
                owner: targetOwner,
                name,
                ...(selectedNamespace ? { namespaceKind: selectedNamespace.kind } : {}),
              },
            }
          : {
              id,
              method: 'providerCreateRepository',
              accountId: account.id,
              options: {
                owner: targetOwner,
                name,
                description,
                visibility: isPrivate ? 'private' : 'public',
                readme,
                ...namespaceMeta,
              },
            },
      );
      if (active.current !== id) return;
      if (result.kind === (inspect ? 'providerRepositoryFound' : 'providerRepositoryCreated')) {
        setReceipt({ repository: result.repository, inspected: inspect });
      } else if (result.kind === 'error') {
        if (!inspect && result.code === 'PROVIDER_WRITE_UNCERTAIN') setUncertain(true);
        setError(result.message);
      } else throw new Error('Unexpected repository result');
    } catch {
      if (active.current === id) {
        if (!inspect) setUncertain(true);
        setError(
          inspect
            ? 'The repository lookup could not be completed.'
            : 'The provider may have created the repository. Check its current state.',
        );
      }
    } finally {
      if (active.current === id) {
        active.current = undefined;
        setPendingAction(undefined);
      }
    }
  }
  return (
    <details>
      <summary>Create repository</summary>
      {receipt ? (
        <section>
          <p role="status">
            {receipt.inspected ? 'Found' : 'Created'} {receipt.repository.owner}/
            {receipt.repository.name}. Visibility:{' '}
            {receipt.repository.visibility ?? (receipt.repository.private ? 'private' : 'public')}.
          </p>
          <label>
            Clone URL
            <input readOnly value={receipt.repository.cloneUrl} />
          </label>
          <button
            type="button"
            onClick={() => {
              setName('');
              setDescription('');
              setPrivate(true);
              setReadme(false);
              setReceipt(undefined);
              setUncertain(false);
            }}
          >
            Create another repository
          </button>
        </section>
      ) : (
        <form
          aria-label={
            selectedNamespace
              ? isGitLab
                ? 'Create group repository'
                : 'Create organization repository'
              : 'Create personal repository'
          }
          onSubmit={(event) => {
            event.preventDefault();
            void submit(uncertain ? 'inspect' : 'create');
          }}
        >
          <fieldset disabled={disabled || pending || uncertain}>
            <legend>
              {account.origin}/{targetOwner}
            </legend>
            <div>
              <button type="button" onClick={() => void loadNamespaces(1)}>
                {namespacesLoaded ? `Refresh ${namespaceNoun}` : `Load ${namespaceNoun}`}
              </button>
              {namespacesNextPage !== null && (
                <button type="button" onClick={() => void loadNamespaces(namespacesNextPage)}>
                  Load more {namespaceNoun}
                </button>
              )}
              {namespacesLoaded && (
                <label>
                  Owner namespace
                  <select
                    aria-label="Owner namespace"
                    value={selectedNamespaceKey}
                    onChange={(event) => setSelectedNamespaceKey(event.target.value)}
                  >
                    <option value="">Personal ({account.login})</option>
                    {namespaces.map((entry) => (
                      <option key={`${entry.id}:${entry.path}`} value={`${entry.id}:${entry.path}`}>
                        {entry.path} ({entry.kind === 'group' ? 'Group' : 'Organization'})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <label>
              Repository name
              <input
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {name && !validName && (
              <p>
                Use letters, numbers, dots, hyphens or underscores. A name cannot be just one or two
                dots.
              </p>
            )}
            <label>
              Description (optional)
              <input
                maxLength={350}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <label>
              Visibility
              <select
                value={isPrivate ? 'private' : 'public'}
                onChange={(event) => setPrivate(event.target.value === 'private')}
              >
                <option value="private">Private</option>
                <option value="public">Public</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={readme}
                onChange={(event) => setReadme(event.target.checked)}
              />{' '}
              Initialize with a README
            </label>
            {!uncertain && (
              <>
                <button type="submit" disabled={!validName}>
                  Create {isPrivate ? 'private' : 'public'} repository
                </button>
                <button type="button" disabled={!validName} onClick={() => void submit('inspect')}>
                  Check existing repository
                </button>
              </>
            )}
          </fieldset>
          {uncertain && (
            <>
              <button type="submit" disabled={pending || disabled}>
                Check {targetOwner}/{name}
              </button>
              <button
                type="button"
                disabled={pending || disabled}
                onClick={() => {
                  setUncertain(false);
                  setError('');
                }}
              >
                Edit repository request
              </button>
            </>
          )}
          {pending && (
            <p role="status">
              {pendingAction === 'inspect'
                ? 'Checking repository…'
                : pendingAction === 'namespaces'
                  ? `Loading ${namespaceNoun}…`
                  : 'Creating repository…'}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </details>
  );
}
