import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMessages } from './messages.js';
import {
  elementMenuPoint,
  isContextMenuKey,
  openContextMenu,
  pointerMenuPoint,
  type MenuPoint,
} from './context-menu.js';
const FileComparisonDialog = lazy(() =>
  import('./file-comparison.js').then((module) => ({ default: module.FileComparisonDialog })),
);
import type { ChangedFile, CommitFiles, CommitSignature } from '@openkraken/ipc-contract';

const signatureLabels: Record<CommitSignature['status'], string> = {
  valid: 'Verified',
  bad: 'Bad signature',
  'unknown-validity': 'Untrusted / Unknown validity',
  expired: 'Expired',
  'expired-key': 'Expired',
  'revoked-key': 'Revoked',
  'cannot-check': 'Key unavailable',
  unsigned: 'Unsigned',
};

function CommitSignatureBadge({ signature }: { signature: CommitSignature }) {
  const label = signatureLabels[signature.status];
  const primaryKey = signature.fingerprint ?? signature.keyId;
  const distinctKeyId =
    signature.keyId && signature.fingerprint && signature.keyId !== signature.fingerprint
      ? signature.keyId
      : undefined;
  return (
    <div
      className="commit-signature"
      data-testid="commit-signature"
      data-signature-status={signature.status}
      aria-label={`Commit signature: ${label}`}
    >
      <div className="commit-signature-header">
        <span className={`badge signature signature-${signature.status}`}>{label}</span>
        {signature.status === 'expired-key' && (
          <span className="signature-detail">Signing key expired</span>
        )}
        {signature.trust && signature.trust !== 'undefined' && (
          <span className="signature-detail">Trust: {signature.trust}</span>
        )}
      </div>
      {signature.signer && <p className="signature-meta">Signer: {signature.signer}</p>}
      {distinctKeyId && (
        <p className="signature-meta">
          Key ID: <code>{distinctKeyId}</code>
        </p>
      )}
      {primaryKey && (
        <p className="signature-meta">
          {distinctKeyId ? 'Fingerprint' : 'Key'}: <code>{primaryKey}</code>
        </p>
      )}
    </div>
  );
}
export function CommitFilesPanel({ repoId, oid }: { repoId: string; oid: string }) {
  const { messages } = useMessages();
  const [selected, setSelected] = useState<{
    pathBytes: string;
    initialHistory?: boolean;
    initialBlame?: boolean;
  }>();
  const [data, setData] = useState<CommitFiles>();
  const [parent, setParent] = useState<string>();
  const [error, setError] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setData(undefined);
    setSelected(undefined);
    setError('');
    void window.openkraken
      .request({ id, method: 'commitFiles', repoId, oid, parent })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') setError(result.message);
        if (result.kind === 'commitFiles') setData(result.files);
      })
      .catch((error: unknown) => {
        if (alive) setError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [repoId, oid, parent]);
  const virtual = useVirtualizer({
    count: data?.files.length ?? 0,
    getScrollElement: () => scroll.current,
    estimateSize: () => 36,
    overscan: 5,
  });
  const openFileMenu = (file: ChangedFile, point?: MenuPoint) => {
    const canBlame = file.status !== 'deleted' && !!file.newOid;
    void openContextMenu(
      {
        kind: 'commitFile',
        oid,
        path: file.path,
        hasParent: !!data?.parent,
        canBlame,
      },
      point,
    ).then((action) => {
      if (!action) return;
      if (action === 'commitFile.compare') setSelected({ pathBytes: file.pathBytes });
      else if (action === 'commitFile.fileHistory')
        setSelected({ pathBytes: file.pathBytes, initialHistory: true });
      else if (action === 'commitFile.blame' && canBlame)
        setSelected({ pathBytes: file.pathBytes, initialBlame: true });
    });
  };
  return (
    <section aria-label="Commit file changes">
      {data?.signature && <CommitSignatureBadge signature={data.signature} />}
      <h3>
        {messages.changedFilesHeading}
        {data && ` · ${data.files.length}`}
      </h3>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading changed files…</p>}
      {data && (
        <>
          {data.parents.length > 0 ? (
            <label>
              Compare parent
              <select
                aria-label="Compare parent"
                value={data.parent}
                onChange={(event) => setParent(event.target.value)}
              >
                {data.parents.map((oid, index) => (
                  <option key={oid} value={oid}>
                    Parent {index + 1} · {oid.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>Root commit · compared with an empty tree</p>
          )}
          {!data.files.length && <p>No file changes against this parent.</p>}
          <div ref={scroll} className="commit-files-scroll">
            <ol
              aria-label="Changed files"
              style={{
                height: virtual.getTotalSize(),
                position: 'relative',
                margin: 0,
                padding: 0,
                listStyle: 'none',
              }}
            >
              {virtual.getVirtualItems().map((row) => {
                const file = data.files[row.index]!;
                const label =
                  file.status === 'renamed' || file.status === 'copied'
                    ? `${file.oldPath} → ${file.newPath}`
                    : file.path;
                return (
                  <li
                    key={file.pathBytes}
                    className="commit-file-row"
                    data-commit-file={file.path}
                    style={{
                      position: 'absolute',
                      top: row.start,
                      height: row.size,
                      width: '100%',
                    }}
                    title={label}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openFileMenu(file, pointerMenuPoint(event));
                    }}
                    onKeyDown={(event) => {
                      if (!isContextMenuKey(event)) return;
                      event.preventDefault();
                      event.stopPropagation();
                      openFileMenu(file, elementMenuPoint(event.currentTarget));
                    }}
                  >
                    <span className="file-change-kind">{file.status}</span>
                    <button
                      aria-label={`Compare ${file.path}`}
                      onClick={() => setSelected({ pathBytes: file.pathBytes })}
                    >
                      <code>{label}</code>
                    </button>
                    {file.oldMode !== file.newMode && file.oldOid && file.newOid && (
                      <small>
                        {file.oldMode} → {file.newMode}
                      </small>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}
      {selected && data && (
        <Suspense fallback={<p role="status">Opening comparison…</p>}>
          <FileComparisonDialog
            key={`${data.parent}:${selected.pathBytes}:${selected.initialHistory ? 'h' : ''}:${selected.initialBlame ? 'b' : ''}`}
            repoId={repoId}
            options={{ commit: oid, parent: data.parent, pathBytes: selected.pathBytes }}
            initialHistory={selected.initialHistory}
            initialBlame={selected.initialBlame}
            onClose={() => setSelected(undefined)}
          />
        </Suspense>
      )}
    </section>
  );
}
