import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerBitbucketDcMergeIntentSchema,
  providerBitbucketMergeIntentSchema,
  type MergeDraft,
  type ProviderBitbucketDcMergeIntent,
  type ProviderBitbucketDcMergePreview,
  type ProviderBitbucketDcPullDetails,
  type ProviderBitbucketMergeIntent,
  type ProviderBitbucketMergePreview,
  type ProviderBitbucketMergeStrategy,
  type ProviderBitbucketMerged,
  type ProviderBitbucketPullDetails,
  type ProviderPullOptions,
} from '@openkraken/ipc-contract';
import { useMergeDraft } from './merge-draft.js';
import { MergeDraftClose } from './merge-draft-close.js';

type Target = ProviderPullOptions & {
  provider: 'bitbucket' | 'bitbucket-dc';
  accountId: string;
  origin: string;
};

const strategyLabels: Record<ProviderBitbucketMergeStrategy, string> = {
  merge_commit: 'Merge commit',
  squash: 'Squash',
  fast_forward: 'Fast-forward',
};

export function BitbucketMergeDialog({
  target,
  initialDetail,
  close,
}: {
  target: Target;
  initialDetail?: ProviderBitbucketPullDetails | ProviderBitbucketDcPullDetails;
  close: (changed: boolean) => void;
}) {
  const dc = target.provider === 'bitbucket-dc';
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const cancelled = useRef(false);
  const [detail, setDetail] = useState<
    ProviderBitbucketPullDetails | ProviderBitbucketDcPullDetails | undefined
  >(initialDetail);
  const [preview, setPreview] = useState<
    ProviderBitbucketMergePreview | ProviderBitbucketDcMergePreview
  >();
  const [prepared, setPrepared] = useState<
    ProviderBitbucketMergeIntent | ProviderBitbucketDcMergeIntent
  >();
  const recovery = useMergeDraft(
    { accountId: target.accountId, repository: target.repository, number: target.number },
    (draft): draft is Extract<MergeDraft, { provider: 'bitbucket' | 'bitbucket-dc' }> =>
      draft.provider === target.provider,
    {
      provider: target.provider,
      strategy: 'merge_commit',
      closeSourceBranch:
        initialDetail && 'closeSourceBranch' in initialDetail
          ? (initialDetail.closeSourceBranch ?? false)
          : false,
      defaults: true,
      message: '',
      uncertain: false,
    },
  );
  const { fields, dirty } = recovery;
  const { strategy, closeSourceBranch, defaults, message, uncertain } = fields;
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(!initialDetail);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ProviderBitbucketMerged>();
  const [changed, setChanged] = useState(false);
  const [observed, setObserved] = useState<
    ProviderBitbucketPullDetails | ProviderBitbucketDcPullDetails
  >();
  const [attempt, setAttempt] = useState(0);

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      cancelled.current = true;
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  useEffect(() => {
    if (initialDetail && attempt === 0) return;
    const id = crypto.randomUUID();
    let alive = true;
    request.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setPrepared(undefined);
    void window.openkraken
      .request({
        id,
        method: dc ? 'providerBitbucketDcPullRequest' : 'providerBitbucketPullRequest',
        accountId: target.accountId,
        options: { repository: target.repository, number: target.number },
      })
      .then((response) => {
        if (!alive) return;
        if (
          response.kind === 'providerBitbucketPullRequest' ||
          response.kind === 'providerBitbucketDcPullRequest'
        )
          setDetail(response.pullRequest);
        else
          setError(response.kind === 'error' ? response.message : 'Pull request load cancelled.');
      })
      .catch(() => {
        if (alive) setError('Pull-request state could not be loaded.');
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
  }, [target.accountId, target.repository, target.number, dc, attempt, initialDetail]);

  const rawIntent =
    detail && detail.source.commit && detail.destination.commit
      ? {
          repository: target.repository,
          number: target.number,
          repositoryId: detail.repositoryId,
          ...('version' in detail ? { version: detail.version } : {}),
          sourceCommit: detail.source.commit,
          destinationCommit: detail.destination.commit,
          strategy,
          closeSourceBranch,
          ...(!defaults && strategy !== 'fast_forward' && message.trim()
            ? { message }
            : !defaults && strategy !== 'fast_forward'
              ? { message }
              : {}),
        }
      : null;

  const draft = rawIntent
    ? (dc ? providerBitbucketDcMergeIntentSchema : providerBitbucketMergeIntentSchema).safeParse(
        rawIntent,
      )
    : { success: false as const };

  const run = async (kind: 'review' | 'merge' | 'inspect') => {
    if (
      request.current ||
      !recovery.ready ||
      (kind === 'review' && !draft.success) ||
      (kind === 'merge' && (!prepared || !preview || uncertain))
    )
      return;
    cancelled.current = false;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    if (kind === 'review') {
      setPreview(undefined);
      setPrepared(undefined);
    }
    if (kind === 'inspect') setObserved(undefined);
    try {
      if (kind === 'merge') {
        if (!(await recovery.beforeMerge())) return;
        if (cancelled.current) {
          await recovery.finish('rejected');
          setPreview(undefined);
          setPrepared(undefined);
          setError('Merge cancelled before submission.');
          return;
        }
      }
      const response = await window.openkraken.request(
        kind === 'review' && draft.success
          ? dc
            ? {
                id,
                method: 'providerBitbucketDcMergePreview',
                accountId: target.accountId,
                options: providerBitbucketDcMergeIntentSchema.parse(rawIntent),
              }
            : {
                id,
                method: 'providerBitbucketMergePreview',
                accountId: target.accountId,
                options: providerBitbucketMergeIntentSchema.parse(rawIntent),
              }
          : kind === 'inspect'
            ? {
                id,
                method: dc ? 'providerBitbucketDcPullRequest' : 'providerBitbucketPullRequest',
                accountId: target.accountId,
                options: { repository: target.repository, number: target.number },
              }
            : dc
              ? {
                  id,
                  method: 'providerMergeBitbucketDcPull',
                  accountId: target.accountId,
                  options: {
                    intent: providerBitbucketDcMergeIntentSchema.parse(prepared),
                    revision: preview!.revision,
                  },
                }
              : {
                  id,
                  method: 'providerMergeBitbucketPull',
                  accountId: target.accountId,
                  options: {
                    intent: providerBitbucketMergeIntentSchema.parse(prepared),
                    revision: preview!.revision,
                  },
                },
      );
      if (
        kind === 'review' &&
        (response.kind === 'providerBitbucketMergePreview' ||
          response.kind === 'providerBitbucketDcMergePreview') &&
        draft.success
      ) {
        setDetail(response.preview.pullRequest);
        setPreview(response.preview);
        setPrepared(draft.data);
      } else if (kind === 'merge' && response.kind === 'providerBitbucketMerged') {
        setResult(response.result);
        setChanged(true);
        await recovery.finish('merged');
      } else if (
        kind === 'inspect' &&
        (response.kind === 'providerBitbucketPullRequest' ||
          response.kind === 'providerBitbucketDcPullRequest')
      ) {
        setObserved(response.pullRequest);
        if (response.pullRequest.state === 'merged') await recovery.finish('merged');
      } else if (response.kind === 'error') {
        setError(response.message);
        setPreview(undefined);
        setPrepared(undefined);
        if (kind === 'merge' && response.code !== 'PROVIDER_WRITE_UNCERTAIN')
          await recovery.finish('rejected');
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          await recovery.finish('uncertain');
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        if (kind === 'merge') await recovery.finish('rejected');
        setError('Merge request cancelled before submission.');
        setPreview(undefined);
        setPrepared(undefined);
      } else throw new Error('Unexpected merge result');
    } catch {
      setPreview(undefined);
      setPrepared(undefined);
      if (kind === 'merge') {
        await recovery.finish('uncertain');
        setChanged(true);
        setError('The merge result is unknown. Check current status before trying again.');
      } else setError('The merge review or status could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const leave = () => {
    if (request.current || !recovery.ready) return;
    if (dirty && !result && observed?.state !== 'merged') setDiscard(true);
    else close(changed);
  };

  const locked = !recovery.ready || busy || !!prepared || !!result || uncertain;

  return (
    <dialog
      ref={dialog}
      className="reference-dialog pr-merge-dialog"
      aria-label="Merge Bitbucket pull request"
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
      {detail && (
        <section aria-label="Bitbucket merge state">
          <h3>
            #{detail.number}: {detail.title}
          </h3>
          <p>
            {detail.source.branch ?? 'Unavailable'} → {detail.destination.branch ?? 'Unavailable'}
          </p>
          <p>
            Source commit: <code>{detail.source.commit ?? 'Unavailable'}</code> · Destination
            commit: <code>{detail.destination.commit ?? 'Unavailable'}</code>
          </p>
        </section>
      )}
      <fieldset disabled={locked || !detail}>
        <legend>Merge options</legend>
        <label>
          Merge strategy
          <select
            aria-label="Merge strategy"
            value={strategy}
            onChange={(event) => {
              const value = event.target.value;
              if (value === 'merge_commit' || value === 'squash' || value === 'fast_forward')
                recovery.edit({ strategy: value });
            }}
          >
            <option value="merge_commit">Merge commit</option>
            <option value="squash">Squash</option>
            <option value="fast_forward">Fast-forward</option>
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={closeSourceBranch}
            onChange={(event) => recovery.edit({ closeSourceBranch: event.target.checked })}
          />{' '}
          Close source branch after merge
        </label>
        {strategy !== 'fast_forward' && (
          <label>
            <input
              type="checkbox"
              checked={defaults}
              onChange={(event) => recovery.edit({ defaults: event.target.checked })}
            />{' '}
            Use default commit message
          </label>
        )}
        {!defaults && strategy !== 'fast_forward' && (
          <label>
            Merge commit message
            <textarea
              rows={4}
              maxLength={65536}
              value={message}
              onChange={(event) => recovery.edit({ message: event.target.value })}
            />
          </label>
        )}
      </fieldset>
      {prepared && preview && !result && !uncertain && (
        <section aria-label="Confirm Bitbucket merge">
          <h3>Confirm direct merge</h3>
          <p>
            Strategy: {strategyLabels[strategy]} · Close source branch:{' '}
            {closeSourceBranch ? 'Yes' : 'No'}
          </p>
          {'checks' in preview ? (
            <p>Merge checks verified: {preview.checks.length} checks passed/nonblocking.</p>
          ) : (
            <p>
              Mergeability: {preview.mergeability.canMerge ? 'Ready to merge' : 'Blocked'} ·
              Conflicts: {preview.mergeability.conflicted ? 'Yes' : 'No'}
            </p>
          )}
          {!defaults && strategy !== 'fast_forward' && message && <pre>{message}</pre>}
          <p>
            Confirmation merges directly into the destination branch on{' '}
            {dc ? 'Bitbucket Data Center' : 'Bitbucket'} and can notify participants.
          </p>
        </section>
      )}
      {busy && !result && !observed && <p role="status">Working…</p>}
      {recovery.status && <p aria-live="polite">{recovery.status}</p>}
      {recovery.withoutRecovery && (
        <p role="alert">
          The merge could not be recorded locally. Copy your message before merging without crash
          recovery.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p role="status">Merged #{result.pullRequest.number}.</p>
          {result.mergeCommit && (
            <p>
              Merge commit: <code>{result.mergeCommit}</code>
            </p>
          )}
          <p>{result.pullRequest.url}</p>
        </>
      )}
      {uncertain && (
        <section aria-label="Uncertain Bitbucket merge">
          <h3>The merge result is uncertain</h3>
          <p>The request may have completed. Check current status before trying again.</p>
          <button disabled={busy} onClick={() => void run('inspect')}>
            Check current merge status
          </button>
          {observed && (
            <section aria-label="Observed merge status">
              <p>
                #{observed.number}: {observed.state}. This is the current state, not proof of which
                request caused it.
              </p>
              {observed.state === 'open' && (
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
                  I checked; review again
                </button>
              )}
            </section>
          )}
        </section>
      )}
      {discard ? (
        <section aria-label="Discard merge draft">
          <p>Discard these unsent merge options and messages?</p>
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
          {!result && !uncertain && (
            <>
              <button
                disabled={busy || !!prepared}
                onClick={() => setAttempt((value) => value + 1)}
              >
                Refresh merge state
              </button>
              {prepared ? (
                <>
                  <button
                    disabled={busy}
                    onClick={() => {
                      recovery.resetConsent();
                      setPrepared(undefined);
                      setPreview(undefined);
                    }}
                  >
                    Edit merge options
                  </button>
                  <button disabled={busy} onClick={() => void run('merge')}>
                    {recovery.withoutRecovery
                      ? 'Merge without crash recovery'
                      : 'Confirm Bitbucket merge'}
                  </button>
                </>
              ) : (
                <button
                  disabled={busy || !recovery.ready || !draft.success}
                  onClick={() => void run('review')}
                >
                  Review merge options
                </button>
              )}
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
