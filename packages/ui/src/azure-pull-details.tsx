import { useEffect, useId, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import type {
  ProviderAzureIteration,
  ProviderAzurePullDetails,
  ProviderAzurePullFile,
  ProviderAzurePullFileDiff,
  ProviderAzurePullListOptions,
  ProviderAzurePullStatusesResult,
  ProviderAzurePullSummary,
  ProviderAzureRepositoryTarget,
  ProviderAzureThread,
  ProviderAzureVote,
} from '@openkraken/ipc-contract';
import { editorTheme } from './editor-theme.js';
import { ProviderPolling, pollNumberedPages, useProviderPoll } from './provider-polling.js';
import {
  AzureCompletePullDialog,
  AzureCreatePullDialog,
  AzureThreadActionDialog,
  AzureVoteDialog,
  azureThreadStatusLabels,
  azureVoteLabels,
  type AzureThreadDialogIntent,
} from './azure-pull-actions.js';

export type AzurePullTarget = {
  accountId: string;
  origin: string;
  repository: ProviderAzureRepositoryTarget;
};

function shortRef(refName: string): string {
  return refName.startsWith('refs/heads/') ? refName.slice('refs/heads/'.length) : refName;
}

function AzureDiffView({ text }: { text: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const doc = EditorState.create({ doc: text }).doc;
    const lines = [];
    for (let i = 1; i <= doc.lines; i++) {
      const line = doc.line(i);
      const kind = line.text.startsWith('@@')
        ? 'hunk'
        : line.text.startsWith('+') && !line.text.startsWith('+++')
          ? 'added'
          : line.text.startsWith('-') && !line.text.startsWith('---')
            ? 'removed'
            : null;
      if (kind) lines.push(Decoration.line({ class: `pr-patch-${kind}` }).range(line.from));
    }
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ 'aria-label': 'Azure DevOps diff', tabindex: '0' }),
          lineNumbers(),
          keymap.of(defaultKeymap),
          EditorView.decorations.of(Decoration.set(lines)),
          editorTheme('300px'),
        ],
      }),
    });
    return () => view.destroy();
  }, [text]);
  return <div ref={host} className="pr-patch" />;
}

function AzurePullFiles({
  target,
  number,
  onInlineComment,
}: {
  target: AzurePullTarget;
  number: number;
  onInlineComment: (intent: AzureThreadDialogIntent) => void;
}) {
  const [iterations, setIterations] = useState<ProviderAzureIteration[]>([]);
  const [iterationId, setIterationId] = useState<number>();
  const [files, setFiles] = useState<(ProviderAzurePullFile & { page: number })[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState<
    (ProviderAzurePullFile & { page: number }) | undefined
  >();
  const [diff, setDiff] = useState<ProviderAzurePullFileDiff>();
  const [diffPending, setDiffPending] = useState(false);
  const [diffError, setDiffError] = useState('');
  const [inlineSide, setInlineSide] = useState<'left' | 'right'>('right');
  const [inlineLine, setInlineLine] = useState('1');
  const scroll = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    setIterations([]);
    setIterationId(undefined);
    setFiles([]);
    setSelected(undefined);
    void window.openkraken
      .request({
        id,
        method: 'providerAzurePullIterations',
        accountId: target.accountId,
        options: { repository: target.repository, number },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullIterations') {
          setIterations(result.iterations.iterations);
          const latest = result.iterations.iterations.at(-1);
          if (latest) setIterationId(latest.id);
          else setPending(false);
        } else if (result.kind === 'error') {
          setError(result.message);
          setPending(false);
        }
      })
      .catch(() => {
        if (alive) {
          setError('Pull-request iterations could not be loaded.');
          setPending(false);
        }
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, attempt]);

  useEffect(() => {
    if (iterationId === undefined) return;
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerAzurePullFiles',
        accountId: target.accountId,
        options: { repository: target.repository, number, iterationId, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullFiles') {
          setFiles((previous) => [
            ...new Map(
              [
                ...(page === 1 ? [] : previous),
                ...result.page.files.map((file) => ({ ...file, page })),
              ].map((file) => [file.path, file]),
            ).values(),
          ]);
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        } else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Changed files could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, iterationId, page, attempt]);

  const activeIteration = iterations.find((item) => item.id === iterationId);
  const baseCommit = activeIteration?.commonCommit ?? activeIteration?.targetCommit ?? null;
  const sourceCommit = activeIteration?.sourceCommit ?? null;

  useEffect(() => {
    if (!selected || iterationId === undefined || !sourceCommit || !baseCommit) {
      setDiff(undefined);
      setDiffError('');
      setDiffPending(false);
      return;
    }
    const id = crypto.randomUUID();
    let alive = true;
    setDiffPending(true);
    setDiff(undefined);
    setDiffError('');
    void window.openkraken
      .request({
        id,
        method: 'providerAzurePullFileDiff',
        accountId: target.accountId,
        options: {
          repository: target.repository,
          number,
          iterationId,
          path: selected.path,
          previousPath: selected.previousPath,
          changeType: selected.changeType,
          sourceCommit,
          baseCommit,
        },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullFileDiff') setDiff(result.diff);
        else if (result.kind === 'error') setDiffError(result.message);
      })
      .catch(() => {
        if (alive) setDiffError('File diff could not be loaded.');
      })
      .finally(() => {
        if (alive) setDiffPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, iterationId, selected, sourceCommit, baseCommit]);

  const visible = files.filter((file) =>
    `${file.path} ${file.previousPath ?? ''} ${file.changeType}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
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
    <section aria-label="Azure DevOps changed files">
      {iterations.length > 0 && (
        <label>
          Iteration
          <select
            aria-label="Pull-request iteration"
            value={iterationId ?? ''}
            onChange={(event) => {
              setIterationId(Number(event.target.value));
              setFiles([]);
              setPage(1);
              setSelected(undefined);
            }}
          >
            {iterations.map((iter) => (
              <option key={iter.id} value={iter.id}>
                Iteration #{iter.id}
                {iter.description ? ` · ${iter.description}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Search loaded files
        <input
          type="search"
          maxLength={1000}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            scroll.current?.scrollTo(0, 0);
          }}
        />
      </label>
      <p role="status">{pending ? 'Loading files…' : `${files.length} files loaded.`}</p>
      {error && <p role="alert">{error}</p>}
      <div
        ref={scroll}
        role="listbox"
        aria-label="Changed files"
        className="provider-repositories"
        tabIndex={0}
        aria-activedescendant={visible[active] ? `${listId}-${active}` : undefined}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') activate(active + 1);
          else if (event.key === 'ArrowUp') activate(active - 1);
          else if (event.key === 'Home') activate(0);
          else if (event.key === 'End') activate(visible.length - 1);
          else if (event.key === 'Enter' || event.key === ' ') {
            if (visible[active]) setSelected(visible[active]);
          } else return;
          event.preventDefault();
        }}
      >
        <div style={{ position: 'relative', height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((item) => {
            const file = visible[item.index]!;
            return (
              <div
                key={file.path}
                id={`${listId}-${item.index}`}
                role="option"
                aria-label={`Inspect ${file.path}`}
                aria-selected={item.index === active}
                aria-posinset={item.index + 1}
                aria-setsize={visible.length}
                className="provider-repository"
                style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
                onClick={() => {
                  activate(item.index);
                  setSelected(file);
                }}
              >
                <strong>{file.path}</strong>
                <span>
                  {file.changeType}
                  {file.previousPath ? ` · from ${file.previousPath}` : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {!pending && visible.length === 0 && <p>No changed files match.</p>}
      {nextPage !== null && (
        <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
          Load more files
        </button>
      )}
      {limited && <p>File limit reached (10,000 files).</p>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setPage(1);
          setAttempt((value) => value + 1);
        }}
      >
        Refresh files
      </button>
      {selected && (
        <section aria-label="Azure DevOps file diff">
          <h4>{selected.path}</h4>
          {diffPending && <p role="status">Loading diff…</p>}
          {diffError && <p role="alert">{diffError}</p>}
          {diff && (
            <>
              {diff.binary ? (
                <p>Binary file diff cannot be displayed as text.</p>
              ) : diff.tooLarge ? (
                <p>File exceeds the 512 KiB read-only diff size limit.</p>
              ) : diff.text ? (
                <AzureDiffView text={diff.text} />
              ) : (
                <p>No textual changes in this file.</p>
              )}
              {diff.truncated && <p>Diff truncated at 262,144 characters.</p>}
            </>
          )}
          {iterationId !== undefined && (
            <div className="dialog-actions" aria-label="Inline comment location">
              <label>
                Side
                <select
                  aria-label="Inline comment side"
                  value={inlineSide}
                  onChange={(event) => setInlineSide(event.target.value as 'left' | 'right')}
                >
                  <option value="right">New (right)</option>
                  <option value="left">Old (left)</option>
                </select>
              </label>
              <label>
                Line
                <input
                  type="number"
                  aria-label="Inline comment line"
                  min={1}
                  step={1}
                  value={inlineLine}
                  onChange={(event) => setInlineLine(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={!Number.isInteger(Number(inlineLine)) || Number(inlineLine) < 1}
                onClick={() =>
                  onInlineComment({
                    action: 'inline',
                    iterationId,
                    filePath: selected.path,
                    side: inlineSide,
                    line: Number(inlineLine),
                    page: selected.page,
                  })
                }
              >
                Add inline comment
              </button>
            </div>
          )}
        </section>
      )}
    </section>
  );
}

function AzurePullThreads({
  target,
  number,
  refreshVersion,
  onAction,
}: {
  target: AzurePullTarget;
  number: number;
  refreshVersion: number;
  onAction: (intent: AzureThreadDialogIntent) => void;
}) {
  const [threads, setThreads] = useState<ProviderAzureThread[]>([]);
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
        method: 'providerAzurePullThreads',
        accountId: target.accountId,
        options: { repository: target.repository, number, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullThreads') {
          setThreads((current) => [
            ...new Map(
              [...(page === 1 ? [] : current), ...result.page.threads].map((thread) => [
                thread.id,
                thread,
              ]),
            ).values(),
          ]);
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        } else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Pull-request threads could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, page, attempt, refreshVersion]);

  return (
    <section aria-label="Azure DevOps pull-request threads">
      <div className="dialog-actions">
        <button type="button" onClick={() => onAction({ action: 'comment' })}>
          New comment thread
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setThreads([]);
            setPage(1);
            setAttempt((value) => value + 1);
          }}
        >
          Refresh threads
        </button>
      </div>
      <p role="status">
        {threads.length} thread{threads.length === 1 ? '' : 's'} loaded
        {pending ? ' · Loading…' : ''}
      </p>
      {error && <p role="alert">{error}</p>}
      {!pending && !error && threads.length === 0 && <p>No discussion threads yet.</p>}
      <div className="issue-comments" role="list" aria-label="Discussion threads">
        {threads.map((thread) => (
          <article key={thread.id} role="listitem" className="issue-comment">
            <p>
              <strong>Thread #{thread.id}</strong> ·{' '}
              {azureThreadStatusLabels[thread.status] ?? thread.status}
              {thread.context && (
                <>
                  {' '}
                  · <code>{thread.context.filePath}</code>
                  {thread.context.rightLine !== null && ` (new line ${thread.context.rightLine})`}
                  {thread.context.leftLine !== null && ` (old line ${thread.context.leftLine})`}
                </>
              )}
            </p>
            {thread.comments.map((comment) => (
              <div key={comment.id}>
                <p>
                  <strong>{comment.author?.displayName ?? 'System'}</strong>
                  {comment.createdAt && (
                    <>
                      {' '}
                      ·{' '}
                      <time dateTime={comment.createdAt}>
                        {new Date(comment.createdAt).toLocaleString()}
                      </time>
                    </>
                  )}
                </p>
                <pre>
                  {comment.isDeleted ? 'Comment deleted.' : comment.content || 'No content.'}
                </pre>
              </div>
            ))}
            <div className="dialog-actions">
              <button
                type="button"
                onClick={() => onAction({ action: 'reply', threadId: thread.id })}
              >
                Reply to thread #{thread.id}
              </button>
              <button
                type="button"
                onClick={() =>
                  onAction({
                    action: 'status',
                    threadId: thread.id,
                    status: thread.status === 'active' ? 'fixed' : 'active',
                  })
                }
              >
                {thread.status === 'active'
                  ? `Resolve thread #${thread.id}`
                  : `Reactivate thread #${thread.id}`}
              </button>
            </div>
          </article>
        ))}
      </div>
      {nextPage !== null && (
        <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
          Load more threads
        </button>
      )}
      {limited && <p>Thread browsing limit reached.</p>}
    </section>
  );
}

function AzurePullStatuses({
  target,
  number,
  projectId,
}: {
  target: AzurePullTarget;
  number: number;
  projectId: string;
}) {
  const [data, setData] = useState<ProviderAzurePullStatusesResult>();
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
        method: 'providerAzurePullStatuses',
        accountId: target.accountId,
        options: { repository: target.repository, number, projectId },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullStatuses') setData(result.statuses);
        else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Statuses and policy evaluations could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, projectId, attempt]);

  return (
    <section aria-label="Azure DevOps statuses and policies">
      {pending && <p role="status">Loading statuses and policies…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <h4>PR statuses ({data.statuses.length})</h4>
          {data.statuses.length ? (
            <ul>
              {data.statuses.map((status) => (
                <li key={status.id}>
                  <strong>
                    {status.genre ? `${status.genre}/` : ''}
                    {status.name}
                  </strong>
                  : {status.state}
                  {status.description ? ` · ${status.description}` : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p>No pull-request statuses reported.</p>
          )}
          <h4>Policy evaluations ({data.policies.length})</h4>
          {data.policiesUnavailable ? (
            <p>Policy evaluations are unavailable for this PAT scope.</p>
          ) : data.policies.length ? (
            <ul>
              {data.policies.map((policy) => (
                <li key={policy.evaluationId}>
                  <strong>{policy.displayName}</strong>: {policy.status} ·{' '}
                  {policy.isBlocking ? 'Blocking' : 'Optional'}
                </li>
              ))}
            </ul>
          ) : (
            <p>No branch policies evaluated.</p>
          )}
        </>
      )}
      <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
        Refresh checks
      </button>
    </section>
  );
}

export function AzurePullDetails({
  target,
  number,
  refreshList,
}: {
  target: AzurePullTarget;
  number: number;
  refreshList: () => void;
}) {
  const [tab, setTab] = useState<'details' | 'files' | 'threads' | 'reviewers' | 'checks'>(
    'details',
  );
  const [detail, setDetail] = useState<ProviderAzurePullDetails>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [threadsVersion, setThreadsVersion] = useState(0);
  const [threadAction, setThreadAction] = useState<AzureThreadDialogIntent>();
  const [voting, setVoting] = useState(false);
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    setDetail(undefined);
    void window.openkraken
      .request({
        id,
        method: 'providerAzurePullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullRequest') setDetail(result.pullRequest);
        else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Azure DevOps pull-request details could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, number, attempt]);

  useProviderPoll(
    pending || !!threadAction || voting || completing,
    `${number}/${attempt}`,
    async (read) => {
      const result = await read({
        method: 'providerAzurePullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number },
      });
      if (result.kind !== 'providerAzurePullRequest')
        throw new Error('Azure DevOps pull-request details could not be refreshed.');
      return {
        commit: () => {
          setDetail(result.pullRequest);
          setError('');
        },
      };
    },
    1,
  );

  const myReviewer = detail?.reviewers.find((reviewer) => reviewer.id === detail.currentUserId);
  const initialVote: ProviderAzureVote = myReviewer?.vote ?? 10;

  return (
    <section className="pull-details" aria-label="Azure DevOps pull-request details">
      {pending && <p role="status">Loading pull request #{number}…</p>}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <>
          <h3>
            #{detail.id} {detail.title}
          </h3>
          <p>
            {detail.status[0]!.toUpperCase() + detail.status.slice(1)}
            {detail.isDraft ? ' · Draft' : ''} · {detail.author?.displayName ?? 'Unknown author'}
          </p>
          <p>
            {shortRef(detail.sourceRefName)} → {shortRef(detail.targetRefName)} · Merge status:{' '}
            {detail.mergeStatus}
          </p>
          <p>
            Created{' '}
            <time dateTime={detail.createdAt}>{new Date(detail.createdAt).toLocaleString()}</time>
            {detail.closedAt && (
              <>
                {' '}
                · Closed{' '}
                <time dateTime={detail.closedAt}>{new Date(detail.closedAt).toLocaleString()}</time>
              </>
            )}
          </p>
          <p>
            Commits:{' '}
            {detail.commitsCount === null
              ? 'Unavailable'
              : detail.commitsLimited
                ? '100+'
                : detail.commitsCount}{' '}
            · Work items: {detail.workItemsCount === null ? 'Unavailable' : detail.workItemsCount} ·
            Reviewers: {detail.reviewers.length}
          </p>
          <div className="dialog-actions" aria-label="Pull-request sections">
            <button
              type="button"
              aria-pressed={tab === 'details'}
              onClick={() => setTab('details')}
            >
              Details
            </button>
            <button type="button" aria-pressed={tab === 'files'} onClick={() => setTab('files')}>
              Files
            </button>
            <button
              type="button"
              aria-pressed={tab === 'threads'}
              onClick={() => setTab('threads')}
            >
              Threads
            </button>
            <button
              type="button"
              aria-pressed={tab === 'reviewers'}
              onClick={() => setTab('reviewers')}
            >
              Reviewers
            </button>
            <button type="button" aria-pressed={tab === 'checks'} onClick={() => setTab('checks')}>
              Checks
            </button>
            {detail.status === 'active' && (
              <button type="button" onClick={() => setVoting(true)}>
                Submit vote
              </button>
            )}
            {detail.status === 'active' && !detail.isDraft && detail.lastMergeSourceCommit && (
              <button type="button" onClick={() => setCompleting(true)}>
                Complete pull request
              </button>
            )}
          </div>
          {tab === 'details' && (
            <>
              <p className="pull-url">{detail.url}</p>
              <pre className="pull-body">{detail.description || 'No description provided.'}</pre>
              <details>
                <summary>Commit IDs</summary>
                <p>
                  Source: <code>{detail.lastMergeSourceCommit ?? 'Unavailable'}</code>
                </p>
                <p>
                  Target: <code>{detail.lastMergeTargetCommit ?? 'Unavailable'}</code>
                </p>
                {detail.lastMergeCommit && (
                  <p>
                    Merge: <code>{detail.lastMergeCommit}</code>
                  </p>
                )}
              </details>
            </>
          )}
          {tab === 'files' && (
            <AzurePullFiles
              key={detail.lastMergeSourceCommit ?? detail.id}
              target={target}
              number={detail.id}
              onInlineComment={(intent) => setThreadAction(intent)}
            />
          )}
          {tab === 'threads' && (
            <AzurePullThreads
              target={target}
              number={detail.id}
              refreshVersion={threadsVersion}
              onAction={(intent) => setThreadAction(intent)}
            />
          )}
          {tab === 'reviewers' && (
            <section aria-label="Azure DevOps reviewers">
              {detail.reviewers.length ? (
                <ul>
                  {detail.reviewers.map((reviewer) => (
                    <li key={reviewer.id}>
                      <strong>{reviewer.displayName}</strong> · {azureVoteLabels[reviewer.vote]}
                      {reviewer.isRequired ? ' · Required' : ''}
                      {reviewer.hasDeclined ? ' · Declined' : ''}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No reviewers assigned.</p>
              )}
            </section>
          )}
          {tab === 'checks' && (
            <AzurePullStatuses target={target} number={detail.id} projectId={detail.projectId} />
          )}
          {threadAction && (
            <AzureThreadActionDialog
              accountId={target.accountId}
              origin={target.origin}
              repository={target.repository}
              number={detail.id}
              intent={threadAction}
              close={(changed) => {
                setThreadAction(undefined);
                if (changed) setThreadsVersion((value) => value + 1);
              }}
            />
          )}
          {voting && (
            <AzureVoteDialog
              accountId={target.accountId}
              origin={target.origin}
              repository={target.repository}
              number={detail.id}
              initialVote={initialVote}
              close={(changed) => {
                setVoting(false);
                if (changed) setAttempt((value) => value + 1);
              }}
            />
          )}
          {completing && (
            <AzureCompletePullDialog
              accountId={target.accountId}
              origin={target.origin}
              repository={target.repository}
              detail={detail}
              close={(changed) => {
                setCompleting(false);
                if (changed) refreshList();
              }}
            />
          )}
        </>
      )}
      <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
        {error ? 'Retry details' : 'Refresh details'}
      </button>
    </section>
  );
}

function AzurePullPages({
  target,
  status,
}: {
  target: AzurePullTarget;
  status: ProviderAzurePullListOptions['status'];
}) {
  const [pulls, setPulls] = useState<ProviderAzurePullSummary[]>([]);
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
        method: 'providerAzurePullRequests',
        accountId: target.accountId,
        options: { repository: target.repository, status, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerAzurePullRequests') {
          setPulls((current) => {
            const unique = new Map((page === 1 ? [] : current).map((pr) => [pr.id, pr]));
            for (const pr of result.page.pullRequests) unique.set(pr.id, pr);
            return [...unique.values()];
          });
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        } else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Azure DevOps pull requests could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target, status, page, attempt]);

  const search = query.trim().toLocaleLowerCase();
  const visible = pulls.filter((pr) =>
    `#${pr.id} ${pr.title} ${pr.author?.displayName ?? ''} ${pr.sourceRefName} ${pr.targetRefName}`
      .toLocaleLowerCase()
      .includes(search),
  );

  useProviderPoll(
    pending,
    `${status}/${page}/${attempt}`,
    async (read) => {
      const result = await pollNumberedPages(
        page,
        async (current) => {
          const response = await read({
            method: 'providerAzurePullRequests',
            accountId: target.accountId,
            options: { repository: target.repository, status, page: current },
          });
          if (response.kind !== 'providerAzurePullRequests')
            throw new Error('Azure DevOps pull requests could not be refreshed.');
          return { ...response.page, items: response.page.pullRequests };
        },
        (pr) => pr.id,
      );
      return {
        commit: () => {
          setPulls(result.items);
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
  const resetList = () => {
    setPulls([]);
    setSelected(undefined);
    setNextPage(null);
    setPage(1);
    setAttempt((value) => value + 1);
    setActive(0);
    scroll.current?.scrollTo(0, 0);
  };

  return (
    <div className="pull-browser">
      <section aria-label="Pull-request list">
        <label>
          Search loaded pull requests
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
          {pulls.length} pull request{pulls.length === 1 ? '' : 's'} loaded · {visible.length} match
          {pending ? ' · Loading…' : ''}
        </p>
        <div
          ref={scroll}
          className="provider-repositories pull-list"
          role="listbox"
          aria-label="Pull requests"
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
              const pr = visible[item.index]!;
              return (
                <div
                  key={pr.id}
                  id={`${listId}-${pr.id}`}
                  role="option"
                  aria-selected={item.index === active}
                  aria-posinset={item.index + 1}
                  aria-setsize={visible.length}
                  aria-label={`Open pull request #${pr.id}: ${pr.title}`}
                  className="provider-repository"
                  style={{
                    position: 'absolute',
                    top: item.start,
                    height: item.size,
                    width: '100%',
                  }}
                  onClick={() => {
                    setActive(item.index);
                    setSelected(pr.id);
                  }}
                >
                  <strong>
                    #{pr.id} {pr.title}
                  </strong>
                  <span>
                    {pr.status[0]!.toUpperCase() + pr.status.slice(1)}
                    {pr.isDraft ? ' · Draft' : ''} · {pr.author?.displayName ?? 'Unknown author'} ·{' '}
                    {shortRef(pr.sourceRefName)} → {shortRef(pr.targetRefName)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {!pending && !error && !visible.length && (
          <p>
            {pulls.length ? 'No loaded pull requests match.' : 'No pull requests in this status.'}
          </p>
        )}
        {error && (
          <p role="alert">
            {error}{' '}
            <button
              type="button"
              disabled={pending}
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry pull requests
            </button>
          </p>
        )}
        {nextPage !== null && !error && (
          <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
            Load more pull requests
          </button>
        )}
        {limited && <p>Showing at most 10,000 pull requests.</p>}
        <button type="button" disabled={pending} onClick={resetList}>
          Refresh pull requests
        </button>
        <p>Search covers loaded results. Use arrow keys and Enter to open details.</p>
      </section>
      {selected !== undefined ? (
        <AzurePullDetails
          key={selected}
          target={target}
          number={selected}
          refreshList={resetList}
        />
      ) : (
        <p>Select a pull request to view its details.</p>
      )}
    </div>
  );
}

export function AzurePullRequests({
  target,
  onChooseRepository,
}: {
  target: AzurePullTarget;
  onChooseRepository: () => void;
}) {
  const [status, setStatus] = useState<ProviderAzurePullListOptions['status']>('active');
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <p>
        {target.origin}/{target.repository.project}/_git/{target.repository.repositoryName}
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={() => setCreating(true)}>
          New pull request
        </button>
        <button type="button" onClick={onChooseRepository}>
          Choose repository
        </button>
        <label>
          Pull-request status{' '}
          <select
            aria-label="Pull-request state"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as ProviderAzurePullListOptions['status'])
            }
          >
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="abandoned">Abandoned</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>
      <ProviderPolling
        key={`${target.accountId}/${target.repository.repositoryId}/${status}/${version}`}
        accountId={target.accountId}
        scope={`azure-pulls/${target.repository.repositoryId}`}
      >
        <AzurePullPages target={target} status={status} />
      </ProviderPolling>
      {creating && (
        <AzureCreatePullDialog
          accountId={target.accountId}
          origin={target.origin}
          repository={target.repository}
          close={(created) => {
            setCreating(false);
            if (created) {
              setStatus('active');
              setVersion((value) => value + 1);
            }
          }}
        />
      )}
    </>
  );
}
