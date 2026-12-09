import { observeSubmodules } from './submodule-observer.js';
import { subscribeDesktopEvents } from './desktop-events.js';
import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import type {
  SubmoduleAddPreview,
  SubmoduleRemovePreview,
  SubmoduleState,
  SubmoduleSyncPreview,
  SubmoduleTransport,
  SubmoduleUpdatePreview,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useRepository, waitForBackground } from './store.js';

const labels = {
  clean: 'Clean',
  modified: 'Modified',
  'out-of-date': 'Out of date',
  uninitialized: 'Uninitialized',
  conflict: 'Index conflict',
  unavailable: 'Unavailable',
};

const transportLabels: Record<SubmoduleTransport, string> = {
  https: 'HTTPS',
  http: 'HTTP',
  ssh: 'SSH',
  git: 'Git protocol',
  file: 'Local file (file://)',
};

function SubmoduleDialog({ repoId, close }: { repoId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const updateButton = useRef<HTMLButtonElement>(null);
  const cancelReview = useRef<HTMLButtonElement>(null);
  const updateId = useRef<string | undefined>(undefined);
  const reviewed = useRef(false);
  const [review, setReview] = useState<SubmoduleUpdatePreview>();
  const [syncReview, setSyncReview] = useState<SubmoduleSyncPreview>();
  const [synchronizing, setSynchronizing] = useState(false);
  const syncButton = useRef<HTMLButtonElement>(null);
  const cancelSync = useRef<HTMLButtonElement>(null);
  const syncReviewed = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const addUrlInput = useRef<HTMLInputElement>(null);
  const cancelAddReview = useRef<HTMLButtonElement>(null);
  const addReviewed = useRef(false);
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [addUrl, setAddUrl] = useState('');
  const [addPath, setAddPath] = useState('');
  const [addBranch, setAddBranch] = useState('');
  const [addAllowLocal, setAddAllowLocal] = useState(false);
  const [addReview, setAddReview] = useState<SubmoduleAddPreview>();
  const [adding, setAdding] = useState(false);
  const cancelRemoveReview = useRef<HTMLButtonElement>(null);
  const removeFocus = useRef<HTMLButtonElement | null>(null);
  const removeReviewed = useRef(false);
  const [removeReview, setRemoveReview] = useState<SubmoduleRemovePreview>();
  const [removing, setRemoving] = useState(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const refreshFocus = useRef<HTMLButtonElement | null>(null);
  const [allowLocal, setAllowLocal] = useState(false);
  const [notice, setNotice] = useState('');
  const [progress, setProgress] = useState('');
  const [updating, setUpdating] = useState(false);
  const [state, setState] = useState<SubmoduleState>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const anyReview = !!review || !!syncReview || addFormOpen || !!addReview || !!removeReview;
  const observing = !!state && !pending && !anyReview;
  useEffect(() => {
    if (!observing) return;
    return observeSubmodules(
      repoId,
      (next) => setState((previous) => (previous?.revision === next.revision ? previous : next)),
      setRefreshError,
    );
  }, [repoId, observing]);
  useEffect(
    () =>
      subscribeDesktopEvents((event) => {
        if (event.type === 'gitProgress' && event.id === updateId.current) setProgress(event.text);
      }),
    [],
  );
  useEffect(() => {
    if (pending) return;
    if (review) cancelReview.current?.focus();
    else if (reviewed.current) updateButton.current?.focus();
  }, [review, pending]);
  useEffect(() => {
    if (pending || !syncReviewed.current) return;
    if (syncReview) cancelSync.current?.focus();
    else syncButton.current?.focus();
  }, [syncReview, pending]);
  useEffect(() => {
    if (pending) return;
    if (addFormOpen) addUrlInput.current?.focus();
    else if (addReview) cancelAddReview.current?.focus();
    else if (addReviewed.current) {
      addReviewed.current = false;
      addButton.current?.focus();
    }
  }, [addFormOpen, addReview, pending]);
  useEffect(() => {
    if (pending || !removeReviewed.current) return;
    if (removeReview) cancelRemoveReview.current?.focus();
    else {
      removeReviewed.current = false;
      if (removeFocus.current?.isConnected) removeFocus.current.focus();
      else refreshButton.current?.focus();
      removeFocus.current = null;
    }
  }, [removeReview, pending]);
  useEffect(() => {
    if (!pending && refreshFocus.current) {
      refreshFocus.current.focus();
      refreshFocus.current = null;
    }
  }, [pending]);
  const load = async () => {
    reviewed.current = false;
    syncReviewed.current = false;
    addReviewed.current = false;
    removeReviewed.current = false;
    setRefreshError('');
    setSyncReview(undefined);
    setReview(undefined);
    setAddFormOpen(false);
    setAddReview(undefined);
    setRemoveReview(undefined);
    setNotice('');
    setPending(true);
    setError('');
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'submodules',
        repoId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'submodules') setState(result.state);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  useDialogFocusRestore(dialog);
  useEffect(() => {
    void load();
  }, []);
  const open = async (submoduleId: string) => {
    if (!state) return;
    setPending(true);
    setError('');
    await useRepository.getState().run({
      id: crypto.randomUUID(),
      method: 'openSubmodule',
      repoId,
      submoduleId,
      revision: state.revision,
    });
    if (useRepository.getState().snapshot?.repository.id !== repoId) close();
    else {
      setError(useRepository.getState().error ?? 'The submodule could not be opened');
      setPending(false);
    }
  };
  const reviewAdd = async () => {
    reviewed.current = false;
    syncReviewed.current = false;
    removeReviewed.current = false;
    addReviewed.current = true;
    setPending(true);
    setError('');
    setNotice('');
    setAddReview(undefined);
    setAddAllowLocal(false);
    try {
      const url = addUrl.trim();
      const path = addPath.trim();
      const branch = addBranch.trim();
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'submoduleAddPreview',
        repoId,
        url,
        path,
        ...(branch ? { branch } : {}),
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'submoduleAddPreview') {
        setAddReview(result.preview);
        setAddFormOpen(false);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const confirmAdd = async () => {
    if (!addReview) return;
    setPending(true);
    setError('');
    setNotice('');
    setProgress('Adding submodule…');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      updateId.current = id;
      useRepository.setState({ busy: id });
      setAdding(true);
      const result = await window.openkraken.request({
        id,
        method: 'addSubmodule',
        repoId,
        token: addReview.token,
        allowLocal: addAllowLocal,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('Adding submodule cancelled.');
      if (result.kind === 'submodules') {
        setState(result.state);
        setAddUrl('');
        setAddPath('');
        setAddBranch('');
        setNotice('Submodule added and staged. Commit when ready.');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Partial files, .gitmodules entries or module metadata may remain. Refresh before retrying.`,
      );
    } finally {
      const id = updateId.current;
      updateId.current = undefined;
      setAdding(false);
      setAddReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  const reviewRemove = async (submoduleId: string) => {
    if (!state) return;
    reviewed.current = false;
    syncReviewed.current = false;
    addReviewed.current = false;
    removeReviewed.current = true;
    setPending(true);
    setError('');
    setNotice('');
    setRemoveReview(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'submoduleRemovePreview',
        repoId,
        submoduleId,
        revision: state.revision,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'submoduleRemovePreview') setRemoveReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const confirmRemove = async () => {
    if (!removeReview) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      updateId.current = id;
      useRepository.setState({ busy: id });
      setRemoving(true);
      const result = await window.openkraken.request({
        id,
        method: 'removeSubmodule',
        repoId,
        token: removeReview.token,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('Submodule removal cancelled.');
      if (result.kind === 'submodules') {
        setState(result.state);
        setNotice('Submodule removed and staged. Commit when ready.');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Submodule removal may have partially completed. Refresh before retrying.`,
      );
    } finally {
      const id = updateId.current;
      updateId.current = undefined;
      setRemoving(false);
      setRemoveReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  const reviewUpdate = async () => {
    syncReviewed.current = false;
    addReviewed.current = false;
    removeReviewed.current = false;
    setPending(true);
    setError('');
    setNotice('');
    setReview(undefined);
    setAllowLocal(false);
    reviewed.current = true;
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'submoduleUpdatePreview',
        repoId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'submoduleUpdatePreview') setReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const reviewSync = async () => {
    setPending(true);
    setError('');
    setNotice('');
    setSyncReview(undefined);
    reviewed.current = false;
    addReviewed.current = false;
    removeReviewed.current = false;
    syncReviewed.current = true;
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'submoduleSyncPreview',
        repoId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'submoduleSyncPreview') setSyncReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const synchronize = async () => {
    if (!syncReview) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      updateId.current = id;
      useRepository.setState({ busy: id });
      setSynchronizing(true);
      const result = await window.openkraken.request({
        id,
        method: 'syncSubmodules',
        repoId,
        token: syncReview.token,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('URL synchronization cancelled.');
      if (result.kind === 'submodules') {
        setState(result.state);
        setNotice('Submodule URLs synchronized. Files and checked-out commits were retained.');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Some URL settings may already have changed. Review again before retrying.`,
      );
    } finally {
      const id = updateId.current;
      updateId.current = undefined;
      setSynchronizing(false);
      setSyncReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  const update = async () => {
    if (!review) return;
    setPending(true);
    setError('');
    setNotice('');
    setProgress('Updating submodules…');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      updateId.current = id;
      useRepository.setState({ busy: id });
      setUpdating(true);
      const result = await window.openkraken.request({
        id,
        method: 'updateSubmodules',
        repoId,
        token: review.token,
        allowLocal,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('Update cancelled.');
      if (result.kind === 'submodules') {
        setState(result.state);
        setNotice('Submodules updated to their recorded commits');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Some submodules may already have changed. Refresh before retrying.`,
      );
    } finally {
      const id = updateId.current;
      updateId.current = undefined;
      setUpdating(false);
      setReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="reference-dialog submodules-dialog"
      aria-label="Submodules"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) {
          if (removeReview) setRemoveReview(undefined);
          else if (addReview) setAddReview(undefined);
          else if (addFormOpen) setAddFormOpen(false);
          else if (syncReview) setSyncReview(undefined);
          else if (review) setReview(undefined);
          else close();
        }
      }}
    >
      <h2>Submodules</h2>
      <p>
        Each submodule is a separate repository pinned to a commit in its parent’s index. Nested
        checkouts are listed below their parent.
      </p>
      {error && <p role="alert">{error}</p>}
      {observing && !error && refreshError && (
        <p role="alert">Could not refresh submodules. {refreshError}</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {adding && (
        <div>
          <p role="status">{progress}</p>
          <button
            onClick={() => {
              if (updateId.current) void window.openkraken.cancel(updateId.current);
            }}
          >
            Cancel add
          </button>
        </div>
      )}
      {addFormOpen && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void reviewAdd();
          }}
        >
          <fieldset disabled={pending}>
            <legend>Add submodule</legend>
            <label>
              Repository URL
              <input
                ref={addUrlInput}
                value={addUrl}
                maxLength={32768}
                placeholder="https://host/owner/repository.git"
                required
                onChange={(event) => setAddUrl(event.target.value)}
              />
            </label>
            <label>
              Destination path
              <input
                value={addPath}
                maxLength={4096}
                placeholder="libs/example"
                required
                onChange={(event) => setAddPath(event.target.value)}
              />
            </label>
            <label>
              Branch (optional)
              <input
                value={addBranch}
                maxLength={1024}
                placeholder="main"
                onChange={(event) => setAddBranch(event.target.value)}
              />
            </label>
            <p>
              Enter an HTTPS, SSH, Git or local repository URL without embedded passwords.
              Destination paths stay relative to this checkout.
            </p>
            <div className="dialog-actions">
              <button disabled={pending || !addUrl.trim() || !addPath.trim()}>Review add</button>
              <button
                type="button"
                onClick={() => {
                  addReviewed.current = true;
                  setAddFormOpen(false);
                }}
              >
                Cancel add
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {addReview && (
        <fieldset disabled={pending}>
          <legend>Review add submodule</legend>
          <p className="submodule-path">URL: {addReview.url}</p>
          <p className="submodule-path">Destination path: {addReview.path}</p>
          {addReview.branch && <p>Branch: {addReview.branch}</p>}
          <p>Transport: {transportLabels[addReview.transport]}</p>
          <p>
            Clone this repository into the destination path and stage both .gitmodules and the
            recorded commit link. Failure or cancellation can leave partial files or metadata, and
            this action has no Undo.
          </p>
          {addReview.sources.length > 0 && (
            <details>
              <summary>Configured URL rewrites and remotes</summary>
              <ul>
                {addReview.sources.map((source, index) => (
                  <li key={`${source.repository}:${source.setting}:${index}`}>
                    <p className="submodule-path">{source.repository}</p>
                    <p className="submodule-path">
                      {source.setting}: {source.value}
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {(addReview.requiresLocalOptIn ||
            addReview.sources.some((source) => /insteadof/i.test(source.setting))) && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={addAllowLocal}
                  onChange={(event) => setAddAllowLocal(event.target.checked)}
                />{' '}
                Allow local-file source
              </label>
              <p>Enable only if you trust this local repository path.</p>
            </>
          )}
          <div className="dialog-actions">
            <button onClick={() => void confirmAdd()}>Add reviewed submodule</button>
            <button ref={cancelAddReview} onClick={() => setAddReview(undefined)}>
              Cancel add review
            </button>
          </div>
        </fieldset>
      )}
      {removing && (
        <div>
          <p role="status">Removing submodule…</p>
          <button
            onClick={() => {
              if (updateId.current) void window.openkraken.cancel(updateId.current);
            }}
          >
            Cancel removal
          </button>
        </div>
      )}
      {removeReview && (
        <fieldset disabled={pending}>
          <legend>Review remove submodule</legend>
          <p className="submodule-path">Path: {removeReview.path}</p>
          {removeReview.url && <p className="submodule-path">Configured URL: {removeReview.url}</p>}
          <p>Checkout: {removeReview.initialized ? 'Initialized' : 'Uninitialized'}</p>
          {removeReview.hasStoredMetadata && removeReview.moduleGitDir && (
            <p className="submodule-path">
              Stored metadata to delete: <code>{removeReview.moduleGitDir}</code>
            </p>
          )}
          <p>
            Deinitialize this submodule, remove its working directory and gitlink, clean its
            .gitmodules entry, and delete stored repository metadata inside .git/modules/. The
            removal is staged without committing, can partially complete on failure, and has no
            Undo.
          </p>
          <div className="dialog-actions">
            <button className="danger" onClick={() => void confirmRemove()}>
              Remove reviewed submodule
            </button>
            <button ref={cancelRemoveReview} onClick={() => setRemoveReview(undefined)}>
              Cancel removal review
            </button>
          </div>
        </fieldset>
      )}
      {synchronizing && (
        <div>
          <p role="status">Synchronizing submodule URLs…</p>
          <button onClick={() => void useRepository.getState().cancel()}>
            Cancel synchronization
          </button>
        </div>
      )}
      {syncReview && (
        <fieldset disabled={pending}>
          <legend>Review submodule URL synchronization</legend>
          <p>
            Copy URLs from each working checkout’s .gitmodules into registered submodule settings
            and their selected remotes, recursively. This replaces local URL overrides and can
            affect linked worktrees that share configuration.
          </p>
          <p>
            Relative URLs are resolved by Git using each parent’s default remote. Unregistered
            submodules are skipped. This action does not fetch, initialize, stage files or change
            checked-out commits. It has no Undo; cancellation or failure can leave partial URL
            changes.
          </p>
          <ul aria-label="Reviewed submodule URLs">
            {syncReview.entries.map((entry) => (
              <li key={entry.path}>
                <h4>{entry.path}</h4>
                <p className="submodule-path">URL in .gitmodules: {entry.declaredUrl}</p>
                <p className="submodule-path">
                  {entry.registered
                    ? `Current local URL: ${entry.configuredUrl ?? ''}`
                    : 'Not registered locally; skipped'}
                </p>
              </li>
            ))}
          </ul>
          <details>
            <summary>Current URL settings and relative-URL context</summary>
            <ul>
              {syncReview.sources.map((source, index) => (
                <li key={`${source.repository}:${source.setting}:${index}`}>
                  <p className="submodule-path">{source.repository}</p>
                  <p className="submodule-path">
                    {source.setting}: {source.value}
                  </p>
                </li>
              ))}
            </ul>
          </details>
          <div className="dialog-actions">
            <button onClick={() => void synchronize()}>Synchronize URLs</button>
            <button ref={cancelSync} onClick={() => setSyncReview(undefined)}>
              Cancel URL review
            </button>
          </div>
        </fieldset>
      )}
      {updating && (
        <div>
          <p role="status">{progress}</p>
          <button
            onClick={() => {
              if (updateId.current) void window.openkraken.cancel(updateId.current);
            }}
          >
            Cancel update
          </button>
        </div>
      )}
      {review && (
        <fieldset disabled={pending}>
          <legend>Review recursive submodule update</legend>
          <p>
            Initialize missing checkouts and check out each parent’s recorded commit. Nested
            submodules are updated recursively; fetching their commits can reveal additional sources
            that are not listed yet.
          </p>
          <p>
            This may download code from configured sources. It can partially complete before an
            error or cancellation, and has no Undo. Changed, untracked, ignored or unreferenced
            submodule work must be preserved first.
          </p>
          <ul aria-label="Reviewed submodule commits">
            {review.entries.map((entry) => (
              <li key={entry.id}>
                <span className="submodule-path">{entry.path}</span> · {entry.indexOid}{' '}
                {entry.url && <span className="submodule-path">· {entry.url}</span>}
              </li>
            ))}
          </ul>
          <details>
            <summary>Configured sources and URL rewrites</summary>
            <ul>
              {review.sources.map((source, index) => (
                <li key={index}>
                  <p className="submodule-path">{source.repository}</p>
                  <p className="submodule-path">
                    {source.setting}: {source.value}
                  </p>
                </li>
              ))}
            </ul>
          </details>
          <label>
            <input
              type="checkbox"
              checked={allowLocal}
              onChange={(event) => setAllowLocal(event.target.checked)}
            />
            Allow local-file sources
          </label>
          <p>
            Enable only if you trust local paths used by this repository and its nested submodules.
          </p>
          <div className="dialog-actions">
            <button onClick={() => void update()}>Initialize and update</button>
            <button ref={cancelReview} onClick={() => setReview(undefined)}>
              Cancel review
            </button>
          </div>
        </fieldset>
      )}
      {!state && (
        <p role="status">{pending ? 'Loading submodules…' : 'Submodules could not be loaded'}</p>
      )}
      {state?.entries.length === 0 && <p>No submodules are registered in this checkout’s index.</p>}
      <ul aria-label="Registered submodules">
        {state?.entries.map((entry) => (
          <li key={entry.id}>
            <h3 className="submodule-path">{entry.path}</h3>
            <p>
              {labels[entry.state]}
              {entry.changedFiles !== null && entry.changedFiles > 0
                ? ` · ${entry.changedFiles} changed file${entry.changedFiles === 1 ? '' : 's'}`
                : ''}
              {entry.depth > 0 ? ` · Nested level ${entry.depth}` : ''}
            </p>
            {entry.indexOid && (
              <p>
                Recorded commit <code>{entry.indexOid}</code>
              </p>
            )}
            {entry.head && (
              <p>
                Checked-out commit <code>{entry.head}</code>
              </p>
            )}
            {entry.url && <p className="submodule-path">Configured URL: {entry.url}</p>}
            {entry.problem && <p>{entry.problem}</p>}
            <button
              disabled={pending || anyReview || !entry.available}
              onClick={() => void open(entry.id)}
            >
              Open submodule
            </button>
            {entry.depth === 0 && (
              <>
                {' '}
                <button
                  disabled={pending || anyReview}
                  onClick={(event) => {
                    removeFocus.current = event.currentTarget;
                    void reviewRemove(entry.id);
                  }}
                >
                  Remove submodule
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="dialog-actions">
        <button
          ref={addButton}
          disabled={pending || anyReview || !state}
          onClick={() => {
            setError('');
            setNotice('');
            setAddReview(undefined);
            setAddFormOpen(true);
          }}
        >
          Add submodule
        </button>
        <button
          ref={syncButton}
          disabled={pending || anyReview || !state?.entries.length}
          onClick={() => void reviewSync()}
        >
          Review URL sync
        </button>
        <button
          ref={updateButton}
          disabled={pending || anyReview || !state?.entries.length}
          onClick={() => void reviewUpdate()}
        >
          Review update
        </button>
        <button
          ref={refreshButton}
          disabled={pending || anyReview}
          onClick={(event) => {
            refreshFocus.current = event.currentTarget;
            void load();
          }}
        >
          Refresh submodules
        </button>
        <button disabled={pending} onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}
export function SubmodulesControl() {
  const { messages } = useMessages();
  const { snapshot, busy, syncing } = useRepository();
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommandButton
        command="repository.submodules"
        disabled={!snapshot || snapshot.repository.isBare || (!!busy && !syncing)}
        onClick={() => setOpen(true)}
      >
        {messages.submodulesButton}
      </CommandButton>
      {open && snapshot && (
        <SubmoduleDialog
          key={snapshot.repository.id}
          repoId={snapshot.repository.id}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
