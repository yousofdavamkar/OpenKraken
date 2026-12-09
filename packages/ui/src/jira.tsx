import { useEffect, useId, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import {
  jiraBranchSlug,
  jiraConnectSchema,
  jiraWriteIntentSchema,
  type JiraAccount,
  type JiraAccountsState,
  type JiraConnect,
  type JiraDeployment,
  type JiraIssueDetails,
  type JiraIssueListOptions,
  type JiraIssuePage,
  type JiraIssuePreset,
  type JiraIssueSummary,
  type JiraProject,
  type JiraWriteIntent,
  type JiraWritePreview,
  type JiraWriteResult,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { insertIntoCommitMessage } from './commit-draft.js';
import { ReferenceDialog } from './references.js';
import { useRepository } from './store.js';

type JiraWriteMode =
  | { action: 'comment'; issue: JiraIssueDetails }
  | { action: 'transition'; issue: JiraIssueDetails }
  | { action: 'create'; projects: JiraProject[]; defaultProjectKey?: string };

type JiraInspection =
  { kind: 'issue'; issue: JiraIssueDetails } | { kind: 'issues'; page: JiraIssuePage };

function deploymentLabel(deployment: JiraDeployment) {
  return deployment === 'cloud' ? 'Jira Cloud' : 'Jira Server / Data Center';
}

function writeModeTitle(mode: JiraWriteMode) {
  if (mode.action === 'create') return 'Create Jira issue';
  if (mode.action === 'comment') return `Comment on ${mode.issue.key}`;
  return `Transition ${mode.issue.key}`;
}

function JiraWriteDialog({
  account,
  mode,
  close,
}: {
  account: JiraAccount;
  mode: JiraWriteMode;
  close: (changed: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeRequest = useRef<string | undefined>(undefined);
  const alive = useRef(true);

  const [commentBody, setCommentBody] = useState('');
  const [transitionId, setTransitionId] = useState(
    mode.action === 'transition' ? (mode.issue.transitions[0]?.id ?? '') : '',
  );
  const initialProjectKey =
    mode.action === 'create' ? mode.defaultProjectKey || mode.projects[0]?.key || '' : '';
  const [projectKey, setProjectKey] = useState(initialProjectKey);
  const [issueTypes, setIssueTypes] = useState<string[]>([]);
  const [issueType, setIssueType] = useState('Task');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [loadingProject, setLoadingProject] = useState(
    mode.action === 'create' && !!initialProjectKey,
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<JiraWritePreview>();
  const [result, setResult] = useState<JiraWriteResult>();
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [inspection, setInspection] = useState<JiraInspection>();

  useDialogFocusRestore(dialog);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (activeRequest.current) void window.openkraken.cancel(activeRequest.current);
    };
  }, []);

  useEffect(() => {
    if (mode.action !== 'create' || !projectKey) {
      setIssueTypes([]);
      setLoadingProject(false);
      return;
    }
    const id = crypto.randomUUID();
    let mounted = true;
    setLoadingProject(true);
    setIssueTypes([]);
    void window.openkraken
      .request({
        id,
        method: 'jiraProjectDetails',
        accountId: account.id,
        projectKey,
      })
      .then((response) => {
        if (!mounted) return;
        if (response.kind === 'jiraProjectDetails') {
          const types = response.project.issueTypes ?? [];
          setIssueTypes(types);
          if (types.length > 0) {
            setIssueType((current) => (types.includes(current) ? current : types[0]!));
          }
        }
      })
      .catch(() => {
        /* Fallback issue types remain editable. */
      })
      .finally(() => {
        if (mounted) setLoadingProject(false);
      });
    return () => {
      mounted = false;
      void window.openkraken.cancel(id);
    };
  }, [account.id, mode.action, projectKey]);

  const draftIntent = (): JiraWriteIntent | undefined => {
    const raw =
      mode.action === 'comment'
        ? { action: 'comment', issueKey: mode.issue.key, body: commentBody }
        : mode.action === 'transition'
          ? { action: 'transition', issueKey: mode.issue.key, transitionId }
          : { action: 'create', projectKey, issueType, summary, description };
    const parsed = jiraWriteIntentSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  };

  const validDraft = draftIntent() !== undefined;

  const reviewAction = async () => {
    const intent = draftIntent();
    if (!intent || activeRequest.current) return;
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      const response = await window.openkraken.request({
        id,
        method: 'jiraPreviewWrite',
        accountId: account.id,
        intent,
      });
      if (!alive.current) return;
      if (response.kind === 'jiraWritePreview') {
        setPreview(response.preview);
      } else if (response.kind === 'error') {
        setError(response.message);
      } else if (response.kind === 'cancelled') {
        setError('Jira action review cancelled.');
      }
    } catch {
      if (alive.current) setError('The Jira review could not be loaded.');
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  const confirmAction = async () => {
    if (!preview || activeRequest.current) return;
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setBusy(true);
    setError('');
    try {
      const response = await window.openkraken.request({
        id,
        method: 'jiraWriteIssue',
        accountId: account.id,
        options: { intent: preview.intent, revision: preview.revision },
      });
      if (!alive.current) return;
      if (response.kind === 'jiraIssueWritten') {
        setResult(response.result);
        setChanged(true);
      } else if (response.kind === 'error') {
        setError(response.message);
        setPreview(undefined);
        if (response.code === 'JIRA_WRITE_UNCERTAIN') {
          setUncertain(true);
          setChanged(true);
        }
      } else if (response.kind === 'cancelled') {
        setError('Jira action cancelled before submission.');
        setPreview(undefined);
      } else {
        throw new Error('Unknown Jira response');
      }
    } catch {
      if (alive.current) {
        setError(
          'The Jira action result is uncertain. Check existing results before trying again.',
        );
        setPreview(undefined);
        setUncertain(true);
        setChanged(true);
      }
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  const inspectExisting = async () => {
    if (activeRequest.current) return;
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setBusy(true);
    setError('');
    setInspection(undefined);
    try {
      const response = await window.openkraken.request(
        mode.action === 'create'
          ? {
              id,
              method: 'jiraIssues',
              accountId: account.id,
              options: {
                projectKey: projectKey || undefined,
                preset: 'recently_updated',
              },
            }
          : {
              id,
              method: 'jiraIssue',
              accountId: account.id,
              issueKey: mode.issue.key,
            },
      );
      if (!alive.current) return;
      if (response.kind === 'jiraIssue') setInspection({ kind: 'issue', issue: response.issue });
      else if (response.kind === 'jiraIssues')
        setInspection({ kind: 'issues', page: response.page });
      else if (response.kind === 'error') setError(response.message);
      else if (response.kind === 'cancelled') setError('Result inspection cancelled.');
    } catch {
      if (alive.current) setError('Existing Jira results could not be checked.');
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  const targetStatusReached =
    mode.action === 'transition' &&
    inspection?.kind === 'issue' &&
    mode.issue.transitions.find((item) => item.id === transitionId)?.toStatus ===
      inspection.issue.status;

  return (
    <dialog
      ref={dialog}
      className="reference-dialog issue-action-dialog jira-action-dialog"
      aria-label="Jira issue action"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close(changed);
      }}
    >
      <h2>{writeModeTitle(mode)}</h2>
      <p>
        {deploymentLabel(account.deployment)} · {account.origin}
      </p>

      <fieldset disabled={busy || !!preview || !!result}>
        <legend>{mode.action === 'transition' ? 'Workflow transition' : 'Draft'}</legend>
        {mode.action === 'comment' && (
          <label>
            Comment
            <textarea
              rows={6}
              maxLength={32768}
              readOnly={uncertain}
              value={commentBody}
              onChange={(event) => setCommentBody(event.target.value)}
            />
          </label>
        )}
        {mode.action === 'transition' && (
          <label>
            Transition
            <select
              aria-label="Transition"
              disabled={uncertain}
              value={transitionId}
              onChange={(event) => setTransitionId(event.target.value)}
            >
              {mode.issue.transitions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} → {item.toStatus}
                </option>
              ))}
            </select>
          </label>
        )}
        {mode.action === 'create' && (
          <>
            <label>
              Project
              <select
                aria-label="Project"
                disabled={uncertain}
                value={projectKey}
                onChange={(event) => setProjectKey(event.target.value)}
              >
                {!projectKey && <option value="">Select a project</option>}
                {mode.projects.map((project) => (
                  <option key={project.key} value={project.key}>
                    {project.key} — {project.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Issue type
              {loadingProject || issueTypes.length > 0 ? (
                <select
                  aria-label="Issue type"
                  disabled={uncertain || loadingProject}
                  value={issueType}
                  onChange={(event) => setIssueType(event.target.value)}
                >
                  {issueTypes.length > 0 ? (
                    issueTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))
                  ) : (
                    <option value={issueType}>Loading issue types…</option>
                  )}
                </select>
              ) : (
                <input
                  aria-label="Issue type"
                  maxLength={128}
                  readOnly={uncertain}
                  value={issueType}
                  onChange={(event) => setIssueType(event.target.value)}
                />
              )}
            </label>
            <label>
              Summary
              <input
                aria-label="Summary"
                maxLength={255}
                readOnly={uncertain}
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>
            <label>
              Description
              <textarea
                aria-label="Description"
                rows={6}
                maxLength={32768}
                readOnly={uncertain}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
          </>
        )}
      </fieldset>

      {preview && !result && (
        <section aria-label="Confirm Jira action" className="jira-review-box">
          <h3>Review before sending</h3>
          {preview.issue && (
            <>
              <p>
                Reviewing {preview.issue.key}: {preview.issue.summary} · {preview.issue.status}
              </p>
              <p>
                Updated {new Date(preview.issue.updatedAt).toLocaleString()} ·{' '}
                {preview.issue.comments.length} comment
                {preview.issue.comments.length === 1 ? '' : 's'}
              </p>
            </>
          )}
          {preview.project && (
            <p>
              Project: {preview.project.key} — {preview.project.name}
            </p>
          )}
          {preview.intent.action === 'comment' && <pre>{preview.intent.body}</pre>}
          {preview.intent.action === 'transition' && preview.selectedTransition && (
            <p>
              Transition: <strong>{preview.selectedTransition.name}</strong> (
              {preview.issue?.status} → {preview.selectedTransition.toStatus})
            </p>
          )}
          {preview.intent.action === 'create' && (
            <>
              <p>
                {preview.intent.issueType}: <strong>{preview.intent.summary}</strong>
              </p>
              <pre>{preview.intent.description || 'No description'}</pre>
            </>
          )}
          <p>Confirmation sends this action to Jira and may notify project watchers.</p>
        </section>
      )}

      {busy && !result && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}

      {result && (
        <p role="status">
          {result.kind === 'commented'
            ? `Posted comment #${result.comment.id} on ${result.issueKey}.`
            : result.kind === 'transitioned'
              ? `Transitioned ${result.issue.key} to ${result.issue.status}.`
              : `Created issue ${result.issueKey}.`}
        </p>
      )}

      {uncertain && (
        <section aria-label="Uncertain Jira action">
          <p>
            The result is uncertain. Check current Jira results to avoid submitting the same action
            twice.
          </p>
          <button type="button" disabled={busy} onClick={() => void inspectExisting()}>
            Check existing results
          </button>
          {inspection && (
            <section aria-label="Existing Jira results" className="issue-action-results">
              {inspection.kind === 'issue' ? (
                <>
                  <p>
                    Jira now reports {inspection.issue.key}: {inspection.issue.status} ·{' '}
                    {inspection.issue.comments.length} comment
                    {inspection.issue.comments.length === 1 ? '' : 's'}
                  </p>
                  {mode.action === 'comment' &&
                    inspection.issue.comments.map((comment) => (
                      <details key={comment.id}>
                        <summary>
                          #{comment.id} · {comment.author ?? 'Unknown user'} ·{' '}
                          {new Date(comment.createdAt).toLocaleString()}
                        </summary>
                        <pre>{comment.body}</pre>
                      </details>
                    ))}
                </>
              ) : (
                <ul>
                  {inspection.page.issues.map((issue) => (
                    <li key={issue.key}>
                      {issue.key} {issue.summary} · {issue.status}
                    </li>
                  ))}
                </ul>
              )}
              {!targetStatusReached && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setUncertain(false);
                    setInspection(undefined);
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
          Close action
        </button>
        {busy && activeRequest.current && (
          <button
            type="button"
            onClick={() => {
              if (activeRequest.current) void window.openkraken.cancel(activeRequest.current);
            }}
          >
            Cancel request
          </button>
        )}
        {!result &&
          !uncertain &&
          (preview ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined);
                  setError('');
                }}
              >
                Edit action
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void confirmAction()}
              >
                Confirm Jira action
              </button>
            </>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || !validDraft}
              onClick={() => void reviewAction()}
            >
              Review Jira action
            </button>
          ))}
      </div>
    </dialog>
  );
}

function JiraIssueDetailView({
  account,
  issueKey,
  refreshList,
  onStartBranch,
}: {
  account: JiraAccount;
  issueKey: string;
  refreshList: () => void;
  onStartBranch: (issue: JiraIssueDetails) => void;
}) {
  const { snapshot, detail: commitDetail, selection, busy: active, syncing } = useRepository();
  const repoBusy = syncing ? undefined : active;
  const selectedOid = commitDetail?.oid ?? selection.focus;
  const targetOid =
    selectedOid && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(selectedOid)
      ? selectedOid
      : snapshot?.repository.head.oid;
  const canInsertCommit = !!snapshot && !snapshot.repository.isBare;
  const canStartBranch = !!snapshot && !!targetOid && !repoBusy;

  const [issue, setIssue] = useState<JiraIssueDetails>();
  const [tab, setTab] = useState<'details' | 'comments'>('details');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [helperStatus, setHelperStatus] = useState('');
  const [writeMode, setWriteMode] = useState<JiraWriteMode>();

  useEffect(() => {
    const id = crypto.randomUUID();
    let mounted = true;
    setPending(true);
    setError('');
    setIssue(undefined);
    setHelperStatus('');
    void window.openkraken
      .request({ id, method: 'jiraIssue', accountId: account.id, issueKey })
      .then((result) => {
        if (!mounted) return;
        if (result.kind === 'jiraIssue') setIssue(result.issue);
        else if (result.kind === 'error') setError(result.message);
        else if (result.kind === 'cancelled') setError('Jira issue loading cancelled.');
      })
      .catch(() => {
        if (mounted) setError('Jira issue details could not be loaded.');
      })
      .finally(() => {
        if (mounted) setPending(false);
      });
    return () => {
      mounted = false;
      void window.openkraken.cancel(id);
    };
  }, [account.id, issueKey, attempt]);

  const copyIssueKey = async (key: string) => {
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'jiraCopyIssueKey',
        issueKey: key,
      });
      if (result.kind === 'jiraKeyCopied') {
        setHelperStatus(`Copied ${result.issueKey} to clipboard.`);
      } else {
        setHelperStatus('Could not copy issue key.');
      }
    } catch {
      setHelperStatus('Could not copy issue key.');
    }
  };

  const insertCommitKey = (key: string) => {
    const inserted = insertIntoCommitMessage(key);
    setHelperStatus(
      inserted
        ? `Inserted ${key} into commit message.`
        : 'Open a non-bare repository to insert the issue key into the commit message.',
    );
  };

  return (
    <section className="pull-details" aria-label="Jira issue details">
      {pending && <p role="status">Loading {issueKey}…</p>}
      {error && <p role="alert">{error}</p>}
      {issue && (
        <>
          <h3>
            {issue.key} {issue.summary}
          </h3>
          <p>
            <strong>{issue.status}</strong> · {issue.issueType}
            {issue.priority ? ` · ${issue.priority}` : ''}
          </p>
          <p>
            Assignee: {issue.assignee ?? 'Unassigned'} · Reporter: {issue.reporter ?? 'Unknown'}
          </p>
          <p>
            Updated{' '}
            <time dateTime={issue.updatedAt}>{new Date(issue.updatedAt).toLocaleString()}</time>
          </p>
          <p>Labels: {issue.labels.join(', ') || 'None'}</p>

          <div className="dialog-actions jira-workflow-actions">
            <button type="button" onClick={() => void copyIssueKey(issue.key)}>
              Copy issue key
            </button>
            <button
              type="button"
              disabled={!canInsertCommit}
              onClick={() => insertCommitKey(issue.key)}
            >
              Insert key into commit message
            </button>
            <button type="button" disabled={!canStartBranch} onClick={() => onStartBranch(issue)}>
              Start branch from issue
            </button>
          </div>
          {helperStatus && <p role="status">{helperStatus}</p>}

          <div className="dialog-actions">
            <button type="button" onClick={() => setWriteMode({ action: 'comment', issue })}>
              Write comment
            </button>
            <button
              type="button"
              disabled={!issue.transitions.length}
              onClick={() => setWriteMode({ action: 'transition', issue })}
            >
              Transition status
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
              Comments ({issue.comments.length})
            </button>
          </div>

          {tab === 'details' ? (
            <>
              <p className="pull-url">{issue.url}</p>
              <pre className="pull-body">{issue.description || 'No description provided.'}</pre>
            </>
          ) : (
            <section aria-label="Jira comments">
              <div className="issue-comments" role="list" aria-label="Comments">
                {issue.comments.map((comment) => (
                  <article key={comment.id} role="listitem" className="issue-comment">
                    <strong>{comment.author ?? 'Unknown user'}</strong>
                    <p>
                      <time dateTime={comment.createdAt}>
                        {new Date(comment.createdAt).toLocaleString()}
                      </time>
                      {comment.updatedAt !== comment.createdAt ? ' · Edited' : ''}
                    </p>
                    <pre>{comment.body || 'Empty comment'}</pre>
                  </article>
                ))}
              </div>
              {!issue.comments.length && <p>No comments on this issue.</p>}
              {issue.commentsTruncated && (
                <p>Additional comments exist on Jira beyond the local display limit.</p>
              )}
            </section>
          )}
        </>
      )}

      <div className="dialog-actions">
        <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
          {error ? 'Retry issue' : 'Refresh issue'}
        </button>
      </div>

      {writeMode && (
        <JiraWriteDialog
          key={`${account.id}:${issueKey}:${writeMode.action}`}
          account={account}
          mode={writeMode}
          close={(changed) => {
            setWriteMode(undefined);
            if (changed) {
              setAttempt((value) => value + 1);
              if (writeMode.action === 'transition') refreshList();
            }
          }}
        />
      )}
    </section>
  );
}

function JiraBrowser({
  account,
  onManageAccounts,
  onStartBranch,
}: {
  account: JiraAccount;
  onManageAccounts: () => void;
  onStartBranch: (issue: JiraIssueDetails) => void;
}) {
  const listId = useId();
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [projectsStartAt, setProjectsStartAt] = useState(0);
  const [projectsNextStartAt, setProjectsNextStartAt] = useState<number | null>(null);
  const [projectsPending, setProjectsPending] = useState(true);
  const [projectsError, setProjectsError] = useState('');

  const [projectKey, setProjectKey] = useState('');
  const [preset, setPreset] = useState<JiraIssuePreset>('assigned_to_me');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  const [issues, setIssues] = useState<JiraIssueSummary[]>([]);
  const [nextStartAt, setNextStartAt] = useState<number | null>(null);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);
  const [requestCursor, setRequestCursor] = useState<{
    startAt?: number;
    nextPageToken?: string;
    append: boolean;
  }>({ startAt: 0, append: false });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const id = crypto.randomUUID();
    let mounted = true;
    setProjectsPending(true);
    setProjectsError('');
    void window.openkraken
      .request({ id, method: 'jiraProjects', accountId: account.id, startAt: projectsStartAt })
      .then((result) => {
        if (!mounted) return;
        if (result.kind === 'jiraProjects') {
          setProjects((current) => [
            ...new Map(
              [...(projectsStartAt === 0 ? [] : current), ...result.page.projects].map((item) => [
                item.key,
                item,
              ]),
            ).values(),
          ]);
          setProjectsNextStartAt(result.page.nextStartAt);
        } else if (result.kind === 'error') {
          setProjectsError(result.message);
        }
      })
      .catch(() => {
        if (mounted) setProjectsError('Jira projects could not be loaded.');
      })
      .finally(() => {
        if (mounted) setProjectsPending(false);
      });
    return () => {
      mounted = false;
      void window.openkraken.cancel(id);
    };
  }, [account.id, projectsStartAt]);

  useEffect(() => {
    if (preset === 'open_in_project' && !projectKey) {
      if (projects.length > 0) {
        setProjectKey(projects[0]!.key);
      } else {
        setPending(false);
        setIssues([]);
        setNextStartAt(null);
        setNextPageToken(null);
      }
      return;
    }
    const id = crypto.randomUUID();
    let mounted = true;
    setPending(true);
    setError('');
    const options: JiraIssueListOptions = {
      ...(projectKey ? { projectKey } : {}),
      preset,
      ...(appliedQuery ? { query: appliedQuery } : {}),
      ...(requestCursor.nextPageToken
        ? { nextPageToken: requestCursor.nextPageToken }
        : requestCursor.startAt
          ? { startAt: requestCursor.startAt }
          : {}),
    };
    void window.openkraken
      .request({ id, method: 'jiraIssues', accountId: account.id, options })
      .then((result) => {
        if (!mounted) return;
        if (result.kind === 'jiraIssues') {
          setIssues((current) => {
            const base = requestCursor.append ? current : [];
            const unique = new Map(base.map((item) => [item.key, item]));
            for (const item of result.page.issues) unique.set(item.key, item);
            return [...unique.values()];
          });
          setNextStartAt(result.page.nextStartAt);
          setNextPageToken(result.page.nextPageToken);
          setLimited(result.page.limited);
          if (!requestCursor.append) setActive(0);
        } else if (result.kind === 'error') {
          setError(result.message);
        }
      })
      .catch(() => {
        if (mounted) setError('Jira issues could not be loaded.');
      })
      .finally(() => {
        if (mounted) setPending(false);
      });
    return () => {
      mounted = false;
      void window.openkraken.cancel(id);
    };
  }, [account.id, projectKey, preset, appliedQuery, requestCursor, attempt, projects]);

  const reloadIssues = () => {
    setIssues([]);
    setNextStartAt(null);
    setNextPageToken(null);
    setLimited(false);
    setRequestCursor({ startAt: 0, append: false });
    setAttempt((value) => value + 1);
  };

  const activate = (index: number) => {
    if (!issues.length) return;
    setActive(Math.max(0, Math.min(index, issues.length - 1)));
  };

  return (
    <>
      <p>
        {account.displayName} · {deploymentLabel(account.deployment)} · {account.origin}
      </p>
      <div className="dialog-actions jira-controls">
        <button type="button" onClick={onManageAccounts}>
          Manage accounts
        </button>
        <button type="button" disabled={!projects.length} onClick={() => setCreateOpen(true)}>
          New Jira issue
        </button>
        <label>
          Project{' '}
          <select
            aria-label="Jira project"
            value={projectKey}
            disabled={projectsPending && !projects.length}
            onChange={(event) => {
              setProjectKey(event.target.value);
              setSelectedKey(undefined);
              setRequestCursor({ startAt: 0, append: false });
            }}
          >
            {preset !== 'open_in_project' && <option value="">All projects</option>}
            {projects.map((project) => (
              <option key={project.key} value={project.key}>
                {project.key} — {project.name}
              </option>
            ))}
          </select>
        </label>
        {projectsNextStartAt !== null && (
          <button
            type="button"
            disabled={projectsPending}
            onClick={() => setProjectsStartAt(projectsNextStartAt)}
          >
            Load more projects
          </button>
        )}
        <label>
          Filter{' '}
          <select
            aria-label="Jira filter"
            value={preset}
            onChange={(event) => {
              const value = event.target.value;
              if (
                value === 'assigned_to_me' ||
                value === 'open_in_project' ||
                value === 'recently_updated'
              ) {
                setPreset(value);
                if (value === 'open_in_project' && !projectKey && projects[0]) {
                  setProjectKey(projects[0].key);
                }
                setSelectedKey(undefined);
                setRequestCursor({ startAt: 0, append: false });
              }
            }}
          >
            <option value="assigned_to_me">Assigned to me</option>
            <option value="open_in_project">Open in project</option>
            <option value="recently_updated">Recently updated</option>
          </select>
        </label>
      </div>
      {projectsError && <p role="alert">{projectsError}</p>}

      <div className="pull-browser">
        <section aria-label="Jira issue list">
          <form
            className="jira-search-form"
            onSubmit={(event) => {
              event.preventDefault();
              setAppliedQuery(searchInput.trim());
              setRequestCursor({ startAt: 0, append: false });
            }}
          >
            <label>
              Search Jira issues
              <input
                type="search"
                aria-label="Search Jira issues"
                placeholder="Literal text or issue key…"
                maxLength={200}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </label>
            <button type="submit" disabled={pending}>
              Search
            </button>
            {appliedQuery && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setSearchInput('');
                  setAppliedQuery('');
                  setRequestCursor({ startAt: 0, append: false });
                }}
              >
                Clear
              </button>
            )}
          </form>

          <p role="status">
            {issues.length} issue{issues.length === 1 ? '' : 's'} loaded
            {pending ? ' · Loading…' : ''}
          </p>

          <div
            className="provider-repositories pull-list jira-issue-list"
            role="listbox"
            aria-label="Jira issues"
            tabIndex={0}
            aria-activedescendant={issues[active] ? `${listId}-${issues[active].key}` : undefined}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') activate(active + 1);
              else if (event.key === 'ArrowUp') activate(active - 1);
              else if (event.key === 'Home') activate(0);
              else if (event.key === 'End') activate(issues.length - 1);
              else if (event.key === 'Enter' || event.key === ' ') {
                if (issues[active]) setSelectedKey(issues[active].key);
              } else return;
              event.preventDefault();
            }}
          >
            {issues.map((issue, index) => (
              <div
                key={issue.key}
                id={`${listId}-${issue.key}`}
                role="option"
                aria-selected={index === active}
                aria-posinset={index + 1}
                aria-setsize={issues.length}
                aria-label={`Open Jira issue ${issue.key}: ${issue.summary}`}
                className="provider-repository jira-issue-row"
                onClick={() => {
                  setActive(index);
                  setSelectedKey(issue.key);
                }}
              >
                <strong>
                  {issue.key} {issue.summary}
                </strong>
                <span>
                  {issue.status} · {issue.issueType}
                  {issue.assignee ? ` · ${issue.assignee}` : ''}
                </span>
              </div>
            ))}
          </div>

          {!pending && !error && !issues.length && (
            <p>
              {preset === 'open_in_project' && !projectKey
                ? 'Choose a project to browse open issues.'
                : 'No Jira issues matched this filter.'}
            </p>
          )}
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" disabled={pending} onClick={reloadIssues}>
                Retry issues
              </button>
            </p>
          )}
          {!error && (nextPageToken !== null || nextStartAt !== null) && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                setRequestCursor(
                  nextPageToken !== null
                    ? { nextPageToken, append: true }
                    : { startAt: nextStartAt ?? 0, append: true },
                )
              }
            >
              Load more issues
            </button>
          )}
          {limited && (
            <p>Jira browsing limit reached. Narrow the project, filter, or search query.</p>
          )}
          <div className="dialog-actions">
            <button type="button" disabled={pending} onClick={reloadIssues}>
              Refresh issues
            </button>
          </div>
        </section>

        {selectedKey ? (
          <JiraIssueDetailView
            key={`${account.id}:${selectedKey}`}
            account={account}
            issueKey={selectedKey}
            refreshList={reloadIssues}
            onStartBranch={onStartBranch}
          />
        ) : (
          <p>Select a Jira issue to view its details.</p>
        )}
      </div>

      {createOpen && (
        <JiraWriteDialog
          account={account}
          mode={{
            action: 'create',
            projects,
            defaultProjectKey: projectKey || projects[0]?.key,
          }}
          close={(changed) => {
            setCreateOpen(false);
            if (changed) reloadIssues();
          }}
        />
      )}
    </>
  );
}

function JiraAccountsView({
  state,
  pending,
  error,
  status,
  onConnect,
  onVerify,
  onDisconnect,
  onSelectAccount,
}: {
  state: JiraAccountsState | undefined;
  pending: boolean;
  error: string;
  status: string;
  onConnect: (options: JiraConnect) => Promise<boolean>;
  onVerify: (accountId: string) => Promise<void>;
  onDisconnect: (accountId: string) => Promise<void>;
  onSelectAccount: (account: JiraAccount) => void;
}) {
  const [deployment, setDeployment] = useState<JiraDeployment>('cloud');
  const [origin, setOrigin] = useState('https://');
  const [email, setEmail] = useState('');
  const [validationError, setValidationError] = useState('');
  const tokenRef = useRef<HTMLInputElement>(null);

  const submitConnect = async () => {
    setValidationError('');
    const rawToken = tokenRef.current?.value ?? '';
    const candidate =
      deployment === 'cloud'
        ? { deployment: 'cloud' as const, origin, email, token: rawToken }
        : { deployment: 'server' as const, origin, token: rawToken };
    const parsed = jiraConnectSchema.safeParse(candidate);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Check the Jira connection details.');
      return;
    }
    const ok = await onConnect(parsed.data);
    if (tokenRef.current) tokenRef.current.value = '';
    if (ok) {
      setOrigin('https://');
      setEmail('');
    }
  };

  return (
    <div className="jira-accounts">
      <p>
        Connect optional Jira Cloud (email + API token) or Jira Server / Data Center (Personal
        Access Token) accounts. Credentials are encrypted in your OS keychain and never sent to the
        renderer.
      </p>
      {state && !state.keychainAvailable && (
        <p role="status">
          Unlock or enable your operating-system keychain to connect a Jira account.
        </p>
      )}
      {state?.accounts.map((account) => (
        <section key={account.id} className="remote-entry">
          <strong>{account.displayName}</strong>
          <p>
            {deploymentLabel(account.deployment)} · {account.origin}
            {account.email ? ` · ${account.email}` : ''}
          </p>
          <div className="dialog-actions">
            <button type="button" disabled={pending} onClick={() => onSelectAccount(account)}>
              Browse {account.displayName}
            </button>
            <button
              type="button"
              disabled={pending || !state.keychainAvailable}
              onClick={() => void onVerify(account.id)}
            >
              Verify {account.displayName}
            </button>
            <button type="button" disabled={pending} onClick={() => void onDisconnect(account.id)}>
              Forget {account.displayName}
            </button>
          </div>
        </section>
      ))}
      {state?.accounts.length === 0 && <p>No Jira accounts connected.</p>}

      <form
        className="jira-connect-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submitConnect();
        }}
      >
        <h3>Connect Jira account</h3>
        <label>
          Deployment
          <select
            aria-label="Jira deployment"
            value={deployment}
            disabled={pending}
            onChange={(event) => {
              const next = event.target.value === 'server' ? 'server' : 'cloud';
              setDeployment(next);
              if (tokenRef.current) tokenRef.current.value = '';
              setValidationError('');
            }}
          >
            <option value="cloud">Jira Cloud (Email + API token)</option>
            <option value="server">Jira Server / Data Center (PAT)</option>
          </select>
        </label>
        <label>
          Jira site origin (HTTPS)
          <input
            aria-label="Jira site origin"
            type="url"
            required
            maxLength={2048}
            placeholder={
              deployment === 'cloud' ? 'https://team.atlassian.net' : 'https://jira.example.com'
            }
            value={origin}
            disabled={pending}
            onChange={(event) => setOrigin(event.target.value)}
          />
        </label>
        {deployment === 'cloud' && (
          <label>
            Account email
            <input
              aria-label="Jira account email"
              type="email"
              required
              maxLength={320}
              placeholder="developer@example.com"
              value={email}
              disabled={pending}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
        )}
        <label>
          {deployment === 'cloud' ? 'API token' : 'Personal access token'}
          <input
            ref={tokenRef}
            aria-label={deployment === 'cloud' ? 'Jira API token' : 'Jira personal access token'}
            type="password"
            required
            maxLength={16384}
            autoComplete="off"
            spellCheck={false}
            disabled={pending}
          />
        </label>
        {(validationError || error) && <p role="alert">{validationError || error}</p>}
        {status && <p role="status">{status}</p>}
        <div className="dialog-actions">
          <button type="submit" className="primary" disabled={pending || !state?.keychainAvailable}>
            Connect Jira account
          </button>
        </div>
      </form>
    </div>
  );
}

function JiraDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeRequest = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  const { snapshot, detail: commitDetail, selection } = useRepository();

  const [accountsState, setAccountsState] = useState<JiraAccountsState>();
  const [selectedAccountId, setSelectedAccountId] = useState<string>();
  const [managingAccounts, setManagingAccounts] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [branchDraft, setBranchDraft] = useState<{ targetOid: string; initialName: string }>();

  const loadAccounts = async () => {
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setPending(true);
    setError('');
    try {
      const result = await window.openkraken.request({ id, method: 'jiraAccounts' });
      if (!alive.current) return;
      if (result.kind === 'jiraAccounts') {
        setAccountsState(result.state);
        if (result.state.accounts.length > 0 && !selectedAccountId) {
          setSelectedAccountId(result.state.accounts[0]!.id);
        }
      } else if (result.kind === 'error') {
        setError(result.message);
      }
    } catch {
      if (alive.current) setError('Jira accounts could not be loaded.');
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setPending(false);
    }
  };

  useDialogFocusRestore(dialog);
  useEffect(() => {
    alive.current = true;
    void loadAccounts();
    return () => {
      alive.current = false;
      if (activeRequest.current) void window.openkraken.cancel(activeRequest.current);
    };
  }, []);

  const connectAccount = async (options: JiraConnect): Promise<boolean> => {
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setPending(true);
    setError('');
    setStatus('');
    try {
      const result = await window.openkraken.request({ id, method: 'jiraConnect', options });
      if (!alive.current) return false;
      if (result.kind === 'jiraAccounts') {
        setAccountsState(result.state);
        const matched =
          result.state.accounts.find(
            (account) =>
              account.origin === options.origin && account.deployment === options.deployment,
          ) ?? result.state.accounts.at(-1);
        if (matched) {
          setSelectedAccountId(matched.id);
          setManagingAccounts(false);
        }
        setStatus('Jira account connected.');
        return true;
      }
      if (result.kind === 'error') setError(result.message);
      return false;
    } catch {
      if (alive.current) setError('Could not connect the Jira account.');
      return false;
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setPending(false);
    }
  };

  const verifyAccount = async (accountId: string) => {
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setPending(true);
    setError('');
    setStatus('');
    try {
      const result = await window.openkraken.request({ id, method: 'jiraVerify', accountId });
      if (!alive.current) return;
      if (result.kind === 'jiraAccounts') {
        setAccountsState(result.state);
        setStatus('Jira account verified.');
      } else if (result.kind === 'error') {
        setError(result.message);
      }
    } catch {
      if (alive.current) setError('Could not verify the Jira account.');
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setPending(false);
    }
  };

  const disconnectAccount = async (accountId: string) => {
    const id = crypto.randomUUID();
    activeRequest.current = id;
    setPending(true);
    setError('');
    setStatus('');
    try {
      const result = await window.openkraken.request({ id, method: 'jiraDisconnect', accountId });
      if (!alive.current) return;
      if (result.kind === 'jiraAccounts') {
        setAccountsState(result.state);
        if (selectedAccountId === accountId) {
          setSelectedAccountId(result.state.accounts[0]?.id);
        }
        setStatus('Jira account removed.');
      } else if (result.kind === 'error') {
        setError(result.message);
      }
    } catch {
      if (alive.current) setError('Could not remove the Jira account.');
    } finally {
      activeRequest.current = undefined;
      if (alive.current) setPending(false);
    }
  };

  const activeAccount = accountsState?.accounts.find((item) => item.id === selectedAccountId);

  const handleStartBranch = (issue: JiraIssueDetails) => {
    const selectedOid = commitDetail?.oid ?? selection.focus;
    const targetOid =
      selectedOid && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(selectedOid)
        ? selectedOid
        : snapshot?.repository.head.oid;
    if (!targetOid) return;
    setBranchDraft({
      targetOid,
      initialName: jiraBranchSlug(issue.key, issue.summary),
    });
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog pull-request-dialog jira-dialog"
      aria-label="Jira issues"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>Jira issues</h2>
      {activeAccount && !managingAccounts ? (
        <JiraBrowser
          key={activeAccount.id}
          account={activeAccount}
          onManageAccounts={() => {
            setError('');
            setStatus('');
            setManagingAccounts(true);
          }}
          onStartBranch={handleStartBranch}
        />
      ) : (
        <JiraAccountsView
          state={accountsState}
          pending={pending}
          error={error}
          status={status}
          onConnect={connectAccount}
          onVerify={verifyAccount}
          onDisconnect={disconnectAccount}
          onSelectAccount={(account) => {
            setSelectedAccountId(account.id);
            setManagingAccounts(false);
          }}
        />
      )}
      <div className="dialog-actions">
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
      {branchDraft && (
        <ReferenceDialog
          action="createBranch"
          target={branchDraft.targetOid}
          initialName={branchDraft.initialName}
          close={() => setBranchDraft(undefined)}
        />
      )}
    </dialog>
  );
}

export function JiraControl() {
  const { messages } = useMessages();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <CommandButton command="providers.jira" onClick={() => setOpened(true)}>
        {messages.jiraButton}
      </CommandButton>
      {opened && <JiraDialog close={() => setOpened(false)} />}
    </>
  );
}
