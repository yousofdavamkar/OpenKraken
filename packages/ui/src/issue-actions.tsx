import { ProviderDraftEncryptionUnavailable, useIssueDraft } from './review-draft.js';
import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  providerBitbucketIssueIntentSchema,
  providerBitbucketIssueKindSchema,
  providerBitbucketIssuePrioritySchema,
  providerBitbucketIssueStateSchema,
  providerGitLabIssueIntentSchema,
  providerWriteIssueSchema,
  type IssueDraft,
  type IssueDraftScope,
  type ProviderAccount,
  type ProviderBitbucketIssueActionPreview,
  type ProviderBitbucketIssueKind,
  type ProviderBitbucketIssuePriority,
  type ProviderBitbucketIssueState,
  type ProviderGitLabIssueActionPreview,
  type ProviderIssueActionPreview,
  type ProviderIssueCommentsPage,
  type ProviderIssueDetails,
  type ProviderIssueOptions,
  type ProviderIssuePage,
  type ProviderIssueWriteResult,
  type ProviderMergeTemplates,
  type ProviderWriteBitbucketIssue,
  type ProviderWriteGitLabIssue,
  type ProviderWriteIssue,
} from '@openkraken/ipc-contract';
export type IssueTarget = {
  provider: ProviderAccount['provider'];
  accountId: string;
  origin: string;
  repository: ProviderIssueOptions['repository'];
};
type Intent = IssueDraftScope['intent'];
export function issueActionLabel(intent: Intent) {
  return intent.action === 'create'
    ? 'Create issue'
    : intent.action === 'comment'
      ? `Comment on issue #${intent.number}`
      : `${intent.state === 'closed' ? 'Close' : 'Reopen'} issue #${intent.number}`;
}
type Inspection =
  | { kind: 'issues'; page: ProviderIssuePage }
  | { kind: 'comments'; page: ProviderIssueCommentsPage }
  | { kind: 'state'; issue: ProviderIssueDetails };
function GitLabIssueTemplatePicker({
  target,
  currentBody,
  disabled,
  onReplaceBody,
}: {
  target: IssueTarget;
  currentBody: string;
  disabled: boolean;
  onReplaceBody: (body: string) => void;
}) {
  const [templates, setTemplates] = useState<ProviderMergeTemplates>();
  const [selectedKey, setSelectedKey] = useState('');
  const [previewBody, setPreviewBody] = useState<string>();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadList = async () => {
    if (loading || disabled) return;
    setLoading(true);
    setError('');
    setPreviewBody(undefined);
    setConfirmReplace(false);
    try {
      const response = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerIssueTemplates',
        accountId: target.accountId,
        options: { repository: target.repository },
      });
      if (response.kind === 'providerIssueTemplates') {
        setTemplates(response.templates);
        setSelectedKey(response.templates.templates[0]?.key ?? '');
      } else if (response.kind === 'error') {
        setError(response.message);
      }
    } catch {
      setError('GitLab issue templates could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const loadTemplate = async () => {
    if (loading || disabled || !templates || !selectedKey) return;
    setLoading(true);
    setError('');
    setConfirmReplace(false);
    try {
      const response = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerIssueTemplate',
        accountId: target.accountId,
        options: {
          repository: target.repository,
          revision: templates.revision,
          key: selectedKey,
        },
      });
      if (response.kind === 'providerIssueTemplate') {
        setPreviewBody(response.template.body);
      } else if (response.kind === 'error') {
        setError(response.message);
      }
    } catch {
      setError('The selected GitLab issue template could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section aria-label="GitLab issue templates">
      <button type="button" disabled={disabled || loading} onClick={() => void loadList()}>
        {templates ? 'Reload issue templates' : 'Load issue templates'}
      </button>
      {templates &&
        (templates.templates.length === 0 ? (
          <p>No native issue templates found in this project.</p>
        ) : (
          <>
            <label>
              Issue template
              <select
                aria-label="Issue template"
                disabled={disabled || loading}
                value={selectedKey}
                onChange={(event) => {
                  setSelectedKey(event.target.value);
                  setPreviewBody(undefined);
                  setConfirmReplace(false);
                }}
              >
                {templates.templates.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={disabled || loading || !selectedKey}
              onClick={() => void loadTemplate()}
            >
              Preview issue template
            </button>
          </>
        ))}
      {previewBody !== undefined && (
        <section aria-label="Issue template preview">
          <pre>{previewBody || 'Empty template'}</pre>
          {confirmReplace ? (
            <>
              <p>Replace the current description with this template?</p>
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  onReplaceBody(previewBody);
                  setPreviewBody(undefined);
                  setConfirmReplace(false);
                }}
              >
                Confirm replace description
              </button>
              <button type="button" onClick={() => setConfirmReplace(false)}>
                Keep current description
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                if (currentBody.trim()) setConfirmReplace(true);
                else {
                  onReplaceBody(previewBody);
                  setPreviewBody(undefined);
                }
              }}
            >
              Apply issue template
            </button>
          )}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function IssueActionDialog({
  target,
  intent,
  close,
}: {
  target: IssueTarget;
  intent: Intent;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    request = useRef<string | undefined>(undefined);
  const cancelled = useRef(false);
  const protectedSubmission = useRef(false);
  const gitlab = target.provider === 'gitlab';
  const bitbucket = target.provider === 'bitbucket';
  const [fields, setFields] = useState<Omit<IssueDraft, 'uncertain'>>({
    title: '',
    body: '',
    confidential: false,
    internal: false,
    reason: 'completed',
    ...(bitbucket
      ? {
          bitbucketState:
            intent.action === 'state' ? (intent.state === 'closed' ? 'resolved' : 'open') : 'open',
          bitbucketKind: 'bug',
          bitbucketPriority: 'major',
        }
      : {}),
  });
  const {
    title,
    body,
    confidential,
    internal,
    reason,
    bitbucketState,
    bitbucketKind,
    bitbucketPriority,
  } = fields;
  const [dirty, setDirty] = useState(false),
    [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [preview, setPreview] = useState<
    | ProviderIssueActionPreview
    | ProviderGitLabIssueActionPreview
    | ProviderBitbucketIssueActionPreview
  >();
  const [prepared, setPrepared] = useState<
    ProviderWriteIssue | ProviderWriteGitLabIssue | ProviderWriteBitbucketIssue
  >();
  const [result, setResult] = useState<ProviderIssueWriteResult>();
  const [uncertain, setUncertain] = useState(false),
    [changed, setChanged] = useState(false);
  const [inspection, setInspection] = useState<Inspection>(),
    [inspectionPage, setInspectionPage] = useState(1);
  const [unprotected, setUnprotected] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const storage = useIssueDraft(
    { accountId: target.accountId, repository: target.repository, intent },
    ({ uncertain, ...saved }) => {
      protectedSubmission.current = uncertain;
      setFields(saved);
      setDirty(true);
      setUncertain(uncertain);
      setChanged(uncertain);
    },
  );
  const edit = (patch: Partial<typeof fields>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    setDirty(true);
    storage.change({ ...next, uncertain: false });
  };
  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      cancelled.current = true;
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);
  const actionLabel = issueActionLabel(intent);
  const draft = (revision: string) =>
    bitbucket
      ? intent.action === 'create'
        ? {
            action: 'create',
            repository: target.repository,
            title,
            body,
            ...(bitbucketKind ? { kind: bitbucketKind } : {}),
            ...(bitbucketPriority ? { priority: bitbucketPriority } : {}),
          }
        : intent.action === 'comment'
          ? {
              action: 'comment',
              repository: target.repository,
              number: intent.number,
              body,
            }
          : {
              action: 'state',
              repository: target.repository,
              number: intent.number,
              state: bitbucketState ?? (intent.state === 'closed' ? 'resolved' : 'open'),
            }
      : gitlab
        ? intent.action === 'create'
          ? { action: 'create', repository: target.repository, title, body, confidential }
          : intent.action === 'comment'
            ? {
                action: 'comment',
                repository: target.repository,
                number: intent.number,
                body,
                internal,
              }
            : {
                action: 'state',
                repository: target.repository,
                number: intent.number,
                state: intent.state,
              }
        : intent.action === 'create'
          ? { action: 'create', repository: target.repository, title, body }
          : intent.action === 'comment'
            ? {
                action: 'comment',
                repository: target.repository,
                number: intent.number,
                revision,
                body,
              }
            : {
                action: 'state',
                repository: target.repository,
                number: intent.number,
                revision,
                state: intent.state,
                reason: intent.state === 'open' ? 'reopened' : reason,
              };
  const valid = (
    bitbucket
      ? providerBitbucketIssueIntentSchema
      : gitlab
        ? providerGitLabIssueIntentSchema
        : providerWriteIssueSchema
  ).safeParse(draft('a'.repeat(64))).success;
  const preparedIntent = prepared && ('intent' in prepared ? prepared.intent : prepared);
  const review = async () => {
    if (request.current || !valid || !storage.ready) return;
    setUnprotected(false);
    setError('');
    setPrepared(undefined);
    setPreview(undefined);
    if (intent.action === 'create' && !gitlab && !bitbucket) {
      const parsed = providerWriteIssueSchema.safeParse(draft(''));
      if (parsed.success) {
        setPrepared(parsed.data);
        if (parsed.data.action === 'create') setFields({ ...fields, title: parsed.data.title });
      }
      return;
    }
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    try {
      if (bitbucket) {
        const parsed = providerBitbucketIssueIntentSchema.parse(draft(''));
        const response = await window.openkraken.request({
          id,
          method: 'providerBitbucketIssueActionPreview',
          accountId: target.accountId,
          options: parsed,
        });
        if (response.kind === 'providerBitbucketIssueActionPreview') {
          setPreview(response.preview);
          setPrepared({ intent: parsed, revision: response.preview.revision });
          if (parsed.action === 'create') setFields({ ...fields, title: parsed.title });
        } else if (response.kind === 'error') setError(response.message);
        else if (response.kind === 'cancelled') setError('Issue review cancelled.');
        return;
      }
      if (gitlab) {
        const parsed = providerGitLabIssueIntentSchema.parse(draft(''));
        const response = await window.openkraken.request({
          id,
          method: 'providerGitLabIssueActionPreview',
          accountId: target.accountId,
          options: parsed,
        });
        if (response.kind === 'providerGitLabIssueActionPreview') {
          setPreview(response.preview);
          setPrepared({ intent: parsed, revision: response.preview.revision });
          if (parsed.action === 'create') setFields({ ...fields, title: parsed.title });
        } else if (response.kind === 'error') setError(response.message);
        else if (response.kind === 'cancelled') setError('Issue review cancelled.');
        return;
      }
      if (intent.action === 'create') return;
      const response = await window.openkraken.request({
        id,
        method: 'providerIssueActionPreview',
        accountId: target.accountId,
        options: { repository: target.repository, number: intent.number },
      });
      if (response.kind === 'providerIssueActionPreview') {
        setPreview(response.preview);
        if (intent.action === 'comment' && response.preview.issue.locked) {
          setError('The issue conversation is locked.');
          return;
        }
        if (intent.action === 'state' && response.preview.issue.state === intent.state) {
          setError(
            'The issue already has the requested state. Close this action to refresh details.',
          );
          return;
        }
        const parsed = providerWriteIssueSchema.safeParse(draft(response.preview.revision));
        if (parsed.success) setPrepared(parsed.data);
      } else if (response.kind === 'error') setError(response.message);
      else if (response.kind === 'cancelled') setError('Issue review cancelled.');
    } catch {
      setError('The issue review could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!prepared || request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    cancelled.current = false;
    setBusy(true);
    setError('');
    try {
      protectedSubmission.current = false;
      try {
        await storage.write({ ...fields, uncertain: true });
        protectedSubmission.current = true;
      } catch (error) {
        if (!cancelled.current && !(error instanceof ProviderDraftEncryptionUnavailable)) {
          setUnprotected(false);
          setPrepared(undefined);
          setDirty(true);
          setError(
            'The saved draft could not be verified. Copy your changes and reopen the action to review the current draft.',
          );
          return;
        }
        if (!unprotected && !cancelled.current) {
          setUnprotected(true);
          setError(
            'The submission could not be recorded locally. Copy your draft before submitting without crash recovery.',
          );
          return;
        }
      }
      setUnprotected(false);
      if (cancelled.current) {
        if (protectedSubmission.current)
          await storage.write(dirty ? { ...fields, uncertain: false } : null).catch(() => {});
        setPrepared(undefined);
        setError('Issue action cancelled before submission.');
        return;
      }
      const response = await window.openkraken.request(
        bitbucket && 'intent' in prepared
          ? {
              id,
              method: 'providerWriteBitbucketIssue',
              accountId: target.accountId,
              options: prepared as ProviderWriteBitbucketIssue,
            }
          : 'intent' in prepared
            ? {
                id,
                method: 'providerWriteGitLabIssue',
                accountId: target.accountId,
                options: prepared as ProviderWriteGitLabIssue,
              }
            : {
                id,
                method: 'providerWriteIssue',
                accountId: target.accountId,
                options: prepared,
              },
      );
      if (response.kind === 'providerIssueWritten') {
        setResult(response.result);
        setChanged(true);
        await storage
          .write(null)
          .catch(() =>
            setError(
              'The provider confirmed the action. The local recovery copy could not be cleared.',
            ),
          );
      } else if (response.kind === 'error') {
        setError(response.message);
        setPrepared(undefined);
        if (response.code === 'PROVIDER_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        } else if (protectedSubmission.current)
          await storage.write(dirty ? { ...fields, uncertain: false } : null).catch(() => {});
      } else if (response.kind === 'cancelled') {
        if (protectedSubmission.current)
          await storage.write(dirty ? { ...fields, uncertain: false } : null).catch(() => {});

        setError('Issue action cancelled before submission.');
        setPrepared(undefined);
      } else throw new Error('Unknown submission result');
    } catch {
      setError('The action result is unknown. Check existing results before trying again.');
      setPrepared(undefined);
      setUncertain(true);
      setChanged(true);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };
  const check = async (page = 1) => {
    if (request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setInspection(undefined);
    setError('');
    try {
      const response = await window.openkraken.request(
        intent.action === 'create'
          ? {
              id,
              method: 'providerIssues',
              accountId: target.accountId,
              options: { repository: target.repository, state: 'all', page },
            }
          : intent.action === 'comment'
            ? {
                id,
                method: 'providerIssueComments',
                accountId: target.accountId,
                options: { repository: target.repository, number: intent.number, page },
              }
            : {
                id,
                method: 'providerIssue',
                accountId: target.accountId,
                options: { repository: target.repository, number: intent.number },
              },
      );
      if (response.kind === 'providerIssues')
        setInspection({ kind: 'issues', page: response.page });
      else if (response.kind === 'providerIssueComments')
        setInspection({ kind: 'comments', page: response.page });
      else if (response.kind === 'providerIssue')
        setInspection({ kind: 'state', issue: response.issue });
      else if (response.kind === 'error') setError(response.message);
      else if (response.kind === 'cancelled') setError('Result inspection cancelled.');
      setInspectionPage(page);
    } catch {
      setError('Existing results could not be checked.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };
  const reached =
    inspection?.kind === 'state' &&
    intent.action === 'state' &&
    ('provider' in inspection.issue && inspection.issue.provider === 'bitbucket'
      ? inspection.issue.nativeState ===
        (bitbucketState ?? (intent.state === 'closed' ? 'resolved' : 'open'))
      : inspection.issue.state === intent.state);
  const reviewAgain = async () => {
    setBusy(true);
    try {
      if (protectedSubmission.current) await storage.write({ ...fields, uncertain: false });
      protectedSubmission.current = false;
      setDirty(true);
      setUncertain(false);
      setInspection(undefined);
      setPrepared(undefined);
      setPreview(undefined);
      setError('');
    } catch {
      setError('The recovery record could not be updated. Reopen the saved draft before retrying.');
    } finally {
      setBusy(false);
    }
  };
  const closeDraft = async (remove: boolean) => {
    setBusy(true);
    try {
      await storage.write(remove ? null : { ...fields, uncertain });
      close(changed);
    } catch {
      setCloseFailed(true);
      setError('The local draft could not be updated. Copy any changes you want to keep.');
    } finally {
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
      aria-label="Issue action"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave();
      }}
    >
      <h2>{actionLabel}</h2>
      <p>
        {target.origin}/{target.repository.owner}/{target.repository.name}
      </p>
      <fieldset disabled={!storage.ready || busy || !!prepared || !!result}>
        <legend>{intent.action === 'state' ? 'State change' : 'Draft'}</legend>
        {intent.action === 'create' && (
          <label>
            Issue title
            <input
              readOnly={uncertain}
              maxLength={gitlab || bitbucket ? 255 : 256}
              value={title}
              onChange={(event) => {
                edit({ title: event.target.value });
              }}
            />
          </label>
        )}
        {intent.action !== 'state' && (
          <label>
            {intent.action === 'create' ? 'Description' : 'Comment'}
            <textarea
              rows={6}
              readOnly={uncertain}
              maxLength={65536}
              value={body}
              onChange={(event) => {
                edit({ body: event.target.value });
              }}
            />
          </label>
        )}
        {bitbucket && intent.action === 'create' && (
          <>
            <label>
              Issue kind
              <select
                aria-label="Issue kind"
                disabled={uncertain}
                value={bitbucketKind ?? 'bug'}
                onChange={(event) => {
                  const parsed = providerBitbucketIssueKindSchema.safeParse(event.target.value);
                  if (parsed.success)
                    edit({ bitbucketKind: parsed.data as ProviderBitbucketIssueKind });
                }}
              >
                <option value="bug">Bug</option>
                <option value="enhancement">Enhancement</option>
                <option value="proposal">Proposal</option>
                <option value="task">Task</option>
              </select>
            </label>
            <label>
              Priority
              <select
                aria-label="Priority"
                disabled={uncertain}
                value={bitbucketPriority ?? 'major'}
                onChange={(event) => {
                  const parsed = providerBitbucketIssuePrioritySchema.safeParse(event.target.value);
                  if (parsed.success)
                    edit({ bitbucketPriority: parsed.data as ProviderBitbucketIssuePriority });
                }}
              >
                <option value="trivial">Trivial</option>
                <option value="minor">Minor</option>
                <option value="major">Major</option>
                <option value="critical">Critical</option>
                <option value="blocker">Blocker</option>
              </select>
            </label>
          </>
        )}
        {gitlab && intent.action === 'create' && (
          <>
            <GitLabIssueTemplatePicker
              target={target}
              currentBody={body}
              disabled={!storage.ready || busy || !!prepared || !!result || uncertain}
              onReplaceBody={(nextBody) => edit({ body: nextBody })}
            />
            <label>
              <input
                disabled={uncertain}
                type="checkbox"
                checked={confidential}
                onChange={(event) => {
                  edit({ confidential: event.target.checked });
                }}
              />{' '}
              Confidential issue
            </label>
          </>
        )}
        {gitlab && intent.action === 'comment' && (
          <label>
            <input
              disabled={uncertain}
              type="checkbox"
              checked={internal}
              onChange={(event) => {
                edit({ internal: event.target.checked });
              }}
            />{' '}
            Internal note
          </label>
        )}
        {intent.action === 'state' &&
          (bitbucket ? (
            <label>
              Bitbucket issue state
              <select
                aria-label="Bitbucket issue state"
                disabled={uncertain}
                value={bitbucketState ?? (intent.state === 'closed' ? 'resolved' : 'open')}
                onChange={(event) => {
                  const parsed = providerBitbucketIssueStateSchema.safeParse(event.target.value);
                  if (parsed.success)
                    edit({ bitbucketState: parsed.data as ProviderBitbucketIssueState });
                }}
              >
                <option value="open">Open</option>
                <option value="new">New</option>
                <option value="on hold">On hold</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
                <option value="invalid">Invalid</option>
                <option value="duplicate">Duplicate</option>
                <option value="wontfix">Wontfix</option>
              </select>
            </label>
          ) : gitlab ? (
            <p>{intent.state === 'closed' ? 'Close' : 'Reopen'} this issue.</p>
          ) : intent.state === 'closed' ? (
            <label>
              Closing reason
              <select
                disabled={uncertain}
                value={reason}
                onChange={(event) => {
                  if (event.target.value === 'completed' || event.target.value === 'not_planned')
                    edit({ reason: event.target.value });
                }}
              >
                <option value="completed">Completed</option>
                <option value="not_planned">Not planned</option>
              </select>
            </label>
          ) : (
            <p>Reopen this issue.</p>
          ))}
      </fieldset>
      {preparedIntent && !result && (
        <section aria-label="Confirm issue action">
          <h3>{actionLabel}</h3>
          {preview?.issue && (
            <>
              <p>
                Reviewing #{preview.issue.number}: {preview.issue.title} · {preview.issue.state}
              </p>
              <p>
                Updated {new Date(preview.issue.updatedAt).toLocaleString()} ·{' '}
                {preview.issue.comments} comments{preview.issue.locked ? ' · Locked' : ''}
              </p>
              <details>
                <summary>Current issue details</summary>
                <p>Labels: {preview.issue.labels.join(', ') || 'None'}</p>
                <p>Assignees: {preview.issue.assignees.join(', ') || 'Unassigned'}</p>
                <p>Milestone: {preview.issue.milestone ?? 'None'}</p>
                <pre>{preview.issue.body || 'No description'}</pre>
              </details>
            </>
          )}
          {preview && 'project' in preview && (
            <p>
              Project #{preview.project.id} · Issue access:{' '}
              {preview.project.issuesAccessLevel ?? 'Not reported'}
            </p>
          )}
          {preparedIntent.action === 'create' && <h3>{preparedIntent.title}</h3>}
          {'confidential' in preparedIntent && (
            <p>{preparedIntent.confidential ? 'Confidential issue' : 'Non-confidential issue'}</p>
          )}
          {'internal' in preparedIntent && (
            <p>{preparedIntent.internal ? 'Internal note' : 'Ordinary note'}</p>
          )}
          {preview?.issue && 'provider' in preview.issue && preview.issue.provider === 'gitlab' && (
            <p>
              {preview.issue.confidential ? 'Confidential issue' : 'Non-confidential issue'} ·{' '}
              {preview.issue.issueType}
            </p>
          )}
          {preview?.issue &&
            'provider' in preview.issue &&
            preview.issue.provider === 'bitbucket' && (
              <p>Current Bitbucket status: {preview.issue.nativeState}</p>
            )}
          {preparedIntent.action !== 'state' ? (
            <pre>{preparedIntent.body || 'No description'}</pre>
          ) : (
            <p>
              New state: {preparedIntent.state}
              {'reason' in preparedIntent ? ` · ${preparedIntent.reason}` : ''}
            </p>
          )}
          <p>
            Confirmation sends this action to the provider and can notify repository participants.
          </p>
        </section>
      )}
      {storage.status && <p aria-live="polite">{storage.status}</p>}
      {busy && !result && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          {result.kind === 'created'
            ? `Created issue #${result.issue.number}: ${result.issue.title}`
            : result.kind === 'updated'
              ? `Issue #${result.issue.number} is now ${'nativeState' in result.issue ? result.issue.nativeState : result.issue.state}.`
              : `Posted comment #${result.comment.id}.`}
        </p>
      )}
      {uncertain && (
        <section aria-label="Uncertain issue action">
          <p>
            The result is uncertain. Check existing results to avoid submitting the same action
            twice.
          </p>
          <button disabled={busy} onClick={() => void check()}>
            Check existing results
          </button>
          {inspection && (
            <section aria-label="Existing results">
              {inspection.kind === 'state' ? (
                <p>
                  Provider now reports: {inspection.issue.state} ·{' '}
                  {inspection.issue.stateReason ?? 'No reason reported'}
                </p>
              ) : (
                <>
                  <p>
                    Page {inspectionPage}. This is a current observation, not proof that a missing
                    item was never created.
                  </p>
                  <div className="issue-action-results">
                    {inspection.kind === 'issues' ? (
                      <ul>
                        {inspection.page.issues.map((issue) => (
                          <li key={issue.number}>
                            #{issue.number} {issue.title} · {issue.state} ·{' '}
                            {issue.author ?? 'Deleted account'}
                            <p>{issue.url}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      inspection.page.comments.map((comment) => (
                        <details key={comment.id}>
                          <summary>
                            #{comment.id} · {comment.author ?? 'Deleted account'} ·{' '}
                            {new Date(comment.createdAt).toLocaleString()}
                          </summary>
                          {'provider' in comment && comment.provider === 'gitlab' && (
                            <p>
                              {comment.system ? 'System activity' : 'User note'}
                              {comment.internal === true
                                ? ' · Internal note'
                                : comment.confidential === true
                                  ? ' · Confidential note'
                                  : ''}
                            </p>
                          )}
                          <pre>{comment.body}</pre>
                        </details>
                      ))
                    )}
                  </div>
                  {inspection.page.limited && (
                    <p>Provider browsing limit reached. Check remaining results on the provider.</p>
                  )}
                  {inspectionPage > 1 && (
                    <button disabled={busy} onClick={() => void check(inspectionPage - 1)}>
                      Previous results
                    </button>
                  )}
                  {inspection.page.nextPage !== null && (
                    <button disabled={busy} onClick={() => void check(inspection.page.nextPage!)}>
                      Next results
                    </button>
                  )}
                </>
              )}
              {!reached && (
                <button disabled={busy} onClick={() => void reviewAgain()}>
                  I checked; review again
                </button>
              )}
            </section>
          )}
        </section>
      )}
      {discard ? (
        <section aria-label="Discard issue draft">
          <p>
            {uncertain
              ? 'The provider may have received this action. Keep or discard the local copy?'
              : 'Keep or discard this draft?'}
          </p>
          <button disabled={busy} onClick={() => setDiscard(false)}>
            Keep draft
          </button>
          <button disabled={busy} onClick={() => void closeDraft(false)}>
            Save and close
          </button>
          <button disabled={busy} onClick={() => void closeDraft(true)}>
            Discard draft
          </button>
          {closeFailed && (
            <button disabled={busy} onClick={() => close(changed)}>
              Close without saving changes
            </button>
          )}
        </section>
      ) : (
        <div className="dialog-actions">
          <button disabled={busy} onClick={leave}>
            Close action
          </button>
          {busy && request.current && (
            <button
              onClick={() => {
                cancelled.current = true;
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
                  {unprotected ? 'Submit without crash recovery' : 'Confirm issue action'}
                </button>
              </>
            ) : (
              <button disabled={!storage.ready || busy || !valid} onClick={() => void review()}>
                Review issue action
              </button>
            ))}
        </div>
      )}
    </dialog>
  );
}
export function IssueAction({
  target,
  intent,
  finished,
}: {
  target: IssueTarget;
  intent: Intent;
  finished: (changed: boolean) => void;
}) {
  const [opened, setOpened] = useState(false);
  const label =
    intent.action === 'create'
      ? 'New issue'
      : intent.action === 'comment'
        ? 'Write issue comment'
        : intent.state === 'closed'
          ? 'Close issue'
          : 'Reopen issue';
  return (
    <>
      <button onClick={() => setOpened(true)}>{label}</button>
      {opened && (
        <IssueActionDialog
          key={JSON.stringify([target.accountId, target.repository, intent])}
          target={target}
          intent={intent}
          close={(changed) => {
            setOpened(false);
            finished(changed);
          }}
        />
      )}
    </>
  );
}

function GitLabEditIssueDialog({
  target,
  issue,
  close,
}: {
  target: IssueTarget;
  issue: Extract<ProviderIssueDetails, { provider: 'gitlab' }>;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionId = useId();
  const request = useRef<string | undefined>(undefined);
  const [title, setTitle] = useState(issue.title);
  const [body, setBody] = useState(issue.body);
  const [labelsText, setLabelsText] = useState(issue.labels.join(', '));
  const [assigneesText, setAssigneesText] = useState(issue.assignees.join(', '));
  const [confidential, setConfidential] = useState(issue.confidential);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ProviderGitLabIssueActionPreview>();
  const [prepared, setPrepared] = useState<ProviderWriteGitLabIssue>();
  const [result, setResult] = useState<ProviderIssueWriteResult>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);

  useDialogFocusRestore(dialog);
  useEffect(() => {
    return () => {
      if (request.current) void window.openkraken.cancel(request.current);
    };
  }, []);

  const labels = labelsText
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const assignees = assigneesText
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const parsedIntent = providerGitLabIssueIntentSchema.safeParse({
    action: 'edit',
    repository: target.repository,
    number: issue.number,
    title,
    body,
    labels,
    assignees,
    confidential,
  });

  const review = async () => {
    if (busy || request.current || !parsedIntent.success) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setPrepared(undefined);
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerGitLabIssueActionPreview',
        accountId: target.accountId,
        options: parsedIntent.data,
      });
      if (response.kind === 'providerGitLabIssueActionPreview') {
        setPreview(response.preview);
        setPrepared({ intent: parsedIntent.data, revision: response.preview.revision });
      } else if (response.kind === 'error') {
        setError(response.message);
      } else if (response.kind === 'cancelled') {
        setError('Issue edit review cancelled.');
      }
    } catch {
      setError('The issue edit review could not be loaded.');
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  const submit = async () => {
    if (busy || request.current || !prepared) return;
    const id = crypto.randomUUID();
    request.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'providerWriteGitLabIssue',
        accountId: target.accountId,
        options: prepared,
      });
      if (response.kind === 'providerIssueWritten') {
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
        setError('Issue edit cancelled.');
        setPrepared(undefined);
      }
    } catch {
      setError('The issue edit result is unknown. Refresh the issue before trying again.');
      setPrepared(undefined);
      setUncertain(true);
      setChanged(true);
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog"
      aria-label="Edit GitLab issue"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>Edit issue #{issue.number}</h2>
      <p>
        {target.origin}/{target.repository.owner}/{target.repository.name}
      </p>
      <fieldset disabled={busy || !!prepared || !!result || uncertain}>
        <legend>Issue metadata</legend>
        <label>
          Issue title
          <input
            required
            maxLength={255}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <GitLabIssueTemplatePicker
          target={target}
          currentBody={body}
          disabled={busy || !!prepared || !!result || uncertain}
          onReplaceBody={setBody}
        />
        <label htmlFor={descriptionId}>Description</label>
        <textarea
          id={descriptionId}
          rows={6}
          maxLength={65536}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <label>
          Labels (comma-separated)
          <input
            maxLength={2048}
            value={labelsText}
            onChange={(event) => setLabelsText(event.target.value)}
          />
        </label>
        <label>
          Assignees (comma-separated usernames)
          <input
            maxLength={2048}
            value={assigneesText}
            onChange={(event) => setAssigneesText(event.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={confidential}
            onChange={(event) => setConfidential(event.target.checked)}
          />{' '}
          Confidential issue
        </label>
      </fieldset>
      {prepared && preview && !result && (
        <section aria-label="Confirm GitLab issue edit">
          <h3>Review updated issue #{issue.number}</h3>
          <p>Title: {title.trim()}</p>
          <p>Labels: {labels.join(', ') || 'None'}</p>
          <p>Assignees: {assignees.join(', ') || 'Unassigned'}</p>
          <p>{confidential ? 'Confidential issue' : 'Non-confidential issue'}</p>
          <pre>{body || 'No description'}</pre>
        </section>
      )}
      {busy && !result && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {result && result.kind === 'updated' && (
        <p role="status">
          Updated issue #{result.issue.number}: {result.issue.title}
        </p>
      )}
      {uncertain && (
        <p>
          GitLab may have saved these issue changes. Close and refresh the issue before retrying.
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={() => close(changed)}>
          Close edit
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
                Back to fields
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}>
                Confirm issue edit
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy || !parsedIntent.success}
              onClick={() => void review()}
            >
              Review issue edit
            </button>
          ))}
      </div>
    </dialog>
  );
}

export function GitLabEditIssue({
  target,
  issue,
  finished,
}: {
  target: IssueTarget;
  issue: Extract<ProviderIssueDetails, { provider: 'gitlab' }>;
  finished: (changed: boolean) => void;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpened(true)}>
        Edit issue
      </button>
      {opened && (
        <GitLabEditIssueDialog
          target={target}
          issue={issue}
          close={(changed) => {
            setOpened(false);
            finished(changed);
          }}
        />
      )}
    </>
  );
}
