import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiscoveredRepository } from '@openkraken/ipc-contract';
import { useRepository } from './store.js';

export function DiscoverDialog({ onClose }: { onClose: () => void }) {
  const { busy: active, syncing, run } = useRepository();
  const busy = syncing ? undefined : active;
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef(document.activeElement);
  const restoreFocus = useRef(true);
  const alive = useRef(true);
  const activeRequest = useRef<string | undefined>(undefined);
  const started = useRef(false);

  const [scanning, setScanning] = useState(false);
  const [openingId, setOpeningId] = useState<string>();
  const [root, setRoot] = useState<string>();
  const [repositories, setRepositories] = useState<DiscoveredRepository[]>();
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState('');

  const cancelScan = useCallback(() => {
    const id = activeRequest.current;
    if (id) void window.openkraken.cancel(id);
  }, []);

  const startScan = useCallback(async () => {
    if (activeRequest.current) return;
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setScanning(true);
    setCancelled(false);
    setError(undefined);
    try {
      const result = await window.openkraken.request({ id, method: 'discover' });
      if (!alive.current || activeRequest.current !== id) return;
      if (result.kind === 'cancelled') {
        setCancelled(true);
      } else if (result.kind === 'error') {
        setError(result.message);
      } else if (result.kind === 'discovery') {
        setRoot(result.root);
        setRepositories(result.repositories ?? []);
        setFilter('');
      }
    } catch (reason) {
      if (!alive.current || activeRequest.current !== id) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (activeRequest.current === id) activeRequest.current = undefined;
      if (alive.current) setScanning(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    if (!started.current) {
      started.current = true;
      void startScan();
    }
    return () => {
      alive.current = false;
      cancelScan();
      if (
        restoreFocus.current &&
        previousFocus.current instanceof HTMLElement &&
        previousFocus.current.isConnected
      )
        previousFocus.current.focus();
    };
  }, [cancelScan, startScan]);

  const close = () => {
    if (openingId) return;
    cancelScan();
    onClose();
  };

  const openRepository = async (repo: DiscoveredRepository) => {
    if (openingId || busy || scanning) return;
    setOpeningId(repo.id);
    setError(undefined);
    const before = useRepository.getState().snapshot?.cursor;
    await run({
      id: crypto.randomUUID(),
      method: 'openDiscoveredRepository',
      discoveryId: repo.id,
    });
    if (!alive.current) return;
    const state = useRepository.getState();
    if (!state.error && state.snapshot && state.snapshot.cursor !== before) {
      restoreFocus.current = false;
      onClose();
      return;
    }
    if (state.error) setError(state.error);
    setOpeningId(undefined);
  };

  const visible = useMemo(() => {
    if (!repositories) return [];
    const query = filter.trim().toLocaleLowerCase();
    if (!query) return repositories;
    return repositories.filter(
      (repo) =>
        repo.name.toLocaleLowerCase().includes(query) ||
        repo.relativePath.toLocaleLowerCase().includes(query) ||
        repo.path.toLocaleLowerCase().includes(query),
    );
  }, [repositories, filter]);

  return (
    <dialog
      ref={dialog}
      className="working-diff discover-dialog"
      aria-label="Discover repositories"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="diff-heading">
        <div>
          <h2>Discover repositories</h2>
          <p>Scan a local folder to find Git repositories and open them in one click.</p>
        </div>
        <button disabled={!!openingId} onClick={close}>
          Close
        </button>
      </div>
      <div className="diff-actions discover-actions">
        {scanning ? (
          <>
            <span role="status">Scanning folder for repositories…</span>
            <button onClick={cancelScan}>Cancel scan</button>
          </>
        ) : (
          <button
            className="primary"
            disabled={!!openingId || !!busy}
            onClick={() => void startScan()}
          >
            {repositories ? 'Scan another folder' : 'Choose folder to scan'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!scanning && cancelled && <p role="status">Folder scan cancelled.</p>}
      {!scanning && repositories !== undefined && (
        <>
          <p className="discover-summary" role="status">
            <strong>
              {repositories.length} {repositories.length === 1 ? 'repository' : 'repositories'}{' '}
              found
            </strong>
            {root && (
              <>
                {' '}
                in <code>{root}</code>
              </>
            )}
          </p>
          {repositories.length === 0 ? (
            <p className="muted">
              No Git repositories were found in this folder (scanned up to 2 levels deep).
            </p>
          ) : (
            <>
              <label className="discover-filter">
                Filter discovered repositories
                <input
                  type="search"
                  value={filter}
                  maxLength={256}
                  placeholder="Filter by name or path…"
                  disabled={!!openingId}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
              {visible.length === 0 ? (
                <p className="muted">No discovered repositories match your filter.</p>
              ) : (
                <ul className="discover-list" aria-label="Discovered repositories">
                  {visible.map((repo) => (
                    <li key={repo.id} className="discover-item">
                      <div className="discover-item-info">
                        <strong>{repo.name}</strong>
                        <code title={repo.path}>{repo.relativePath}</code>
                        {repo.relativePath !== repo.path && (
                          <small className="muted" title={repo.path}>
                            {repo.path}
                          </small>
                        )}
                      </div>
                      <button
                        className="primary"
                        disabled={!!openingId || !!busy}
                        aria-label={`Open ${repo.relativePath === '.' ? repo.name : repo.relativePath}`}
                        onClick={() => void openRepository(repo)}
                      >
                        {openingId === repo.id ? 'Opening…' : 'Open'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </dialog>
  );
}
