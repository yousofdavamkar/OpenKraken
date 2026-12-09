import { diffButtonId } from './repository-commands.js';
import { CommandButton } from './commands.js';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type {
  Request,
  StatusEntry,
  WorkingState,
  WorkingDiff,
  WorkingComparisonOptions,
  DiscardPreview,
  ConflictPreview,
} from '@openkraken/ipc-contract';
import {
  elementMenuPoint,
  isContextMenuKey,
  openContextMenu,
  pointerMenuPoint,
  type MenuPoint,
} from './context-menu.js';
import { ConflictEditor } from './conflict-editor.js';
import { OperationPanel } from './operation.js';
import { DiscardDialog } from './discard-dialog.js';
import { WorkingDiffDialog } from './working-diff.js';
import { useRepository, waitForBackground } from './store.js';
import { useMessages } from './messages.js';
import { registerCommitMessageInserter, useCommitDraft } from './commit-draft.js';
import { AiActionDialog, isAiReady, useAiAssistant } from './ai-assistant.js';
const WorkingFileDraftList = lazy(() =>
  import('./working-file-draft-list.js').then((module) => ({
    default: module.WorkingFileDraftList,
  })),
);
const WorkingFileEditor = lazy(() =>
  import('./working-file-editor.js').then((module) => ({ default: module.WorkingFileEditor })),
);
const FileComparisonDialog = lazy(() =>
  import('./file-comparison.js').then((module) => ({ default: module.FileComparisonDialog })),
);
export function WorkingTreePanel() {
  const { messages } = useMessages();
  const snapshot = useRepository((s) => s.snapshot);
  const busy = useRepository((s) => (s.syncing ? undefined : s.busy));
  const state = useRepository((s) => s.workingState);
  const [comparison, setComparison] = useState<WorkingComparisonOptions>();
  const [draftCheckout, setDraftCheckout] = useState<string>();
  const [editorPath, setEditorPath] = useState<string>();
  const [discard, setDiscard] = useState<{ preview: DiscardPreview; paths: string[] }>();
  const [conflict, setConflict] = useState<ConflictPreview>();
  const [preview, setPreview] = useState<WorkingDiff>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const [aiCommitOpen, setAiCommitOpen] = useState(false);
  const aiState = useAiAssistant((store) => store.state);
  const aiReady = isAiReady(aiState);
  const previewSequence = useRef(0);
  const setState = (state: WorkingState) => useRepository.setState({ workingState: state });
  const commitDraft = useCommitDraft(snapshot?.repository.id);
  const { message, amendMessage: amendText, amend, amendHead, sign } = commitDraft.draft;
  const templateLoaded = useRef(false);
  const draftVersion = useRef(0);
  useEffect(() => {
    if (state && commitDraft.ready && !templateLoaded.current) {
      templateLoaded.current = true;
      if (!commitDraft.restored && state.messageTemplate && !message)
        commitDraft.change({ message: state.messageTemplate });
    }
  }, [state, commitDraft, message]);
  const [error, setError] = useState<string>();
  const repoId = snapshot?.repository.id,
    cursor = snapshot?.cursor,
    isBare = snapshot?.repository.isBare ?? false;
  const insertPrefixRef = useRef(commitDraft.insertPrefix);
  insertPrefixRef.current = commitDraft.insertPrefix;
  useEffect(() => {
    if (!repoId || isBare) return;
    return registerCommitMessageInserter((prefix) => {
      draftVersion.current++;
      return insertPrefixRef.current(prefix);
    });
  }, [repoId, isBare]);
  useEffect(() => {
    let live = true;
    if (repoId)
      void window.openkraken
        .request({ id: crypto.randomUUID(), method: 'workingState', repoId })
        .then((result) => {
          if (!live) return;
          if (result.kind === 'workingState') setState(result.state);
          if (result.kind === 'error') setError(result.message);
        })
        .catch((e: unknown) => {
          if (live) setError(String(e));
        });
    return () => {
      live = false;
    };
  }, [repoId, cursor]);
  if (!snapshot || !repoId) return null;
  const mutate = async (request: Request, onSuccess?: () => void) => {
    if (useRepository.getState().syncing) await waitForBackground();
    if (useRepository.getState().snapshot?.repository.id !== repoId) return false;
    if (useRepository.getState().busy) return false;
    let success = false;
    useRepository.setState({ busy: request.id });
    setError(undefined);
    try {
      const result = await window.openkraken.request(request);
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'workingState') {
        setState(result.state);
        success = true;
        onSuccess?.();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      useRepository.setState({ busy: undefined });
      if (useRepository.getState().snapshot?.repository.id === repoId)
        if (request.method === 'undo')
          await useRepository
            .getState()
            .run({ id: crypto.randomUUID(), method: 'refresh', repoId });
        else await useRepository.getState().refreshStatus(false);
    }
    return success;
  };
  const showDiff = async (pathBytes: string, side: 'worktree' | 'index') => {
    const sequence = ++previewSequence.current;
    setPreviewBusy(true);
    setError(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'diff',
        repoId,
        pathBytes,
        side,
      });
      if (sequence !== previewSequence.current) return;
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'diff') setPreview(result.diff);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (sequence === previewSequence.current) setPreviewBusy(false);
    }
  };
  const showConflict = async (pathBytes: string) => {
    setPreviewBusy(true);
    setError(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'conflictPreview',
        repoId,
        pathBytes,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'conflictPreview') setConflict(result.preview);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPreviewBusy(false);
    }
  };
  const reviewDiscard = async (paths: string[]) => {
    setPreviewBusy(true);
    setError(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'discardPreview',
        repoId,
        paths,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'discardPreview') setDiscard({ preview: result.preview, paths });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewBusy(false);
    }
  };
  const openExternalEditor = async (pathBytes: string) => {
    setError(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'openInExternalEditor',
        repoId,
        pathBytes,
      });
      if (result.kind === 'error') throw new Error(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const openExternalDiff = async (pathBytes: string, side: 'worktree' | 'index') => {
    setError(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'openInExternalDiff',
        repoId,
        pathBytes,
        side,
      });
      if (result.kind === 'error') throw new Error(result.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const status = state?.status ?? snapshot.status;
  const staged = status.entries.filter((e) => e.kind !== 'untracked' && e.index !== '.');
  const unstaged = status.entries.filter((e) => e.kind === 'untracked' || e.worktree !== '.');
  const files = (action: 'stage' | 'unstage', paths: string[]) =>
    void mutate({ id: crypto.randomUUID(), method: 'files', repoId, action, paths });
  const openFileMenu = (entry: StatusEntry, action: 'stage' | 'unstage', point?: MenuPoint) => {
    const side: 'worktree' | 'index' = action === 'stage' ? 'worktree' : 'index';
    const canResolve = side === 'worktree' && entry.kind === 'conflict' && !busy && !previewBusy;
    const canStage = side === 'worktree' && !busy;
    const canUnstage = side === 'index' && !busy;
    const canViewDiff = !busy && !previewBusy;
    const canCompare = !busy && !previewBusy;
    const canEdit =
      !busy &&
      !previewBusy &&
      entry.kind !== 'conflict' &&
      !entry.submodule.startsWith('S') &&
      state?.operation?.kind === 'none';
    const canDiscard =
      side === 'worktree' &&
      !busy &&
      !previewBusy &&
      entry.kind !== 'conflict' &&
      !entry.submodule.startsWith('S');
    void openContextMenu(
      {
        kind: 'workingFile',
        path: entry.path,
        side,
        canResolve,
        canStage,
        canUnstage,
        canViewDiff,
        canCompare,
        canEdit,
        canDiscard,
      },
      point,
    ).then((chosen) => {
      if (!chosen || useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (chosen === 'workingFile.resolve' && canResolve) void showConflict(entry.pathBytes);
      else if (chosen === 'workingFile.stage' && canStage) files('stage', [entry.pathBytes]);
      else if (chosen === 'workingFile.unstage' && canUnstage) files('unstage', [entry.pathBytes]);
      else if (chosen === 'workingFile.viewDiff' && canViewDiff)
        void showDiff(entry.pathBytes, side);
      else if (chosen === 'workingFile.compare' && canCompare)
        setComparison({ pathBytes: entry.pathBytes, side });
      else if (chosen === 'workingFile.edit' && canEdit) {
        setError(undefined);
        setEditorPath(entry.pathBytes);
      } else if (chosen === 'workingFile.discard' && canDiscard)
        void reviewDiscard([entry.pathBytes]);
    });
  };
  return (
    <section aria-label="Working tree">
      <OperationPanel key={repoId} />
      {conflict && (
        <ConflictEditor
          key={`${repoId}:${conflict.token}`}
          repoId={repoId}
          document={conflict}
          busy={!!busy}
          error={error}
          close={() => setConflict(undefined)}
          resolve={(options) =>
            mutate({ id: crypto.randomUUID(), method: 'resolveConflict', repoId, options })
          }
        />
      )}

      {discard && (
        <DiscardDialog
          preview={discard.preview}
          busy={!!busy}
          error={error}
          onClose={() => setDiscard(undefined)}
          onCancel={() => void useRepository.getState().cancel()}
          onApply={() => {
            void mutate({
              id: crypto.randomUUID(),
              method: 'discard',
              repoId,
              paths: discard.paths,
              token: discard.preview.token,
            }).then((ok) => {
              if (ok) setDiscard(undefined);
            });
          }}
        />
      )}
      {draftCheckout === repoId && (
        <Suspense fallback={<p role="status">Loading file drafts…</p>}>
          <WorkingFileDraftList
            key={repoId}
            repoId={repoId}
            onClose={() => setDraftCheckout(undefined)}
          />
        </Suspense>
      )}
      {editorPath && (
        <Suspense fallback={<p role="status">Opening editor…</p>}>
          <WorkingFileEditor
            key={`${repoId}:${editorPath}`}
            repoId={repoId}
            pathBytes={editorPath}
            busy={!!busy}
            error={error}
            onClose={() => {
              setEditorPath(undefined);
              setError(undefined);
            }}
            onSave={(options) =>
              mutate({ id: crypto.randomUUID(), method: 'saveWorkingFile', repoId, options })
            }
          />
        </Suspense>
      )}
      {comparison && (
        <Suspense fallback={<p role="status">Opening comparison…</p>}>
          <FileComparisonDialog
            repoId={repoId}
            options={comparison}
            onClose={() => setComparison(undefined)}
            onSelectLines={() => {
              setComparison(undefined);
              void showDiff(comparison.pathBytes, comparison.side);
            }}
          />
        </Suspense>
      )}
      {preview && (
        <WorkingDiffDialog
          key={preview.token}
          diff={preview}
          busy={!!busy}
          error={error}
          onInspect={() => {
            setComparison({ pathBytes: preview.pathBytes, side: preview.side });
            setPreview(undefined);
          }}
          onClose={() => setPreview(undefined)}
          onDiscard={
            preview.side === 'worktree'
              ? (lines) => {
                  void mutate({
                    id: crypto.randomUUID(),
                    method: 'discardLines',
                    repoId,
                    options: {
                      pathBytes: preview.pathBytes,
                      token: preview.token,
                      lines,
                    },
                  }).then((ok) => {
                    if (ok) setPreview(undefined);
                  });
                }
              : undefined
          }
          onApply={(lines) => {
            void mutate({
              id: crypto.randomUUID(),
              method: 'patch',
              repoId,
              options: {
                pathBytes: preview.pathBytes,
                side: preview.side,
                token: preview.token,
                lines,
              },
            }).then((ok) => {
              if (ok) setPreview(undefined);
            });
          }}
        />
      )}
      <h2>
        {messages.workingTreeHeading} <span>{status.entries.length}</span>
      </h2>
      {snapshot.repository.isBare ? (
        <p className="muted">{messages.bareRepository}</p>
      ) : (
        <>
          <div className="working-actions">
            <button disabled={!!busy} onClick={() => setDraftCheckout(repoId)}>
              {messages.savedFileDraftsButton}
            </button>
            <CommandButton
              command="worktree.undo"
              disabled={!!busy || !state?.undo}
              title={state?.undo?.label}
              onClick={() => void mutate({ id: crypto.randomUUID(), method: 'undo', repoId })}
            >
              {messages.undoButton}
            </CommandButton>
            <CommandButton
              command="worktree.redo"
              disabled={!!busy || !state?.redo}
              title={state?.redo?.label}
              onClick={() =>
                void mutate({ id: crypto.randomUUID(), method: 'undo', repoId, redo: true })
              }
            >
              {messages.redoButton}
            </CommandButton>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {(
            [
              ['Unstaged', unstaged, 'stage'],
              ['Staged', staged, 'unstage'],
            ] as const
          ).map(([title, entries, action]) => (
            <section key={title} aria-label={title}>
              <div className="working-heading">
                <h3>
                  {title} ({entries.length})
                </h3>
                <button
                  disabled={!!busy || !entries.length}
                  onClick={() =>
                    files(
                      action,
                      entries.map((e) => e.pathBytes),
                    )
                  }
                >
                  {action === 'stage' ? 'Stage all' : 'Unstage all'}
                </button>
              </div>
              {entries.map((entry) => (
                <div
                  className="working-file"
                  key={entry.pathBytes}
                  data-working-file={entry.path}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openFileMenu(entry, action, pointerMenuPoint(event));
                  }}
                  onKeyDown={(event) => {
                    if (!isContextMenuKey(event)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    openFileMenu(entry, action, elementMenuPoint(event.currentTarget));
                  }}
                >
                  <div className="status-entry">
                    <code className={entry.kind === 'conflict' ? 'conflict' : ''}>
                      {entry.index}
                      {entry.worktree}
                    </code>
                    <span title={entry.path}>
                      {entry.path}
                      {entry.origPath && <small>from {entry.origPath}</small>}
                    </span>
                  </div>
                  {entry.kind === 'conflict' && action === 'stage' && (
                    <button
                      disabled={!!busy || previewBusy}
                      aria-label={`Resolve ${entry.path}`}
                      onClick={() => void showConflict(entry.pathBytes)}
                    >
                      Resolve
                    </button>
                  )}
                  <button
                    disabled={!!busy || previewBusy}
                    id={diffButtonId(
                      repoId,
                      action === 'stage' ? 'worktree' : 'index',
                      entry.pathBytes,
                    )}
                    aria-label={`View ${action === 'stage' ? 'unstaged' : 'staged'} ${entry.path}`}
                    onClick={() =>
                      void showDiff(entry.pathBytes, action === 'stage' ? 'worktree' : 'index')
                    }
                  >
                    View changes
                  </button>{' '}
                  <button
                    disabled={!!busy}
                    aria-label={`${action === 'stage' ? 'Stage' : 'Unstage'} ${entry.path}`}
                    onClick={() => files(action, [entry.pathBytes])}
                  >
                    {action === 'stage' ? 'Stage' : 'Unstage'}
                  </button>{' '}
                  <button
                    disabled={
                      !!busy ||
                      previewBusy ||
                      entry.kind === 'conflict' ||
                      entry.submodule.startsWith('S') ||
                      state?.operation?.kind !== 'none'
                    }
                    aria-label={`Edit ${entry.path}`}
                    onClick={() => {
                      setError(undefined);
                      setEditorPath(entry.pathBytes);
                    }}
                  >
                    Edit file
                  </button>{' '}
                  <button
                    disabled={!!busy || entry.submodule.startsWith('S')}
                    aria-label={`Open ${entry.path} in external editor`}
                    onClick={() => void openExternalEditor(entry.pathBytes)}
                  >
                    External editor
                  </button>{' '}
                  <button
                    disabled={!!busy || previewBusy || entry.submodule.startsWith('S')}
                    aria-label={`Open ${action === 'stage' ? 'unstaged' : 'staged'} diff for ${entry.path} in external diff tool`}
                    onClick={() =>
                      void openExternalDiff(
                        entry.pathBytes,
                        action === 'stage' ? 'worktree' : 'index',
                      )
                    }
                  >
                    External diff
                  </button>
                  {action === 'stage' && (
                    <button
                      className="danger"
                      aria-label={`Discard ${entry.path}`}
                      disabled={
                        !!busy ||
                        previewBusy ||
                        entry.kind === 'conflict' ||
                        entry.submodule.startsWith('S')
                      }
                      onClick={() => void reviewDiscard([entry.pathBytes])}
                    >
                      Discard
                    </button>
                  )}
                </div>
              ))}
            </section>
          ))}
          <form
            className="commit-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!state) return;
              const submittedVersion = draftVersion.current;
              await mutate(
                {
                  id: crypto.randomUUID(),
                  method: 'commit',
                  repoId,
                  options: {
                    message: amend ? amendText : message,
                    revision: state.revision,
                    amend,
                    ...(sign === 'default' ? {} : { sign: sign === 'on' }),
                  },
                },
                () => {
                  if (draftVersion.current !== submittedVersion) return;
                  commitDraft.change({
                    ...(amend ? {} : { message: '' }),
                    amendMessage: '',
                    amend: false,
                    amendHead: null,
                  });
                },
              );
            }}
          >
            <label>
              Commit message
              <textarea
                rows={5}
                aria-label="Commit message"
                maxLength={65536}
                disabled={!commitDraft.ready}
                value={amend ? amendText : message}
                onChange={(event) => {
                  draftVersion.current++;
                  commitDraft.change(
                    amend ? { amendMessage: event.target.value } : { message: event.target.value },
                  );
                }}
              />
            </label>
            {aiReady && (
              <CommandButton
                command="ai.commitMessage"
                type="button"
                disabled={!!busy || !commitDraft.ready || !staged.length}
                onClick={() => setAiCommitOpen(true)}
              >
                Generate commit message
              </CommandButton>
            )}
            <p role="status" aria-label="Commit draft status">
              {commitDraft.status}
            </p>
            {commitDraft.error && <p role="alert">{commitDraft.error}</p>}
            <label>
              <input
                type="checkbox"
                checked={amend}
                disabled={
                  !commitDraft.ready ||
                  !!busy ||
                  !state?.head.oid ||
                  (!!state.operation &&
                    state.operation.kind !== 'none' &&
                    !state.operation.editStopped)
                }
                onChange={(event) => {
                  draftVersion.current++;
                  commitDraft.change(
                    event.target.checked
                      ? {
                          amend: true,
                          amendMessage:
                            amendHead === state?.head.oid ? amendText : (state?.amendMessage ?? ''),
                          amendHead: state?.head.oid ?? null,
                        }
                      : { amend: false },
                  );
                }}
              />{' '}
              Amend last commit
            </label>
            {amend && amendHead !== state?.head.oid && (
              <p role="alert">HEAD changed. Turn Amend off and on to review the current commit.</p>
            )}
            <label>
              Signing
              <select
                aria-label="Signing"
                value={sign}
                disabled={!commitDraft.ready}
                onChange={(event) =>
                  commitDraft.change({ sign: event.target.value as 'default' | 'on' | 'off' })
                }
              >
                <option value="default">Git setting ({state?.signing ? 'on' : 'off'})</option>
                <option value="on">Sign with configured agent</option>
                <option value="off">Do not sign</option>
              </select>
            </label>
            {state?.commitWarning && <p role="alert">{state.commitWarning}</p>}
            <button
              className="primary"
              disabled={
                !!busy ||
                !state ||
                (!!state.operation &&
                  state.operation.kind !== 'none' &&
                  !(amend && state.operation.editStopped)) ||
                !(amend ? amendText : message).trim() ||
                (!amend && !staged.length) ||
                (amend && amendHead !== state.head.oid)
              }
            >
              {amend ? 'Amend commit' : 'Commit staged changes'}
            </button>
          </form>
          {!status.entries.length && (
            <div className="clean">
              <span>✓</span>
              <p>Working tree clean</p>
            </div>
          )}
          {aiCommitOpen && (
            <AiActionDialog
              target={{ action: 'commitMessage', repoId }}
              applyLabel="Insert into commit message"
              onApply={(output) => {
                if (output.action === 'commitMessage') {
                  draftVersion.current++;
                  commitDraft.change(
                    amend ? { amendMessage: output.message } : { message: output.message },
                  );
                }
              }}
              onClose={() => setAiCommitOpen(false)}
            />
          )}
        </>
      )}
    </section>
  );
}
