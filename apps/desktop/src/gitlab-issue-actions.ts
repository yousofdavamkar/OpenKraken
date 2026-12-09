import { createHash } from 'node:crypto';
import { Issues, IssueNotes, Projects, Users } from '@gitbeaker/rest';
import { z } from 'zod';
import {
  providerGitLabIssueIntentSchema,
  providerGitLabIssueActionPreviewSchema,
  providerWriteGitLabIssueSchema,
  providerEditIssueCommentSchema,
  providerDeleteIssueCommentSchema,
  type ProviderGitLabIssueIntent,
  type ProviderWriteGitLabIssue,
  type ProviderIssueWriteResult,
  type ProviderEditIssueComment,
  type ProviderDeleteIssueComment,
} from '@openkraken/ipc-contract';
import { loadIssue, parseIssue, parseIssueNote } from './gitlab-issues.js';
import type { GitLabRead } from './gitlab-merges.js';
import type { GitLabWrite } from './gitlab-discussion-actions.js';
import { ProviderError } from './provider-error.js';
const slashCommandPattern = /(?:^|[\r\n])[\t ]*\/[a-z_][a-z0-9_-]*(?:\s|$)/i;
const integer = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
async function project(read: GitLabRead, repository: ProviderGitLabIssueIntent['repository']) {
  const path = `${repository.owner}/${repository.name}`;
  return read(`projects/${encodeURIComponent(path)}`, async (client) => {
    const data = z
      .object({
        id: integer,
        path_with_namespace: z.string(),
        archived: z.boolean(),
        issues_enabled: z.boolean().nullish(),
        issues_access_level: z.enum(['disabled', 'private', 'enabled']).nullish(),
      })
      .parse(await new Projects(client).show(path));
    if (data.path_with_namespace !== path)
      throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned another issue project.');
    return {
      id: String(data.id),
      archived: data.archived,
      issuesEnabled: data.issues_enabled ?? null,
      issuesAccessLevel: data.issues_access_level ?? null,
    };
  });
}
async function resolveAssignees(read: GitLabRead, usernames: string[]) {
  const unique = [...new Set(usernames.map((name) => name.trim()).filter(Boolean))];
  const ids: number[] = [];
  for (const username of unique) {
    const matches = await read('users', async (client) =>
      z
        .array(z.object({ id: integer, username: z.string().min(1).max(255) }))
        .max(100)
        .parse(
          await new Users(client).all({
            username,
            pagination: 'offset',
            page: 1,
            perPage: 20,
            maxPages: 1,
          }),
        ),
    );
    const match = matches.find((user) => user.username.toLowerCase() === username.toLowerCase());
    if (!match)
      throw new ProviderError(
        'PROVIDER_ISSUE_ASSIGNEE',
        `GitLab user "${username}" could not be found. Check the username before saving.`,
      );
    ids.push(match.id);
  }
  return ids;
}
async function previewInternal(
  read: GitLabRead,
  origin: string,
  userId: string,
  input: ProviderGitLabIssueIntent,
) {
  const intent = providerGitLabIssueIntentSchema.parse(input);
  if (intent.action !== 'state' && slashCommandPattern.test(intent.body))
    throw new ProviderError(
      'PROVIDER_ISSUE_COMMAND',
      'This plain-text action cannot run GitLab slash commands. Escape command-like lines before reviewing.',
    );
  const snapshot = await project(read, intent.repository);
  if (
    snapshot.archived ||
    snapshot.issuesEnabled === false ||
    snapshot.issuesAccessLevel === 'disabled'
  )
    throw new ProviderError(
      'PROVIDER_ISSUE_STATE',
      'This project is archived or issues are disabled. Choose an active issue project.',
    );
  const issue =
    intent.action === 'create'
      ? null
      : await loadIssue(read, origin, { repository: intent.repository, number: intent.number });
  if (
    issue &&
    (issue.projectId !== snapshot.id ||
      JSON.stringify(snapshot) !== JSON.stringify(await project(read, intent.repository)))
  )
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue project changed during review. Review again.',
    );
  if (intent.action === 'state' && issue?.state === intent.state)
    throw new ProviderError(
      'PROVIDER_ISSUE_STATE',
      'The issue already has the requested state. Refresh its details.',
    );
  const assigneeIds =
    intent.action === 'edit' ? await resolveAssignees(read, intent.assignees) : undefined;
  return {
    assigneeIds,
    preview: providerGitLabIssueActionPreviewSchema.parse({
      project: snapshot,
      issue,
      revision: createHash('sha256')
        .update(JSON.stringify({ origin, userId, intent, project: snapshot, issue, assigneeIds }))
        .digest('hex'),
    }),
  };
}
export async function previewIssueAction(
  read: GitLabRead,
  origin: string,
  userId: string,
  input: ProviderGitLabIssueIntent,
) {
  return (await previewInternal(read, origin, userId, input)).preview;
}
export async function writeIssue(
  read: GitLabRead,
  write: GitLabWrite,
  origin: string,
  userId: string,
  input: ProviderWriteGitLabIssue,
): Promise<ProviderIssueWriteResult> {
  const { intent, revision } = providerWriteGitLabIssueSchema.parse(input);
  const { preview: current, assigneeIds } = await previewInternal(read, origin, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue, project or draft changed. Review the action again.',
    );
  const projectId = Number(current.project.id);
  if (intent.action === 'create')
    return write(`projects/${projectId}/issues`, 'POST', async (client) => {
      const issue = parseIssue(
        await new Issues(client).create(projectId, intent.title, {
          description: intent.body,
          confidential: intent.confidential,
          issueType: 'issue',
        }),
        projectId,
        origin,
        intent.repository,
      );
      if (
        issue.title !== intent.title ||
        issue.body !== intent.body ||
        issue.state !== 'open' ||
        issue.confidential !== intent.confidential ||
        issue.issueType !== 'issue'
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'GitLab returned an unexpected created issue.',
        );
      return { kind: 'created', issue };
    });
  const before = current.issue!;
  if (intent.action === 'comment')
    return write(`projects/${projectId}/issues/${intent.number}/notes`, 'POST', async (client) => {
      const comment = parseIssueNote(
        await new IssueNotes(client).create(projectId, intent.number, intent.body, {
          internal: intent.internal,
        }),
        before,
      );
      if (
        comment.body !== intent.body ||
        comment.system ||
        (comment.internal ?? comment.confidential) !== intent.internal
      )
        throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned an unexpected issue note.');
      return { kind: 'commented', comment };
    });
  if (intent.action === 'edit') {
    const normalizedLabels = [
      ...new Set(intent.labels.map((label) => label.trim()).filter(Boolean)),
    ];
    const normalizedAssignees = [
      ...new Set(intent.assignees.map((name) => name.trim().toLowerCase()).filter(Boolean)),
    ].sort();
    return write(`projects/${projectId}/issues/${intent.number}`, 'PUT', async (client) => {
      const issue = parseIssue(
        await new Issues(client).edit(projectId, intent.number, {
          title: intent.title,
          description: intent.body,
          labels: normalizedLabels.join(','),
          assigneeIds: assigneeIds ?? [],
          confidential: intent.confidential,
        }),
        projectId,
        origin,
        intent.repository,
        intent.number,
      );
      const returnedLabels = [...new Set(issue.labels)].sort();
      const expectedLabels = [...normalizedLabels].sort();
      const returnedAssignees = [
        ...new Set(issue.assignees.map((name) => name.toLowerCase())),
      ].sort();
      if (
        issue.id !== before.id ||
        issue.title !== intent.title ||
        issue.body !== intent.body ||
        issue.confidential !== intent.confidential ||
        JSON.stringify(returnedLabels) !== JSON.stringify(expectedLabels) ||
        JSON.stringify(returnedAssignees) !== JSON.stringify(normalizedAssignees)
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'GitLab returned unexpected updated issue metadata.',
        );
      return { kind: 'updated', issue };
    });
  }
  return write(`projects/${projectId}/issues/${intent.number}`, 'PUT', async (client) => {
    const issue = parseIssue(
      await new Issues(client).edit(projectId, intent.number, {
        stateEvent: intent.state === 'closed' ? 'close' : 'reopen',
      }),
      projectId,
      origin,
      intent.repository,
      intent.number,
    );
    if (
      issue.id !== before.id ||
      issue.state !== intent.state ||
      issue.confidential !== before.confidential
    )
      throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned an unexpected issue state.');
    return { kind: 'updated', issue };
  });
}

export async function editIssueNote(
  read: GitLabRead,
  write: GitLabWrite,
  origin: string,
  input: ProviderEditIssueComment,
) {
  const options = providerEditIssueCommentSchema.parse(input);
  if (slashCommandPattern.test(options.body))
    throw new ProviderError(
      'PROVIDER_ISSUE_COMMAND',
      'This plain-text action cannot run GitLab slash commands. Escape command-like lines before saving.',
    );
  const noteId = Number(options.commentId);
  if (!Number.isSafeInteger(noteId) || noteId <= 0)
    throw new ProviderError('PROVIDER_COMMENT_TARGET', 'Invalid issue note identifier.');
  const snapshot = await project(read, options.repository);
  if (
    snapshot.archived ||
    snapshot.issuesEnabled === false ||
    snapshot.issuesAccessLevel === 'disabled'
  )
    throw new ProviderError(
      'PROVIDER_ISSUE_STATE',
      'This project is archived or issues are disabled.',
    );
  const issue = await loadIssue(read, origin, {
    repository: options.repository,
    number: options.number,
  });
  if (issue.projectId !== snapshot.id)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue project changed. Refresh and retry.',
    );
  const projectId = Number(snapshot.id);
  const existing = await read(
    `projects/${projectId}/issues/${options.number}/notes/${noteId}`,
    async (client) =>
      parseIssueNote(await new IssueNotes(client).show(projectId, options.number, noteId), issue),
  );
  if (existing.system)
    throw new ProviderError('PROVIDER_ISSUE_STATE', 'System notes cannot be edited.');
  if (existing.updatedAt !== options.expectedUpdatedAt)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'This note was edited elsewhere. Refresh notes and review it again before saving.',
    );
  return write(
    `projects/${projectId}/issues/${options.number}/notes/${noteId}`,
    'PUT',
    async (client) => {
      const updated = parseIssueNote(
        await new IssueNotes(client).edit(projectId, options.number, noteId, {
          body: options.body,
        }),
        issue,
      );
      if (updated.id !== options.commentId || updated.body !== options.body || updated.system)
        throw new ProviderError('PROVIDER_RESPONSE', 'GitLab did not acknowledge the edited note.');
      return updated;
    },
  );
}

export async function deleteIssueNote(
  read: GitLabRead,
  write: GitLabWrite,
  origin: string,
  input: ProviderDeleteIssueComment,
) {
  const options = providerDeleteIssueCommentSchema.parse(input);
  const noteId = Number(options.commentId);
  if (!Number.isSafeInteger(noteId) || noteId <= 0)
    throw new ProviderError('PROVIDER_COMMENT_TARGET', 'Invalid issue note identifier.');
  const snapshot = await project(read, options.repository);
  if (
    snapshot.archived ||
    snapshot.issuesEnabled === false ||
    snapshot.issuesAccessLevel === 'disabled'
  )
    throw new ProviderError(
      'PROVIDER_ISSUE_STATE',
      'This project is archived or issues are disabled.',
    );
  const issue = await loadIssue(read, origin, {
    repository: options.repository,
    number: options.number,
  });
  if (issue.projectId !== snapshot.id)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue project changed. Refresh and retry.',
    );
  const projectId = Number(snapshot.id);
  const existing = await read(
    `projects/${projectId}/issues/${options.number}/notes/${noteId}`,
    async (client) =>
      parseIssueNote(await new IssueNotes(client).show(projectId, options.number, noteId), issue),
  );
  if (existing.system)
    throw new ProviderError('PROVIDER_ISSUE_STATE', 'System notes cannot be deleted.');
  if (existing.updatedAt !== options.expectedUpdatedAt)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'This note changed since you last viewed it. Refresh notes before deleting.',
    );
  return write(
    `projects/${projectId}/issues/${options.number}/notes/${noteId}`,
    'DELETE',
    async (client) => {
      await new IssueNotes(client).remove(projectId, options.number, noteId);
      return options.commentId;
    },
  );
}
