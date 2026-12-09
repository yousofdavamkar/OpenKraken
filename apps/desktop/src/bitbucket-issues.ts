import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  providerBitbucketIdSchema,
  providerBitbucketIssueActionPreviewSchema,
  providerBitbucketIssueCommentSchema,
  providerBitbucketIssueDetailsSchema,
  providerBitbucketIssueIntentSchema,
  providerBitbucketIssueKindSchema,
  providerBitbucketIssuePrioritySchema,
  providerBitbucketIssueStateSchema,
  providerBitbucketIssueSummarySchema,
  providerIssueCommentsOptionsSchema,
  providerIssueCommentsPageSchema,
  providerIssueListOptionsSchema,
  providerIssueOptionsSchema,
  providerIssuePageSchema,
  providerPullNumberSchema,
  providerWriteBitbucketIssueSchema,
  type ProviderBitbucketIssueIntent,
  type ProviderIssueCommentsOptions,
  type ProviderIssueListOptions,
  type ProviderIssueOptions,
  type ProviderIssueWriteResult,
  type ProviderWriteBitbucketIssue,
} from '@openkraken/ipc-contract';
import { bitbucketRepositoryPath, type BitbucketRead } from './bitbucket-pulls.js';
import {
  bitbucketPageSchema,
  bitbucketPagination,
  bitbucketUnique,
  type BitbucketWrite,
} from './bitbucket-response.js';
import { ProviderError } from './provider-error.js';

const openStates = ['new', 'open', 'on hold'] as const;
const closedStates = ['resolved', 'invalid', 'duplicate', 'wontfix', 'closed'] as const;

const repoSchema = z.object({
  uuid: providerBitbucketIdSchema,
  full_name: z.string().min(3).max(511),
  has_issues: z.boolean().optional(),
});
const personSchema = z.object({
  uuid: providerBitbucketIdSchema,
  display_name: z.string().min(1).max(255),
});
const dateSchema = z.string().datetime({ offset: true });
const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const rawIssueSchema = z.object({
  id: providerPullNumberSchema,
  title: z.string().min(1).max(4096),
  reporter: personSchema.nullish(),
  assignee: personSchema.nullish(),
  state: providerBitbucketIssueStateSchema,
  kind: providerBitbucketIssueKindSchema.nullish(),
  priority: providerBitbucketIssuePrioritySchema.nullish(),
  milestone: z.object({ name: z.string().min(1).max(255) }).nullish(),
  component: z.object({ name: z.string().min(1).max(255) }).nullish(),
  version: z.object({ name: z.string().min(1).max(255) }).nullish(),
  votes: countSchema.nullish(),
  content: z.object({ raw: z.string().max(262144).optional() }).nullish(),
  created_on: dateSchema,
  updated_on: dateSchema.nullish(),
  repository: z
    .object({
      uuid: providerBitbucketIdSchema,
      full_name: z.string().min(3).max(511),
    })
    .optional(),
});
const rawCommentSchema = z.object({
  id: providerPullNumberSchema,
  user: personSchema.nullish(),
  content: z.object({ raw: z.string().max(262144).optional() }).nullish(),
  created_on: dateSchema,
  updated_on: dateSchema.nullish(),
  issue: z.object({ id: providerPullNumberSchema }).optional(),
});

function isOpenState(state: z.infer<typeof providerBitbucketIssueStateSchema>) {
  return (openStates as readonly string[]).includes(state);
}

async function resolveIssueRepository(
  read: BitbucketRead,
  repository: ProviderIssueOptions['repository'],
) {
  const path = bitbucketRepositoryPath(repository);
  const repo = await read(`repositories/${path}`, (value) => {
    const data = repoSchema.parse(value);
    if (data.full_name !== path)
      throw new ProviderError(
        'PROVIDER_RESPONSE',
        'Bitbucket returned another repository. Choose the repository again.',
      );
    return data;
  });
  if (repo.has_issues === false)
    throw new ProviderError(
      'PROVIDER_ISSUES_DISABLED',
      'Issue tracker is not enabled for this Bitbucket repository.',
    );
  return repo;
}

function parseIssueSummary(value: unknown, repository: { uuid: string; full_name: string }) {
  const data = rawIssueSchema.parse(value);
  if (
    data.repository &&
    (data.repository.uuid !== repository.uuid || data.repository.full_name !== repository.full_name)
  )
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Bitbucket returned an issue from another repository.',
    );
  const open = isOpenState(data.state);
  return providerBitbucketIssueSummarySchema.parse({
    provider: 'bitbucket',
    repositoryId: repository.uuid,
    number: data.id,
    title: data.title,
    author: data.reporter?.display_name ?? null,
    state: open ? 'open' : 'closed',
    stateReason: data.state,
    nativeState: data.state,
    kind: data.kind ?? null,
    priority: data.priority ?? null,
    component: data.component?.name ?? null,
    version: data.version?.name ?? null,
    votes: data.votes ?? null,
    createdAt: data.created_on,
    updatedAt: data.updated_on ?? data.created_on,
    closedAt: null,
    labels: [
      ...(data.kind ? [data.kind] : []),
      ...(data.priority ? [data.priority] : []),
      ...(data.component?.name ? [data.component.name] : []),
    ],
    assignees: data.assignee ? [data.assignee.display_name] : [],
    milestone: data.milestone?.name ?? null,
    locked: false,
    comments: 0,
    url: `https://bitbucket.org/${repository.full_name}/issues/${data.id}`,
  });
}

function parseIssueDetails(
  value: unknown,
  repository: { uuid: string; full_name: string },
  expectedNumber?: number,
) {
  const data = rawIssueSchema.parse(value);
  if (expectedNumber !== undefined && data.id !== expectedNumber)
    throw new ProviderError('PROVIDER_RESPONSE', 'Bitbucket returned another issue.');
  return providerBitbucketIssueDetailsSchema.parse({
    ...parseIssueSummary(data, repository),
    body: data.content?.raw ?? '',
  });
}

function parseIssueComment(value: unknown, issueNumber: number) {
  const data = rawCommentSchema.parse(value);
  if (data.issue && data.issue.id !== issueNumber)
    throw new ProviderError('PROVIDER_RESPONSE', 'Bitbucket returned a comment for another issue.');
  return providerBitbucketIssueCommentSchema.parse({
    provider: 'bitbucket',
    id: String(data.id),
    author: data.user?.display_name ?? null,
    body: data.content?.raw ?? '',
    createdAt: data.created_on,
    updatedAt: data.updated_on ?? data.created_on,
  });
}

export async function loadBitbucketIssues(read: BitbucketRead, input: ProviderIssueListOptions) {
  const options = providerIssueListOptionsSchema.parse(input);
  const repository = await resolveIssueRepository(read, options.repository);
  const endpoint = `repositories/${repository.full_name}/issues`;
  const query = new URLSearchParams({
    page: String(options.page),
    pagelen: '100',
    sort: '-created_on',
  });
  if (options.state === 'open')
    query.set('q', `(${openStates.map((state) => `state="${state}"`).join(' OR ')})`);
  else if (options.state === 'closed')
    query.set('q', `(${closedStates.map((state) => `state="${state}"`).join(' OR ')})`);
  try {
    return await read(`${endpoint}?${query}`, (value) => {
      const data = bitbucketPageSchema(rawIssueSchema).parse(value);
      bitbucketUnique(data.values.map((item) => String(item.id)));
      const issues = data.values.map((item) => parseIssueSummary(item, repository));
      if (
        (options.state === 'open' && issues.some((item) => item.state !== 'open')) ||
        (options.state === 'closed' && issues.some((item) => item.state !== 'closed'))
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned issues outside the requested state filter.',
        );
      return providerIssuePageSchema.parse({
        issues,
        ...bitbucketPagination(data, options.page, endpoint),
      });
    });
  } catch (error) {
    if (error instanceof ProviderError && error.httpStatus === 404)
      throw new ProviderError(
        'PROVIDER_ISSUES_DISABLED',
        'Issue tracker is not enabled for this Bitbucket repository.',
      );
    throw error;
  }
}

export async function loadBitbucketIssue(read: BitbucketRead, input: ProviderIssueOptions) {
  const options = providerIssueOptionsSchema.parse(input);
  const repository = await resolveIssueRepository(read, options.repository);
  return read(`repositories/${repository.full_name}/issues/${options.number}`, (value) =>
    parseIssueDetails(value, repository, options.number),
  );
}

export async function loadBitbucketIssueComments(
  read: BitbucketRead,
  input: ProviderIssueCommentsOptions,
) {
  const options = providerIssueCommentsOptionsSchema.parse(input);
  const issue = await loadBitbucketIssue(read, {
    repository: options.repository,
    number: options.number,
  });
  const path = `${options.repository.owner}/${options.repository.name}`;
  const endpoint = `repositories/${path}/issues/${options.number}/comments`;
  const page = await read(
    `${endpoint}?page=${options.page}&pagelen=100&sort=created_on`,
    (value) => {
      const data = bitbucketPageSchema(rawCommentSchema).parse(value);
      bitbucketUnique(data.values.map((item) => String(item.id)));
      return providerIssueCommentsPageSchema.parse({
        comments: data.values.map((item) => parseIssueComment(item, options.number)),
        ...bitbucketPagination(data, options.page, endpoint),
      });
    },
  );
  const after = await loadBitbucketIssue(read, {
    repository: options.repository,
    number: options.number,
  });
  if (after.repositoryId !== issue.repositoryId || after.number !== issue.number)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue repository changed while loading comments. Refresh issue details.',
    );
  return page;
}

export async function previewBitbucketIssueAction(
  read: BitbucketRead,
  userId: string,
  input: ProviderBitbucketIssueIntent,
) {
  const intent = providerBitbucketIssueIntentSchema.parse(input);
  const repository = await resolveIssueRepository(read, intent.repository);
  const issue =
    intent.action === 'create'
      ? null
      : await loadBitbucketIssue(read, { repository: intent.repository, number: intent.number });
  if (issue && issue.repositoryId !== repository.uuid)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue repository changed during review. Review again.',
    );
  if (intent.action === 'state' && issue?.nativeState === intent.state)
    throw new ProviderError(
      'PROVIDER_ISSUE_STATE',
      'The issue already has the requested state. Refresh its details.',
    );
  const revision = createHash('sha256')
    .update(JSON.stringify({ userId, intent, repositoryId: repository.uuid, issue }))
    .digest('hex');
  return providerBitbucketIssueActionPreviewSchema.parse({
    repositoryId: repository.uuid,
    issue,
    revision,
  });
}

export async function writeBitbucketIssue(
  read: BitbucketRead,
  write: BitbucketWrite,
  userId: string,
  input: ProviderWriteBitbucketIssue,
): Promise<ProviderIssueWriteResult> {
  const { intent, revision } = providerWriteBitbucketIssueSchema.parse(input);
  const current = await previewBitbucketIssueAction(read, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'The issue, repository or draft changed. Review the action again.',
    );
  const path = `${intent.repository.owner}/${intent.repository.name}`;
  const repo = { uuid: current.repositoryId, full_name: path };
  if (intent.action === 'create') {
    return write(
      `repositories/${path}/issues`,
      'POST',
      {
        title: intent.title,
        content: { raw: intent.body },
        ...(intent.kind ? { kind: intent.kind } : {}),
        ...(intent.priority ? { priority: intent.priority } : {}),
      },
      (value) => {
        const issue = parseIssueDetails(value, repo);
        if (issue.title !== intent.title || issue.body !== intent.body)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket returned an unexpected created issue.',
          );
        return { kind: 'created', issue };
      },
      [200, 201],
    );
  }
  if (intent.action === 'comment') {
    return write(
      `repositories/${path}/issues/${intent.number}/comments`,
      'POST',
      { content: { raw: intent.body } },
      (value) => {
        const comment = parseIssueComment(value, intent.number);
        if (comment.body !== intent.body)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket returned an unexpected issue comment.',
          );
        return { kind: 'commented', comment };
      },
      [200, 201],
    );
  }
  return write(
    `repositories/${path}/issues/${intent.number}`,
    'PUT',
    { state: intent.state },
    (value) => {
      const issue = parseIssueDetails(value, repo, intent.number);
      if (issue.nativeState !== intent.state)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket did not acknowledge the requested issue state.',
        );
      return { kind: 'updated', issue };
    },
    [200],
  );
}
