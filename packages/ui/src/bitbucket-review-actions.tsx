import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import type {
  ProviderBitbucketDcPullDetails,
  ProviderBitbucketDcReviewPreview,
  ProviderBitbucketDcReviewWritten,
  ProviderBitbucketPullDetails,
  ProviderBitbucketReviewAction,
  ProviderBitbucketReviewPreview,
  ProviderBitbucketReviewWritten,
  ProviderPullOptions,
} from '@openkraken/ipc-contract';

const actionLabels: Record<ProviderBitbucketReviewAction, string> = {
  approve: 'Approve pull request',
  unapprove: 'Remove approval',
  request_changes: 'Request changes',
  remove_change_request: 'Remove change request',
};

export function BitbucketReviewActionDialog({
  provider = 'bitbucket',
  accountId,
  repository,
  number,
  repositoryId,
  sourceCommit,
  action,
  close,
}: ProviderPullOptions & {
  provider?: 'bitbucket' | 'bitbucket-dc';
  accountId: string;
  repositoryId: string;
  sourceCommit: string;
  action: ProviderBitbucketReviewAction;
  close: (changed: boolean) => void;
}) {
  const dc = provider === 'bitbucket-dc';
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<
    ProviderBitbucketReviewPreview | ProviderBitbucketDcReviewPreview
  >();
  const [result, setResult] = useState<
    ProviderBitbucketReviewWritten | ProviderBitbucketDcReviewWritten
  >();
  const [uncertain, setUncertain] = useState(false);
  const [observed, setObserved] = useState<
    ProviderBitbucketPullDetails | ProviderBitbucketDcPullDetails
  >();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const intent = { repository, number, repositoryId, sourceCommit, action };

  const run = async (kind: 'review' | 'confirm' | 'inspect') => {
    if (request.current || (kind === 'confirm' && (!preview || uncertain))) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    if (kind === 'review') setPreview(undefined);
    if (kind === 'inspect') setObserved(undefined);
    try {
      const response = await window.openkraken.request(
        kind === 'review'
          ? {
              id,
              method: dc ? 'providerBitbucketDcReviewPreview' : 'providerBitbucketReviewPreview',
              accountId,
              options: intent,
            }
          : kind === 'inspect'
            ? {
                id,
                method: dc ? 'providerBitbucketDcPullRequest' : 'providerBitbucketPullRequest',
                accountId,
                options: { repository, number },
              }
            : {
                id,
                method: dc ? 'providerWriteBitbucketDcReview' : 'providerWriteBitbucketReview',
                accountId,
                options: { intent, revision: preview!.revision },
              },
      );
      if (
        kind === 'review' &&
        (response.kind === 'providerBitbucketReviewPreview' ||
          response.kind === 'providerBitbucketDcReviewPreview')
      )
        setPreview(response.preview);
      else if (
        kind === 'confirm' &&
        (response.kind === 'providerBitbucketReviewWritten' ||
          response.kind === 'providerBitbucketDcReviewWritten')
      )
        setResult(response.result);
      else if (
        kind === 'inspect' &&
        (response.kind === 'providerBitbucketPullRequest' ||
          response.kind === 'providerBitbucketDcPullRequest')
      )
        setObserved(response.pullRequest);
      else if (response.kind === 'error') {
        setError(response.message);
        setPreview(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') setUncertain(true);
      } else if (response.kind === 'cancelled') {
        setError('Review action cancelled before submission.');
        setPreview(undefined);
      } else throw new Error('Unexpected response');
    } catch {
      setPreview(undefined);
      if (kind === 'confirm') {
        setUncertain(true);
        setError('The review result is unknown. Check current review status before retrying.');
      } else setError('Review status could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const leave = () => {
    if (!request.current) close(!!result || uncertain);
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Bitbucket review action"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
    >
      <h2>{actionLabels[action]}</h2>
      <p>
        {repository.owner}/{repository.name} · #{number}
      </p>
      <p>
        Reviewed source commit: <code>{sourceCommit}</code>
      </p>
      {preview && !result && !uncertain && (
        <section aria-label="Confirm review action">
          <h3>
            Review #{preview.pullRequest.number}: {preview.pullRequest.title}
          </h3>
          <p>
            Current review state: {preview.currentState} · Source commit:{' '}
            <code>{preview.pullRequest.source.commit}</code>
          </p>
          <p>
            Confirmation updates your review state on {dc ? 'Bitbucket Data Center' : 'Bitbucket'}{' '}
            and can notify participants.
          </p>
        </section>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          {action === 'approve'
            ? 'Pull request approved.'
            : action === 'unapprove'
              ? 'Approval removed.'
              : action === 'request_changes'
                ? 'Changes requested.'
                : 'Change request removed.'}
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain review action">
          <h3>The review result is uncertain</h3>
          <p>The request may have completed. Check current review status before retrying.</p>
          <button disabled={busy} onClick={() => void run('inspect')}>
            Check current review status
          </button>
          {observed && (
            <section aria-label="Observed review status">
              <p>
                #{observed.number} · State: {observed.state} · Source commit:{' '}
                <code>{observed.source.commit ?? 'Unavailable'}</code>
              </p>
              <button
                disabled={busy}
                onClick={() => {
                  setUncertain(false);
                  setObserved(undefined);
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
        {!result &&
          !uncertain &&
          (preview ? (
            <>
              <button disabled={busy} onClick={() => void run('confirm')}>
                Confirm review action
              </button>
              <button disabled={busy} onClick={() => setPreview(undefined)}>
                Review again
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => void run('review')}>
              Review approval action
            </button>
          ))}
        {busy && (
          <button
            onClick={() => {
              if (request.current) void window.openkraken.cancel(request.current);
            }}
          >
            Cancel request
          </button>
        )}
        <button disabled={busy} onClick={leave}>
          Close action
        </button>
      </div>
    </dialog>
  );
}
