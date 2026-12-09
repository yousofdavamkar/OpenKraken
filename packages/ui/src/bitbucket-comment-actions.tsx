import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerBitbucketCommentIntentSchema,
  providerBitbucketDcCommentIntentSchema,
  type ProviderBitbucketComment,
  type ProviderBitbucketCommentPreview,
  type ProviderBitbucketCommentWritten,
  type ProviderBitbucketDcComment,
  type ProviderBitbucketDcCommentPreview,
  type ProviderBitbucketDcCommentWritten,
  type ProviderBitbucketDcRevision,
  type ProviderBitbucketInlineTarget,
  type ProviderBitbucketRevision,
  type ProviderPullOptions,
} from '@openkraken/ipc-contract';

export type BitbucketCommentActionIntent =
  | { action: 'comment' }
  | { action: 'reply'; parentId: number }
  | {
      action: 'inline';
      inline: ProviderBitbucketInlineTarget;
      page: number;
      revision: ProviderBitbucketRevision | ProviderBitbucketDcRevision;
    }
  | { action: 'edit'; commentId: number; initialBody: string }
  | { action: 'delete'; commentId: number };

type InspectedComments = {
  comments: (ProviderBitbucketComment | ProviderBitbucketDcComment)[];
  nextPage: number | null;
  limited: boolean;
};

function formatInlineTarget(target: ProviderBitbucketInlineTarget) {
  const parts: string[] = [];
  if (target.oldLine !== null)
    parts.push(
      typeof target.oldStart === 'number' && target.oldStart !== target.oldLine
        ? `Old lines ${target.oldStart}–${target.oldLine}`
        : `Old line ${target.oldLine}`,
    );
  if (target.newLine !== null)
    parts.push(
      typeof target.newStart === 'number' && target.newStart !== target.newLine
        ? `New lines ${target.newStart}–${target.newLine}`
        : `New line ${target.newLine}`,
    );
  return `${target.path} · ${parts.join(' / ')}`;
}

export function BitbucketCommentActionDialog({
  provider = 'bitbucket',
  accountId,
  repository,
  number,
  repositoryId,
  intent,
  close,
}: ProviderPullOptions & {
  provider?: 'bitbucket' | 'bitbucket-dc';
  accountId: string;
  repositoryId: string;
  intent: BitbucketCommentActionIntent;
  close: (changed: boolean) => void;
}) {
  const dc = provider === 'bitbucket-dc';
  const dialog = useRef<HTMLDialogElement>(null);
  const bodyId = useId();
  const request = useRef<string | undefined>(undefined);
  const [body, setBody] = useState(intent.action === 'edit' ? intent.initialBody : '');
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<
    ProviderBitbucketCommentPreview | ProviderBitbucketDcCommentPreview
  >();
  const [prepared, setPrepared] = useState<{ intent: unknown; revision: string }>();
  const [result, setResult] = useState<
    ProviderBitbucketCommentWritten | ProviderBitbucketDcCommentWritten
  >();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [inspection, setInspection] = useState<InspectedComments>();
  const [inspectionPage, setInspectionPage] = useState(1);

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const label =
    intent.action === 'comment'
      ? 'New pull-request comment'
      : intent.action === 'reply'
        ? `Reply to comment #${intent.parentId}`
        : intent.action === 'inline'
          ? 'New inline comment'
          : intent.action === 'edit'
            ? `Edit comment #${intent.commentId}`
            : `Delete comment #${intent.commentId}`;

  const rawIntent =
    intent.action === 'comment'
      ? { action: 'comment' as const, repository, number, repositoryId, body }
      : intent.action === 'reply'
        ? {
            action: 'reply' as const,
            repository,
            number,
            repositoryId,
            parentId: intent.parentId,
            body,
          }
        : intent.action === 'inline'
          ? {
              action: 'inline' as const,
              repository,
              number,
              repositoryId,
              revision: intent.revision,
              page: intent.page,
              inline: intent.inline,
              body,
            }
          : intent.action === 'edit'
            ? {
                action: 'edit' as const,
                repository,
                number,
                repositoryId,
                commentId: intent.commentId,
                body,
              }
            : {
                action: 'delete' as const,
                repository,
                number,
                repositoryId,
                commentId: intent.commentId,
              };

  const parsedDraft = (
    dc ? providerBitbucketDcCommentIntentSchema : providerBitbucketCommentIntentSchema
  ).safeParse(rawIntent);

  const review = async () => {
    if (request.current || !parsedDraft.success) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setPrepared(undefined);
    try {
      const response = await window.openkraken.request(
        dc
          ? {
              id,
              method: 'providerBitbucketDcCommentPreview',
              accountId,
              options: providerBitbucketDcCommentIntentSchema.parse(rawIntent),
            }
          : {
              id,
              method: 'providerBitbucketCommentPreview',
              accountId,
              options: providerBitbucketCommentIntentSchema.parse(rawIntent),
            },
      );
      if (
        response.kind === 'providerBitbucketCommentPreview' ||
        response.kind === 'providerBitbucketDcCommentPreview'
      ) {
        setPreview(response.preview);
        setPrepared({ intent: parsedDraft.data, revision: response.preview.revision });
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
      const response = await window.openkraken.request(
        dc
          ? {
              id,
              method: 'providerWriteBitbucketDcComment',
              accountId,
              options: {
                intent: providerBitbucketDcCommentIntentSchema.parse(prepared.intent),
                revision: prepared.revision,
              },
            }
          : {
              id,
              method: 'providerWriteBitbucketComment',
              accountId,
              options: {
                intent: providerBitbucketCommentIntentSchema.parse(prepared.intent),
                revision: prepared.revision,
              },
            },
      );
      if (
        response.kind === 'providerBitbucketCommentWritten' ||
        response.kind === 'providerBitbucketDcCommentWritten'
      ) {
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
        setError('Comment action cancelled before submission.');
        setPrepared(undefined);
      } else throw new Error('Unexpected result');
    } catch {
      setError('The comment result is unknown. Check existing comments before trying again.');
      setPrepared(undefined);
      setUncertain(true);
      setChanged(true);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const inspect = async (page = 1) => {
    if (request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    setInspection(undefined);
    try {
      const response = await window.openkraken.request(
        dc
          ? {
              id,
              method: 'providerBitbucketDcPullComments',
              accountId,
              options: { repository, number, repositoryId, page },
            }
          : {
              id,
              method: 'providerBitbucketPullComments',
              accountId,
              options: { repository, number, repositoryId, page },
            },
      );
      if (
        response.kind === 'providerBitbucketPullComments' ||
        response.kind === 'providerBitbucketDcPullComments'
      ) {
        setInspection(response.page);
        setInspectionPage(page);
      } else if (response.kind === 'error') setError(response.message);
      else setError('Comment inspection cancelled.');
    } catch {
      setError('Existing comments could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const leave = () => {
    if (busy) return;
    if (dirty && !result) setDiscard(true);
    else close(changed);
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Bitbucket comment action"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
    >
      <h2>{label}</h2>
      <p>
        {repository.owner}/{repository.name} · #{number}
      </p>
      {intent.action === 'inline' && <p>{formatInlineTarget(intent.inline)}</p>}
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>{intent.action === 'delete' ? 'Deletion' : 'Draft'}</legend>
        {intent.action === 'delete' ? (
          <p>Delete your comment #{intent.commentId} on this pull request.</p>
        ) : (
          <>
            <label htmlFor={bodyId}>Comment text</label>
            <textarea
              id={bodyId}
              rows={6}
              maxLength={65536}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setDirty(true);
              }}
            />
          </>
        )}
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm comment action">
          <h3>{label}</h3>
          <p>
            Reviewing #{preview.pullRequest.number}: {preview.pullRequest.title} ·{' '}
            {preview.pullRequest.state}
          </p>
          {preview.targetComment && (
            <p>
              Target comment #{preview.targetComment.id}:{' '}
              {preview.targetComment.body?.slice(0, 200) || 'Empty comment'}
            </p>
          )}
          {preview.inline && (
            <section aria-label="Reviewed inline location">
              <p>{formatInlineTarget(preview.inline.target)}</p>
              <pre>{preview.inline.text}</pre>
            </section>
          )}
          {intent.action !== 'delete' && <pre>{body}</pre>}
          <p>
            Confirmation sends this action to {dc ? 'Bitbucket Data Center' : 'Bitbucket'} and can
            notify pull-request participants.
          </p>
        </section>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          {result.kind === 'created'
            ? `Posted comment #${result.comment.id}.`
            : result.kind === 'updated'
              ? `Updated comment #${result.comment.id}.`
              : `Deleted comment #${result.commentId}.`}
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain comment action">
          <p>
            The result is uncertain. Check existing comments before trying again to avoid duplicate
            writes.
          </p>
          <button disabled={busy} onClick={() => void inspect()}>
            Check existing comments
          </button>
          {inspection && (
            <section aria-label="Existing comments">
              <p>Page {inspectionPage}. Current observation from the server:</p>
              <ul>
                {inspection.comments.map((item) => (
                  <li key={item.id}>
                    #{item.id} · {item.author?.name ?? 'Unavailable author'} ·{' '}
                    {'deleted' in item && item.deleted
                      ? 'Deleted'
                      : (item.body ?? '').slice(0, 160)}
                  </li>
                ))}
              </ul>
              {inspectionPage > 1 && (
                <button disabled={busy} onClick={() => void inspect(inspectionPage - 1)}>
                  Previous comments
                </button>
              )}
              {inspection.nextPage !== null && (
                <button disabled={busy} onClick={() => void inspect(inspection.nextPage!)}>
                  Next comments
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => {
                  setUncertain(false);
                  setInspection(undefined);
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
      {discard ? (
        <section aria-label="Discard comment draft">
          <p>
            {uncertain
              ? 'Discard the local draft? This action may already have completed.'
              : 'Discard this unsent comment draft?'}
          </p>
          <button onClick={() => setDiscard(false)}>Keep draft</button>
          <button onClick={() => close(changed)}>Discard draft</button>
        </section>
      ) : (
        <div className="dialog-actions">
          <button disabled={busy} onClick={leave}>
            Close action
          </button>
          {busy && (
            <button
              onClick={() => {
                if (request.current) void window.openkraken.cancel(request.current);
              }}
            >
              Cancel request
            </button>
          )}
          {!result &&
            !uncertain &&
            (prepared ? (
              <>
                <button
                  disabled={busy}
                  onClick={() => {
                    setPrepared(undefined);
                    setPreview(undefined);
                  }}
                >
                  Edit action
                </button>
                <button disabled={busy} onClick={() => void submit()}>
                  Confirm comment action
                </button>
              </>
            ) : (
              <button disabled={busy || !parsedDraft.success} onClick={() => void review()}>
                Review comment action
              </button>
            ))}
        </div>
      )}
    </dialog>
  );
}
