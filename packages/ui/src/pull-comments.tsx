import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ProviderPullComment, ProviderPullThread } from '@openkraken/ipc-contract';
import type { PullContext } from './pull-review.js';
import { pollNumberedPages, useProviderPoll } from './provider-polling.js';

function EditPullCommentDialog({
  context,
  comment,
  initialDraft,
  onSaveDraft,
  onEdited,
  close,
}: {
  context: PullContext;
  comment: ProviderPullComment;
  initialDraft?: string;
  onSaveDraft: (text: string | undefined) => void;
  onEdited: (comment: ProviderPullComment) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const bodyId = useId();
  const request = useRef<string | undefined>(undefined);
  const [body, setBody] = useState(initialDraft ?? comment.body);
  const [confirmed, setConfirmed] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const dirty = body !== comment.body;
  const leave = () => {
    if (busy) return;
    if (dirty || uncertain) setDiscard(true);
    else close();
  };

  const submit = async () => {
    if (busy || request.current || !body.trim()) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerEditPullComment',
        accountId: context.accountId,
        options: {
          repository: context.repository,
          number: context.detail.number,
          commentId: comment.id,
          expectedUpdatedAt: comment.updatedAt,
          body,
        },
      });
      if (response.kind === 'providerPullCommentEdited') {
        onSaveDraft(undefined);
        onEdited(response.comment);
        close();
      } else if (response.kind === 'error') {
        onSaveDraft(body);
        setError(response.message);
        setConfirmed(false);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') setUncertain(true);
      } else if (response.kind === 'cancelled') {
        onSaveDraft(body);
        setError('Comment edit cancelled.');
        setConfirmed(false);
      }
    } catch {
      onSaveDraft(body);
      setError('The edit result is unknown. Refresh comments before trying again.');
      setUncertain(true);
      setConfirmed(false);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog"
      aria-label="Edit review comment"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
    >
      <h3>Edit review comment #{comment.id}</h3>
      <p>
        <code>{comment.path}</code>
      </p>
      <label htmlFor={bodyId}>Comment text</label>
      <textarea
        id={bodyId}
        rows={6}
        maxLength={65536}
        value={body}
        disabled={busy || confirmed || uncertain}
        onChange={(event) => {
          setBody(event.target.value);
          onSaveDraft(event.target.value);
        }}
      />
      {confirmed && (
        <section aria-label="Confirm comment edit">
          <p>Update review comment #{comment.id} on GitHub?</p>
          <pre>{body}</pre>
        </section>
      )}
      {uncertain && (
        <p>
          Your draft text has been preserved. Refresh comments to check whether the update landed
          before trying again.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {discard ? (
        <section aria-label="Keep or discard comment edit draft">
          <p>Keep your unsent edit draft before closing?</p>
          <button
            type="button"
            onClick={() => {
              onSaveDraft(body);
              close();
            }}
          >
            Keep draft and close
          </button>
          <button
            type="button"
            onClick={() => {
              onSaveDraft(undefined);
              close();
            }}
          >
            Discard draft
          </button>
          <button type="button" onClick={() => setDiscard(false)}>
            Continue editing
          </button>
        </section>
      ) : (
        <div className="dialog-actions">
          <button type="button" disabled={busy} onClick={leave}>
            Close edit
          </button>
          {!uncertain &&
            (confirmed ? (
              <>
                <button type="button" disabled={busy} onClick={() => setConfirmed(false)}>
                  Back to editor
                </button>
                <button type="button" disabled={busy} onClick={() => void submit()}>
                  Confirm edit
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy || !body.trim()}
                onClick={() => {
                  setError('');
                  setConfirmed(true);
                }}
              >
                Review edit
              </button>
            ))}
        </div>
      )}
    </dialog>
  );
}

function DeletePullCommentDialog({
  context,
  comment,
  onDeleted,
  close,
}: {
  context: PullContext;
  comment: ProviderPullComment;
  onDeleted: (commentId: number) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const confirmDelete = async () => {
    if (busy || request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerDeletePullComment',
        accountId: context.accountId,
        options: {
          repository: context.repository,
          number: context.detail.number,
          commentId: comment.id,
          expectedUpdatedAt: comment.updatedAt,
        },
      });
      if (response.kind === 'providerPullCommentDeleted') {
        onDeleted(response.commentId);
        close();
      } else if (response.kind === 'error') {
        setError(response.message);
      } else if (response.kind === 'cancelled') {
        setError('Comment deletion cancelled.');
      }
    } catch {
      setError('The deletion result is unknown. Refresh comments before trying again.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog"
      aria-label="Delete review comment"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
    >
      <h3>Delete review comment #{comment.id}</h3>
      <p>
        Delete this comment by <strong>{comment.author ?? 'Deleted account'}</strong> on{' '}
        <code>{comment.path}</code>? This cannot be undone here.
      </p>
      <pre>{comment.body || 'No comment text.'}</pre>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={close}>
          Cancel delete
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={() => void confirmDelete()}
        >
          Confirm delete comment
        </button>
      </div>
    </dialog>
  );
}

function ResolveThreadDialog({
  context,
  thread,
  rootComment,
  targetResolved,
  onResolved,
  close,
}: {
  context: PullContext;
  thread: ProviderPullThread;
  rootComment?: ProviderPullComment;
  targetResolved: boolean;
  onResolved: (thread: ProviderPullThread) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const confirm = async () => {
    if (busy || request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerResolvePullThread',
        accountId: context.accountId,
        options: {
          repository: context.repository,
          number: context.detail.number,
          threadId: thread.id,
          resolved: targetResolved,
        },
      });
      if (response.kind === 'providerPullThreadResolved') {
        onResolved(response.thread);
        close();
      } else if (response.kind === 'error') {
        setError(response.message);
      } else if (response.kind === 'cancelled') {
        setError('Thread resolution cancelled.');
      }
    } catch {
      setError('The thread resolution result is unknown. Refresh thread states before retrying.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog"
      aria-label={targetResolved ? 'Resolve review thread' : 'Unresolve review thread'}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
    >
      <h3>
        {targetResolved ? 'Resolve' : 'Unresolve'} thread #{thread.rootCommentId}
      </h3>
      <p>
        Thread ID: <code>{thread.id}</code>
      </p>
      {rootComment && <pre>{rootComment.body || 'No comment text.'}</pre>}
      <p>
        {targetResolved
          ? 'Mark this GitHub pull-request review thread as resolved?'
          : 'Mark this GitHub pull-request review thread as unresolved?'}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" disabled={busy} onClick={() => void confirm()}>
          {targetResolved ? 'Confirm resolve thread' : 'Confirm unresolve thread'}
        </button>
      </div>
    </dialog>
  );
}

export function PullComments({
  context,
  onReply,
  onLoaded,
}: {
  context: PullContext;
  onReply?: (id: number) => void;
  onLoaded?: () => void;
}) {
  const { accountId, repository, detail } = context;
  const [comments, setComments] = useState<ProviderPullComment[]>([]);
  const [page, setPage] = useState(1),
    [attempt, setAttempt] = useState(0);
  const [next, setNext] = useState<number | null>(null),
    [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true),
    [error, setError] = useState('');
  const [threadMap, setThreadMap] = useState<Map<number, ProviderPullThread>>(() => new Map());
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [threadsCursor, setThreadsCursor] = useState<string | null>(null);
  const [threadsPending, setThreadsPending] = useState(false);
  const [threadsError, setThreadsError] = useState('');
  const [editing, setEditing] = useState<ProviderPullComment>();
  const [editDrafts, setEditDrafts] = useState<Map<number, string>>(() => new Map());
  const [deleting, setDeleting] = useState<ProviderPullComment>();
  const [resolving, setResolving] = useState<{
    thread: ProviderPullThread;
    rootComment?: ProviderPullComment;
    targetResolved: boolean;
  }>();
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerPullComments',
        accountId,
        options: { repository, number: detail.number, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') setError(result.message);
        if (result.kind === 'providerPullComments') {
          setComments((current) => {
            const unique = new Map(
              (page === 1 ? [] : current).map((comment) => [comment.id, comment]),
            );
            for (const comment of result.page.comments) unique.set(comment.id, comment);
            return [...unique.values()];
          });
          setNext(result.page.nextPage);
          setLimited(result.page.limited);
          loaded.current?.();
        }
      })
      .catch(() => {
        if (alive) setError('Review comments could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [accountId, repository, detail.number, page, attempt]);
  useProviderPoll(
    pending || !!editing || !!deleting || !!resolving,
    `${detail.number}/${page}/${attempt}`,
    async (read) => {
      const result = await pollNumberedPages(
        page,
        async (page) => {
          const result = await read({
            method: 'providerPullComments',
            accountId,
            options: { repository, number: detail.number, page },
          });
          if (result.kind !== 'providerPullComments')
            throw new Error('Inline comments could not be refreshed.');
          return { ...result.page, items: result.page.comments };
        },
        (comment) => comment.id,
      );
      return {
        commit: () => {
          setComments(result.items);
          setNext(result.nextPage);
          setLimited(result.limited);
          setError('');
        },
      };
    },
  );
  const loadThreads = async (after: string | null = null) => {
    if (threadsPending) return;
    setThreadsPending(true);
    setThreadsError('');
    try {
      const response = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerPullThreads',
        accountId,
        options: { repository, number: detail.number, after },
      });
      if (response.kind === 'providerPullThreads') {
        setThreadMap((current) => {
          const nextMap = new Map(after === null ? [] : current);
          for (const thread of response.page.threads) nextMap.set(thread.rootCommentId, thread);
          return nextMap;
        });
        setThreadsCursor(response.page.nextCursor);
        setThreadsLoaded(true);
      } else if (response.kind === 'error') {
        setThreadsError(response.message);
      }
    } catch {
      setThreadsError('Review thread resolution states could not be loaded.');
    } finally {
      setThreadsPending(false);
    }
  };
  const threads = new Map<number, ProviderPullComment[]>();
  for (const comment of comments) {
    const id = comment.replyTo ?? comment.id;
    const thread = threads.get(id) ?? [];
    if (comment.replyTo === null) thread.unshift(comment);
    else thread.push(comment);
    threads.set(id, thread);
  }
  const rows = [...threads.values()].flat();
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 260,
    overscan: 2,
  });
  return (
    <section aria-label="Inline review comments">
      <p role="status">
        {comments.length} comments loaded{pending ? ' · Loading…' : ''}
      </p>
      <div className="dialog-actions">
        <button type="button" disabled={threadsPending} onClick={() => void loadThreads(null)}>
          {threadsLoaded ? 'Refresh thread resolution' : 'Load thread resolution'}
        </button>
        {threadsCursor !== null && (
          <button
            type="button"
            disabled={threadsPending}
            onClick={() => void loadThreads(threadsCursor)}
          >
            Load more thread states
          </button>
        )}
      </div>
      {threadsError && <p role="alert">{threadsError}</p>}
      <div
        ref={scroll}
        tabIndex={0}
        className="pr-comments"
        role="list"
        aria-label="Comment threads"
      >
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const comment = rows[item.index]!;
            const threadId = comment.replyTo ?? comment.id;
            const outdated = comment.line === null && comment.originalLine !== null;
            const threadState = comment.replyTo === null ? threadMap.get(comment.id) : undefined;
            return (
              <article
                role="listitem"
                key={comment.id}
                data-index={item.index}
                ref={virtual.measureElement}
                className={comment.replyTo === null ? 'pr-comment-root' : 'pr-comment-reply'}
                style={{
                  position: 'absolute',
                  top: 0,
                  transform: `translateY(${item.start}px)`,
                  width: '100%',
                }}
              >
                <p>
                  Thread #{threadId}
                  {comment.replyTo !== null ? ` · Reply #${comment.id}` : ''}
                  {threadState &&
                    (threadState.resolved
                      ? ` · Resolved${threadState.resolvedBy ? ` by ${threadState.resolvedBy}` : ''}`
                      : ' · Unresolved')}
                </p>
                <strong>{comment.author ?? 'Deleted account'}</strong> ·{' '}
                <time dateTime={comment.createdAt}>
                  {new Date(comment.createdAt).toLocaleString()}
                </time>
                {comment.updatedAt !== comment.createdAt ? ' · Edited' : ''}
                <p>
                  <code>{comment.path}</code> · {comment.side ?? 'File'}
                  {comment.line !== null
                    ? ` line ${comment.startLine ? `${comment.startLine}–` : ''}${comment.line}`
                    : outdated
                      ? ` · Outdated · original line ${comment.originalStartLine ? `${comment.originalStartLine}–` : ''}${comment.originalLine}`
                      : ' comment'}
                </p>
                {comment.replyTo !== null && !comments.some((entry) => entry.id === threadId) && (
                  <p>Original comment #{threadId} is not loaded.</p>
                )}
                <pre>{comment.body || 'No comment text.'}</pre>
                <details>
                  <summary>Comment diff context</summary>
                  <pre>{comment.hunk || 'No diff context supplied.'}</pre>
                  {comment.hunkTruncated && <p>Diff context is truncated.</p>}
                  <p>
                    Original commit: <code>{comment.originalCommitId}</code>
                  </p>
                </details>
                <div className="dialog-actions">
                  {onReply && (
                    <button
                      disabled={detail.state !== 'open' || detail.merged}
                      onClick={() => onReply(threadId)}
                    >
                      Reply to thread #{threadId}
                    </button>
                  )}
                  {threadState && (
                    <button
                      type="button"
                      onClick={() =>
                        setResolving({
                          thread: threadState,
                          rootComment: comment,
                          targetResolved: !threadState.resolved,
                        })
                      }
                    >
                      {threadState.resolved
                        ? `Unresolve thread #${threadId}`
                        : `Resolve thread #${threadId}`}
                    </button>
                  )}
                  <button type="button" onClick={() => setEditing(comment)}>
                    Edit comment #{comment.id}
                  </button>
                  <button type="button" onClick={() => setDeleting(comment)}>
                    Delete comment #{comment.id}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
      {error && (
        <p role="alert">
          {error}{' '}
          <button disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
            Retry comments
          </button>
        </p>
      )}
      {next !== null && !error && (
        <button disabled={pending} onClick={() => setPage(next)}>
          Load more comments
        </button>
      )}
      {limited && <p>Showing at most 10,000 comments.</p>}
      <button
        disabled={pending}
        onClick={() => {
          setComments([]);
          setNext(null);
          setPage(1);
          setAttempt((value) => value + 1);
        }}
      >
        Refresh comments
      </button>
      {editing && (
        <EditPullCommentDialog
          context={context}
          comment={editing}
          initialDraft={editDrafts.get(editing.id)}
          onSaveDraft={(text) =>
            setEditDrafts((current) => {
              const nextMap = new Map(current);
              if (text === undefined) nextMap.delete(editing.id);
              else nextMap.set(editing.id, text);
              return nextMap;
            })
          }
          onEdited={(updated) =>
            setComments((current) =>
              current.map((entry) => (entry.id === updated.id ? updated : entry)),
            )
          }
          close={() => setEditing(undefined)}
        />
      )}
      {deleting && (
        <DeletePullCommentDialog
          context={context}
          comment={deleting}
          onDeleted={(commentId) =>
            setComments((current) => current.filter((entry) => entry.id !== commentId))
          }
          close={() => setDeleting(undefined)}
        />
      )}
      {resolving && (
        <ResolveThreadDialog
          context={context}
          thread={resolving.thread}
          rootComment={resolving.rootComment}
          targetResolved={resolving.targetResolved}
          onResolved={(updated) =>
            setThreadMap((current) => {
              const nextMap = new Map(current);
              nextMap.set(updated.rootCommentId, updated);
              return nextMap;
            })
          }
          close={() => setResolving(undefined)}
        />
      )}
    </section>
  );
}
