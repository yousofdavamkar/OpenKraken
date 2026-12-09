import { useMergeDraft } from './merge-draft.js';
import { MergeDraftClose } from './merge-draft-close.js';
import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerMergePullSchema,
  type ProviderMergeMethod,
  type ProviderMergePreview,
  type ProviderMergeQueueEntry,
  type ProviderPullDetails,
  type ProviderPullMergeQueueState,
  type ProviderPullOptions,
} from '@openkraken/ipc-contract';
type Target = {
  accountId: string;
  origin: string;
  repository: ProviderPullOptions['repository'];
  number: number;
};
const methodNames: Record<ProviderMergeMethod, string> = {
  merge: 'Merge commit',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge',
};
export function GitHubMergeDialog({
  target,
  close,
}: {
  target: Target;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    request = useRef<string | undefined>(undefined);
  const [preview, setPreview] = useState<ProviderMergePreview>();
  const recovery = useMergeDraft(
    { accountId: target.accountId, repository: target.repository, number: target.number },
    (draft) => draft.provider === 'github',
    {
      provider: 'github',
      method: 'merge',
      defaults: true,
      title: '',
      message: '',
      uncertain: false,
    },
  );
  const { fields, dirty } = recovery;
  const { title, message, defaults, uncertain } = fields;
  const cancelled = useRef(false);
  const method =
    preview?.methods.length && !preview.methods.includes(fields.method)
      ? preview.methods[0]!
      : fields.method;
  const [attempt, setAttempt] = useState(0);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(true),
    [confirmed, setConfirmed] = useState(false),
    [mustRefresh, setMustRefresh] = useState(false);
  const [error, setError] = useState('');
  const [sha, setSha] = useState<string>();
  const [observed, setObserved] = useState<ProviderPullDetails>();
  const [changed, setChanged] = useState(false);
  const [queueState, setQueueState] = useState<ProviderPullMergeQueueState>();
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState('');
  const [confirmEnqueue, setConfirmEnqueue] = useState(false);
  const [enqueuedEntry, setEnqueuedEntry] = useState<ProviderMergeQueueEntry>();
  const [enqueueUncertain, setEnqueueUncertain] = useState(false);
  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      cancelled.current = true;
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    request.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setConfirmed(false);
    setMustRefresh(false);
    setQueueState(undefined);
    setQueueError('');
    setConfirmEnqueue(false);
    setEnqueuedEntry(undefined);
    setEnqueueUncertain(false);
    void window.openkraken
      .request({
        id,
        method: 'providerMergePreview',
        accountId: target.accountId,
        options: { repository: target.repository, number: target.number },
      })
      .then((response) => {
        if (!alive) return;
        if (response.kind === 'providerMergePreview') {
          setPreview(response.preview);
        } else if (response.kind === 'error') setError(response.message);
        else if (response.kind === 'cancelled') setError('Merge preview cancelled.');
      })
      .catch(() => {
        if (alive) setError('The merge preview could not be loaded.');
      })
      .finally(() => {
        if (alive) {
          request.current = undefined;
          setBusy(false);
        }
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [target.accountId, target.repository, target.number, attempt]);
  const current = preview?.pullRequest;
  const revision = current
    ? {
        head: current.head.sha,
        base: current.base.sha,
        headRef: current.head.ref,
        baseRef: current.base.ref,
      }
    : undefined;
  const options = {
    repository: target.repository,
    number: target.number,
    revision,
    method,
    ...(method !== 'rebase' && !defaults ? { commitTitle: title, commitMessage: message } : {}),
  };
  const reason =
    !preview || !current
      ? ''
      : preview.archived
        ? 'This repository is archived.'
        : preview.canPush === false
          ? 'This account cannot push to the repository.'
          : current.state !== 'open' || current.merged
            ? 'This pull request is closed.'
            : current.draft
              ? 'Draft pull requests cannot be merged.'
              : !preview.methods.length
                ? 'No supported merge methods were advertised for this account.'
                : current.mergeable === null
                  ? 'The provider is still calculating mergeability. Refresh the preview.'
                  : !current.mergeable
                    ? 'Resolve merge conflicts before merging this pull request.'
                    : '';
  const ready =
    recovery.ready &&
    !!preview &&
    !reason &&
    preview.methods.includes(method) &&
    providerMergePullSchema.safeParse(options).success &&
    !mustRefresh;
  const leave = () => {
    if (busy || !recovery.ready) return;
    if (dirty && !sha && !observed?.merged) setDiscard(true);
    else close(changed);
  };
  const merge = async () => {
    const parsed = providerMergePullSchema.safeParse(options);
    if (request.current || !confirmed || uncertain || !parsed.success || !ready) return;
    cancelled.current = false;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      if (!(await recovery.beforeMerge({ ...fields, method }))) return;
      if (cancelled.current) {
        await recovery.finish('rejected');
        setConfirmed(false);
        setError('Merge cancelled before submission.');
        return;
      }
      const response = await window.openkraken.request({
        id,
        method: 'providerMergePull',
        accountId: target.accountId,
        options: parsed.data,
      });
      if (response.kind === 'providerPullMerged') {
        setSha(response.merge.sha);
        setChanged(true);
        await recovery.finish('merged');
      } else if (response.kind === 'error') {
        setError(response.message);
        setConfirmed(false);
        setMustRefresh(true);
        await recovery.finish(
          response.code === 'PROVIDER_WRITE_UNCERTAIN' ? 'uncertain' : 'rejected',
        );
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') setChanged(true);
      } else if (response.kind === 'cancelled') {
        await recovery.finish('rejected');
        setError('Merge cancelled before submission.');
        setConfirmed(false);
        setMustRefresh(true);
      } else throw new Error('Unexpected merge result');
    } catch {
      setError('The merge result is unknown. Check the current merge status before trying again.');
      await recovery.finish('uncertain');
      setConfirmed(false);
      setMustRefresh(true);
      setChanged(true);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };
  const checkMergeQueue = async () => {
    if (busy || queueBusy || !current) return;
    const id = crypto.randomUUID();
    setQueueBusy(true);
    setQueueError('');
    setConfirmEnqueue(false);
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerPullMergeQueue',
        accountId: target.accountId,
        options: {
          repository: target.repository,
          number: target.number,
          head: current.head.sha,
          baseRef: current.base.ref,
        },
      });
      if (response.kind === 'providerPullMergeQueue') {
        setQueueState(response.queue);
        setEnqueueUncertain(false);
      } else if (response.kind === 'error') {
        setQueueError(response.message);
      }
    } catch {
      setQueueError('Merge queue status could not be loaded.');
    } finally {
      setQueueBusy(false);
    }
  };
  const enqueue = async () => {
    if (busy || queueBusy || !current || !queueState?.eligible || !confirmEnqueue) return;
    const id = crypto.randomUUID();
    setQueueBusy(true);
    setQueueError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerEnqueuePullRequest',
        accountId: target.accountId,
        options: {
          repository: target.repository,
          number: target.number,
          head: current.head.sha,
          baseRef: current.base.ref,
        },
      });
      if (response.kind === 'providerPullEnqueued') {
        setEnqueuedEntry(response.entry);
        setQueueState((prev) =>
          prev ? { ...prev, entry: response.entry, eligible: false } : prev,
        );
        setConfirmEnqueue(false);
        setChanged(true);
      } else if (response.kind === 'error') {
        setQueueError(response.message);
        setConfirmEnqueue(false);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setEnqueueUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setQueueError('Merge queue request cancelled.');
        setConfirmEnqueue(false);
      }
    } catch {
      setQueueError(
        'The merge queue result is unknown. Check merge queue status before trying again.',
      );
      setConfirmEnqueue(false);
      setEnqueueUncertain(true);
      setChanged(true);
    } finally {
      setQueueBusy(false);
    }
  };
  const check = async () => {
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setObserved(undefined);
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerPullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number: target.number },
      });
      if (response.kind === 'providerPullRequest') {
        setObserved(response.pullRequest);
        if (response.pullRequest.merged) {
          setChanged(true);
          await recovery.finish('merged');
        }
      } else if (response.kind === 'error') setError(response.message);
    } catch {
      setError('The merge status could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="reference-dialog pr-merge-dialog"
      aria-label="Merge pull request"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
    >
      <h2>Merge pull request #{target.number}</h2>
      <p>
        {target.origin}/{target.repository.owner}/{target.repository.name}
      </p>
      {busy && !sha && !observed && <p role="status">Waiting for provider…</p>}
      {current && (
        <>
          <h3>{current.title}</h3>
          <p>
            {current.head.label} → {current.base.label}
          </p>
          <p>
            Reviewed head: <code>{current.head.sha}</code>
          </p>
          <p>
            Reviewed target: <code>{current.base.sha}</code>
          </p>
          <p>
            Provider mergeability: {current.mergeableState}. The provider will enforce required
            reviews, checks and branch rules.
          </p>
          {preview?.canPush === null && (
            <p>
              Account push permission was not reported. The provider will check it when merging.
            </p>
          )}
          {reason && <p role="alert">{reason}</p>}
          <section aria-label="Merge queue">
            <button
              type="button"
              disabled={busy || queueBusy || !!sha}
              onClick={() => void checkMergeQueue()}
            >
              {queueState ? 'Refresh merge queue' : 'Check merge queue'}
            </button>
            {queueBusy && <p role="status">Checking merge queue…</p>}
            {queueError && <p role="alert">{queueError}</p>}
            {queueState && (
              <>
                <p>
                  Merge queue for <code>{queueState.baseRef}</code>:{' '}
                  {queueState.queueAvailable
                    ? `Enabled${queueState.queueEntriesCount !== null ? ` (${queueState.queueEntriesCount} queued)` : ''}`
                    : 'Not configured'}{' '}
                  · Status: {queueState.mergeStateStatus}
                </p>
                {queueState.autoMerge && (
                  <p>
                    Auto-merge enabled
                    {queueState.autoMerge.mergeMethod
                      ? ` (${queueState.autoMerge.mergeMethod})`
                      : ''}
                    .
                  </p>
                )}
                {queueState.entry && (
                  <p role="status">
                    In merge queue · State: {queueState.entry.state}
                    {queueState.entry.position !== null
                      ? ` · Position #${queueState.entry.position}`
                      : ''}
                    {queueState.entry.estimatedTimeToMerge !== null
                      ? ` · Est. ${queueState.entry.estimatedTimeToMerge}s`
                      : ''}
                  </p>
                )}
                {enqueuedEntry && (
                  <p role="status">
                    Added pull request #{target.number} to the merge queue ({enqueuedEntry.state}
                    {enqueuedEntry.position !== null ? `, position #${enqueuedEntry.position}` : ''}
                    ).
                  </p>
                )}
                {enqueueUncertain && (
                  <p>
                    The enqueue result is uncertain. Refresh merge queue status before retrying.
                  </p>
                )}
                {queueState.eligible &&
                  !enqueuedEntry &&
                  !enqueueUncertain &&
                  !sha &&
                  (confirmEnqueue ? (
                    <section aria-label="Confirm add to merge queue">
                      <p>
                        Add pull request #{target.number} at commit <code>{queueState.head}</code>{' '}
                        to the merge queue for <code>{queueState.baseRef}</code>?
                      </p>
                      <button
                        type="button"
                        disabled={busy || queueBusy}
                        onClick={() => setConfirmEnqueue(false)}
                      >
                        Cancel enqueue
                      </button>
                      <button
                        type="button"
                        disabled={busy || queueBusy}
                        onClick={() => void enqueue()}
                      >
                        Confirm add to merge queue
                      </button>
                    </section>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || queueBusy || confirmed}
                      onClick={() => {
                        setQueueError('');
                        setConfirmEnqueue(true);
                      }}
                    >
                      Add to merge queue
                    </button>
                  ))}
              </>
            )}
          </section>
          <fieldset disabled={!recovery.ready || busy || confirmed || !!sha || uncertain}>
            <legend>Merge method and message</legend>
            <label>
              Merge method
              <select
                value={method}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === 'merge' || value === 'squash' || value === 'rebase') {
                    recovery.edit({ method: value });
                  }
                }}
              >
                {preview?.methods.map((value) => (
                  <option key={value} value={value}>
                    {methodNames[value]}
                  </option>
                ))}
              </select>
            </label>
            {method === 'rebase' ? (
              <p>Rebase preserves the source commit messages.</p>
            ) : (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={defaults}
                    onChange={(event) => {
                      recovery.edit({ method, defaults: event.target.checked });
                    }}
                  />
                  Use provider default commit message
                </label>
                {!defaults && (
                  <>
                    <label>
                      Merge commit title
                      <input
                        maxLength={256}
                        value={title}
                        onChange={(event) => {
                          recovery.edit({ method, title: event.target.value });
                        }}
                      />
                    </label>
                    <label>
                      Merge commit message
                      <textarea
                        rows={5}
                        maxLength={65536}
                        value={message}
                        onChange={(event) => {
                          recovery.edit({ method, message: event.target.value });
                        }}
                      />
                    </label>
                  </>
                )}
              </>
            )}
          </fieldset>
        </>
      )}
      {confirmed && !sha && (
        <section aria-label="Confirm remote PR merge">
          <p>
            {methodNames[method]} #{target.number} into {current?.base.label}.
          </p>
          <p>This updates the remote target branch. There is no Undo for this action here.</p>
          <p>
            {method === 'rebase'
              ? 'Keep the source commit messages.'
              : defaults
                ? 'Use the provider default commit message.'
                : title}
          </p>
          {method !== 'rebase' && !defaults && <pre>{message}</pre>}
        </section>
      )}
      {recovery.status && <p aria-live="polite">{recovery.status}</p>}
      {recovery.withoutRecovery && (
        <p role="alert">
          The merge could not be recorded locally. Copy your message before merging without crash
          recovery.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {sha && (
        <p role="status">
          Merged. Resulting commit: <code>{sha}</code>
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain merge result">
          <p>
            The previous merge may have reached the provider. Check the current pull request status.
          </p>
          <button disabled={busy} onClick={() => void check()}>
            Check merge status
          </button>
          {observed && (
            <>
              <p role="status">
                {observed.merged
                  ? 'The provider now reports this PR as merged.'
                  : observed.state === 'closed'
                    ? 'The provider reports this PR as closed without merging.'
                    : 'The provider still reports this PR as open.'}
              </p>
              <p>
                Current head: <code>{observed.head.sha}</code>
              </p>
              {!observed.merged && observed.state === 'open' && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await recovery.resume();
                      setObserved(undefined);
                      setAttempt((value) => value + 1);
                    } catch {
                      setError('Reopen the saved merge draft before reviewing again.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  I checked; load a fresh merge preview
                </button>
              )}
            </>
          )}
        </section>
      )}
      {discard ? (
        <section aria-label="Discard merge draft">
          <p>Discard your unsent merge options and message?</p>
          <MergeDraftClose
            keepEditing={() => setDiscard(false)}
            close={() => close(changed)}
            save={recovery.save}
            discard={recovery.discard}
          />
        </section>
      ) : (
        <div className="dialog-actions">
          <button disabled={busy || !recovery.ready} onClick={leave}>
            Close merge
          </button>
          {busy && (
            <button
              onClick={() => {
                cancelled.current = true;
                if (request.current) void window.openkraken.cancel(request.current);
              }}
            >
              Cancel request
            </button>
          )}
          {!sha && !uncertain && (
            <>
              <button disabled={busy} onClick={() => setAttempt((value) => value + 1)}>
                Refresh merge preview
              </button>
              {confirmed ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => {
                      recovery.resetConsent();
                      setConfirmed(false);
                    }}
                  >
                    Edit merge
                  </button>
                  <button className="danger" disabled={busy || !ready} onClick={() => void merge()}>
                    {recovery.withoutRecovery
                      ? 'Merge without crash recovery'
                      : 'Merge confirmed PR'}
                  </button>
                </>
              ) : (
                <button disabled={busy || !ready} onClick={() => setConfirmed(true)}>
                  Review selected merge
                </button>
              )}
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
export function MergePullRequest({
  target,
  detail,
  finished,
}: {
  target: Omit<Target, 'number'>;
  detail: ProviderPullDetails;
  finished: (changed: boolean) => void;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        disabled={detail.state !== 'open' || detail.merged || detail.draft}
        onClick={() => setOpened(true)}
      >
        Review PR merge
      </button>
      {opened && (
        <GitHubMergeDialog
          target={{ ...target, number: detail.number }}
          close={(changed) => {
            setOpened(false);
            finished(changed);
          }}
        />
      )}
    </>
  );
}
