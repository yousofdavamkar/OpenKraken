import { BitbucketMergeChecks, BitbucketStatuses } from './bitbucket-statuses.js';
import { BitbucketComments } from './bitbucket-comments.js';
import { BitbucketFiles } from './bitbucket-files.js';
import { BitbucketReviewActionDialog } from './bitbucket-review-actions.js';
import { BitbucketMergeDialog } from './bitbucket-merge.js';
import {
  providerBitbucketDcRevisionSchema,
  providerBitbucketRevisionSchema,
  type ProviderBitbucketDcMergeability,
  type ProviderBitbucketDcPullDetails,
  type ProviderBitbucketPullDetails,
  type ProviderBitbucketReviewAction,
  type ProviderPullOptions,
} from '@openkraken/ipc-contract';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { useProviderPoll } from './provider-polling.js';

type PersonRow = { id: string; name: string; description: string; date?: string | null };
function People({ label, rows }: { label: string; rows: PersonRow[] | null }) {
  const scroll = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const visible = (rows ?? []).filter((row) =>
    `${row.name} ${row.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 72,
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
    <section aria-label={label}>
      <p>
        {label}: {rows === null ? 'Not available' : rows.length}
      </p>
      {rows !== null && rows.length > 0 && (
        <>
          <label>
            Search {label.toLowerCase()}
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
          <div
            ref={scroll}
            role="listbox"
            aria-label={label}
            className="provider-repositories"
            tabIndex={0}
            aria-activedescendant={visible[active] ? `${listId}-${visible[active].id}` : undefined}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') activate(active + 1);
              else if (event.key === 'ArrowUp') activate(active - 1);
              else if (event.key === 'Home') activate(0);
              else if (event.key === 'End') activate(visible.length - 1);
              else return;
              event.preventDefault();
            }}
          >
            <div style={{ position: 'relative', height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map((item) => {
                const row = visible[item.index]!;
                return (
                  <div
                    key={row.id}
                    id={`${listId}-${row.id}`}
                    role="option"
                    aria-label={row.name}
                    aria-selected={item.index === active}
                    aria-posinset={item.index + 1}
                    aria-setsize={visible.length}
                    className="provider-repository"
                    style={{
                      position: 'absolute',
                      top: item.start,
                      height: item.size,
                      width: '100%',
                    }}
                    onClick={() => activate(item.index)}
                  >
                    <strong>{row.name}</strong>
                    <span>{row.description}</span>
                    {row.date && (
                      <time dateTime={row.date}>{new Date(row.date).toLocaleString()}</time>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {visible.length === 0 && <p>No people match.</p>}
        </>
      )}
    </section>
  );
}
const booleanLabel = (value: boolean | null) =>
  value === null ? 'Not available' : value ? 'Yes' : 'No';
function endpointLabel(
  endpoint: ProviderBitbucketPullDetails['source'] | ProviderBitbucketDcPullDetails['source'],
) {
  return `${endpoint.repository ? `${endpoint.repository.owner}/${endpoint.repository.name}` : 'Unavailable repository'}:${endpoint.branch ?? 'Unavailable branch'}`;
}

function BitbucketDcMergeabilityPanel({
  accountId,
  options,
}: {
  accountId: string;
  options: ProviderPullOptions;
}) {
  const [state, setState] = useState<ProviderBitbucketDcMergeability>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    setState(undefined);
    void window.openkraken
      .request({
        id,
        method: 'providerBitbucketDcPullMergeability',
        accountId,
        options,
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'providerBitbucketDcPullMergeability') setState(result.mergeability);
        else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Merge checks could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [accountId, options, attempt]);
  return (
    <section aria-label="Bitbucket merge checks">
      {pending && <p role="status">Loading merge checks…</p>}
      {error && <p role="alert">{error}</p>}
      {state && (
        <>
          <p>
            Mergeable: {state.canMerge ? 'Yes' : 'No'} · Conflicts:{' '}
            {state.conflicted ? 'Yes' : 'No'}
            {state.outcome ? ` · ${state.outcome}` : ''}
          </p>
          {state.vetoes.length > 0 && (
            <ul>
              {state.vetoes.map((veto, index) => (
                <li key={index}>
                  <strong>{veto.summary}</strong>
                  {veto.detail ? ` — ${veto.detail}` : ''}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
        {error ? 'Retry merge checks' : 'Refresh merge checks'}
      </button>
    </section>
  );
}

export function BitbucketPullDetails({
  target,
  number,
  refreshList,
}: {
  target: {
    provider?: 'github' | 'gitlab' | 'bitbucket' | 'bitbucket-dc' | 'azure';
    origin?: string;
    accountId: string;
    currentUserId?: string;
    repository: ProviderPullOptions['repository'];
  };
  number: number;
  refreshList?: () => void;
}) {
  const dc = target.provider === 'bitbucket-dc';
  const [detail, setDetail] = useState<
    ProviderBitbucketPullDetails | ProviderBitbucketDcPullDetails
  >();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [panel, setPanel] = useState<'files' | 'comments' | 'checks' | 'merge'>();
  const [reviewAction, setReviewAction] = useState<ProviderBitbucketReviewAction>();
  const [merging, setMerging] = useState(false);
  const showFiles = panel === 'files';
  const showComments = panel === 'comments';
  const comparisonKey = JSON.stringify([detail?.repositoryId, detail?.source, detail?.destination]);
  const repositoryId = detail?.repositoryId;
  const sourceRepositoryId = detail?.source.repository?.id;
  const sourceCommit = detail?.source.commit;
  const destinationCommit = detail?.destination.commit;
  const source = detail?.source;
  const statusOptions = useMemo(
    () =>
      !dc && repositoryId && source && source.repository?.id !== undefined
        ? {
            repository: target.repository,
            number,
            repositoryId,
            source: source as ProviderBitbucketPullDetails['source'],
          }
        : !dc && repositoryId && source
          ? {
              repository: target.repository,
              number,
              repositoryId,
              source: source as ProviderBitbucketPullDetails['source'],
            }
          : undefined,
    [dc, target.repository, number, repositoryId, source],
  );
  const destination = detail?.destination;
  const mergeOptions = useMemo(
    () =>
      !dc && statusOptions && destination
        ? {
            ...statusOptions,
            destination: destination as ProviderBitbucketPullDetails['destination'],
          }
        : undefined,
    [dc, statusOptions, destination],
  );
  const dcMergeabilityOptions = useMemo(
    () => ({ repository: target.repository, number }),
    [target.repository, number],
  );
  const context = useMemo(() => {
    if (dc) {
      const revision = providerBitbucketDcRevisionSchema.safeParse({
        repositoryId,
        sourceCommit,
        destinationCommit,
      });
      return revision.success
        ? {
            provider: 'bitbucket-dc' as const,
            accountId: target.accountId,
            options: { repository: target.repository, number, revision: revision.data },
          }
        : null;
    }
    const revision = providerBitbucketRevisionSchema.safeParse({
      repositoryId,
      sourceRepositoryId,
      sourceCommit,
      destinationCommit,
    });
    return revision.success
      ? {
          provider: 'bitbucket' as const,
          accountId: target.accountId,
          options: { repository: target.repository, number, revision: revision.data },
        }
      : null;
  }, [
    dc,
    repositoryId,
    sourceRepositoryId,
    sourceCommit,
    destinationCommit,
    target.accountId,
    target.repository,
    number,
  ]);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    setDetail(undefined);
    void window.openkraken
      .request({
        id,
        method: dc ? 'providerBitbucketDcPullRequest' : 'providerBitbucketPullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number },
      })
      .then((result) => {
        if (!alive) return;
        if (
          result.kind === 'providerBitbucketPullRequest' ||
          result.kind === 'providerBitbucketDcPullRequest'
        )
          setDetail(result.pullRequest);
        else if (result.kind === 'error') setError(result.message);
      })
      .catch(() => {
        if (alive) setError('Bitbucket pull-request details could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target.accountId, target.repository, dc, number, attempt]);
  useProviderPoll(
    pending || !!reviewAction || merging,
    `${number}/${attempt}`,
    async (read) => {
      const result = await read({
        method: dc ? 'providerBitbucketDcPullRequest' : 'providerBitbucketPullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number },
      });
      if (
        result.kind !== 'providerBitbucketPullRequest' &&
        result.kind !== 'providerBitbucketDcPullRequest'
      )
        throw new Error('Bitbucket pull-request details could not be refreshed.');
      const nextPull = result.pullRequest;
      return {
        resetChildren:
          detail?.repositoryId !== nextPull.repositoryId ||
          ((showFiles || panel === 'checks' || panel === 'merge') &&
            comparisonKey !==
              JSON.stringify([nextPull.repositoryId, nextPull.source, nextPull.destination])),
        commit: () => {
          setDetail((previous) =>
            previous &&
            previous.provider === nextPull.provider &&
            JSON.stringify(previous.source) === JSON.stringify(nextPull.source) &&
            JSON.stringify(previous.destination) === JSON.stringify(nextPull.destination)
              ? ({
                  ...nextPull,
                  source: previous.source,
                  destination: previous.destination,
                } as typeof nextPull)
              : nextPull,
          );
          setError('');
        },
      };
    },
    1,
  );
  const myReviewState: 'approved' | 'changes_requested' | 'none' = useMemo(() => {
    if (!detail || !target.currentUserId) return 'none';
    if (detail.provider === 'bitbucket') {
      const entry = detail.participants?.find((item) => item.user?.id === target.currentUserId);
      if (!entry) return 'none';
      if (entry.approved || entry.state === 'approved') return 'approved';
      if (entry.state === 'changes_requested') return 'changes_requested';
      return 'none';
    }
    const entry =
      detail.reviewers.find((item) => item.user.id === target.currentUserId) ??
      detail.participants.find((item) => item.user.id === target.currentUserId);
    if (!entry) return 'none';
    if (entry.approved || entry.status === 'APPROVED') return 'approved';
    if (entry.status === 'NEEDS_WORK') return 'changes_requested';
    return 'none';
  }, [detail, target.currentUserId]);
  const canReview = !!detail && detail.state === 'open' && !!detail.source.commit;
  const canMerge =
    !!detail &&
    detail.state === 'open' &&
    !detail.draft &&
    !!detail.source.commit &&
    !!detail.destination.commit;
  return (
    <section className="pull-details" aria-label="Bitbucket pull-request details">
      {pending && <p role="status">Loading pull request #{number}…</p>}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <>
          <h3>
            #{detail.number} {detail.title}
          </h3>
          <p>
            {detail.state[0]!.toUpperCase() + detail.state.slice(1)}
            {detail.draft ? ' · Draft' : ''} · {detail.author ?? 'Deleted account'}
          </p>
          <p>
            {endpointLabel(detail.source)} → {endpointLabel(detail.destination)}
          </p>
          {!detail.source.repository && <p>Source repository unavailable.</p>}
          <p>
            Updated{' '}
            <time dateTime={detail.updatedAt}>{new Date(detail.updatedAt).toLocaleString()}</time>
          </p>
          <p>
            Comments: {detail.comments ?? 'Not available'} · Open tasks:{' '}
            {detail.openTasks ?? 'Not available'}
          </p>
          {detail.provider === 'bitbucket' ? (
            <p>
              Queued: {booleanLabel(detail.queued)} · Close source branch on merge:{' '}
              {booleanLabel(detail.closeSourceBranch)}
            </p>
          ) : (
            <p>
              Version: {detail.version}
              {detail.mergeOutcome ? ` · Merge status: ${detail.mergeOutcome}` : ''}
            </p>
          )}
          <p>
            Source commit: <code>{detail.source.commit ?? 'Not available'}</code>
          </p>
          <p>
            Destination commit: <code>{detail.destination.commit ?? 'Not available'}</code>
          </p>
          {detail.provider === 'bitbucket' && detail.mergeCommit && (
            <p>
              Merge commit: <code>{detail.mergeCommit}</code>
            </p>
          )}
          {detail.provider === 'bitbucket' && detail.closedBy && (
            <p>Closed by: {detail.closedBy.name}</p>
          )}
          {detail.provider === 'bitbucket' && detail.reason && (
            <p className="pull-body">Reason: {detail.reason}</p>
          )}
          <p className="pull-body">{detail.body || 'No description.'}</p>
          <p className="provider-url">{detail.url}</p>
          <div className="dialog-actions" aria-label="Pull-request actions">
            {myReviewState === 'approved' ? (
              <button
                type="button"
                disabled={!canReview}
                onClick={() => setReviewAction('unapprove')}
              >
                Remove approval
              </button>
            ) : (
              <button
                type="button"
                disabled={!canReview}
                onClick={() => setReviewAction('approve')}
              >
                Approve
              </button>
            )}
            {myReviewState === 'changes_requested' ? (
              <button
                type="button"
                disabled={!canReview}
                onClick={() => setReviewAction('remove_change_request')}
              >
                Remove change request
              </button>
            ) : (
              <button
                type="button"
                disabled={!canReview}
                onClick={() => setReviewAction('request_changes')}
              >
                Request changes
              </button>
            )}
            <button type="button" disabled={!canMerge} onClick={() => setMerging(true)}>
              Merge pull request
            </button>
          </div>
          <button
            onClick={() => {
              setPanel(showFiles ? undefined : 'files');
            }}
          >
            {showFiles ? 'Hide files' : 'Show files'}
          </button>
          {showFiles &&
            (context ? (
              <BitbucketFiles key={comparisonKey} context={context} />
            ) : (
              <p>Files require an available source repository and full commit identifiers.</p>
            ))}
          <button
            onClick={() => {
              setPanel(showComments ? undefined : 'comments');
            }}
          >
            {showComments ? 'Hide comments' : 'Show comments'}
          </button>
          {showComments && (
            <BitbucketComments
              key={`${target.accountId}/${detail.repositoryId}/${number}`}
              provider={dc ? 'bitbucket-dc' : 'bitbucket'}
              target={target}
              number={number}
              repositoryId={detail.repositoryId}
              currentUserId={target.currentUserId}
            />
          )}
          {!dc && (
            <>
              <button
                aria-expanded={panel === 'checks'}
                onClick={() => setPanel(panel === 'checks' ? undefined : 'checks')}
              >
                {panel === 'checks' ? 'Hide build checks' : 'Show build checks'}
              </button>
              {panel === 'checks' && statusOptions && (
                <BitbucketStatuses
                  key={comparisonKey}
                  accountId={target.accountId}
                  options={statusOptions}
                />
              )}
            </>
          )}
          <button
            aria-expanded={panel === 'merge'}
            onClick={() => setPanel(panel === 'merge' ? undefined : 'merge')}
          >
            {panel === 'merge' ? 'Hide merge checks' : 'Show merge checks'}
          </button>
          {panel === 'merge' &&
            (dc ? (
              <BitbucketDcMergeabilityPanel
                key={comparisonKey}
                accountId={target.accountId}
                options={dcMergeabilityOptions}
              />
            ) : (
              mergeOptions && (
                <BitbucketMergeChecks
                  key={comparisonKey}
                  accountId={target.accountId}
                  options={mergeOptions}
                />
              )
            ))}
          <People
            label="Reviewers"
            rows={
              detail.provider === 'bitbucket'
                ? (detail.reviewers?.map((user, index) => ({
                    id: user?.id ?? `deleted-${index}`,
                    name: user?.name ?? 'Deleted account',
                    description: 'Added as reviewer',
                  })) ?? null)
                : detail.reviewers.map((item) => ({
                    id: item.user.id,
                    name: item.user.name,
                    description: `Reviewer · Approved: ${item.approved ? 'Yes' : 'No'} · ${item.status === 'NEEDS_WORK' ? 'Changes requested' : item.status === 'APPROVED' ? 'Approved' : 'No review state'}`,
                  }))
            }
          />
          <People
            label="Review participants"
            rows={
              detail.provider === 'bitbucket'
                ? (detail.participants?.map((item, index) => ({
                    id: item.user?.id ?? `deleted-${index}`,
                    name: item.user?.name ?? 'Deleted account',
                    description: `${item.role === 'REVIEWER' ? 'Reviewer' : 'Participant'} · Approved: ${item.approved ? 'Yes' : 'No'} · ${item.state === 'changes_requested' ? 'Changes requested' : item.state === 'approved' ? 'Approved' : 'No review state'}`,
                    date: item.participatedAt,
                  })) ?? null)
                : detail.participants.map((item) => ({
                    id: item.user.id,
                    name: item.user.name,
                    description: `${item.role} · Approved: ${item.approved ? 'Yes' : 'No'} · ${item.status === 'NEEDS_WORK' ? 'Changes requested' : item.status === 'APPROVED' ? 'Approved' : 'No review state'}`,
                  }))
            }
          />
          {reviewAction && detail.source.commit && (
            <BitbucketReviewActionDialog
              provider={dc ? 'bitbucket-dc' : 'bitbucket'}
              accountId={target.accountId}
              repository={target.repository}
              number={number}
              repositoryId={detail.repositoryId}
              sourceCommit={detail.source.commit}
              action={reviewAction}
              close={(didChange) => {
                setReviewAction(undefined);
                if (didChange) setAttempt((value) => value + 1);
              }}
            />
          )}
          {merging && (
            <BitbucketMergeDialog
              target={{
                provider: dc ? 'bitbucket-dc' : 'bitbucket',
                accountId: target.accountId,
                origin: target.origin ?? new URL(detail.url).origin,
                repository: target.repository,
                number,
              }}
              initialDetail={detail}
              close={(didChange) => {
                setMerging(false);
                if (didChange) {
                  if (refreshList) refreshList();
                  else setAttempt((value) => value + 1);
                }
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
