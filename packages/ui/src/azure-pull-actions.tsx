import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerAzureCompletePullIntentSchema,
  providerAzureCreatePullIntentSchema,
  providerAzureThreadIntentSchema,
  providerAzureVoteIntentSchema,
  type ProviderAzureCompletePullPreview,
  type ProviderAzureCompletePullWrite,
  type ProviderAzureCreatePullPreview,
  type ProviderAzureCreatePullWrite,
  type ProviderAzureMergeStrategy,
  type ProviderAzurePullDetails,
  type ProviderAzurePullSummary,
  type ProviderAzureRepositoryTarget,
  type ProviderAzureReviewer,
  type ProviderAzureThread,
  type ProviderAzureThreadIntent,
  type ProviderAzureThreadPreview,
  type ProviderAzureThreadWrite,
  type ProviderAzureThreadWritten,
  type ProviderAzureVote,
  type ProviderAzureVotePreview,
  type ProviderAzureVoteWrite,
  type ProviderAzureWritableThreadStatus,
} from '@openkraken/ipc-contract';

export const azureVoteLabels: Record<ProviderAzureVote, string> = {
  10: 'Approved (10)',
  5: 'Approved with suggestions (5)',
  0: 'No vote / Reset (0)',
  [-5]: 'Waiting for author (-5)',
  [-10]: 'Rejected (-10)',
};

export const azureThreadStatusLabels: Record<string, string> = {
  active: 'Active',
  fixed: 'Resolved (Fixed)',
  wontFix: "Won't fix",
  closed: 'Closed',
  byDesign: 'By design',
  pending: 'Pending',
  unknown: 'Unknown',
};

const mergeStrategyLabels: Record<ProviderAzureMergeStrategy, string> = {
  noFastForward: 'Merge commit (no fast-forward)',
  squash: 'Squash commit',
  rebase: 'Rebase and fast-forward',
  rebaseMerge: 'Semi-linear merge (rebase merge)',
};

export type AzureThreadDialogIntent =
  | { action: 'comment' }
  | {
      action: 'inline';
      iterationId: number;
      filePath: string;
      side: 'left' | 'right';
      line: number;
      page?: number;
    }
  | { action: 'reply'; threadId: number }
  | { action: 'status'; threadId: number; status: ProviderAzureWritableThreadStatus };

export function AzureThreadActionDialog({
  accountId,
  origin,
  repository,
  number,
  intent,
  close,
}: {
  accountId: string;
  origin: string;
  repository: ProviderAzureRepositoryTarget;
  number: number;
  intent: AzureThreadDialogIntent;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const bodyId = useId();
  const [body, setBody] = useState('');
  const [statusChoice, setStatusChoice] = useState<ProviderAzureWritableThreadStatus>(
    intent.action === 'status' ? intent.status : 'fixed',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderAzureThreadPreview>();
  const [prepared, setPrepared] = useState<ProviderAzureThreadWrite>();
  const [result, setResult] = useState<ProviderAzureThreadWritten>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [inspectedThreads, setInspectedThreads] = useState<ProviderAzureThread[]>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const label =
    intent.action === 'inline'
      ? 'New inline comment'
      : intent.action === 'comment'
        ? 'New comment thread'
        : intent.action === 'reply'
          ? `Reply to thread #${intent.threadId}`
          : `Update thread #${intent.threadId} status`;

  const candidateIntent: unknown =
    intent.action === 'status'
      ? { repository, number, action: 'status', threadId: intent.threadId, status: statusChoice }
      : intent.action === 'reply'
        ? { repository, number, action: 'reply', threadId: intent.threadId, body }
        : intent.action === 'inline'
          ? {
              repository,
              number,
              action: 'inline',
              iterationId: intent.iterationId,
              filePath: intent.filePath,
              side: intent.side,
              line: intent.line,
              ...(intent.page !== undefined ? { page: intent.page } : {}),
              body,
            }
          : { repository, number, action: 'comment', body };
  const draft = providerAzureThreadIntentSchema.safeParse(candidateIntent);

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
        method: 'providerAzurePullThreadPreview',
        accountId,
        options: draft.data,
      });
      if (response.kind === 'providerAzurePullThreadPreview') {
        setPreview(response.preview);
        setPrepared({
          intent: draft.data as ProviderAzureThreadIntent,
          revision: response.preview.revision,
        });
      } else if (response.kind === 'error') setError(response.message);
      else setError('Thread review cancelled.');
    } catch {
      setError('Thread review could not be loaded.');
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
        method: 'providerAzurePullThreadWrite',
        accountId,
        options: prepared,
      });
      if (response.kind === 'providerAzurePullThreadWritten') {
        setResult(response.result);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Thread action cancelled before submission.');
        setPrepared(undefined);
      }
    } catch {
      setError('The thread action result is uncertain. Check existing threads before retrying.');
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
        method: 'providerAzurePullThreads',
        accountId,
        options: { repository, number, page: 1 },
      });
      if (response.kind === 'providerAzurePullThreads') setInspectedThreads(response.page.threads);
      else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('Existing threads could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Azure DevOps thread action"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>{label}</h2>
      <p>
        {origin}/{repository.project}/{repository.repositoryName} · PR #{number}
      </p>
      {intent.action === 'inline' && (
        <p>
          File: <code>{intent.filePath}</code> · {intent.side === 'left' ? 'Old' : 'New'} line{' '}
          {intent.line} (iteration {intent.iterationId})
        </p>
      )}
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>{intent.action === 'status' ? 'Target thread status' : 'Comment text'}</legend>
        {intent.action === 'status' ? (
          <label>
            Thread status
            <select
              aria-label="Thread status"
              value={statusChoice}
              onChange={(event) =>
                setStatusChoice(event.target.value as ProviderAzureWritableThreadStatus)
              }
            >
              <option value="fixed">Resolved (Fixed)</option>
              <option value="active">Active</option>
              <option value="wontFix">Won&apos;t fix</option>
              <option value="closed">Closed</option>
              <option value="byDesign">By design</option>
              <option value="pending">Pending</option>
            </select>
          </label>
        ) : (
          <>
            <label htmlFor={bodyId}>Comment</label>
            <textarea
              id={bodyId}
              rows={5}
              maxLength={65536}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </>
        )}
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm Azure thread action">
          <h3>Review before sending</h3>
          <p>
            PR #{preview.pullRequest.id}: {preview.pullRequest.title} ({preview.pullRequest.status})
          </p>
          {preview.inline && (
            <p>
              Inline location: <code>{preview.inline.filePath}</code> ({preview.inline.side} line{' '}
              {preview.inline.line})
            </p>
          )}
          {preview.thread && (
            <p>
              Current thread #{preview.thread.id} status:{' '}
              {azureThreadStatusLabels[preview.thread.status] ?? preview.thread.status}
            </p>
          )}
          {prepared.intent.action === 'status' ? (
            <p>
              New status:{' '}
              {azureThreadStatusLabels[prepared.intent.status] ?? prepared.intent.status}
            </p>
          ) : (
            <pre>{prepared.intent.body}</pre>
          )}
          <p>Confirmation sends this action to Azure DevOps.</p>
        </section>
      )}
      {busy && <p role="status">Waiting for Azure DevOps…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <section aria-label="Azure thread action result">
          <p role="status">
            {result.kind === 'created'
              ? `Created thread #${result.thread.id}.`
              : result.kind === 'replied'
                ? `Posted reply #${result.comment.id}.`
                : `Updated thread #${result.thread.id} to ${azureThreadStatusLabels[result.thread.status] ?? result.thread.status}.`}
          </p>
        </section>
      )}
      {uncertain && (
        <section aria-label="Uncertain Azure thread action">
          <p>
            The result is uncertain. Check existing threads before retrying to avoid duplicates.
          </p>
          <button type="button" disabled={busy} onClick={() => void checkExisting()}>
            Check existing threads
          </button>
          {inspectedThreads && (
            <section aria-label="Observed Azure threads">
              <p>Loaded {inspectedThreads.length} current threads (read-only observation).</p>
              <ul>
                {inspectedThreads.slice(0, 10).map((thread) => (
                  <li key={thread.id}>
                    #{thread.id} ({azureThreadStatusLabels[thread.status] ?? thread.status}):{' '}
                    {thread.comments[0]?.content.slice(0, 120) || 'No text'}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setUncertain(false);
                  setInspectedThreads(undefined);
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
          Close action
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
                Edit action
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm thread action
              </button>
            </>
          ) : (
            <button type="button" disabled={busy || !draft.success} onClick={() => void review()}>
              Review thread action
            </button>
          ))}
      </div>
    </dialog>
  );
}

export function AzureVoteDialog({
  accountId,
  origin,
  repository,
  number,
  initialVote,
  close,
}: {
  accountId: string;
  origin: string;
  repository: ProviderAzureRepositoryTarget;
  number: number;
  initialVote: ProviderAzureVote;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [vote, setVote] = useState<ProviderAzureVote>(initialVote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderAzureVotePreview>();
  const [prepared, setPrepared] = useState<ProviderAzureVoteWrite>();
  const [result, setResult] = useState<ProviderAzureReviewer>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [observed, setObserved] = useState<ProviderAzurePullDetails>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const draft = providerAzureVoteIntentSchema.safeParse({ repository, number, vote });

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
        method: 'providerAzurePullVotePreview',
        accountId,
        options: draft.data,
      });
      if (response.kind === 'providerAzurePullVotePreview') {
        setPreview(response.preview);
        setPrepared({ intent: draft.data, revision: response.preview.revision });
      } else if (response.kind === 'error') setError(response.message);
      else setError('Vote review cancelled.');
    } catch {
      setError('Vote review could not be loaded.');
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
        method: 'providerAzurePullVoteWrite',
        accountId,
        options: prepared,
      });
      if (response.kind === 'providerAzurePullVoteWritten') {
        setResult(response.reviewer);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Vote cancelled before submission.');
        setPrepared(undefined);
      }
    } catch {
      setError('Vote submission result is uncertain. Check the pull request before retrying.');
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
        method: 'providerAzurePullRequest',
        accountId,
        options: { repository, number },
      });
      if (response.kind === 'providerAzurePullRequest') setObserved(response.pullRequest);
      else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('Current pull-request state could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Submit Azure DevOps reviewer vote"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>Submit reviewer vote</h2>
      <p>
        {origin}/{repository.project}/{repository.repositoryName} · PR #{number}
      </p>
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>Reviewer vote</legend>
        <label>
          Vote
          <select
            aria-label="Reviewer vote"
            value={String(vote)}
            onChange={(event) => setVote(Number(event.target.value) as ProviderAzureVote)}
          >
            <option value="10">Approve (10)</option>
            <option value="5">Approve with suggestions (5)</option>
            <option value="0">Reset vote (0)</option>
            <option value="-5">Wait for author (-5)</option>
            <option value="-10">Reject (-10)</option>
          </select>
        </label>
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm reviewer vote">
          <h3>Review vote</h3>
          <p>
            PR #{preview.pullRequest.id}: {preview.pullRequest.title}
          </p>
          <p>
            Current vote:{' '}
            {preview.currentVote === null ? 'Not voted' : azureVoteLabels[preview.currentVote]}
          </p>
          <p>Requested vote: {azureVoteLabels[preview.requestedVote]}</p>
        </section>
      )}
      {busy && <p role="status">Waiting for Azure DevOps…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          Recorded vote for {result.displayName}: {azureVoteLabels[result.vote]}.
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain reviewer vote">
          <p>The vote result is uncertain. Inspect current reviewers before retrying.</p>
          <button type="button" disabled={busy} onClick={() => void checkExisting()}>
            Check current reviewers
          </button>
          {observed && (
            <section aria-label="Observed Azure reviewers">
              <p>PR #{observed.id} reviewers (read-only observation):</p>
              <ul>
                {observed.reviewers.map((reviewer) => (
                  <li key={reviewer.id}>
                    {reviewer.displayName}: {azureVoteLabels[reviewer.vote]}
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
          Close vote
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
                Edit vote
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm vote
              </button>
            </>
          ) : (
            <button type="button" disabled={busy || !draft.success} onClick={() => void review()}>
              Review vote
            </button>
          ))}
      </div>
    </dialog>
  );
}

export function AzureCompletePullDialog({
  accountId,
  origin,
  repository,
  detail,
  close,
}: {
  accountId: string;
  origin: string;
  repository: ProviderAzureRepositoryTarget;
  detail: ProviderAzurePullDetails;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [mergeStrategy, setMergeStrategy] = useState<ProviderAzureMergeStrategy>('noFastForward');
  const [deleteSourceBranch, setDeleteSourceBranch] = useState(false);
  const [mergeCommitMessage, setMergeCommitMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderAzureCompletePullPreview>();
  const [prepared, setPrepared] = useState<ProviderAzureCompletePullWrite>();
  const [result, setResult] = useState<ProviderAzurePullSummary>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [observed, setObserved] = useState<ProviderAzurePullDetails>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const draft = providerAzureCompletePullIntentSchema.safeParse({
    repository,
    number: detail.id,
    lastMergeSourceCommit: detail.lastMergeSourceCommit,
    mergeStrategy,
    deleteSourceBranch,
    ...(mergeCommitMessage.trim() ? { mergeCommitMessage: mergeCommitMessage.trim() } : {}),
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
        method: 'providerAzureCompletePullPreview',
        accountId,
        options: draft.data,
      });
      if (response.kind === 'providerAzureCompletePullPreview') {
        setPreview(response.preview);
        setPrepared({ intent: draft.data, revision: response.preview.revision });
      } else if (response.kind === 'error') setError(response.message);
      else setError('Completion review cancelled.');
    } catch {
      setError('Completion review could not be loaded.');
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
        method: 'providerAzureCompletePull',
        accountId,
        options: prepared,
      });
      if (response.kind === 'providerAzurePullCompleted') {
        setResult(response.pullRequest);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Completion cancelled before submission.');
        setPrepared(undefined);
      }
    } catch {
      setError('Completion result is uncertain. Check the pull request before retrying.');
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
        method: 'providerAzurePullRequest',
        accountId,
        options: { repository, number: detail.id },
      });
      if (response.kind === 'providerAzurePullRequest') setObserved(response.pullRequest);
      else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('Current pull-request status could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog pr-merge-dialog"
      aria-label="Complete Azure DevOps pull request"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>Complete pull request #{detail.id}</h2>
      <p>
        {origin}/{repository.project}/{repository.repositoryName}
      </p>
      <p>
        {detail.sourceRefName} → {detail.targetRefName}
      </p>
      <p>
        Reviewed source commit: <code>{detail.lastMergeSourceCommit ?? 'Unavailable'}</code>
      </p>
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>Completion options</legend>
        <label>
          Merge strategy
          <select
            aria-label="Merge strategy"
            value={mergeStrategy}
            onChange={(event) => setMergeStrategy(event.target.value as ProviderAzureMergeStrategy)}
          >
            <option value="noFastForward">{mergeStrategyLabels.noFastForward}</option>
            <option value="squash">{mergeStrategyLabels.squash}</option>
            <option value="rebase">{mergeStrategyLabels.rebase}</option>
            <option value="rebaseMerge">{mergeStrategyLabels.rebaseMerge}</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={deleteSourceBranch}
            onChange={(event) => setDeleteSourceBranch(event.target.checked)}
          />{' '}
          Delete source branch after merging
        </label>
        <label>
          Completion commit message (optional)
          <textarea
            rows={4}
            maxLength={65536}
            value={mergeCommitMessage}
            onChange={(event) => setMergeCommitMessage(event.target.value)}
          />
        </label>
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm Azure completion">
          <h3>Review completion</h3>
          <p>
            PR #{preview.pullRequest.id}: {preview.pullRequest.title} · Merge status:{' '}
            {preview.pullRequest.mergeStatus}
          </p>
          <p>
            Strategy: {mergeStrategyLabels[prepared.intent.mergeStrategy]} · Delete source branch:{' '}
            {prepared.intent.deleteSourceBranch ? 'Yes' : 'No'}
          </p>
          {prepared.intent.mergeCommitMessage && <pre>{prepared.intent.mergeCommitMessage}</pre>}
          {preview.policies.length > 0 && (
            <p>
              Policies:{' '}
              {preview.policies
                .map((policy) => `${policy.displayName}: ${policy.status}`)
                .join(' · ')}
            </p>
          )}
          <p>Confirmation completes and merges this pull request in Azure DevOps.</p>
        </section>
      )}
      {busy && <p role="status">Waiting for Azure DevOps…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          Completed PR #{result.id}: {result.title} ({result.status}).
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain Azure completion">
          <p>Completion status is uncertain. Inspect the pull request before retrying.</p>
          <button type="button" disabled={busy} onClick={() => void checkExisting()}>
            Check current pull request
          </button>
          {observed && (
            <section aria-label="Observed Azure pull request">
              <p>
                PR #{observed.id}: {observed.status} (merge status: {observed.mergeStatus}).
              </p>
              {observed.status === 'active' && (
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
              )}
            </section>
          )}
        </section>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={() => close(changed)}>
          Close completion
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
                Edit options
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm completion
              </button>
            </>
          ) : (
            <button type="button" disabled={busy || !draft.success} onClick={() => void review()}>
              Review completion
            </button>
          ))}
      </div>
    </dialog>
  );
}

export function AzureCreatePullDialog({
  accountId,
  origin,
  repository,
  close,
}: {
  accountId: string;
  origin: string;
  repository: ProviderAzureRepositoryTarget;
  close: (created: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [sourceBranch, setSourceBranch] = useState('');
  const [targetBranch, setTargetBranch] = useState('main');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isDraft, setIsDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderAzureCreatePullPreview>();
  const [prepared, setPrepared] = useState<ProviderAzureCreatePullWrite>();
  const [createdPull, setCreatedPull] = useState<ProviderAzurePullSummary>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [observed, setObserved] = useState<ProviderAzurePullSummary[]>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const draft = providerAzureCreatePullIntentSchema.safeParse({
    repository,
    sourceBranch: sourceBranch.trim(),
    targetBranch: targetBranch.trim(),
    title: title.trim(),
    description,
    isDraft,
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
        method: 'providerAzureCreatePullPreview',
        accountId,
        options: draft.data,
      });
      if (response.kind === 'providerAzureCreatePullPreview') {
        setPreview(response.preview);
        setPrepared({ intent: draft.data, revision: response.preview.revision });
      } else if (response.kind === 'error') setError(response.message);
      else setError('Pull-request review cancelled.');
    } catch {
      setError('Pull-request review could not be loaded.');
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
        method: 'providerAzureCreatePull',
        accountId,
        options: prepared,
      });
      if (response.kind === 'providerAzurePullCreated') {
        setCreatedPull(response.pullRequest);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Pull-request creation cancelled before submission.');
        setPrepared(undefined);
      }
    } catch {
      setError('Pull-request creation result is uncertain. Check existing PRs before retrying.');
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
        method: 'providerAzurePullRequests',
        accountId,
        options: { repository, status: 'active', page: 1 },
      });
      if (response.kind === 'providerAzurePullRequests') setObserved(response.page.pullRequests);
      else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('Existing pull requests could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Create Azure DevOps pull request"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>Create pull request</h2>
      <p>
        {origin}/{repository.project}/{repository.repositoryName}
      </p>
      <fieldset disabled={busy || !!prepared || !!createdPull || uncertain}>
        <legend>Branches and details</legend>
        <label>
          Source branch
          <input
            type="text"
            value={sourceBranch}
            maxLength={1024}
            placeholder="feature/my-change"
            onChange={(event) => setSourceBranch(event.target.value)}
          />
        </label>
        <label>
          Target branch
          <input
            type="text"
            value={targetBranch}
            maxLength={1024}
            onChange={(event) => setTargetBranch(event.target.value)}
          />
        </label>
        <label>
          Title
          <input
            type="text"
            value={title}
            maxLength={256}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          Description
          <textarea
            rows={5}
            maxLength={65536}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={isDraft}
            onChange={(event) => setIsDraft(event.target.checked)}
          />{' '}
          Create as draft pull request
        </label>
      </fieldset>
      {prepared && preview && !createdPull && (
        <section aria-label="Confirm Azure pull request creation">
          <h3>Review new pull request</h3>
          <p>
            {preview.sourceBranch} (<code>{preview.sourceCommit.slice(0, 12)}</code>) →{' '}
            {preview.targetBranch} (<code>{preview.targetCommit.slice(0, 12)}</code>)
          </p>
          <p>
            Title: {prepared.intent.title} {prepared.intent.isDraft ? '· Draft' : ''}
          </p>
          {prepared.intent.description && <pre>{prepared.intent.description}</pre>}
        </section>
      )}
      {busy && <p role="status">Waiting for Azure DevOps…</p>}
      {error && <p role="alert">{error}</p>}
      {createdPull && (
        <section aria-label="Created Azure pull request">
          <p role="status">
            Created pull request #{createdPull.id}: {createdPull.title}
            {createdPull.isDraft ? ' (Draft)' : ''}.
          </p>
          <p>{createdPull.url}</p>
        </section>
      )}
      {uncertain && (
        <section aria-label="Uncertain Azure pull request creation">
          <p>Creation result is uncertain. Check active pull requests before retrying.</p>
          <button type="button" disabled={busy} onClick={() => void checkExisting()}>
            Check existing pull requests
          </button>
          {observed && (
            <section aria-label="Observed Azure pull requests">
              <ul>
                {observed.slice(0, 10).map((pr) => (
                  <li key={pr.id}>
                    #{pr.id}: {pr.title} ({pr.sourceRefName} → {pr.targetRefName})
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
          Close
        </button>
        {!createdPull &&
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
                Edit pull request
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm pull request
              </button>
            </>
          ) : (
            <button type="button" disabled={busy || !draft.success} onClick={() => void review()}>
              Review pull request
            </button>
          ))}
      </div>
    </dialog>
  );
}
