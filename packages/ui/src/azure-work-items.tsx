import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  providerAzureWorkItemCommentIntentSchema,
  type ProviderAzureWorkItemComment,
  type ProviderAzureWorkItemCommentPreview,
  type ProviderAzureWorkItemCommentWrite,
  type ProviderAzureWorkItemDetails,
  type ProviderAzureWorkItemListOptions,
  type ProviderAzureWorkItemSummary,
} from '@openkraken/ipc-contract';
import { ProviderPolling, pollNumberedPages, useProviderPoll } from './provider-polling.js';

export type AzureWorkItemTarget = {
  accountId: string;
  origin: string;
  project: string;
};

function AzureWorkItemCommentDialog({
  target,
  workItemId,
  close,
}: {
  target: AzureWorkItemTarget;
  workItemId: number;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const bodyId = useId();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderAzureWorkItemCommentPreview>();
  const [prepared, setPrepared] = useState<ProviderAzureWorkItemCommentWrite>();
  const [result, setResult] = useState<ProviderAzureWorkItemComment>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [observed, setObserved] = useState<ProviderAzureWorkItemComment[]>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const draft = providerAzureWorkItemCommentIntentSchema.safeParse({
    project: target.project,
    id: workItemId,
    body,
  });

  const review = async () => {
    if (request.current || !draft.success) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setPrepared(undefined);
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerAzureWorkItemCommentPreview',
        accountId: target.accountId,
        options: draft.data,
      });
      if (response.kind === 'providerAzureWorkItemCommentPreview') {
        setPreview(response.preview);
        setPrepared({ intent: draft.data, revision: response.preview.revision });
      } else if (response.kind === 'error') setError(response.message);
      else setError('Comment review cancelled.');
    } catch {
      setError('Comment review could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const submit = async () => {
    if (request.current || !prepared) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerAzureWorkItemCommentWrite',
        accountId: target.accountId,
        options: prepared,
      });
      if (response.kind === 'providerAzureWorkItemCommentWritten') {
        setResult(response.comment);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Comment cancelled before submission.');
        setPrepared(undefined);
      }
    } catch {
      setError('Comment result is uncertain. Check existing comments before retrying.');
      setPrepared(undefined);
      setUncertain(true);
      setChanged(true);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const checkExisting = async () => {
    if (request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerAzureWorkItemComments',
        accountId: target.accountId,
        options: { project: target.project, id: workItemId, page: 1 },
      });
      if (response.kind === 'providerAzureWorkItemComments') setObserved(response.page.comments);
      else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('Existing work-item comments could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Post work item comment"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>Post comment on work item #{workItemId}</h2>
      <p>
        {target.origin}/{target.project}
      </p>
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>Comment draft</legend>
        <label htmlFor={bodyId}>Comment</label>
        <textarea
          id={bodyId}
          rows={5}
          maxLength={65536}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm work item comment">
          <h3>Review comment</h3>
          <p>
            #{preview.workItem.id}: {preview.workItem.title} ({preview.workItem.workItemType} ·{' '}
            {preview.workItem.state})
          </p>
          <pre>{prepared.intent.body}</pre>
          <p>Confirmation posts this comment to Azure DevOps Boards.</p>
        </section>
      )}
      {busy && <p role="status">Waiting for Azure DevOps…</p>}
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">Posted comment #{result.id}.</p>}
      {uncertain && (
        <section aria-label="Uncertain work item comment">
          <p>Comment submission is uncertain. Inspect existing comments before retrying.</p>
          <button type="button" disabled={busy} onClick={() => void checkExisting()}>
            Check existing comments
          </button>
          {observed && (
            <section aria-label="Observed work item comments">
              <ul>
                {observed.slice(0, 10).map((comment) => (
                  <li key={comment.id}>
                    #{comment.id} · {comment.author ?? 'Unknown'}: {comment.text.slice(0, 120)}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setUncertain(false);
                  setObserved(undefined);
                  setPrepared(undefined);
                  setPreview(undefined);
                  setError('');
                }}
              >
                I checked; review again
              </button>
            </section>
          )}
        </section>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={() => close(changed)}>
          Close comment
        </button>
        {!result &&
          !uncertain &&
          (prepared ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPrepared(undefined);
                  setPreview(undefined);
                }}
              >
                Edit comment
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm comment
              </button>
            </>
          ) : (
            <button type="button" disabled={busy || !draft.success} onClick={() => void review()}>
              Review comment
            </button>
          ))}
      </div>
    </dialog>
  );
}

function AzureWorkItemComments({
  target,
  workItemId,
  refreshVersion,
}: {
  target: AzureWorkItemTarget;
  workItemId: number;
  refreshVersion: number;
}) {
  const [comments, setComments] = useState<ProviderAzureWorkItemComment[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerAzureWorkItemComments',
        accountId: target.accountId,
        options: { project: target.project, id: workItemId, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzureWorkItemComments') {
          setComments((current) => [
            ...new Map(
              [...(page === 1 ? [] : current), ...result.page.comments].map((comment) => [
                comment.id,
                comment,
              ]),
            ).values(),
          ]);
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        } else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Work-item comments could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, workItemId, page, attempt, refreshVersion]);

  return (
    <section aria-label="Work item comments">
      <p role="status">
        {comments.length} comment{comments.length === 1 ? '' : 's'} loaded
        {pending ? ' · Loading…' : ''}
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="issue-comments" role="list" aria-label="Comments">
        {comments.map((comment) => (
          <article key={comment.id} role="listitem" className="issue-comment">
            <strong>{comment.author ?? 'Unknown author'}</strong>
            {comment.createdAt && (
              <p>
                <time dateTime={comment.createdAt}>
                  {new Date(comment.createdAt).toLocaleString()}
                </time>
              </p>
            )}
            <pre>{comment.text || 'Empty comment.'}</pre>
          </article>
        ))}
      </div>
      {!pending && !error && comments.length === 0 && <p>No work-item comments yet.</p>}
      {nextPage !== null && (
        <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
          Load more comments
        </button>
      )}
      {limited && <p>Comment browsing limit reached.</p>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setComments([]);
          setPage(1);
          setAttempt((value) => value + 1);
        }}
      >
        Refresh comments
      </button>
    </section>
  );
}

function AzureWorkItemDetails({
  target,
  workItemId,
}: {
  target: AzureWorkItemTarget;
  workItemId: number;
}) {
  const [detail, setDetail] = useState<ProviderAzureWorkItemDetails>();
  const [tab, setTab] = useState<'details' | 'comments'>('details');
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [commentsVersion, setCommentsVersion] = useState(0);
  const [commenting, setCommenting] = useState(false);

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    setDetail(undefined);
    void window.openkraken
      .request({
        id,
        method: 'providerAzureWorkItem',
        accountId: target.accountId,
        options: { project: target.project, id: workItemId },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzureWorkItem') setDetail(result.workItem);
        else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Work item details could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, workItemId, attempt]);

  return (
    <section className="pull-details" aria-label="Work item details">
      {pending && <p role="status">Loading work item #{workItemId}…</p>}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <>
          <h3>
            #{detail.id} {detail.title}
          </h3>
          <p>
            {detail.workItemType} · {detail.state} · Assigned to:{' '}
            {detail.assignedTo ?? 'Unassigned'}
          </p>
          <p>
            Created by: {detail.createdBy ?? 'Unknown'}
            {detail.changedAt && (
              <>
                {' '}
                · Updated{' '}
                <time dateTime={detail.changedAt}>
                  {new Date(detail.changedAt).toLocaleString()}
                </time>
              </>
            )}
          </p>
          <p>Tags: {detail.tags.join(', ') || 'None'}</p>
          <div className="dialog-actions">
            <button type="button" onClick={() => setCommenting(true)}>
              Post comment
            </button>
            <button
              type="button"
              aria-pressed={tab === 'details'}
              onClick={() => setTab('details')}
            >
              Details
            </button>
            <button
              type="button"
              aria-pressed={tab === 'comments'}
              onClick={() => setTab('comments')}
            >
              Comments
            </button>
          </div>
          {tab === 'details' ? (
            <>
              <p className="pull-url">{detail.url}</p>
              <pre className="pull-body">{detail.description || 'No description provided.'}</pre>
            </>
          ) : (
            <AzureWorkItemComments
              target={target}
              workItemId={detail.id}
              refreshVersion={commentsVersion}
            />
          )}
          {commenting && (
            <AzureWorkItemCommentDialog
              target={target}
              workItemId={detail.id}
              close={(changed) => {
                setCommenting(false);
                if (changed) {
                  setTab('comments');
                  setCommentsVersion((value) => value + 1);
                }
              }}
            />
          )}
        </>
      )}
      <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
        {error ? 'Retry work item' : 'Refresh work item'}
      </button>
    </section>
  );
}

function AzureWorkItemPages({
  target,
  state,
}: {
  target: AzureWorkItemTarget;
  state: ProviderAzureWorkItemListOptions['state'];
}) {
  const [items, setItems] = useState<ProviderAzureWorkItemSummary[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerAzureWorkItems',
        accountId: target.accountId,
        options: { project: target.project, state, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzureWorkItems') {
          setItems((current) => [
            ...new Map(
              [...(page === 1 ? [] : current), ...result.page.workItems].map((item) => [
                item.id,
                item,
              ]),
            ).values(),
          ]);
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        } else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Work items could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, state, page, attempt]);

  const search = query.trim().toLocaleLowerCase();
  const visible = items.filter((item) =>
    `#${item.id} ${item.title} ${item.workItemType} ${item.state} ${item.assignedTo ?? ''} ${item.tags.join(' ')}`
      .toLocaleLowerCase()
      .includes(search),
  );

  useProviderPoll(
    pending,
    `${state}/${page}/${attempt}`,
    async (read) => {
      const result = await pollNumberedPages(
        page,
        async (current) => {
          const response = await read({
            method: 'providerAzureWorkItems',
            accountId: target.accountId,
            options: { project: target.project, state, page: current },
          });
          if (response.kind !== 'providerAzureWorkItems')
            throw new Error('Work items could not be refreshed.');
          return { ...response.page, items: response.page.workItems };
        },
        (item) => item.id,
      );
      return {
        commit: () => {
          setItems(result.items);
          setNextPage(result.nextPage);
          setLimited(result.limited);
          setError('');
        },
      };
    },
    0,
  );

  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 56,
    overscan: 3,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...(visible[active] ? [active] : [])])].sort(
        (a, b) => a - b,
      ),
  });
  const activate = (index: number) => {
    const bounded = Math.max(0, Math.min(index, visible.length - 1));
    setActive(bounded);
    virtual.scrollToIndex(bounded);
  };

  return (
    <div className="pull-browser">
      <section aria-label="Work item list">
        <label>
          Search loaded work items
          <input
            type="search"
            value={query}
            maxLength={1000}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              scroll.current?.scrollTo(0, 0);
            }}
          />
        </label>
        <p role="status">
          {items.length} work item{items.length === 1 ? '' : 's'} loaded · {visible.length} match
          {pending ? ' · Loading…' : ''}
        </p>
        <div
          ref={scroll}
          className="provider-repositories pull-list"
          role="listbox"
          aria-label="Work items"
          tabIndex={0}
          aria-activedescendant={visible[active] ? `${listId}-${visible[active].id}` : undefined}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') activate(active + 1);
            else if (event.key === 'ArrowUp') activate(active - 1);
            else if (event.key === 'Home') activate(0);
            else if (event.key === 'End') activate(visible.length - 1);
            else if (event.key === 'Enter' || event.key === ' ') {
              if (visible[active]) setSelected(visible[active].id);
            } else return;
            event.preventDefault();
          }}
        >
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {virtual.getVirtualItems().map((item) => {
              const workItem = visible[item.index]!;
              return (
                <div
                  key={workItem.id}
                  id={`${listId}-${workItem.id}`}
                  role="option"
                  aria-selected={item.index === active}
                  aria-posinset={item.index + 1}
                  aria-setsize={visible.length}
                  aria-label={`Open work item #${workItem.id}: ${workItem.title}`}
                  className="provider-repository"
                  style={{
                    position: 'absolute',
                    top: item.start,
                    height: item.size,
                    width: '100%',
                  }}
                  onClick={() => {
                    setActive(item.index);
                    setSelected(workItem.id);
                  }}
                >
                  <strong>
                    #{workItem.id} {workItem.title}
                  </strong>
                  <span>
                    {workItem.workItemType} · {workItem.state} ·{' '}
                    {workItem.assignedTo ?? 'Unassigned'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {!pending && !error && !visible.length && (
          <p>{items.length ? 'No loaded work items match.' : 'No work items in this state.'}</p>
        )}
        {error && (
          <p role="alert">
            {error}{' '}
            <button
              type="button"
              disabled={pending}
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry work items
            </button>
          </p>
        )}
        {nextPage !== null && !error && (
          <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
            Load more work items
          </button>
        )}
        {limited && <p>Showing the 200 most recently changed work items.</p>}
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setItems([]);
            setSelected(undefined);
            setNextPage(null);
            setPage(1);
            setAttempt((value) => value + 1);
            setActive(0);
            scroll.current?.scrollTo(0, 0);
          }}
        >
          Refresh work items
        </button>
      </section>
      {selected !== undefined ? (
        <AzureWorkItemDetails key={selected} target={target} workItemId={selected} />
      ) : (
        <p>Select a work item to view its details.</p>
      )}
    </div>
  );
}

export function AzureWorkItems({
  target,
  onChooseProject,
}: {
  target: AzureWorkItemTarget;
  onChooseProject: () => void;
}) {
  const [state, setState] = useState<ProviderAzureWorkItemListOptions['state']>('open');

  return (
    <>
      <p>
        {target.origin}/{target.project}
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={onChooseProject}>
          Choose project
        </button>
        <label>
          Work item state{' '}
          <select
            aria-label="Issue state"
            value={state}
            onChange={(event) =>
              setState(event.target.value as ProviderAzureWorkItemListOptions['state'])
            }
          >
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>
      <ProviderPolling
        key={`${target.accountId}/${target.project}/${state}`}
        accountId={target.accountId}
        scope={`azure-workitems/${target.project}`}
      >
        <AzureWorkItemPages target={target} state={state} />
      </ProviderPolling>
    </>
  );
}
