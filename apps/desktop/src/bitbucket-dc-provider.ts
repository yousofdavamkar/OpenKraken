import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  providerBitbucketCommitSchema,
  providerBitbucketDcCommentIntentSchema,
  providerBitbucketDcCommentPreviewSchema,
  providerBitbucketDcCommentSchema,
  providerBitbucketDcCommentsOptionsSchema,
  providerBitbucketDcCommentsPageSchema,
  providerBitbucketDcCommentWrittenSchema,
  providerBitbucketDcCreatePullIntentSchema,
  providerBitbucketDcCreatePullPreviewSchema,
  providerBitbucketDcCreatePullSchema,
  providerBitbucketDcDiffOptionsSchema,
  providerBitbucketDcFilesOptionsSchema,
  providerBitbucketDcMergeabilitySchema,
  providerBitbucketDcMergeIntentSchema,
  providerBitbucketDcMergePreviewSchema,
  providerBitbucketDcMergePullSchema,
  providerBitbucketDcProjectPageSchema,
  providerBitbucketDcPullDetailsSchema,
  providerBitbucketDcRepositoriesOptionsSchema,
  providerBitbucketDcReviewIntentSchema,
  providerBitbucketDcReviewPreviewSchema,
  providerBitbucketDcReviewWrittenSchema,
  providerBitbucketDiffSchema,
  providerBitbucketFilesPageSchema,
  providerBitbucketMergedSchema,
  providerBranchNameSchema,
  providerOriginSchema,
  providerPullListOptionsSchema,
  providerPullNumberSchema,
  providerPullOptionsSchema,
  providerPullPageSchema,
  providerPullSummarySchema,
  providerRepositoryPageNumberSchema,
  providerRepositoryPageSchema,
  providerRepositoryPathComponentSchema,
  providerWriteBitbucketDcCommentSchema,
  providerWriteBitbucketDcReviewSchema,
  type ProviderBitbucketDcComment,
  type ProviderBitbucketDcCommentIntent,
  type ProviderBitbucketDcCommentsOptions,
  type ProviderBitbucketDcCreatePull,
  type ProviderBitbucketDcCreatePullIntent,
  type ProviderBitbucketDcDiffOptions,
  type ProviderBitbucketDcFilesOptions,
  type ProviderBitbucketDcMergeIntent,
  type ProviderBitbucketDcMergePull,
  type ProviderBitbucketDcPullDetails,
  type ProviderBitbucketDcRepositoriesOptions,
  type ProviderBitbucketDcReviewIntent,
  type ProviderPullListOptions,
  type ProviderPullOptions,
  type ProviderWriteBitbucketDcComment,
  type ProviderWriteBitbucketDcReview,
} from '@openkraken/ipc-contract';
import { resolveBitbucketInlineSnippet } from './bitbucket-comment-actions.js';
import { ProviderError } from './provider-error.js';
import { ProviderPollingPolicy } from './provider-polling-policy.js';
import { ProviderReadCache } from './provider-read-cache.js';

const positiveInt = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nonNegInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

const dcPageSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    size: nonNegInt.optional(),
    limit: positiveInt.optional(),
    isLastPage: z.boolean(),
    start: nonNegInt.optional(),
    nextPageStart: nonNegInt.optional(),
    values: z.array(item).max(100),
  });

const dcProjectSchema = z.object({
  id: positiveInt,
  key: providerRepositoryPathComponentSchema,
  name: z.string().min(1).max(255),
  description: z.string().max(4096).nullish(),
});

const dcRepoSchema = z.object({
  id: positiveInt,
  slug: providerRepositoryPathComponentSchema,
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(4096).nullish(),
  public: z.boolean().optional(),
  archived: z.boolean().optional(),
  scmId: z.literal('git').optional(),
  project: z.object({
    id: positiveInt.optional(),
    key: providerRepositoryPathComponentSchema,
    name: z.string().min(1).max(255).optional(),
    public: z.boolean().optional(),
  }),
});

const dcUserSchema = z.object({
  id: positiveInt,
  name: z.string().min(1).max(255),
  slug: providerRepositoryPathComponentSchema,
  displayName: z.string().min(1).max(255).optional(),
});

const dcParticipantSchema = z.object({
  user: dcUserSchema,
  role: z.enum(['AUTHOR', 'REVIEWER', 'PARTICIPANT']),
  approved: z.boolean(),
  status: z.enum(['UNAPPROVED', 'NEEDS_WORK', 'APPROVED']).optional(),
});

const dcRefSchema = z.object({
  id: z.string().min(1).max(1024),
  displayId: z.string().min(1).max(1024),
  latestCommit: providerBitbucketCommitSchema.nullish(),
  repository: dcRepoSchema.nullish(),
});

const dcPullSchema = z.object({
  id: providerPullNumberSchema,
  version: nonNegInt,
  title: z.string().min(1).max(4096),
  description: z.string().max(262144).nullish(),
  state: z.enum(['OPEN', 'MERGED', 'DECLINED']),
  draft: z.boolean().optional(),
  createdDate: nonNegInt,
  updatedDate: nonNegInt,
  closedDate: nonNegInt.nullish(),
  fromRef: dcRefSchema,
  toRef: dcRefSchema.extend({ repository: dcRepoSchema }),
  author: dcParticipantSchema.nullish(),
  reviewers: z.array(dcParticipantSchema).max(1000).optional(),
  participants: z.array(dcParticipantSchema).max(1000).optional(),
  properties: z
    .object({
      commentCount: nonNegInt.nullish(),
      openTaskCount: nonNegInt.nullish(),
      mergeResult: z.object({ outcome: z.string().max(64).nullish() }).nullish(),
    })
    .nullish(),
});

const dcAnchorSchema = z.object({
  path: z.string().min(1).max(4096),
  line: providerPullNumberSchema.nullish(),
  lineType: z.enum(['ADDED', 'REMOVED', 'CONTEXT']).nullish(),
  fileType: z.enum(['FROM', 'TO']).nullish(),
  orphaned: z.boolean().nullish(),
});

interface RawDcComment {
  id: number;
  version: number;
  text: string;
  author?: z.infer<typeof dcUserSchema> | null;
  createdDate?: number | null;
  updatedDate?: number | null;
  state?: 'OPEN' | 'RESOLVED' | null;
  anchor?: z.infer<typeof dcAnchorSchema> | null;
  comments?: RawDcComment[];
}

const dcCommentSchema: z.ZodType<RawDcComment> = z.lazy(() =>
  z.object({
    id: providerPullNumberSchema,
    version: nonNegInt,
    text: z.string().max(262144),
    author: dcUserSchema.nullish(),
    createdDate: nonNegInt.nullish(),
    updatedDate: nonNegInt.nullish(),
    state: z.enum(['OPEN', 'RESOLVED']).nullish(),
    anchor: dcAnchorSchema.nullish(),
    comments: z.array(dcCommentSchema).max(200).optional(),
  }),
);

const dcActivitySchema = z.object({
  id: positiveInt,
  action: z.string().min(1).max(64),
  commentAction: z.string().max(64).nullish(),
  comment: dcCommentSchema.nullish(),
  commentAnchor: dcAnchorSchema.nullish(),
});

const dcChangeSchema = z.object({
  path: z.object({ toString: z.string().min(1).max(4096) }),
  srcPath: z.object({ toString: z.string().min(1).max(4096) }).nullish(),
  type: z.enum(['ADD', 'COPY', 'DELETE', 'MODIFY', 'MOVE', 'UNKNOWN']),
});

const dcJsonDiffSchema = z.object({
  diffs: z
    .array(
      z.object({
        source: z.object({ toString: z.string().max(4096) }).nullish(),
        destination: z.object({ toString: z.string().max(4096) }).nullish(),
        hunks: z
          .array(
            z.object({
              sourceLine: nonNegInt,
              sourceSpan: nonNegInt,
              destinationLine: nonNegInt,
              destinationSpan: nonNegInt,
              segments: z
                .array(
                  z.object({
                    type: z.enum(['ADDED', 'REMOVED', 'CONTEXT']),
                    lines: z.array(z.object({ line: z.string().max(65536) })).max(10000),
                  }),
                )
                .max(1000),
            }),
          )
          .max(1000)
          .optional(),
      }),
    )
    .max(50),
});

const dcMergeabilityResponseSchema = z.object({
  canMerge: z.boolean(),
  conflicted: z.boolean(),
  outcome: z.string().max(64).nullish(),
  vetoes: z
    .array(
      z.object({
        summaryMessage: z.string().max(1024),
        detailedMessage: z.string().max(16384).optional(),
      }),
    )
    .max(100)
    .optional(),
});

const dcBranchSchema = z.object({
  id: z.string().min(1).max(1024),
  displayId: providerBranchNameSchema,
  latestCommit: providerBitbucketCommitSchema,
});

function isoDate(epochMs: number) {
  return new Date(epochMs).toISOString();
}

function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Bitbucket Data Center returned duplicate entries.',
    );
}

function dcPagination(isLastPage: boolean, page: number) {
  return {
    nextPage: !isLastPage && page < 100 ? page + 1 : null,
    limited: !isLastPage && page === 100,
  };
}

function dcRepoCoordinates(repository: ProviderPullOptions['repository']) {
  if (!providerRepositoryPathComponentSchema.safeParse(repository.owner).success)
    throw new ProviderError(
      'PROVIDER_UNSUPPORTED',
      'Choose a Bitbucket Data Center project key and repository slug.',
    );
  return { projectKey: repository.owner, slug: repository.name };
}

function dcPerson(user: z.infer<typeof dcUserSchema>) {
  return { id: String(user.id), login: user.slug, name: user.displayName ?? user.name };
}

function dcParticipant(item: z.infer<typeof dcParticipantSchema>) {
  return {
    user: dcPerson(item.user),
    role: item.role,
    approved: item.approved,
    status: item.status ?? (item.approved ? ('APPROVED' as const) : ('UNAPPROVED' as const)),
  };
}

function dcEndpoint(ref: z.infer<typeof dcRefSchema>) {
  return {
    repository: ref.repository
      ? {
          id: String(ref.repository.id),
          owner: ref.repository.project.key,
          name: ref.repository.slug,
        }
      : null,
    branch: ref.displayId,
    commit: ref.latestCommit ?? null,
  };
}

function parseDcPullSummary(
  value: unknown,
  origin: string,
  expected: { projectKey: string; slug: string; repositoryId: string },
) {
  const data = dcPullSchema.parse(value);
  if (
    String(data.toRef.repository.id) !== expected.repositoryId ||
    data.toRef.repository.project.key !== expected.projectKey ||
    data.toRef.repository.slug !== expected.slug
  )
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Bitbucket Data Center returned a pull request from another repository.',
    );
  return providerPullSummarySchema.parse({
    number: data.id,
    title: data.title,
    author: data.author?.user.displayName ?? data.author?.user.name ?? null,
    state: data.state.toLowerCase(),
    draft: data.draft ?? false,
    createdAt: isoDate(data.createdDate),
    updatedAt: isoDate(data.updatedDate),
    mergedAt: data.state === 'MERGED' && data.closedDate ? isoDate(data.closedDate) : null,
    url: `${origin}/projects/${expected.projectKey}/repos/${expected.slug}/pull-requests/${data.id}`,
  });
}

function parseDcPullDetails(
  value: unknown,
  origin: string,
  expected: { projectKey: string; slug: string; repositoryId: string },
  expectedNumber?: number,
) {
  const data = dcPullSchema.parse(value);
  if (expectedNumber !== undefined && data.id !== expectedNumber)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Bitbucket Data Center returned another pull request.',
    );
  const reviewers = (data.reviewers ?? []).map(dcParticipant);
  const participants = (data.participants ?? []).map(dcParticipant);
  unique(reviewers.map((entry) => entry.user.id));
  unique(participants.map((entry) => entry.user.id));
  return providerBitbucketDcPullDetailsSchema.parse({
    ...parseDcPullSummary(data, origin, expected),
    provider: 'bitbucket-dc',
    version: data.version,
    repositoryId: expected.repositoryId,
    body: data.description ?? '',
    source: dcEndpoint(data.fromRef),
    destination: dcEndpoint(data.toRef),
    comments: data.properties?.commentCount ?? null,
    openTasks: data.properties?.openTaskCount ?? null,
    mergeOutcome: data.properties?.mergeResult?.outcome ?? null,
    reviewers,
    participants,
  });
}

function parseDcAnchor(anchor: z.infer<typeof dcAnchorSchema> | null | undefined) {
  if (!anchor) return null;
  const line = anchor.line ?? null;
  const isFrom = anchor.fileType === 'FROM' || anchor.lineType === 'REMOVED';
  const isContext = anchor.lineType === 'CONTEXT';
  return {
    path: anchor.path,
    oldLine: isFrom ? line : isContext && anchor.fileType === 'FROM' ? line : null,
    newLine: !isFrom ? line : null,
    oldStart: null,
    newStart: null,
    outdated: anchor.orphaned ?? null,
  };
}

function parseDcCommentNode(
  comment: RawDcComment,
  parentId: number | null,
  anchor: z.infer<typeof dcAnchorSchema> | null | undefined,
): ProviderBitbucketDcComment {
  return providerBitbucketDcCommentSchema.parse({
    id: comment.id,
    version: comment.version,
    author: comment.author ? dcPerson(comment.author) : null,
    body: comment.text,
    createdAt: typeof comment.createdDate === 'number' ? isoDate(comment.createdDate) : null,
    updatedAt:
      typeof comment.updatedDate === 'number'
        ? isoDate(comment.updatedDate)
        : typeof comment.createdDate === 'number'
          ? isoDate(comment.createdDate)
          : null,
    parentId,
    inline: parentId === null ? parseDcAnchor(anchor ?? comment.anchor) : null,
    resolved: comment.state === 'RESOLVED' ? true : comment.state === 'OPEN' ? false : null,
  });
}

function flattenDcCommentTree(
  root: RawDcComment,
  anchor: z.infer<typeof dcAnchorSchema> | null | undefined,
  out: ProviderBitbucketDcComment[],
  depth = 0,
  parentId: number | null = null,
) {
  if (depth > 32 || out.length >= 500) return;
  out.push(parseDcCommentNode(root, parentId, anchor));
  for (const child of root.comments ?? []) {
    if (out.length >= 500) break;
    flattenDcCommentTree(child, null, out, depth + 1, root.id);
  }
}

function formatDcJsonDiff(raw: unknown) {
  const data = dcJsonDiffSchema.parse(raw);
  const lines: string[] = [];
  for (const diff of data.diffs) {
    const oldPath = diff.source?.toString ?? '/dev/null';
    const newPath = diff.destination?.toString ?? '/dev/null';
    lines.push(`diff --git a/${oldPath} b/${newPath}`);
    lines.push(`--- ${oldPath === '/dev/null' ? '/dev/null' : `a/${oldPath}`}`);
    lines.push(`+++ ${newPath === '/dev/null' ? '/dev/null' : `b/${newPath}`}`);
    for (const hunk of diff.hunks ?? []) {
      lines.push(
        `@@ -${hunk.sourceLine},${hunk.sourceSpan} +${hunk.destinationLine},${hunk.destinationSpan} @@`,
      );
      for (const segment of hunk.segments) {
        const prefix = segment.type === 'ADDED' ? '+' : segment.type === 'REMOVED' ? '-' : ' ';
        for (const item of segment.lines) lines.push(`${prefix}${item.line}`);
      }
    }
  }
  return lines.join('\n');
}

function dcReviewStateForUser(
  pullRequest: ProviderBitbucketDcPullDetails,
  userId: string,
): 'approved' | 'changes_requested' | 'none' {
  const entry =
    pullRequest.reviewers.find((item) => item.user.id === userId) ??
    pullRequest.participants.find((item) => item.user.id === userId);
  if (!entry) return 'none';
  if (entry.approved || entry.status === 'APPROVED') return 'approved';
  if (entry.status === 'NEEDS_WORK') return 'changes_requested';
  return 'none';
}

const dcMergeStrategyId = {
  merge_commit: 'no-ff',
  squash: 'squash',
  fast_forward: 'ff-only',
} as const;

/** Self-hosted Bitbucket Data Center / Server REST API 1.0 adapter. */
export class BitbucketDcProvider {
  private policy = new ProviderPollingPolicy();
  private cache = new ProviderReadCache();
  constructor(private fetcher: typeof fetch = (...args) => fetch(...args)) {}
  clearReadCache() {
    this.cache.clear();
  }
  pollingPolicy(origin: string, token: string) {
    return this.policy.get(origin, token);
  }
  async identity(origin: string, token: string, signal?: AbortSignal) {
    const username = await this.read(
      origin,
      token,
      'application-properties',
      signal,
      (data, headers) => {
        z.object({ version: z.string().min(1).max(128) }).parse(data);
        const header = headers.get('x-ausername')?.trim();
        if (!header || header.length > 255 || /[\r\n\0]/.test(header))
          throw new ProviderError(
            'PROVIDER_AUTH',
            'Bitbucket Data Center rejected this token. Check its validity and permissions.',
          );
        return decodeURIComponent(header);
      },
      'json',
      32768,
    );
    return this.read(
      origin,
      token,
      `users/${encodeURIComponent(username)}`,
      signal,
      (data) => {
        const user = dcUserSchema.parse(data);
        if (user.name !== username && user.slug !== username)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned another user identity.',
          );
        return { id: String(user.id), login: user.slug };
      },
      'json',
      32768,
    );
  }
  async projects(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const start = (page - 1) * 100;
    return this.read(origin, token, `projects?start=${start}&limit=100`, signal, (data) => {
      const result = dcPageSchema(dcProjectSchema).parse(data);
      unique(result.values.map((project) => String(project.id)));
      unique(result.values.map((project) => project.key));
      return providerBitbucketDcProjectPageSchema.parse({
        projects: result.values.map((project) => ({
          id: String(project.id),
          key: project.key,
          name: project.name,
          description: project.description ?? '',
        })),
        ...dcPagination(result.isLastPage, page),
      });
    });
  }
  async repositories(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const host = providerOriginSchema.parse(origin);
    const start = (page - 1) * 100;
    return this.read(host, token, `repos?start=${start}&limit=100`, signal, (data) =>
      this.parseRepositoriesPage(host, data, page),
    );
  }
  async projectRepositories(
    origin: string,
    token: string,
    input: ProviderBitbucketDcRepositoriesOptions,
    signal?: AbortSignal,
  ) {
    const { projectKey, page } = providerBitbucketDcRepositoriesOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const start = (page - 1) * 100;
    return this.read(
      host,
      token,
      `projects/${projectKey}/repos?start=${start}&limit=100`,
      signal,
      (data) => this.parseRepositoriesPage(host, data, page, projectKey),
    );
  }
  private parseRepositoriesPage(
    host: string,
    data: unknown,
    page: number,
    expectedProjectKey?: string,
  ) {
    const result = dcPageSchema(dcRepoSchema).parse(data);
    unique(result.values.map((repo) => String(repo.id)));
    unique(result.values.map((repo) => `${repo.project.key}/${repo.slug}`));
    return providerRepositoryPageSchema.parse({
      repositories: result.values.map((repo) => {
        if (expectedProjectKey !== undefined && repo.project.key !== expectedProjectKey)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned a repository outside the selected project.',
          );
        const isPublic = repo.public ?? repo.project.public ?? false;
        return {
          id: String(repo.id),
          owner: repo.project.key,
          name: repo.slug,
          description: repo.description ?? '',
          private: !isPublic,
          visibility: isPublic ? 'public' : 'private',
          archived: repo.archived ?? false,
          cloneUrl: `${host}/scm/${repo.project.key}/${repo.slug}.git`,
        };
      }),
      ...dcPagination(result.isLastPage, page),
    });
  }
  private async resolveRepo(
    origin: string,
    token: string,
    repository: ProviderPullOptions['repository'],
    signal?: AbortSignal,
  ) {
    const { projectKey, slug } = dcRepoCoordinates(repository);
    return this.read(origin, token, `projects/${projectKey}/repos/${slug}`, signal, (value) => {
      const data = dcRepoSchema.parse(value);
      if (data.project.key !== projectKey || data.slug !== slug)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket Data Center returned another repository.',
        );
      return {
        repositoryId: String(data.id),
        projectKey: data.project.key,
        slug: data.slug,
        archived: data.archived ?? false,
      };
    });
  }
  async pullRequests(
    origin: string,
    token: string,
    input: ProviderPullListOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullListOptionsSchema.parse(input);
    if (!['open', 'merged', 'declined', 'all'].includes(options.state))
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'Choose Open, Merged, Declined or All for Bitbucket Data Center.',
      );
    const host = providerOriginSchema.parse(origin);
    const repo = await this.resolveRepo(host, token, options.repository, signal);
    const start = (options.page - 1) * 100;
    const state = options.state.toUpperCase();
    return this.read(
      host,
      token,
      `projects/${repo.projectKey}/repos/${repo.slug}/pull-requests?state=${state}&start=${start}&limit=100`,
      signal,
      (value) => {
        const data = dcPageSchema(dcPullSchema).parse(value);
        unique(data.values.map((pull) => String(pull.id)));
        if (state !== 'ALL' && data.values.some((pull) => pull.state !== state))
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned pull requests in another state.',
          );
        return providerPullPageSchema.parse({
          pullRequests: data.values.map((pull) => parseDcPullSummary(pull, host, repo)),
          ...dcPagination(data.isLastPage, options.page),
        });
      },
    );
  }
  async pullRequest(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const repo = await this.resolveRepo(host, token, options.repository, signal);
    return this.read(
      host,
      token,
      `projects/${repo.projectKey}/repos/${repo.slug}/pull-requests/${options.number}`,
      signal,
      (value) => parseDcPullDetails(value, host, repo, options.number),
    );
  }
  private async checkRevision(
    origin: string,
    token: string,
    options: Pick<ProviderBitbucketDcFilesOptions, 'repository' | 'number' | 'revision'>,
    signal?: AbortSignal,
  ) {
    const current = await this.pullRequest(
      origin,
      token,
      { repository: options.repository, number: options.number },
      signal,
    );
    if (
      current.repositoryId !== options.revision.repositoryId ||
      current.source.commit !== options.revision.sourceCommit ||
      current.destination.commit !== options.revision.destinationCommit
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull-request comparison changed. Refresh pull-request details before continuing.',
      );
    return current;
  }
  async pullFiles(
    origin: string,
    token: string,
    input: ProviderBitbucketDcFilesOptions,
    signal?: AbortSignal,
  ) {
    const options = providerBitbucketDcFilesOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const before = await this.checkRevision(host, token, options, signal);
    const { projectKey, slug } = dcRepoCoordinates(options.repository);
    const start = (options.page - 1) * 100;
    const result = await this.read(
      host,
      token,
      `projects/${projectKey}/repos/${slug}/pull-requests/${options.number}/changes?start=${start}&limit=100`,
      signal,
      (value) => {
        const data = dcPageSchema(dcChangeSchema).parse(value);
        const statusMap = {
          ADD: 'added',
          DELETE: 'removed',
          MODIFY: 'modified',
          MOVE: 'renamed',
          COPY: 'copied',
          UNKNOWN: 'modified',
        } as const;
        const files = data.values.map((item) => ({
          path: item.path.toString,
          previousPath:
            item.srcPath && item.srcPath.toString !== item.path.toString
              ? item.srcPath.toString
              : null,
          status: statusMap[item.type],
          additions: 0,
          deletions: 0,
        }));
        unique(files.map((file) => file.path));
        return providerBitbucketFilesPageSchema.parse({
          files,
          ...dcPagination(data.isLastPage, options.page),
        });
      },
    );
    const after = await this.checkRevision(host, token, options, signal);
    if (
      after.source.commit !== before.source.commit ||
      after.destination.commit !== before.destination.commit
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull-request comparison changed while loading files. Refresh details.',
      );
    return result;
  }
  async pullDiff(
    origin: string,
    token: string,
    input: ProviderBitbucketDcDiffOptions,
    signal?: AbortSignal,
  ) {
    const options = providerBitbucketDcDiffOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const before = await this.checkRevision(host, token, options, signal);
    const files = await this.pullFiles(
      host,
      token,
      {
        repository: options.repository,
        number: options.number,
        revision: options.revision,
        page: options.page ?? 1,
      },
      signal,
    );
    if (!files.files.some((file) => file.path === options.path))
      throw new ProviderError(
        'PROVIDER_RESPONSE',
        'The selected file is no longer on this comparison page. Refresh files.',
      );
    const { projectKey, slug } = dcRepoCoordinates(options.repository);
    const encodedPath = options.path
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const patch = await this.read(
      host,
      token,
      `projects/${projectKey}/repos/${slug}/pull-requests/${options.number}/diff/${encodedPath}`,
      signal,
      (value, headers) => {
        const contentType = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
        if (contentType === 'text/plain' && typeof value === 'string') return value;
        return formatDcJsonDiff(value);
      },
      'diff',
    );
    const after = await this.checkRevision(host, token, options, signal);
    if (
      after.source.commit !== before.source.commit ||
      after.destination.commit !== before.destination.commit
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull-request comparison changed while loading the diff. Refresh details.',
      );
    return providerBitbucketDiffSchema.parse({
      text: patch.slice(0, 262144),
      truncated: patch.length > 262144,
    });
  }
  async pullComments(
    origin: string,
    token: string,
    input: ProviderBitbucketDcCommentsOptions,
    signal?: AbortSignal,
  ) {
    const options = providerBitbucketDcCommentsOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const check = async () => {
      const current = await this.pullRequest(
        host,
        token,
        { repository: options.repository, number: options.number },
        signal,
      );
      if (current.repositoryId !== options.repositoryId)
        throw new ProviderError(
          'STALE_PROVIDER_MERGE',
          'The pull-request repository changed. Choose the repository again.',
        );
    };
    await check();
    const { projectKey, slug } = dcRepoCoordinates(options.repository);
    const start = (options.page - 1) * 100;
    const result = await this.read(
      host,
      token,
      `projects/${projectKey}/repos/${slug}/pull-requests/${options.number}/activities?start=${start}&limit=100`,
      signal,
      (value) => {
        const data = dcPageSchema(dcActivitySchema).parse(value);
        const comments: ProviderBitbucketDcComment[] = [];
        for (const activity of data.values) {
          if (activity.action === 'COMMENTED' && activity.comment) {
            flattenDcCommentTree(activity.comment, activity.commentAnchor, comments);
          }
        }
        unique(comments.map((comment) => String(comment.id)));
        return providerBitbucketDcCommentsPageSchema.parse({
          comments,
          ...dcPagination(data.isLastPage, options.page),
        });
      },
    );
    await check();
    return result;
  }
  async pullMergeability(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const repo = await this.resolveRepo(host, token, options.repository, signal);
    return this.read(
      host,
      token,
      `projects/${repo.projectKey}/repos/${repo.slug}/pull-requests/${options.number}/merge`,
      signal,
      (value) => {
        const data = dcMergeabilityResponseSchema.parse(value);
        return providerBitbucketDcMergeabilitySchema.parse({
          canMerge: data.canMerge,
          conflicted: data.conflicted,
          outcome: data.outcome ?? null,
          vetoes: (data.vetoes ?? []).map((item) => ({
            summary: item.summaryMessage,
            detail: item.detailedMessage ?? '',
          })),
        });
      },
    );
  }
  async previewCommentAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcCommentIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const intent = providerBitbucketDcCommentIntentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const pullRequest = await this.pullRequest(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    );
    if (pullRequest.repositoryId !== intent.repositoryId)
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull-request repository changed. Refresh pull-request details.',
      );
    const { projectKey, slug } = dcRepoCoordinates(intent.repository);
    let targetComment: ProviderBitbucketDcComment | null = null;
    if (intent.action === 'reply' || intent.action === 'edit' || intent.action === 'delete') {
      const commentId = intent.action === 'reply' ? intent.parentId : intent.commentId;
      targetComment = await this.read(
        host,
        token,
        `projects/${projectKey}/repos/${slug}/pull-requests/${intent.number}/comments/${commentId}`,
        signal,
        (value) => {
          const raw = dcCommentSchema.parse(value);
          if (raw.id !== commentId)
            throw new ProviderError(
              'PROVIDER_RESPONSE',
              'Bitbucket Data Center returned another comment.',
            );
          return parseDcCommentNode(raw, null, raw.anchor);
        },
      );
      if (
        (intent.action === 'edit' || intent.action === 'delete') &&
        targetComment.author?.id !== userId
      )
        throw new ProviderError(
          'PROVIDER_COMMENT_PERMISSION',
          'Only your own comments can be edited or deleted.',
        );
    }
    let inline = null;
    if (intent.action === 'inline') {
      const diff = await this.pullDiff(
        host,
        token,
        {
          repository: intent.repository,
          number: intent.number,
          revision: intent.revision,
          page: intent.page,
          path: intent.inline.path,
        },
        signal,
      );
      if (!diff.text || diff.truncated)
        throw new ProviderError(
          'PROVIDER_COMMENT_TARGET',
          'A complete text diff is required for inline comments. Refresh files before commenting.',
        );
      const snippet = resolveBitbucketInlineSnippet(diff.text, intent.inline);
      if (snippet === null)
        throw new ProviderError(
          'PROVIDER_COMMENT_TARGET',
          'The selected line is not present in the current diff. Select a line again.',
        );
      const latest = await this.pullRequest(
        host,
        token,
        { repository: intent.repository, number: intent.number },
        signal,
      );
      if (
        latest.repositoryId !== pullRequest.repositoryId ||
        latest.source.commit !== pullRequest.source.commit ||
        latest.destination.commit !== pullRequest.destination.commit
      )
        throw new ProviderError(
          'STALE_PROVIDER_MERGE',
          'The pull-request comparison changed while reviewing this line. Review again.',
        );
      inline = { target: intent.inline, text: snippet };
    }
    const revision = createHash('sha256')
      .update(JSON.stringify({ host, userId, intent, pullRequest, targetComment, inline }))
      .digest('hex');
    return providerBitbucketDcCommentPreviewSchema.parse({
      pullRequest,
      targetComment,
      inline,
      revision,
    });
  }
  async writeCommentAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteBitbucketDcComment,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const { intent, revision } = providerWriteBitbucketDcCommentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const current = await this.previewCommentAction(host, token, userId, intent, signal);
    if (current.revision !== revision)
      throw new ProviderError(
        'STALE_PROVIDER_COMMENT',
        'The pull request, comment or draft changed. Review the action again before submitting.',
      );
    const { projectKey, slug } = dcRepoCoordinates(intent.repository);
    const endpoint = `projects/${projectKey}/repos/${slug}/pull-requests/${intent.number}/comments`;
    if (intent.action === 'delete') {
      const version = current.targetComment!.version;
      return this.write(
        host,
        token,
        `${endpoint}/${intent.commentId}?version=${version}`,
        'DELETE',
        undefined,
        signal,
        () =>
          providerBitbucketDcCommentWrittenSchema.parse({
            kind: 'deleted',
            commentId: intent.commentId,
          }),
        [200, 204],
      );
    }
    if (intent.action === 'edit') {
      const version = current.targetComment!.version;
      return this.write(
        host,
        token,
        `${endpoint}/${intent.commentId}`,
        'PUT',
        { version, text: intent.body },
        signal,
        (value) => {
          const parsed = parseDcCommentNode(dcCommentSchema.parse(value), null, null);
          if (parsed.id !== intent.commentId || parsed.body !== intent.body)
            throw new ProviderError(
              'PROVIDER_RESPONSE',
              'Bitbucket Data Center did not acknowledge the edited comment.',
            );
          return providerBitbucketDcCommentWrittenSchema.parse({
            kind: 'updated',
            comment: parsed,
          });
        },
        [200],
      );
    }
    const payload =
      intent.action === 'reply'
        ? { text: intent.body, parent: { id: intent.parentId } }
        : intent.action === 'inline'
          ? {
              text: intent.body,
              anchor: {
                path: intent.inline.path,
                line: intent.inline.newLine ?? intent.inline.oldLine!,
                lineType:
                  intent.inline.oldLine !== null && intent.inline.newLine !== null
                    ? 'CONTEXT'
                    : intent.inline.newLine !== null
                      ? 'ADDED'
                      : 'REMOVED',
                fileType: intent.inline.newLine !== null ? 'TO' : 'FROM',
              },
            }
          : { text: intent.body };
    return this.write(
      host,
      token,
      endpoint,
      'POST',
      payload,
      signal,
      (value) => {
        const raw = dcCommentSchema.parse(value);
        const parsed = parseDcCommentNode(
          raw,
          intent.action === 'reply' ? intent.parentId : null,
          raw.anchor,
        );
        if (parsed.body !== intent.body)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned an unexpected comment response.',
          );
        return providerBitbucketDcCommentWrittenSchema.parse({ kind: 'created', comment: parsed });
      },
      [200, 201],
    );
  }
  async previewReview(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcReviewIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const intent = providerBitbucketDcReviewIntentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const pullRequest = await this.pullRequest(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    );
    if (
      pullRequest.repositoryId !== intent.repositoryId ||
      pullRequest.source.commit !== intent.sourceCommit
    )
      throw new ProviderError(
        'STALE_PROVIDER_APPROVAL',
        'The pull request or source commit changed. Refresh details before reviewing again.',
      );
    if (pullRequest.state !== 'open')
      throw new ProviderError(
        'PROVIDER_APPROVAL_STATE',
        'Only open pull requests can receive review state changes.',
      );
    const currentState = dcReviewStateForUser(pullRequest, userId);
    if (
      (intent.action === 'approve' && currentState === 'approved') ||
      (intent.action === 'unapprove' && currentState !== 'approved') ||
      (intent.action === 'request_changes' && currentState === 'changes_requested') ||
      (intent.action === 'remove_change_request' && currentState !== 'changes_requested')
    )
      throw new ProviderError(
        'PROVIDER_APPROVAL_STATE',
        'Your review state does not allow this transition. Refresh details and try again.',
      );
    const revision = createHash('sha256')
      .update(JSON.stringify({ host, userId, intent, pullRequest, currentState }))
      .digest('hex');
    return providerBitbucketDcReviewPreviewSchema.parse({ pullRequest, currentState, revision });
  }
  async writeReview(
    origin: string,
    token: string,
    userId: string,
    userSlug: string,
    input: ProviderWriteBitbucketDcReview,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const { intent, revision } = providerWriteBitbucketDcReviewSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const current = await this.previewReview(host, token, userId, intent, signal);
    if (current.revision !== revision)
      throw new ProviderError(
        'STALE_PROVIDER_APPROVAL',
        'The pull-request review state changed. Review again before submitting.',
      );
    const { projectKey, slug } = dcRepoCoordinates(intent.repository);
    const targetStatus =
      intent.action === 'approve'
        ? 'APPROVED'
        : intent.action === 'request_changes'
          ? 'NEEDS_WORK'
          : 'UNAPPROVED';
    const participant = await this.write(
      host,
      token,
      `projects/${projectKey}/repos/${slug}/pull-requests/${intent.number}/participants/${encodeURIComponent(userSlug)}`,
      'PUT',
      { status: targetStatus },
      signal,
      (value) => {
        const parsed = dcParticipantSchema.parse(value);
        if (String(parsed.user.id) !== userId)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned another participant.',
          );
        const status = parsed.status ?? (parsed.approved ? 'APPROVED' : 'UNAPPROVED');
        if (status !== targetStatus)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center did not acknowledge the requested review status.',
          );
        return { action: intent.action, approved: parsed.approved, status };
      },
      [200],
    );
    const pullRequest = await this.pullRequest(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    ).catch(() => null);
    return providerBitbucketDcReviewWrittenSchema.parse({ ...participant, pullRequest });
  }
  private async resolveBranch(
    origin: string,
    token: string,
    repo: { projectKey: string; slug: string },
    branch: string,
    signal?: AbortSignal,
  ) {
    return this.read(
      origin,
      token,
      `projects/${repo.projectKey}/repos/${repo.slug}/branches?filterText=${encodeURIComponent(branch)}&limit=100`,
      signal,
      (value) => {
        const data = dcPageSchema(dcBranchSchema).parse(value);
        const match = data.values.find(
          (entry) => entry.displayId === branch || entry.id === `refs/heads/${branch}`,
        );
        if (!match)
          throw new ProviderError(
            'PROVIDER_REQUEST',
            `Branch "${branch}" was not found on Bitbucket Data Center.`,
          );
        return match.latestCommit;
      },
    );
  }
  async previewCreatePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcCreatePullIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const intent = providerBitbucketDcCreatePullIntentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const sourceRepo = await this.resolveRepo(host, token, intent.source, signal);
    const targetRepo = await this.resolveRepo(host, token, intent.repository, signal);
    if (sourceRepo.archived || targetRepo.archived)
      throw new ProviderError(
        'PROVIDER_CREATION_STATE',
        'Choose active source and target repositories.',
      );
    if (sourceRepo.repositoryId === targetRepo.repositoryId && intent.head === intent.base)
      throw new ProviderError(
        'PROVIDER_PULL_EMPTY',
        'Choose different source and target branches.',
      );
    const head = await this.resolveBranch(host, token, sourceRepo, intent.head, signal);
    const base = await this.resolveBranch(host, token, targetRepo, intent.base, signal);
    if (head === base)
      throw new ProviderError(
        'PROVIDER_PULL_EMPTY',
        'The branches point to the same commit. Push changes or choose different branches.',
      );
    const revision = createHash('sha256')
      .update(JSON.stringify({ host, userId, intent, sourceRepo, targetRepo, head, base }))
      .digest('hex');
    return providerBitbucketDcCreatePullPreviewSchema.parse({
      head,
      base,
      sourceRepositoryId: sourceRepo.repositoryId,
      targetRepositoryId: targetRepo.repositoryId,
      revision,
    });
  }
  async createPull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcCreatePull,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const options = providerBitbucketDcCreatePullSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const current = await this.previewCreatePull(host, token, userId, options.intent, signal);
    if (current.revision !== options.revision)
      throw new ProviderError(
        'STALE_PROVIDER_CREATION',
        'The draft, repositories or branch commits changed. Preview the pull request again.',
      );
    const { intent } = options;
    const source = dcRepoCoordinates(intent.source);
    const target = dcRepoCoordinates(intent.repository);
    const targetMeta = {
      repositoryId: current.targetRepositoryId,
      projectKey: target.projectKey,
      slug: target.slug,
    };
    return this.write(
      host,
      token,
      `projects/${target.projectKey}/repos/${target.slug}/pull-requests`,
      'POST',
      {
        title: intent.title,
        description: intent.body,
        draft: intent.draft,
        fromRef: {
          id: `refs/heads/${intent.head}`,
          repository: { slug: source.slug, project: { key: source.projectKey } },
        },
        toRef: {
          id: `refs/heads/${intent.base}`,
          repository: { slug: target.slug, project: { key: target.projectKey } },
        },
      },
      signal,
      (value) => {
        const details = parseDcPullDetails(value, host, targetMeta);
        if (
          details.state !== 'open' ||
          details.title !== intent.title ||
          details.source.branch !== intent.head ||
          details.destination.branch !== intent.base
        )
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center returned a different pull request. Check existing pull requests before retrying.',
          );
        return parseDcPullSummary(value, host, targetMeta);
      },
      [200, 201],
    );
  }
  async previewMerge(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcMergeIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const intent = providerBitbucketDcMergeIntentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const pullRequest = await this.pullRequest(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    );
    if (
      pullRequest.repositoryId !== intent.repositoryId ||
      pullRequest.version !== intent.version ||
      pullRequest.source.commit !== intent.sourceCommit ||
      pullRequest.destination.commit !== intent.destinationCommit
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull request changed. Refresh pull-request details before merging.',
      );
    if (pullRequest.state !== 'open')
      throw new ProviderError('PROVIDER_MERGE_STATE', 'This pull request is no longer open.');
    if (pullRequest.draft)
      throw new ProviderError('PROVIDER_MERGE_STATE', 'Draft pull requests cannot be merged.');
    const mergeability = await this.pullMergeability(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    );
    if (mergeability.conflicted)
      throw new ProviderError(
        'PROVIDER_MERGE_STATE',
        'Bitbucket Data Center reports merge conflicts. Resolve them before merging.',
      );
    if (!mergeability.canMerge || mergeability.vetoes.length > 0)
      throw new ProviderError(
        'PROVIDER_MERGE_STATE',
        mergeability.vetoes[0]?.summary ||
          'Bitbucket Data Center reports this pull request cannot be merged yet.',
      );
    const latest = await this.pullRequest(
      host,
      token,
      { repository: intent.repository, number: intent.number },
      signal,
    );
    if (
      latest.version !== pullRequest.version ||
      latest.state !== pullRequest.state ||
      latest.source.commit !== pullRequest.source.commit ||
      latest.destination.commit !== pullRequest.destination.commit
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull request changed while loading merge status. Review again.',
      );
    const revision = createHash('sha256')
      .update(JSON.stringify({ host, userId, intent, pullRequest: latest, mergeability }))
      .digest('hex');
    return providerBitbucketDcMergePreviewSchema.parse({
      pullRequest: latest,
      mergeability,
      revision,
    });
  }
  async mergePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketDcMergePull,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    const options = providerBitbucketDcMergePullSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const current = await this.previewMerge(host, token, userId, options.intent, signal);
    if (current.revision !== options.revision)
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull request or merge status changed. Review again before merging.',
      );
    const { intent } = options;
    const { projectKey, slug } = dcRepoCoordinates(intent.repository);
    const repoMeta = { repositoryId: current.pullRequest.repositoryId, projectKey, slug };
    return this.write(
      host,
      token,
      `projects/${projectKey}/repos/${slug}/pull-requests/${intent.number}/merge?version=${intent.version}`,
      'POST',
      {
        version: intent.version,
        strategyId: dcMergeStrategyId[intent.strategy],
        deleteSourceBranch: intent.closeSourceBranch,
        ...(intent.message !== undefined ? { message: intent.message } : {}),
      },
      signal,
      (value) => {
        const details = parseDcPullDetails(value, host, repoMeta, intent.number);
        if (details.state !== 'merged')
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket Data Center did not acknowledge this merge. Check the pull request before retrying.',
          );
        const mergeCommit = z
          .object({
            properties: z
              .object({ mergeCommit: z.object({ id: providerBitbucketCommitSchema }).nullish() })
              .nullish(),
          })
          .safeParse(value);
        return providerBitbucketMergedSchema.parse({
          pullRequest: parseDcPullSummary(value, host, repoMeta),
          mergeCommit: mergeCommit.success
            ? (mergeCommit.data.properties?.mergeCommit?.id ?? null)
            : null,
        });
      },
      [200],
    );
  }
  private async read<T>(
    origin: string,
    token: string,
    endpoint: string,
    signal: AbortSignal | undefined,
    parse: (data: unknown, headers: Headers) => T,
    mode: 'json' | 'diff' = 'json',
    limit = 4 * 1024 * 1024,
  ) {
    const host = providerOriginSchema.parse(origin);
    this.policy.assertAllowed(host, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
      combined.throwIfAborted();
      const url = `${host}/rest/api/latest/${endpoint}`;
      const headers = new Headers({
        Authorization: `Bearer ${token}`,
        Accept: mode === 'diff' ? 'text/plain, application/json' : 'application/json',
        'User-Agent': 'OpenKraken/0.1.0',
      });
      const key = this.cache.key(host, token, url, headers);
      const cached = endpoint === 'application-properties' ? undefined : this.cache.get(key);
      if (cached) headers.set('If-None-Match', cached.etag);
      const response = await this.fetcher(url, {
        method: 'GET',
        headers,
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(host, token, url, response.status, response.headers);
      if ([401, 403, 404].includes(response.status)) this.cache.clear();
      const reader = response.body?.getReader();
      let body: Buffer<ArrayBuffer>;
      try {
        if (response.status === 304 && cached) {
          body = cached.body;
          if (!this.cache.storageAllowed(response.headers)) this.cache.discard(key);
        } else {
          if (response.status !== 200) {
            this.policy.assertAllowed(host, token);
            throw new ProviderError(
              [401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_REQUEST',
              [401, 403].includes(response.status)
                ? 'Bitbucket Data Center rejected this token. Check its validity and permissions.'
                : 'The Bitbucket Data Center request failed. Check the connection and try again.',
              undefined,
              response.status,
            );
          }
          const chunks: Uint8Array[] = [];
          let length = 0;
          if (reader)
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              length += chunk.value.length;
              if (length > limit) throw new Error('size');
              chunks.push(chunk.value);
            }
          body = Buffer.concat(chunks);
        }
      } finally {
        await reader?.cancel().catch(() => {});
      }
      combined.throwIfAborted();
      const contentType =
        response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
      const decoded =
        mode === 'diff' && contentType === 'text/plain'
          ? new TextDecoder('utf-8', { fatal: true }).decode(body)
          : JSON.parse(body.toString('utf8'));
      const result = parse(decoded, response.headers);
      if (response.status === 200) this.cache.set(key, response.headers, body);
      return result;
    } catch (error) {
      if (signal?.aborted)
        throw new ProviderError('CANCELLED', 'Bitbucket Data Center request cancelled.');
      if (error instanceof ProviderError) throw error;
      if (error instanceof z.ZodError)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket Data Center returned invalid response metadata.',
        );
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Bitbucket Data Center request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
  private async write<T>(
    origin: string,
    token: string,
    endpoint: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body: unknown,
    signal: AbortSignal | undefined,
    parse: (data: unknown) => T,
    expectedStatuses?: number[],
  ) {
    const host = providerOriginSchema.parse(origin);
    this.policy.assertAllowed(host, token);
    this.cache.clear();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let dispatched = false;
    try {
      combined.throwIfAborted();
      const url = `${host}/rest/api/latest/${endpoint}`;
      const headers = new Headers({
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'OpenKraken/0.1.0',
      });
      let encoded: string | undefined;
      if (body !== undefined) {
        headers.set('Content-Type', 'application/json');
        encoded = JSON.stringify(body);
      }
      dispatched = true;
      const response = await this.fetcher(url, {
        method,
        ...(encoded !== undefined ? { body: encoded } : {}),
        headers,
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(host, token, url, response.status, response.headers);
      const reader = response.body?.getReader();
      let payload: Buffer<ArrayBuffer>;
      try {
        if (!response.ok) {
          throw new ProviderError(
            [400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)
              ? 'PROVIDER_WRITE_REJECTED'
              : 'PROVIDER_WRITE_UNCERTAIN',
            [400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)
              ? 'Bitbucket Data Center rejected this action. Check permissions and current state before trying again.'
              : 'This Bitbucket Data Center action may have completed. Check existing results before trying again.',
            undefined,
            response.status,
          );
        }
        if (expectedStatuses && !expectedStatuses.includes(response.status))
          throw new ProviderError(
            'PROVIDER_WRITE_UNCERTAIN',
            'Bitbucket Data Center did not acknowledge completion of this action.',
            undefined,
            response.status,
          );
        if (response.status === 204) {
          await reader?.cancel().catch(() => {});
          return parse(null);
        }
        const chunks: Uint8Array[] = [];
        let length = 0;
        if (reader)
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            length += chunk.value.length;
            if (length > 4 * 1024 * 1024) throw new Error('size');
            chunks.push(chunk.value);
          }
        payload = Buffer.concat(chunks);
      } finally {
        await reader?.cancel().catch(() => {});
      }
      combined.throwIfAborted();
      return parse(payload.length ? JSON.parse(payload.toString('utf8')) : null);
    } catch (error) {
      if (dispatched) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED') throw error;
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'This Bitbucket Data Center action may have completed. Check existing results before trying again.',
        );
      }
      if (signal?.aborted)
        throw new ProviderError('CANCELLED', 'Bitbucket Data Center request cancelled.');
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Bitbucket Data Center request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
