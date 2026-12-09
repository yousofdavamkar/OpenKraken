import { subscribeDesktopEvents } from './desktop-events.js';
import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import type {
  LfsLockPreview,
  LfsLocks,
  LfsPullPreview,
  LfsSetupPreview,
  LfsState,
  LfsTransport,
  LfsUnlockPreview,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useRepository, waitForBackground } from './store.js';

const transportLabels: Record<LfsTransport, string> = {
  https: 'HTTPS',
  http: 'HTTP',
  ssh: 'SSH',
  file: 'Local file (file://)',
  custom: 'Custom transfer agent',
};

function LfsDialog({ repoId, close }: { repoId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const cancelReview = useRef<HTMLButtonElement>(null);
  const requestId = useRef<string | undefined>(undefined);
  const reviewed = useRef(false);
  const [review, setReview] = useState<LfsPullPreview>();
  const [allowLocal, setAllowLocal] = useState(false);
  const [setupReview, setSetupReview] = useState<LfsSetupPreview>();
  const [skipSmudge, setSkipSmudge] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const setupButton = useRef<HTMLButtonElement>(null);
  const cancelSetup = useRef<HTMLButtonElement>(null);
  const setupReviewed = useRef(false);
  const [lockPathInput, setLockPathInput] = useState('');
  const [lockReview, setLockReview] = useState<LfsLockPreview>();
  const [locking, setLocking] = useState(false);
  const cancelLockReview = useRef<HTMLButtonElement>(null);
  const lockTriggerFocus = useRef<HTMLButtonElement | null>(null);
  const lockReviewed = useRef(false);
  const [unlockReview, setUnlockReview] = useState<LfsUnlockPreview>();
  const [forceUnlock, setForceUnlock] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const cancelUnlockReview = useRef<HTMLButtonElement>(null);
  const unlockTriggerFocus = useRef<HTMLButtonElement | null>(null);
  const unlockReviewed = useRef(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const refreshFocus = useRef<HTMLButtonElement | null>(null);
  const [remotes, setRemotes] = useState<string[]>([]);
  const [remote, setRemote] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [state, setState] = useState<LfsState>();
  const [serverLocks, setServerLocks] = useState<LfsLocks>();
  const [checkingLocks, setCheckingLocks] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(200);
  const anyReview = !!review || !!setupReview || !!lockReview || !!unlockReview;
  const owners = new Map<string, string[]>();
  for (const lock of serverLocks?.locks ?? state?.locks ?? []) {
    const existing = owners.get(lock.path);
    if (existing) existing.push(lock.owner ?? 'Unknown owner');
    else owners.set(lock.path, [lock.owner ?? 'Unknown owner']);
  }
  useEffect(
    () =>
      subscribeDesktopEvents((event) => {
        if (event.type === 'gitProgress' && event.id === requestId.current) setProgress(event.text);
      }),
    [],
  );
  useEffect(() => {
    if (pending) return;
    if (review) cancelReview.current?.focus();
    else if (reviewed.current) reviewButton.current?.focus();
  }, [review, pending]);
  useEffect(() => {
    if (pending || !setupReviewed.current) return;
    if (setupReview) cancelSetup.current?.focus();
    else setupButton.current?.focus();
  }, [setupReview, pending]);
  useEffect(() => {
    if (pending || !lockReviewed.current) return;
    if (lockReview) cancelLockReview.current?.focus();
    else {
      lockReviewed.current = false;
      if (lockTriggerFocus.current?.isConnected) lockTriggerFocus.current.focus();
      else refreshButton.current?.focus();
      lockTriggerFocus.current = null;
    }
  }, [lockReview, pending]);
  useEffect(() => {
    if (pending || !unlockReviewed.current) return;
    if (unlockReview) cancelUnlockReview.current?.focus();
    else {
      unlockReviewed.current = false;
      if (unlockTriggerFocus.current?.isConnected) unlockTriggerFocus.current.focus();
      else refreshButton.current?.focus();
      unlockTriggerFocus.current = null;
    }
  }, [unlockReview, pending]);
  useEffect(() => {
    if (!pending && refreshFocus.current) {
      refreshFocus.current.focus();
      refreshFocus.current = null;
    }
  }, [pending]);
  const load = async () => {
    setupReviewed.current = false;
    reviewed.current = false;
    lockReviewed.current = false;
    unlockReviewed.current = false;
    setServerLocks(undefined);
    setReview(undefined);
    setSetupReview(undefined);
    setLockReview(undefined);
    setUnlockReview(undefined);
    setNotice('');
    setPending(true);
    setError('');
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'lfsState',
        repoId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'lfsState') setState(result.state);
      const configured = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'remotes',
        repoId,
      });
      if (configured.kind === 'error') throw new Error(configured.message);
      if (configured.kind === 'remotes') {
        const names = configured.state.remotes.map((item) => item.name);
        setRemotes(names);
        setRemote((current) =>
          names.includes(current)
            ? current
            : names.includes('origin')
              ? 'origin'
              : (names[0] ?? ''),
        );
      }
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
  const prepare = async () => {
    setupReviewed.current = false;
    lockReviewed.current = false;
    unlockReviewed.current = false;
    setPending(true);
    setError('');
    setNotice('');
    setReview(undefined);
    setAllowLocal(false);
    reviewed.current = true;
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'lfsPullPreview',
        repoId,
        remote,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'lfsPullPreview') setReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const prepareSetup = async () => {
    setPending(true);
    setError('');
    setNotice('');
    setSetupReview(undefined);
    setupReviewed.current = true;
    reviewed.current = false;
    lockReviewed.current = false;
    unlockReviewed.current = false;
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'lfsSetupPreview',
        repoId,
        skipSmudge,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'lfsSetupPreview') setSetupReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const prepareLock = async (filePath: string) => {
    setupReviewed.current = false;
    reviewed.current = false;
    unlockReviewed.current = false;
    lockReviewed.current = true;
    setPending(true);
    setError('');
    setNotice('');
    setLockReview(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'lfsLockPreview',
        repoId,
        remote,
        path: filePath,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'lfsLockPreview') setLockReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const confirmLock = async () => {
    if (!lockReview) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      requestId.current = id;
      useRepository.setState({ busy: id });
      setLocking(true);
      const result = await window.openkraken.request({
        id,
        method: 'lfsLock',
        repoId,
        token: lockReview.token,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('LFS lock acquisition cancelled.');
      if (result.kind === 'lfsLockResult') {
        setState(result.result.state);
        if (result.result.serverLocks) setServerLocks(result.result.serverLocks);
        else setServerLocks(undefined);
        setLockPathInput('');
        setNotice(
          result.result.refreshWarning
            ? `Locked ${result.result.lock.path}. ${result.result.refreshWarning}`
            : `Locked ${result.result.lock.path}.`,
        );
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Refresh server locks before retrying.`,
      );
    } finally {
      const id = requestId.current;
      requestId.current = undefined;
      setLocking(false);
      setLockReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      setPending(false);
    }
  };
  const prepareUnlock = async (target: { path?: string; lockId?: string }) => {
    setupReviewed.current = false;
    reviewed.current = false;
    lockReviewed.current = false;
    unlockReviewed.current = true;
    setPending(true);
    setError('');
    setNotice('');
    setUnlockReview(undefined);
    setForceUnlock(false);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'lfsUnlockPreview',
        repoId,
        remote,
        ...(target.path ? { path: target.path } : {}),
        ...(target.lockId ? { lockId: target.lockId } : {}),
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'lfsUnlockPreview') setUnlockReview(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  };
  const confirmUnlock = async () => {
    if (!unlockReview) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      requestId.current = id;
      useRepository.setState({ busy: id });
      setUnlocking(true);
      const result = await window.openkraken.request({
        id,
        method: 'lfsUnlock',
        repoId,
        token: unlockReview.token,
        force: forceUnlock,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('LFS unlock cancelled.');
      if (result.kind === 'lfsUnlockResult') {
        setState(result.result.state);
        if (result.result.serverLocks) setServerLocks(result.result.serverLocks);
        else setServerLocks(undefined);
        const label = unlockReview.path ?? unlockReview.lockId ?? 'file';
        setNotice(
          result.result.refreshWarning
            ? `Unlocked ${label}. ${result.result.refreshWarning}`
            : `Unlocked ${label}.`,
        );
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Refresh server locks before retrying.`,
      );
    } finally {
      const id = requestId.current;
      requestId.current = undefined;
      setUnlocking(false);
      setUnlockReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      setPending(false);
    }
  };
  const install = async () => {
    if (!setupReview) return;
    setPending(true);
    setError('');
    setNotice('');
    setServerLocks(undefined);
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      requestId.current = id;
      useRepository.setState({ busy: id });
      setSettingUp(true);
      const result = await window.openkraken.request({
        id,
        method: 'lfsSetup',
        repoId,
        token: setupReview.token,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('LFS setup cancelled.');
      if (result.kind === 'lfsInstalled')
        setNotice('LFS setup complete. Existing files and tracking patterns were retained.');
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Setup can leave partial configuration or hook changes. Review setup again before retrying.`,
      );
    } finally {
      const id = requestId.current;
      requestId.current = undefined;
      setSettingUp(false);
      setSetupReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  const pull = async () => {
    if (!review) return;
    setPending(true);
    setError('');
    setNotice('');
    setProgress('Downloading LFS objects…');
    setServerLocks(undefined);
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      requestId.current = id;
      useRepository.setState({ busy: id });
      setDownloading(true);
      const result = await window.openkraken.request({
        id,
        method: 'lfsPull',
        repoId,
        token: review.token,
        ...(review.requiresLocalOptIn ? { allowLocal } : {}),
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('LFS download cancelled.');
      if (result.kind === 'lfsState') {
        setState(result.state);
        setNotice('LFS pull finished. Check any remaining pointer or missing entries.');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Some objects or files may already have changed. Refresh local state before retrying.`,
      );
    } finally {
      const id = requestId.current;
      requestId.current = undefined;
      setDownloading(false);
      setReview(undefined);
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };
  const refreshLocks = async () => {
    setupReviewed.current = false;
    lockReviewed.current = false;
    unlockReviewed.current = false;
    setPending(true);
    setCheckingLocks(true);
    setServerLocks(undefined);
    setError('');
    setNotice('');
    reviewed.current = false;
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      const id = crypto.randomUUID();
      requestId.current = id;
      useRepository.setState({ busy: id });
      const result = await window.openkraken.request({ id, method: 'lfsLocks', repoId, remote });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'cancelled') throw new Error('Server lock refresh cancelled.');
      if (result.kind === 'lfsLocks') {
        setServerLocks(result.state);
        setState(
          (current) => current && { ...current, locks: result.state.locks, lockError: undefined },
        );
        setNotice('Server locks checked.');
      }
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : String(error)} Server lock state is unknown; cached locks may be stale.`,
      );
    } finally {
      const id = requestId.current;
      requestId.current = undefined;
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      setCheckingLocks(false);
      setPending(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="reference-dialog lfs-dialog"
      aria-label="Git LFS"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) {
          if (unlockReview) setUnlockReview(undefined);
          else if (lockReview) setLockReview(undefined);
          else if (setupReview) setSetupReview(undefined);
          else if (review) setReview(undefined);
          else close();
        }
      }}
    >
      <h2>Git LFS</h2>
      <p>
        Large files are stored as pointers in Git. Refresh local state reads files and cached locks.
        Review download before fetching objects and filling unchanged pointers or missing files.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {pending &&
        !downloading &&
        !checkingLocks &&
        !settingUp &&
        !locking &&
        !unlocking &&
        !notice &&
        !error && <p role="status">Inspecting LFS state…</p>}
      {settingUp && (
        <div>
          <p role="status">Setting up LFS…</p>
          <button onClick={() => void useRepository.getState().cancel()}>Cancel setup</button>
        </div>
      )}
      {locking && (
        <div>
          <p role="status">Acquiring LFS lock…</p>
          <button
            onClick={() => {
              if (requestId.current) void window.openkraken.cancel(requestId.current);
            }}
          >
            Cancel lock
          </button>
        </div>
      )}
      {lockReview && (
        <fieldset disabled={pending}>
          <legend>Review LFS lock</legend>
          <p>File: {lockReview.path}</p>
          <p>Remote: {lockReview.remote}</p>
          <p className="lfs-endpoint">Endpoint: {lockReview.endpoint}</p>
          <p>
            Transport: {transportLabels[lockReview.transport]}
            {lockReview.customTransfers.length ? ` (${lockReview.customTransfers.join(', ')})` : ''}
          </p>
          {!lockReview.trackedByLfs && (
            <p>This tracked file does not currently have a Git LFS filter attribute.</p>
          )}
          {lockReview.existingLock && (
            <p>
              Cached lock already reported for this path (
              {lockReview.existingLock.owner ?? 'Unknown owner'}). The server will validate lock
              ownership.
            </p>
          )}
          <p>
            Acquire a server lock for this tracked file so other contributors are warned before
            pushing updates.
          </p>
          <div className="dialog-actions">
            <button onClick={() => void confirmLock()}>Acquire lock</button>
            <button ref={cancelLockReview} onClick={() => setLockReview(undefined)}>
              Cancel lock review
            </button>
          </div>
        </fieldset>
      )}
      {unlocking && (
        <div>
          <p role="status">Releasing LFS lock…</p>
          <button
            onClick={() => {
              if (requestId.current) void window.openkraken.cancel(requestId.current);
            }}
          >
            Cancel unlock
          </button>
        </div>
      )}
      {unlockReview && (
        <fieldset disabled={pending}>
          <legend>Review LFS unlock</legend>
          {unlockReview.path && <p>File: {unlockReview.path}</p>}
          {unlockReview.lockId && (
            <p>
              Lock ID: <code>{unlockReview.lockId}</code>
            </p>
          )}
          {unlockReview.owner && <p>Reported owner: {unlockReview.owner}</p>}
          <p>Remote: {unlockReview.remote}</p>
          <p className="lfs-endpoint">Endpoint: {unlockReview.endpoint}</p>
          <p>
            Transport: {transportLabels[unlockReview.transport]}
            {unlockReview.customTransfers.length
              ? ` (${unlockReview.customTransfers.join(', ')})`
              : ''}
          </p>
          {unlockReview.warnings.map((warning, index) => (
            <p key={index} role="alert">
              {warning}
            </p>
          ))}
          <label>
            <input
              type="checkbox"
              checked={forceUnlock}
              onChange={(event) => setForceUnlock(event.target.checked)}
            />{' '}
            Force unlock (--force)
          </label>
          <p>
            {unlockReview.forceRecommended
              ? 'Warning: force unlock overrides local modification or server ownership checks and can cause conflicting edits.'
              : 'Enable only to override local modification or another owner’s lock.'}
          </p>
          <div className="dialog-actions">
            <button
              className={forceUnlock ? 'danger' : undefined}
              onClick={() => void confirmUnlock()}
            >
              Release lock
            </button>
            <button ref={cancelUnlockReview} onClick={() => setUnlockReview(undefined)}>
              Cancel unlock review
            </button>
          </div>
        </fieldset>
      )}
      {setupReview && (
        <fieldset disabled={pending}>
          <legend>Review LFS setup</legend>
          <p>
            Install native LFS filters for{' '}
            {setupReview.scope === 'worktree'
              ? 'this worktree'
              : 'this repository and its linked worktrees'}
            .
          </p>
          <p>
            {setupReview.skipSmudge
              ? 'Leave LFS pointers during future checkouts. Use Review download to get content.'
              : 'Download LFS content during future checkouts when needed.'}
          </p>
          <p>
            Filter configuration: <code>{setupReview.configPath}</code>
          </p>
          <p>
            Hook directory: <code>{setupReview.hooksPath}</code>
          </p>
          <p>
            Install or update the four standard LFS hooks. This directory may be shared by other
            worktrees or repositories. Custom hooks must be integrated manually.
          </p>
          <p>
            Git LFS may also update repository-local LFS metadata. Global Git configuration,
            tracking patterns and existing checkout files are retained. Setup does not download
            objects and has no Undo.
          </p>
          <div className="dialog-actions">
            <button onClick={() => void install()}>Apply LFS setup</button>
            <button ref={cancelSetup} onClick={() => setSetupReview(undefined)}>
              Cancel setup review
            </button>
          </div>
        </fieldset>
      )}
      {checkingLocks && (
        <div>
          <p role="status">Checking server locks…</p>
          <button
            onClick={() => {
              if (requestId.current) void window.openkraken.cancel(requestId.current);
            }}
          >
            Cancel lock refresh
          </button>
        </div>
      )}
      {downloading && (
        <div>
          <p role="status">{progress}</p>
          <button
            onClick={() => {
              if (requestId.current) void window.openkraken.cancel(requestId.current);
            }}
          >
            Cancel download
          </button>
        </div>
      )}
      {review && (
        <fieldset disabled={pending}>
          <legend>Review LFS download</legend>
          <p>Remote: {review.remote}</p>
          <p className="lfs-endpoint">Endpoint: {review.endpoint}</p>
          <p>
            Transport: {transportLabels[review.transport]}
            {review.customTransfers.length ? ` (${review.customTransfers.join(', ')})` : ''}
          </p>
          {review.customTransfers.length > 0 && (
            <p>
              Git LFS will use the configured custom transfer agent(s):{' '}
              {review.customTransfers.join(', ')}.
            </p>
          )}
          <p>
            Download objects for the current checkout and fill unchanged pointers or missing files.
            Local edits are preserved. The server may supply separate object download URLs. A
            failure or cancellation can leave partial downloads or checkouts; there is no Undo.
          </p>
          <p>
            Configured download filters apply.
            {review.filters.length
              ? ` ${review.filters.join(' · ')}`
              : ' No include/exclude filters are reported.'}
          </p>
          <p>{review.files.length.toLocaleString()} known LFS files; filters may exclude some.</p>
          <ul aria-label="Reviewed LFS objects">
            {review.files.slice(0, visible).map((file) => (
              <li key={`${file.path}:${file.oid}`}>
                <h4>{file.path}</h4>
                <p>
                  {file.size.toLocaleString()} bytes · <code>{file.oid}</code>
                </p>
                <p>{file.downloaded ? 'Object available locally' : 'Object missing locally'}</p>
              </li>
            ))}
          </ul>
          {review.files.length > visible && (
            <button onClick={() => setVisible(visible + 200)}>Show more reviewed objects</button>
          )}
          {review.requiresLocalOptIn && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={allowLocal}
                  onChange={(event) => setAllowLocal(event.target.checked)}
                />{' '}
                Allow local-file LFS transfer
              </label>
              <p>Enable only if you trust this local LFS repository path.</p>
            </>
          )}
          <div className="dialog-actions">
            <button onClick={() => void pull()}>Download and check out</button>
            <button ref={cancelReview} onClick={() => setReview(undefined)}>
              Cancel review
            </button>
          </div>
        </fieldset>
      )}
      {state && !state.available && (
        <p>
          Git LFS is not available to OpenKraken. Install Git LFS, then restart OpenKraken and
          refresh. Pointer comparisons remain available.
        </p>
      )}
      {state?.available && (
        <>
          <p>{state.version}</p>
          <h3>Tracked files</h3>
          {!state.files.length && (
            <p>No LFS pointers were found in the current checkout’s index or HEAD.</p>
          )}
          <ul aria-label="LFS tracked files">
            {state.files.slice(0, visible).map((file) => (
              <li key={`${file.path}:${file.oid}`}>
                <h4>{file.path}</h4>
                <p>
                  {file.size.toLocaleString()} bytes · SHA-256 <code>{file.oid}</code>
                </p>
                <p>
                  {file.checkout ? 'Full content checked out' : 'Pointer or missing working file'} ·{' '}
                  {file.downloaded ? 'Object available locally' : 'Object missing locally'}
                </p>
                <p>
                  {serverLocks
                    ? owners.has(file.path)
                      ? `Lock reported at last check: ${owners.get(file.path)!.join(', ')}`
                      : 'No lock reported at last check'
                    : (owners.has(file.path)
                        ? `Cached lock: ${owners.get(file.path)!.join(', ')}`
                        : 'No cached lock') + ' · Server lock state unknown'}
                </p>
                <button
                  disabled={pending || anyReview || !remote}
                  onClick={(event) => {
                    lockTriggerFocus.current = event.currentTarget;
                    void prepareLock(file.path);
                  }}
                >
                  Lock file
                </button>{' '}
                <button
                  disabled={pending || anyReview || !remote}
                  onClick={(event) => {
                    unlockTriggerFocus.current = event.currentTarget;
                    void prepareUnlock({ path: file.path });
                  }}
                >
                  Unlock file
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (lockPathInput.trim()) void prepareLock(lockPathInput.trim());
            }}
          >
            <label>
              Lock tracked file path{' '}
              <input
                value={lockPathInput}
                disabled={pending || anyReview || !remote}
                maxLength={4096}
                placeholder="path/to/file.bin"
                onChange={(event) => setLockPathInput(event.target.value)}
              />
            </label>{' '}
            <button
              disabled={pending || anyReview || !remote || !lockPathInput.trim()}
              onClick={(event) => {
                lockTriggerFocus.current = event.currentTarget;
              }}
            >
              Review lock
            </button>
          </form>
          {serverLocks && (
            <section aria-label="Server LFS locks">
              <h3>Server locks at last check</h3>
              <p>Remote: {serverLocks.remote}</p>
              <p className="lfs-endpoint">Endpoint: {serverLocks.endpoint}</p>
              <p>
                Transport: {transportLabels[serverLocks.transport]}
                {serverLocks.customTransfers.length
                  ? ` (${serverLocks.customTransfers.join(', ')})`
                  : ''}
              </p>
              <p>
                Checked{' '}
                <time dateTime={serverLocks.checkedAt}>
                  {new Date(serverLocks.checkedAt).toLocaleString()}
                </time>
                . Ownership can change after this check.
              </p>
              {!serverLocks.locks.length && (
                <p>No locks were reported by this server at the last check.</p>
              )}
              <ul aria-label="Server lock results">
                {serverLocks.locks.slice(0, visible).map((lock) => (
                  <li key={lock.id}>
                    <h4>{lock.path}</h4>
                    <p>
                      {lock.owner ?? 'Unknown owner'}
                      {lock.lockedAt ? ` · ${lock.lockedAt}` : ''}
                    </p>
                    <button
                      disabled={pending || anyReview || !remote}
                      onClick={(event) => {
                        unlockTriggerFocus.current = event.currentTarget;
                        void prepareUnlock({ lockId: lock.id, path: lock.path });
                      }}
                    >
                      Unlock lock
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <h3>Cached locks</h3>
          <p>
            These are the last locks cached by Git LFS. Server ownership may have changed; an empty
            cache does not establish that files are unlocked.
          </p>
          {state.lockError && <p role="alert">Cached locks could not be read: {state.lockError}</p>}
          {!state.lockError && !state.locks.length && <p>No cached locks.</p>}
          <ul aria-label="Cached LFS locks">
            {state.locks.slice(0, visible).map((lock) => (
              <li key={lock.id}>
                <h4>{lock.path}</h4>
                <p>
                  {lock.owner ?? 'Unknown owner'}
                  {lock.lockedAt ? ` · ${lock.lockedAt}` : ''}
                </p>
                <button
                  disabled={pending || anyReview || !remote}
                  onClick={(event) => {
                    unlockTriggerFocus.current = event.currentTarget;
                    void prepareUnlock({ lockId: lock.id, path: lock.path });
                  }}
                >
                  Unlock lock
                </button>
              </li>
            ))}
          </ul>
          {(state.files.length > visible ||
            state.locks.length > visible ||
            (serverLocks?.locks.length ?? 0) > visible) && (
            <button onClick={() => setVisible(visible + 200)}>Show more LFS entries</button>
          )}
        </>
      )}
      {state?.available && (
        <label>
          LFS remote{' '}
          <select
            aria-label="LFS remote"
            disabled={pending || anyReview}
            value={remote}
            onChange={(event) => {
              setRemote(event.target.value);
              setServerLocks(undefined);
              setNotice('');
              setError('');
            }}
          >
            {remotes.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="dialog-actions">
        <label>
          <input
            type="checkbox"
            checked={skipSmudge}
            disabled={pending || anyReview || !state?.available}
            onChange={(event) => setSkipSmudge(event.target.checked)}
          />{' '}
          Leave pointers during checkout
        </label>
        <button
          ref={setupButton}
          disabled={pending || anyReview || !state?.available}
          onClick={() => void prepareSetup()}
        >
          Review local setup
        </button>
        <button
          disabled={pending || anyReview || !state?.available || !remote}
          onClick={(event) => {
            refreshFocus.current = event.currentTarget;
            void refreshLocks();
          }}
        >
          Refresh server locks
        </button>
        <button
          ref={reviewButton}
          disabled={pending || anyReview || !state?.available || !state.files.length || !remote}
          onClick={() => void prepare()}
        >
          Review download
        </button>
        <button
          ref={refreshButton}
          disabled={pending || anyReview}
          onClick={(event) => {
            refreshFocus.current = event.currentTarget;
            void load();
          }}
        >
          Refresh local state
        </button>
        <button disabled={pending} onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}
export function LfsControl() {
  const { messages } = useMessages();
  const { snapshot, busy, syncing } = useRepository();
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommandButton
        command="repository.lfs"
        disabled={!snapshot || snapshot.repository.isBare || (!!busy && !syncing)}
        onClick={() => setOpen(true)}
      >
        {messages.gitLfsButton}
      </CommandButton>
      {open && snapshot && (
        <LfsDialog repoId={snapshot.repository.id} close={() => setOpen(false)} />
      )}
    </>
  );
}
