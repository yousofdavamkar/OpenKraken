import { z } from 'zod';
import {
  encodeAzurePathSegment,
  providerAzureCloneUrlSchema,
  providerAzureNameSchema,
  providerAzureOriginSchema,
  providerAzureUuidSchema,
} from './azure.js';

export const providerRetryAtSchema = z.number().int().nonnegative().max(8640000000000000);
export const providerPollingPolicySchema = z
  .object({
    minimumIntervalMs: providerRetryAtSchema,
    blockedUntil: providerRetryAtSchema.nullable(),
  })
  .strict();
export type ProviderPollingPolicy = z.infer<typeof providerPollingPolicySchema>;

export const providerOriginSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return (
      value === value.trim() &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/'
    );
  }, 'Use an HTTPS provider origin without credentials, a path or query parameters')
  .transform((value) => new URL(value).origin);
export const providerBitbucketIdSchema = z
  .string()
  .regex(/^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/);
const providerNumericIdSchema = z.string().regex(/^[1-9][0-9]{0,19}$/);
export const providerAccountSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/),
    provider: z.enum(['github', 'gitlab', 'bitbucket', 'bitbucket-dc', 'azure']),
    origin: z.union([providerOriginSchema, providerAzureOriginSchema]),
    providerUserId: z.union([
      providerNumericIdSchema,
      providerBitbucketIdSchema,
      providerAzureUuidSchema,
    ]),
    login: z.string().min(1).max(255),
    authentication: z.enum(['device', 'pkce']).optional(),
    expiresAt: z.number().int().positive().optional(),
    credentialStatus: z.enum(['missing', 'corrupt']).optional(),
  })
  .strict()
  .refine(
    (account) =>
      (account.authentication !== 'device' ||
        (account.provider === 'github' && account.origin === 'https://github.com')) &&
      (account.authentication !== 'pkce' ||
        account.provider === 'gitlab' ||
        account.provider === 'bitbucket') &&
      (account.provider === 'azure'
        ? account.authentication === undefined &&
          providerAzureOriginSchema.safeParse(account.origin).success &&
          providerAzureUuidSchema.safeParse(account.providerUserId).success
        : providerOriginSchema.safeParse(account.origin).success &&
          (account.provider === 'bitbucket'
            ? account.origin === 'https://bitbucket.org' &&
              providerBitbucketIdSchema.safeParse(account.providerUserId).success
            : providerNumericIdSchema.safeParse(account.providerUserId).success)),
  );
export const providerAccountsSchema = z
  .object({
    keychainAvailable: z.boolean(),
    accounts: z.array(providerAccountSchema).max(50),
    warning: z
      .enum([
        'corrupt-metadata',
        'unreadable-metadata',
        'missing-credentials',
        'corrupt-credentials',
        'orphaned-credentials',
      ])
      .optional(),
    orphanedSecrets: z.number().int().positive().max(1000).optional(),
  })
  .strict();
export const providerConnectSchema = z
  .object({
    provider: z.enum(['github', 'gitlab', 'bitbucket', 'bitbucket-dc', 'azure']),
    origin: z.union([providerOriginSchema, providerAzureOriginSchema]),
    token: z
      .string()
      .min(1)
      .max(16384)
      .regex(/^[\x21-\x7e]+$/),
  })
  .strict()
  .refine((input) =>
    input.provider === 'azure'
      ? providerAzureOriginSchema.safeParse(input.origin).success
      : providerOriginSchema.safeParse(input.origin).success &&
        (input.provider !== 'bitbucket' || input.origin === 'https://bitbucket.org'),
  );
export type ProviderAccount = z.infer<typeof providerAccountSchema>;
export type ProviderAccounts = z.infer<typeof providerAccountsSchema>;
export type ProviderConnect = z.infer<typeof providerConnectSchema>;

export const deviceStartSchema = z
  .object({
    clientId: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[A-Za-z0-9_.-]+$/),
    privateRepositories: z.boolean(),
  })
  .strict();
export const deviceChallengeSchema = z
  .object({
    id: z.string().uuid(),
    userCode: z
      .string()
      .min(1)
      .max(32)
      .regex(/^[A-Z0-9-]+$/),
    verificationUri: z.literal('https://github.com/login/device'),
    expiresAt: z.number().int().nonnegative(),
    nextPollAt: z.number().int().nonnegative(),
  })
  .strict();
export type DeviceStart = z.infer<typeof deviceStartSchema>;
export type DeviceChallenge = z.infer<typeof deviceChallengeSchema>;

export const gitlabStartSchema = z
  .object({
    origin: providerOriginSchema,
    clientId: deviceStartSchema.shape.clientId,
    callbackPort: z.number().int().min(1024).max(65535),
  })
  .strict();
export const gitlabRedirectSchema = z
  .string()
  .max(128)
  .refine((value) => {
    const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]*)\/callback$/.exec(value);
    return !!match && gitlabStartSchema.shape.callbackPort.safeParse(Number(match[1])).success;
  });
export const gitlabChallengeSchema = z
  .object({
    id: z.string().uuid(),
    origin: providerOriginSchema,
    redirectUri: gitlabRedirectSchema,
    expiresAt: z.number().int().positive(),
  })
  .strict();
export type GitLabStart = z.infer<typeof gitlabStartSchema>;
export type GitLabChallenge = z.infer<typeof gitlabChallengeSchema>;

export const bitbucketStartSchema = z
  .object({
    clientId: deviceStartSchema.shape.clientId,
    callbackPort: gitlabStartSchema.shape.callbackPort,
  })
  .strict();
export const bitbucketChallengeSchema = z
  .object({
    id: z.string().uuid(),
    origin: z.literal('https://bitbucket.org'),
    redirectUri: gitlabRedirectSchema,
    expiresAt: z.number().int().positive(),
  })
  .strict();
export type BitbucketStart = z.infer<typeof bitbucketStartSchema>;
export type BitbucketChallenge = z.infer<typeof bitbucketChallengeSchema>;

// Repository paths contain literal ASCII segments, never encoded URLs or dot segments.
export const providerRepositoryPathComponentSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_.-]+$/)
  .refine((value) => value !== '.' && value !== '..');
// GitHub/GHES retain their existing single-component, 100-character selector bound.
export const providerRepositoryNameSchema = providerRepositoryPathComponentSchema.max(100);
export const providerNamespaceSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) =>
    value.split('/').every((part) => providerRepositoryPathComponentSchema.safeParse(part).success),
  );
export const providerCreateRepositorySchema = z
  .strictObject({
    owner: providerNamespaceSchema,
    name: providerRepositoryNameSchema,
    description: z.string().max(350),
    visibility: z.enum(['private', 'public']),
    readme: z.boolean(),
    namespaceKind: z.enum(['personal', 'organization', 'group']).optional(),
    namespaceId: providerNumericIdSchema.optional(),
  })
  .refine(
    (value) =>
      value.namespaceKind === 'group'
        ? value.namespaceId !== undefined
        : value.namespaceId === undefined &&
          providerRepositoryPathComponentSchema.safeParse(value.owner).success,
    'Choose a valid repository owner and namespace',
  );
export const personalRepositoryTargetSchema = z
  .strictObject({
    owner: providerNamespaceSchema,
    name: providerRepositoryNameSchema,
    namespaceKind: z.enum(['personal', 'organization', 'group']).optional(),
  })
  .refine(
    (value) =>
      value.namespaceKind === 'group' ||
      providerRepositoryPathComponentSchema.safeParse(value.owner).success,
    'Choose a valid repository owner',
  );
export type PersonalRepositoryTarget = z.infer<typeof personalRepositoryTargetSchema>;
export type ProviderCreateRepository = z.infer<typeof providerCreateRepositorySchema>;
export const providerRepositoryPageNumberSchema = z.number().int().min(1).max(100);
export const providerNamespaceEntrySchema = z
  .object({
    id: providerNumericIdSchema,
    path: providerNamespaceSchema,
    name: z.string().min(1).max(255),
    kind: z.enum(['organization', 'group']),
  })
  .strict();
export const providerNamespacePageSchema = z
  .object({
    namespaces: z.array(providerNamespaceEntrySchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderNamespaceEntry = z.infer<typeof providerNamespaceEntrySchema>;
export type ProviderNamespacePage = z.infer<typeof providerNamespacePageSchema>;
export const providerBitbucketWorkspaceSchema = z
  .object({
    id: providerBitbucketIdSchema,
    slug: providerRepositoryPathComponentSchema,
  })
  .strict();
export const providerBitbucketWorkspacePageSchema = z
  .object({
    workspaces: z.array(providerBitbucketWorkspaceSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerBitbucketRepositoriesOptionsSchema = z
  .object({
    workspace: providerBitbucketWorkspaceSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export type ProviderBitbucketWorkspace = z.infer<typeof providerBitbucketWorkspaceSchema>;
export type ProviderBitbucketRepositoriesOptions = z.infer<
  typeof providerBitbucketRepositoriesOptionsSchema
>;
export const providerRepositorySchema = z
  .object({
    id: z.union([providerNumericIdSchema, providerBitbucketIdSchema, providerAzureUuidSchema]),
    owner: z.union([providerNamespaceSchema, providerAzureNameSchema]),
    name: z.union([providerRepositoryPathComponentSchema, providerAzureNameSchema]),
    description: z.string().max(4096),
    private: z.boolean(),
    visibility: z.enum(['public', 'internal', 'private']).optional(),
    archived: z.boolean(),
    cloneUrl: z.string().max(4096),
  })
  .strict()
  .refine((repo) => {
    try {
      const url = new URL(repo.cloneUrl);
      if (providerAzureUuidSchema.safeParse(repo.id).success) {
        if (
          !providerAzureNameSchema.safeParse(repo.owner).success ||
          !providerAzureNameSchema.safeParse(repo.name).success
        )
          return false;
        const suffix = `/${encodeAzurePathSegment(repo.owner)}/_git/${encodeAzurePathSegment(repo.name)}`;
        return (
          repo.cloneUrl.endsWith(suffix) &&
          providerAzureOriginSchema.safeParse(repo.cloneUrl.slice(0, -suffix.length)).success &&
          (repo.visibility === undefined || repo.private === (repo.visibility !== 'public'))
        );
      }
      return (
        providerOriginSchema.safeParse(url.origin).success &&
        providerNamespaceSchema.safeParse(repo.owner).success &&
        providerRepositoryPathComponentSchema.safeParse(repo.name).success &&
        (!providerBitbucketIdSchema.safeParse(repo.id).success ||
          (url.origin === 'https://bitbucket.org' && !repo.owner.includes('/'))) &&
        (repo.visibility === undefined || repo.private === (repo.visibility !== 'public')) &&
        (repo.cloneUrl === `${url.origin}/${repo.owner}/${repo.name}.git` ||
          (!providerBitbucketIdSchema.safeParse(repo.id).success &&
            !repo.owner.includes('/') &&
            repo.cloneUrl === `${url.origin}/scm/${repo.owner}/${repo.name}.git`))
      );
    } catch {
      return false;
    }
  });
export const providerRepositoryPageSchema = z
  .object({
    repositories: z.array(providerRepositorySchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderRepository = z.infer<typeof providerRepositorySchema>;
export type ProviderRepositoryPage = z.infer<typeof providerRepositoryPageSchema>;

export const providerCloneUrlSchema = z
  .string()
  .max(4096)
  .refine((value) => {
    if (providerAzureCloneUrlSchema.safeParse(value).success) return true;
    try {
      const url = new URL(value);
      const parts = url.pathname.split('/');
      return (
        providerOriginSchema.safeParse(url.origin).success &&
        value === `${url.origin}${url.pathname}` &&
        parts.length >= 3 &&
        providerNamespaceSchema.safeParse(parts.slice(1, -1).join('/')).success &&
        parts.at(-1)!.endsWith('.git') &&
        providerRepositoryPathComponentSchema.safeParse(parts.at(-1)!.slice(0, -4)).success
      );
    } catch {
      return false;
    }
  });
/** Main-to-utility only. Never accepted in renderer requests or returned in results. */
export const providerGitCredentialSchema = z
  .object({
    url: providerCloneUrlSchema,
    username: providerRepositoryPathComponentSchema,
    password: providerConnectSchema.shape.token,
  })
  .strict();
export type ProviderGitCredential = z.infer<typeof providerGitCredentialSchema>;
export type ProviderGitTarget = Pick<ProviderGitCredential, 'url' | 'username'>;

export const providerRemoteTargetSchema = z
  .object({ url: providerCloneUrlSchema, token: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
export type ProviderRemoteTarget = z.infer<typeof providerRemoteTargetSchema>;
export type ProviderRemoteAuthorization = ProviderRemoteTarget & { username: string };

export const providerRepositoryTargetSchema = z
  .object({ owner: providerNamespaceSchema, name: providerRepositoryPathComponentSchema })
  .strict();
export const providerForkRepositorySchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    targetNamespace: providerNamespaceSchema.optional(),
    targetNamespaceId: providerNumericIdSchema.optional(),
    name: providerRepositoryNameSchema.optional(),
  })
  .strict()
  .refine(
    (value) => value.targetNamespaceId === undefined || value.targetNamespace !== undefined,
    'Target namespace path is required when specifying a namespace ID',
  );
export type ProviderForkRepository = z.infer<typeof providerForkRepositorySchema>;
export const providerPullNumberSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const providerPullListOptionsSchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    state: z.enum(['open', 'closed', 'merged', 'locked', 'declined', 'superseded', 'all']),
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerPullOptionsSchema = z
  .object({ repository: providerRepositoryTargetSchema, number: providerPullNumberSchema })
  .strict();
const providerDateSchema = z.string().datetime({ offset: true });
export const providerPullSummarySchema = z
  .object({
    number: providerPullNumberSchema,
    title: z.string().min(1).max(4096),
    author: z.string().min(1).max(255).nullable(),
    state: z.enum(['open', 'closed', 'merged', 'locked', 'declined', 'superseded']),
    draft: z.boolean(),
    createdAt: providerDateSchema,
    updatedAt: providerDateSchema,
    mergedAt: providerDateSchema.nullable(),
    url: z
      .string()
      .url()
      .max(4096)
      .refine((value) => {
        try {
          const url = new URL(value);
          const parts = url.pathname.split('/');
          const github =
            parts.length === 5 &&
            providerRepositoryNameSchema.safeParse(parts[1]).success &&
            providerRepositoryNameSchema.safeParse(parts[2]).success &&
            parts[3] === 'pull' &&
            /^[1-9][0-9]*$/.test(parts[4]!);
          const bitbucket =
            url.origin === 'https://bitbucket.org' &&
            parts.length === 5 &&
            providerRepositoryPathComponentSchema.safeParse(parts[1]).success &&
            providerRepositoryPathComponentSchema.safeParse(parts[2]).success &&
            parts[3] === 'pull-requests' &&
            /^[1-9][0-9]*$/.test(parts[4]!);
          const gitlab =
            parts.length >= 6 &&
            parts.at(-3) === '-' &&
            parts.at(-2) === 'merge_requests' &&
            providerNamespaceSchema.safeParse(parts.slice(1, -4).join('/')).success &&
            providerRepositoryPathComponentSchema.safeParse(parts.at(-4)).success &&
            /^[1-9][0-9]*$/.test(parts.at(-1)!);
          const bitbucketDc =
            parts.length === 7 &&
            parts[1] === 'projects' &&
            providerRepositoryPathComponentSchema.safeParse(parts[2]).success &&
            parts[3] === 'repos' &&
            providerRepositoryPathComponentSchema.safeParse(parts[4]).success &&
            parts[5] === 'pull-requests' &&
            /^[1-9][0-9]*$/.test(parts[6]!);
          return (
            value === `${url.origin}${url.pathname}` &&
            providerOriginSchema.safeParse(url.origin).success &&
            (github || gitlab || bitbucket || bitbucketDc)
          );
        } catch {
          return false;
        }
      }),
  })
  .strict();
export const providerPullPageSchema = z
  .object({
    pullRequests: z.array(providerPullSummarySchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
const providerPullBranchSchema = z
  .object({
    label: z.string().min(1).max(2048),
    ref: z.string().min(1).max(1024),
    sha: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  })
  .strict();
const providerCountSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const providerPullDetailsSchema = providerPullSummarySchema
  .extend({
    body: z.string().max(262144),
    head: providerPullBranchSchema,
    base: providerPullBranchSchema,
    merged: z.boolean(),
    mergeable: z.boolean().nullable(),
    mergeableState: z.string().max(64),
    comments: providerCountSchema,
    reviewComments: providerCountSchema,
    commits: providerCountSchema,
    changedFiles: providerCountSchema,
    additions: providerCountSchema,
    deletions: providerCountSchema,
  })
  .strict();
export type ProviderPullListOptions = z.infer<typeof providerPullListOptionsSchema>;
export type ProviderPullOptions = z.infer<typeof providerPullOptionsSchema>;
export type ProviderPullSummary = z.infer<typeof providerPullSummarySchema>;
export type ProviderPullPage = z.infer<typeof providerPullPageSchema>;
export type ProviderPullDetails = z.infer<typeof providerPullDetailsSchema>;

const providerCommitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
// Bitbucket may return abbreviated commit identifiers; these are display metadata, not write guards.
export const providerBitbucketCommitSchema = z.string().regex(/^[0-9a-f]{7,64}$/);
const providerBitbucketPersonSchema = z
  .object({ id: providerBitbucketIdSchema, name: z.string().min(1).max(255) })
  .strict();
const providerBitbucketEndpointSchema = z
  .object({
    repository: providerRepositoryTargetSchema
      .extend({ id: providerBitbucketIdSchema })
      .strict()
      .refine((repo) => !repo.owner.includes('/'))
      .nullable(),
    branch: z.string().min(1).max(1024).nullable(),
    commit: providerBitbucketCommitSchema.nullable(),
  })
  .strict();
export const providerBitbucketPullDetailsSchema = providerPullSummarySchema
  .extend({
    provider: z.literal('bitbucket'),
    state: z.enum(['open', 'merged', 'declined', 'superseded']),
    repositoryId: providerBitbucketIdSchema,
    body: z.string().max(262144),
    source: providerBitbucketEndpointSchema,
    destination: providerBitbucketEndpointSchema,
    mergeCommit: providerBitbucketCommitSchema.nullable(),
    comments: providerCountSchema.nullable(),
    openTasks: providerCountSchema.nullable(),
    queued: z.boolean().nullable(),
    closeSourceBranch: z.boolean().nullable(),
    closedBy: providerBitbucketPersonSchema.nullable(),
    reason: z.string().max(262144),
    reviewers: z.array(providerBitbucketPersonSchema.nullable()).max(1000).nullable(),
    participants: z
      .array(
        z
          .object({
            user: providerBitbucketPersonSchema.nullable(),
            role: z.enum(['PARTICIPANT', 'REVIEWER']),
            approved: z.boolean(),
            state: z.enum(['approved', 'changes_requested']).nullable(),
            participatedAt: providerDateSchema.nullable(),
          })
          .strict(),
      )
      .max(1000)
      .nullable(),
  })
  .strict();
export type ProviderBitbucketPullDetails = z.infer<typeof providerBitbucketPullDetailsSchema>;
export const providerBitbucketCommentsOptionsSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerBitbucketIdSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerBitbucketStatusesOptionsSchema = providerBitbucketCommentsOptionsSchema.extend(
  {
    source: providerBitbucketEndpointSchema,
  },
);
export const providerBitbucketMergeabilityOptionsSchema = providerBitbucketStatusesOptionsSchema
  .omit({ page: true })
  .extend({
    destination: providerBitbucketEndpointSchema,
  });
export const providerBitbucketMergeCheckSchema = z
  .object({
    type: z.enum([
      'pullrequest_state_check',
      'current_user_permission_check',
      'git_mergeability_check',
      'standard_merge_check',
      'custom_pre_merge_check',
      'custom_on_merge_check',
      'merge_queue_check',
    ]),
    status: z.enum(['PASSED', 'FAILED', 'PENDING', 'SKIPPED', 'UNKNOWN']),
    required: z.boolean(),
    blocking: z.boolean(),
    name: z.string().max(1024).nullable(),
    detail: z.string().max(16384).nullable(),
  })
  .strict();
export const providerBitbucketMergeChecksSchema = z
  .array(providerBitbucketMergeCheckSchema)
  .max(1000);
export type ProviderBitbucketMergeabilityOptions = z.infer<
  typeof providerBitbucketMergeabilityOptionsSchema
>;
export const providerBitbucketStatusSchema = z
  .object({
    key: z.string().min(1).max(512),
    state: z.enum(['INPROGRESS', 'SUCCESSFUL', 'FAILED', 'STOPPED']),
    name: z.string().max(1024),
    description: z.string().max(16384),
    refname: z.string().max(1024).nullable(),
    updatedAt: providerDateSchema.nullable(),
  })
  .strict();
export const providerBitbucketStatusesPageSchema = z
  .object({
    statuses: z.array(providerBitbucketStatusSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderBitbucketStatusesOptions = z.infer<
  typeof providerBitbucketStatusesOptionsSchema
>;
export type ProviderBitbucketStatusesPage = z.infer<typeof providerBitbucketStatusesPageSchema>;
const providerBitbucketLineSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER)
  .nullable();
export const providerBitbucketCommentPositionSchema = z
  .object({
    path: z.string().min(1).max(4096),
    oldLine: providerBitbucketLineSchema,
    newLine: providerBitbucketLineSchema,
    oldStart: providerBitbucketLineSchema,
    newStart: providerBitbucketLineSchema,
    outdated: z.boolean().nullable(),
  })
  .strict()
  .refine(
    (position) =>
      (position.oldStart === null ||
        (position.oldLine !== null && position.oldStart <= position.oldLine)) &&
      (position.newStart === null ||
        (position.newLine !== null && position.newStart <= position.newLine)),
  );
export const providerBitbucketCommentSchema = z
  .object({
    id: providerPullNumberSchema,
    author: providerBitbucketPersonSchema.nullable(),
    body: z.string().max(262144).nullable(),
    deleted: z.boolean(),
    pending: z.boolean().nullable(),
    createdAt: providerDateSchema.nullable(),
    updatedAt: providerDateSchema.nullable(),
    parentId: providerPullNumberSchema.nullable(),
    inline: providerBitbucketCommentPositionSchema.nullable(),
    resolution: z.discriminatedUnion('status', [
      z.object({ status: z.literal('unknown') }).strict(),
      z.object({ status: z.literal('unresolved') }).strict(),
      z
        .object({
          status: z.literal('resolved'),
          author: providerBitbucketPersonSchema.nullable(),
          createdAt: providerDateSchema.nullable(),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(
    (comment) =>
      comment.parentId !== comment.id &&
      (comment.deleted ? comment.body === null : comment.body !== null),
  );
export const providerBitbucketCommentsPageSchema = z
  .object({
    comments: z.array(providerBitbucketCommentSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderBitbucketCommentsOptions = z.infer<
  typeof providerBitbucketCommentsOptionsSchema
>;
export type ProviderBitbucketComment = z.infer<typeof providerBitbucketCommentSchema>;
export type ProviderBitbucketCommentsPage = z.infer<typeof providerBitbucketCommentsPageSchema>;
export const providerBitbucketRevisionSchema = z
  .object({
    repositoryId: providerBitbucketIdSchema,
    sourceRepositoryId: providerBitbucketIdSchema,
    sourceCommit: providerCommitSchema,
    destinationCommit: providerCommitSchema,
  })
  .strict();
export const providerBitbucketFilesOptionsSchema = providerPullOptionsSchema
  .extend({
    revision: providerBitbucketRevisionSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerBitbucketFileSchema = z
  .object({
    path: z.string().min(1).max(4096),
    previousPath: z.string().min(1).max(4096).nullable(),
    status: z.enum(['added', 'removed', 'modified', 'renamed', 'copied', 'merge conflict']),
    additions: providerCountSchema,
    deletions: providerCountSchema,
  })
  .strict();
export const providerBitbucketFilesPageSchema = z
  .object({
    files: z.array(providerBitbucketFileSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerBitbucketDiffOptionsSchema = providerBitbucketFilesOptionsSchema
  .extend({
    path: z.string().min(1).max(4096),
  })
  .strict();
export const providerBitbucketDiffSchema = z
  .object({
    text: z.string().max(262144),
    truncated: z.boolean(),
  })
  .strict();
export type ProviderBitbucketDiffOptions = z.infer<typeof providerBitbucketDiffOptionsSchema>;
export type ProviderBitbucketDiff = z.infer<typeof providerBitbucketDiffSchema>;
export type ProviderBitbucketRevision = z.infer<typeof providerBitbucketRevisionSchema>;
export type ProviderBitbucketFilesOptions = z.infer<typeof providerBitbucketFilesOptionsSchema>;
export type ProviderBitbucketFilesPage = z.infer<typeof providerBitbucketFilesPageSchema>;
export type ProviderBitbucketFile = z.infer<typeof providerBitbucketFileSchema>;
const providerProjectIdSchema = z.string().regex(/^[1-9][0-9]{0,19}$/);
export const providerMergeRequestRevisionSchema = z
  .object({
    base: providerCommitSchema,
    head: providerCommitSchema,
    start: providerCommitSchema,
  })
  .strict();
export const providerMergeRequestDetailsSchema = providerPullSummarySchema
  .extend({
    provider: z.literal('gitlab'),
    id: providerProjectIdSchema,
    body: z.string().max(262144),
    source: z
      .object({
        projectId: providerProjectIdSchema.nullable(),
        branch: z.string().min(1).max(1024),
        sha: providerCommitSchema.nullable(),
      })
      .strict(),
    target: z
      .object({
        projectId: providerProjectIdSchema,
        branch: z.string().min(1).max(1024),
      })
      .strict(),
    diffRefs: providerMergeRequestRevisionSchema.nullable(),
    changesCount: z
      .object({ count: providerCountSchema, limited: z.boolean() })
      .strict()
      .nullable(),
    notesCount: providerCountSchema,
    mergeStatus: z.string().min(1).max(128),
    conflicts: z.boolean(),
  })
  .strict();
export type ProviderMergeRequestDetails = z.infer<typeof providerMergeRequestDetailsSchema>;
const providerCiIdSchema = providerProjectIdSchema.refine((value) =>
  Number.isSafeInteger(Number(value)),
);
export const providerMergePipelinesOptionsSchema = providerPullOptionsSchema
  .extend({ head: providerCommitSchema, page: z.number().int().min(1).max(10) })
  .strict();
export const providerMergePipelineSchema = z
  .object({
    id: providerCiIdSchema,
    projectId: providerCiIdSchema.nullable(),
    sha: providerCommitSchema,
    ref: z.string().min(1).max(1024),
    status: z.string().min(1).max(128),
    name: z.string().max(1024).nullable(),
    source: z.string().min(1).max(128).nullable(),
    createdAt: providerDateSchema.nullable(),
    updatedAt: providerDateSchema.nullable(),
  })
  .strict();
export const providerMergePipelinesPageSchema = z
  .object({
    pipelines: z.array(providerMergePipelineSchema).max(100),
    nextPage: z.number().int().min(2).max(10).nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerMergePipelineJobsOptionsSchema = providerMergePipelinesOptionsSchema
  .extend({
    pipelineId: providerCiIdSchema,
    pipelineSha: providerCommitSchema,
    pipelinePage: z.number().int().min(1).max(10),
  })
  .strict();
export const providerMergePipelineDetailsSchema = providerMergePipelineSchema
  .extend({
    projectId: providerCiIdSchema,
    url: z.string().url().max(4096),
    duration: z.number().finite().nonnegative().nullable(),
    queuedDuration: z.number().finite().nonnegative().nullable(),
  })
  .strict();
export const providerMergePipelineJobSchema = z
  .object({
    id: providerCiIdSchema,
    name: z.string().min(1).max(1024),
    stage: z.string().min(1).max(1024),
    status: z.string().min(1).max(128),
    allowFailure: z.boolean(),
    createdAt: providerDateSchema,
    startedAt: providerDateSchema.nullable(),
    finishedAt: providerDateSchema.nullable(),
    duration: z.number().finite().nonnegative().nullable(),
    queuedDuration: z.number().finite().nonnegative().nullable(),
    failureReason: z.string().max(1024).nullable(),
    url: z.string().url().max(4096),
  })
  .strict();
export const providerMergePipelineJobsPageSchema = z
  .object({
    pipeline: providerMergePipelineDetailsSchema,
    jobs: z.array(providerMergePipelineJobSchema).max(100),
    nextPage: z.number().int().min(2).max(10).nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderMergePipelinesOptions = z.infer<typeof providerMergePipelinesOptionsSchema>;
export type ProviderMergePipeline = z.infer<typeof providerMergePipelineSchema>;
export type ProviderMergePipelineJobsOptions = z.infer<
  typeof providerMergePipelineJobsOptionsSchema
>;
export type ProviderMergePipelineDetails = z.infer<typeof providerMergePipelineDetailsSchema>;
export type ProviderMergePipelineJob = z.infer<typeof providerMergePipelineJobSchema>;
export const providerMergeRequestFilesOptionsSchema = providerPullOptionsSchema
  .extend({
    revision: providerMergeRequestRevisionSchema,
    page: z.number().int().min(1).max(30),
  })
  .strict();
export const providerMergeRequestFileSchema = z
  .object({
    path: z.string().min(1).max(4096),
    previousPath: z.string().min(1).max(4096).nullable(),
    status: z.enum(['added', 'removed', 'modified', 'renamed']),
    oldMode: z.string().regex(/^(?:0|[0-7]{6})$/),
    newMode: z.string().regex(/^(?:0|[0-7]{6})$/),
    generated: z.boolean().nullable(),
    collapsed: z.boolean().nullable(),
    tooLarge: z.boolean().nullable(),
    patch: z.string().max(262144).nullable(),
    patchTruncated: z.boolean(),
  })
  .strict();
export const providerMergeRequestFilesPageSchema = z
  .object({
    files: z.array(providerMergeRequestFileSchema).max(100),
    nextPage: z.number().int().min(1).max(30).nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerMergeRequestVersionSchema = z
  .object({
    id: providerPullNumberSchema,
    head: providerCommitSchema,
    base: providerCommitSchema,
    start: providerCommitSchema,
    createdAt: providerDateSchema,
    state: z.string().min(1).max(64),
    realSize: z.string().max(32).nullable(),
  })
  .strict();
export const providerMergeRequestVersionsSchema = z
  .object({
    versions: z.array(providerMergeRequestVersionSchema).max(100),
  })
  .strict();
export const providerMergeRequestVersionFilesOptionsSchema = providerPullOptionsSchema
  .extend({
    versionId: providerPullNumberSchema,
  })
  .strict();
export const providerMergeRequestVersionFilesSchema = z
  .object({
    version: providerMergeRequestVersionSchema,
    files: z.array(providerMergeRequestFileSchema).max(1000),
  })
  .strict();
export type ProviderMergeRequestFilesOptions = z.infer<
  typeof providerMergeRequestFilesOptionsSchema
>;
export type ProviderMergeRequestFile = z.infer<typeof providerMergeRequestFileSchema>;
export type ProviderMergeRequestVersion = z.infer<typeof providerMergeRequestVersionSchema>;
export type ProviderMergeRequestVersions = z.infer<typeof providerMergeRequestVersionsSchema>;
export type ProviderMergeRequestVersionFilesOptions = z.infer<
  typeof providerMergeRequestVersionFilesOptionsSchema
>;
export type ProviderMergeRequestVersionFiles = z.infer<
  typeof providerMergeRequestVersionFilesSchema
>;
export const providerMergeRequestDiscussionsOptionsSchema = providerPullOptionsSchema
  .extend({
    page: z.number().int().min(1).max(10),
  })
  .strict();
const discussionLineSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable();
const discussionRangeEndSchema = z
  .object({
    side: z.enum(['old', 'new']),
    oldLine: discussionLineSchema,
    newLine: discussionLineSchema,
    lineCode: z.string().min(1).max(256).nullable(),
  })
  .strict()
  .refine((end) => (end.side === 'old' ? end.oldLine : end.newLine) !== null);
const discussionPositionBaseSchema = z.object({
  revision: providerMergeRequestRevisionSchema,
  oldPath: z.string().min(1).max(4096),
  newPath: z.string().min(1).max(4096),
});
export const providerMergeRequestPositionSchema = z.discriminatedUnion('kind', [
  discussionPositionBaseSchema
    .extend({
      kind: z.literal('text'),
      oldLine: discussionLineSchema,
      newLine: discussionLineSchema,
      range: z
        .object({ start: discussionRangeEndSchema, end: discussionRangeEndSchema })
        .strict()
        .refine(
          ({ start, end }) =>
            start.side !== end.side ||
            (start.side === 'old'
              ? end.oldLine! >= start.oldLine!
              : end.newLine! >= start.newLine!),
        )
        .nullable(),
    })
    .strict(),
  discussionPositionBaseSchema.extend({ kind: z.literal('file') }).strict(),
  discussionPositionBaseSchema
    .extend({
      kind: z.literal('image'),
      width: providerCountSchema.nullable(),
      height: providerCountSchema.nullable(),
      x: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
      y: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
    })
    .strict(),
]);
export const providerMergeRequestNoteSchema = z
  .object({
    id: providerPullNumberSchema,
    type: z.enum(['DiffNote', 'DiscussionNote']).nullable(),
    body: z.string().max(262144),
    author: z.string().min(1).max(255).nullable(),
    createdAt: providerDateSchema,
    updatedAt: providerDateSchema,
    system: z.boolean(),
    resolvable: z.boolean(),
    resolved: z.boolean().nullable(),
    resolvedBy: z.string().min(1).max(255).nullable(),
    resolvedAt: providerDateSchema.nullable(),
    position: providerMergeRequestPositionSchema.nullable(),
  })
  .strict();
export const providerMergeRequestDiscussionSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{40}$/),
    individual: z.boolean(),
    notes: z.array(providerMergeRequestNoteSchema).min(1).max(1000),
  })
  .strict()
  .refine(
    (discussion) =>
      (!discussion.individual || discussion.notes.length === 1) &&
      new Set(discussion.notes.map((note) => note.id)).size === discussion.notes.length,
  );
export const providerMergeRequestDiscussionsPageSchema = z
  .object({
    discussions: z.array(providerMergeRequestDiscussionSchema).max(100),
    nextPage: z.number().int().min(1).max(10).nullable(),
    limited: z.boolean(),
  })
  .strict()
  .refine((page) => {
    const notes = page.discussions.flatMap((discussion) => discussion.notes);
    return (
      notes.length <= 1000 &&
      new Set(page.discussions.map((discussion) => discussion.id)).size ===
        page.discussions.length &&
      new Set(notes.map((note) => note.id)).size === notes.length
    );
  });
export type ProviderMergeRequestDiscussionsOptions = z.infer<
  typeof providerMergeRequestDiscussionsOptionsSchema
>;
export type ProviderMergeRequestDiscussion = z.infer<typeof providerMergeRequestDiscussionSchema>;
export type ProviderMergeRequestPosition = z.infer<typeof providerMergeRequestPositionSchema>;
const mergeApprovalRuleSchema = z
  .object({
    id: z.string().regex(/^[1-9][0-9]*$/),
    name: z.string().min(1).max(1024),
    type: z.string().min(1).max(64),
  })
  .strict();
export const providerMergeApprovalStateSchema = z
  .object({
    approved: z.boolean(),
    canApprove: z.boolean(),
    hasApproved: z.boolean(),
    approvedBy: z
      .array(
        z
          .object({
            id: z.string().regex(/^[1-9][0-9]*$/),
            login: z.string().min(1).max(255),
            approvedAt: providerDateSchema.nullable(),
          })
          .strict(),
      )
      .max(1000),
    required: providerCountSchema.nullable(),
    remaining: providerCountSchema.nullable(),
    passwordRequired: z.boolean().nullable(),
    rulesLeft: z.array(mergeApprovalRuleSchema).max(1000).nullable(),
    invalidRules: z.array(mergeApprovalRuleSchema).max(1000).nullable(),
  })
  .strict();
export const providerMergeApprovalsSchema = z
  .object({
    mergeRequest: providerMergeRequestDetailsSchema,
    state: providerMergeApprovalStateSchema,
  })
  .strict();
export const providerMergeApprovalOptionsSchema = providerPullOptionsSchema
  .extend({ action: z.enum(['approve', 'unapprove']), head: providerCommitSchema })
  .strict();
export const providerMergeApprovalPreviewSchema = providerMergeApprovalsSchema
  .extend({ revision: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
export const providerWriteMergeApprovalSchema = providerMergeApprovalOptionsSchema
  .extend({
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    password: z.string().min(1).max(4096).optional(),
  })
  .strict()
  .refine((options) => options.action === 'approve' || options.password === undefined);
export type ProviderMergeApprovalOptions = z.infer<typeof providerMergeApprovalOptionsSchema>;
export type ProviderMergeApprovalPreview = z.infer<typeof providerMergeApprovalPreviewSchema>;
export type ProviderWriteMergeApproval = z.infer<typeof providerWriteMergeApprovalSchema>;
export type ProviderMergeApprovalState = z.infer<typeof providerMergeApprovalStateSchema>;
export type ProviderMergeApprovals = z.infer<typeof providerMergeApprovalsSchema>;
const mergeDiscussionBodySchema = z
  .string()
  .min(1)
  .max(65536)
  .refine((body) => body.trim().length > 0);
const mergeDiscussionIdSchema = z.string().regex(/^[0-9a-f]{40}$/);
const mergeInlineRangeEndSchema = z
  .object({
    side: z.enum(['old', 'new']),
    oldLine: discussionLineSchema,
    newLine: discussionLineSchema,
  })
  .strict()
  .refine((end) => (end.side === 'old' ? end.oldLine !== null : end.newLine !== null));
export const providerMergeInlinePositionSchema = discussionPositionBaseSchema
  .extend({
    kind: z.enum(['text', 'file']).optional(),
    oldLine: discussionLineSchema,
    newLine: discussionLineSchema,
    range: z
      .object({ start: mergeInlineRangeEndSchema, end: mergeInlineRangeEndSchema })
      .strict()
      .refine(
        ({ start, end }) =>
          start.side !== end.side ||
          (start.side === 'old' ? end.oldLine! >= start.oldLine! : end.newLine! >= start.newLine!),
      )
      .nullable()
      .optional(),
  })
  .strict()
  .refine((position) =>
    position.kind === 'file'
      ? position.oldLine === null && position.newLine === null && !position.range
      : position.oldLine !== null || position.newLine !== null,
  );
export type ProviderMergeInlinePosition = z.infer<typeof providerMergeInlinePositionSchema>;
export const providerMergeDiscussionActionSchema = z.discriminatedUnion('action', [
  providerPullOptionsSchema
    .extend({
      action: z.literal('inline'),
      body: mergeDiscussionBodySchema,
      position: providerMergeInlinePositionSchema,
      page: z.number().int().min(1).max(30),
    })
    .strict(),
  providerPullOptionsSchema
    .extend({ action: z.literal('comment'), body: mergeDiscussionBodySchema })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('reply'),
      discussionId: mergeDiscussionIdSchema,
      body: mergeDiscussionBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('resolve'),
      discussionId: mergeDiscussionIdSchema,
      resolved: z.boolean(),
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('editNote'),
      discussionId: mergeDiscussionIdSchema,
      noteId: providerPullNumberSchema,
      body: mergeDiscussionBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('deleteNote'),
      discussionId: mergeDiscussionIdSchema,
      noteId: providerPullNumberSchema,
    })
    .strict(),
]);
export const providerWriteMergeDiscussionSchema = z
  .object({
    intent: providerMergeDiscussionActionSchema,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerMergeDiscussionPreviewSchema = z
  .object({
    mergeRequest: providerMergeRequestDetailsSchema,
    discussion: providerMergeRequestDiscussionSchema.nullable(),
    inline: z
      .object({ position: providerMergeInlinePositionSchema, text: z.string().max(262144) })
      .strict()
      .nullable(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerMergeDiscussionWrittenSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('commented'), discussion: providerMergeRequestDiscussionSchema })
    .strict(),
  z.object({ kind: z.literal('replied'), note: providerMergeRequestNoteSchema }).strict(),
  z
    .object({ kind: z.literal('resolved'), discussion: providerMergeRequestDiscussionSchema })
    .strict(),
  z.object({ kind: z.literal('edited'), note: providerMergeRequestNoteSchema }).strict(),
  z
    .object({
      kind: z.literal('deleted'),
      discussionId: mergeDiscussionIdSchema,
      noteId: providerPullNumberSchema,
    })
    .strict(),
]);
export type ProviderMergeDiscussionAction = z.infer<typeof providerMergeDiscussionActionSchema>;
export type ProviderWriteMergeDiscussion = z.infer<typeof providerWriteMergeDiscussionSchema>;
export type ProviderMergeDiscussionPreview = z.infer<typeof providerMergeDiscussionPreviewSchema>;
export type ProviderMergeDiscussionWritten = z.infer<typeof providerMergeDiscussionWrittenSchema>;
export const providerPullRevisionSchema = z
  .object({ head: providerCommitSchema, base: providerCommitSchema })
  .strict();
export const providerPullFilesOptionsSchema = providerPullOptionsSchema
  .extend({ revision: providerPullRevisionSchema, page: z.number().int().min(1).max(30) })
  .strict();
export const providerPullFileSchema = z
  .object({
    path: z.string().min(1).max(4096),
    previousPath: z.string().min(1).max(4096).nullable(),
    status: z.enum(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']),
    additions: providerCountSchema,
    deletions: providerCountSchema,
    changes: providerCountSchema,
    sha: providerCommitSchema,
    patch: z.string().max(262144).nullable(),
    patchTruncated: z.boolean(),
  })
  .strict();
export const providerPullFilesPageSchema = z
  .object({
    files: z.array(providerPullFileSchema).max(100),
    nextPage: z.number().int().min(1).max(30).nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerPullReviewsOptionsSchema = providerPullOptionsSchema
  .extend({ page: providerRepositoryPageNumberSchema })
  .strict();
export const providerPullReviewSchema = z
  .object({
    id: z.string().regex(/^[1-9][0-9]{0,19}$/),
    author: z.string().min(1).max(255).nullable(),
    state: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED', 'PENDING']),
    body: z.string().max(262144),
    submittedAt: providerDateSchema.nullable(),
    commitId: providerCommitSchema.nullable(),
  })
  .strict();
export const providerPullReviewsPageSchema = z
  .object({
    reviews: z.array(providerPullReviewSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerSubmitReviewSchema = providerPullOptionsSchema
  .extend({
    revision: providerPullRevisionSchema,
    event: z.enum(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']),
    body: z.string().max(65536),
  })
  .strict()
  .refine((value) => value.event === 'APPROVE' || !!value.body.trim(), 'Enter review text');
export type ProviderPullFilesOptions = z.infer<typeof providerPullFilesOptionsSchema>;
export type ProviderPullFilesPage = z.infer<typeof providerPullFilesPageSchema>;
export type ProviderPullFile = z.infer<typeof providerPullFileSchema>;
export type ProviderPullReviewsOptions = z.infer<typeof providerPullReviewsOptionsSchema>;
export type ProviderPullReviewsPage = z.infer<typeof providerPullReviewsPageSchema>;
export type ProviderPullReview = z.infer<typeof providerPullReviewSchema>;
export type ProviderSubmitReview = z.infer<typeof providerSubmitReviewSchema>;

const providerPositiveIntegerSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const providerCommentSideSchema = z.enum(['LEFT', 'RIGHT']);
export const providerPullCommentSchema = z
  .object({
    id: providerPositiveIntegerSchema,
    replyTo: providerPositiveIntegerSchema.nullable(),
    author: z.string().min(1).max(255).nullable(),
    body: z.string().max(262144),
    path: z.string().min(1).max(4096),
    hunk: z.string().max(262144),
    hunkTruncated: z.boolean(),
    commitId: providerCommitSchema,
    originalCommitId: providerCommitSchema,
    line: providerPositiveIntegerSchema.nullable(),
    originalLine: providerPositiveIntegerSchema.nullable(),
    startLine: providerPositiveIntegerSchema.nullable(),
    originalStartLine: providerPositiveIntegerSchema.nullable(),
    side: providerCommentSideSchema.nullable(),
    startSide: providerCommentSideSchema.nullable(),
    createdAt: providerDateSchema,
    updatedAt: providerDateSchema,
  })
  .strict();
export const providerPullCommentsPageSchema = z
  .object({
    comments: z.array(providerPullCommentSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderPullComment = z.infer<typeof providerPullCommentSchema>;
export type ProviderPullCommentsPage = z.infer<typeof providerPullCommentsPageSchema>;
export const providerCommentTargetSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('line'),
      path: z.string().min(1).max(4096),
      line: providerPositiveIntegerSchema,
      side: providerCommentSideSchema,
      startLine: providerPositiveIntegerSchema.optional(),
      startSide: providerCommentSideSchema.optional(),
    })
    .strict()
    .refine(
      (target) =>
        (target.startLine === undefined && target.startSide === undefined) ||
        (target.startLine !== undefined &&
          target.startSide !== undefined &&
          (target.startSide !== target.side || target.startLine < target.line)),
      'Multi-line comments require a valid start line and side',
    ),
  z
    .object({
      kind: z.literal('file'),
      path: z.string().min(1).max(4096),
    })
    .strict(),
  z.object({ kind: z.literal('reply'), commentId: providerPositiveIntegerSchema }).strict(),
]);
export const providerCreateCommentSchema = providerPullOptionsSchema
  .extend({
    revision: providerPullRevisionSchema,
    body: z
      .string()
      .max(65536)
      .refine((body) => !!body.trim(), 'Enter comment text'),
    target: providerCommentTargetSchema,
  })
  .strict();
export type ProviderCommentTarget = z.infer<typeof providerCommentTargetSchema>;
export type ProviderCreateComment = z.infer<typeof providerCreateCommentSchema>;

export const providerEditPullCommentSchema = providerPullOptionsSchema
  .extend({
    commentId: providerPositiveIntegerSchema,
    expectedUpdatedAt: providerDateSchema,
    body: z
      .string()
      .max(65536)
      .refine((body) => !!body.trim(), 'Enter comment text'),
  })
  .strict();
export const providerDeletePullCommentSchema = providerPullOptionsSchema
  .extend({
    commentId: providerPositiveIntegerSchema,
    expectedUpdatedAt: providerDateSchema,
  })
  .strict();
export type ProviderEditPullComment = z.infer<typeof providerEditPullCommentSchema>;
export type ProviderDeletePullComment = z.infer<typeof providerDeletePullCommentSchema>;

export const providerPullThreadIdSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_+/=-]+$/);
export const providerPullThreadSchema = z
  .object({
    id: providerPullThreadIdSchema,
    rootCommentId: providerPositiveIntegerSchema,
    resolved: z.boolean(),
    outdated: z.boolean(),
    resolvedBy: z.string().min(1).max(255).nullable(),
  })
  .strict();
export const providerPullThreadsPageSchema = z
  .object({
    threads: z.array(providerPullThreadSchema).max(100),
    nextCursor: z
      .string()
      .min(1)
      .max(2048)
      .regex(/^[\x21-\x7e]+$/)
      .nullable(),
  })
  .strict();
export const providerPullThreadsOptionsSchema = providerPullOptionsSchema
  .extend({
    after: z
      .string()
      .min(1)
      .max(2048)
      .regex(/^[\x21-\x7e]+$/)
      .nullable(),
  })
  .strict();
export const providerResolvePullThreadSchema = providerPullOptionsSchema
  .extend({
    threadId: providerPullThreadIdSchema,
    resolved: z.boolean(),
  })
  .strict();
export type ProviderPullThread = z.infer<typeof providerPullThreadSchema>;
export type ProviderPullThreadsPage = z.infer<typeof providerPullThreadsPageSchema>;
export type ProviderPullThreadsOptions = z.infer<typeof providerPullThreadsOptionsSchema>;
export type ProviderResolvePullThread = z.infer<typeof providerResolvePullThreadSchema>;

export const providerBranchNameSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (name) =>
      name !== '@' &&
      name !== 'HEAD' &&
      !name.startsWith('-') &&
      !name.endsWith('.') &&
      ![...name].some(
        (char) =>
          char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127 || '~^:?*[\\'.includes(char),
      ) &&
      !name.includes('..') &&
      !name.includes('@{') &&
      name.split('/').every((part) => !!part && !part.startsWith('.') && !part.endsWith('.lock')),
    'Enter a branch name',
  );
export const providerPullSourceSchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    source: providerRepositoryTargetSchema,
    head: providerBranchNameSchema,
    base: providerBranchNameSchema,
  })
  .strict();
export const providerCreatePullSchema = providerPullSourceSchema
  .extend({
    revision: providerPullRevisionSchema,
    title: z
      .string()
      .min(1)
      .max(256)
      .refine((value) => !!value.trim() && !/[\r\n]/.test(value), 'Enter a single-line title'),
    body: z.string().max(65536),
    draft: z.boolean(),
    maintainerCanModify: z.boolean(),
  })
  .strict();
export type ProviderPullSource = z.infer<typeof providerPullSourceSchema>;
export type ProviderCreatePull = z.infer<typeof providerCreatePullSchema>;
export type ProviderPullRevision = z.infer<typeof providerPullRevisionSchema>;
export const providerMergeCreationIntentSchema = providerCreatePullSchema.omit({ revision: true });
export const providerMergeCreationPreviewSchema = providerPullRevisionSchema
  .extend({
    sourceProjectId: z.string().regex(/^[1-9][0-9]*$/),
    targetProjectId: z.string().regex(/^[1-9][0-9]*$/),
    title: z.string().min(1).max(255),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerCreateMergeRequestSchema = z
  .object({
    intent: providerMergeCreationIntentSchema,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type ProviderMergeCreationIntent = z.infer<typeof providerMergeCreationIntentSchema>;
export type ProviderMergeCreationPreview = z.infer<typeof providerMergeCreationPreviewSchema>;
export type ProviderCreateMergeRequest = z.infer<typeof providerCreateMergeRequestSchema>;
export const providerMergeRequestMergeIntentSchema = providerPullOptionsSchema
  .extend({
    head: providerCommitSchema,
    squash: z.boolean(),
    removeSourceBranch: z.boolean(),
    strategy: z.enum(['direct', 'auto_merge', 'merge_train']).optional(),
    mergeMessage: z
      .string()
      .min(1)
      .max(65536)
      .refine((text) => !!text.trim())
      .optional(),
    squashMessage: z
      .string()
      .min(1)
      .max(65536)
      .refine((text) => !!text.trim())
      .optional(),
  })
  .strict()
  .refine(
    (value) => value.squash || value.squashMessage === undefined,
    'Squash message requires squash',
  );
export const providerMergeRequestMergeStateSchema = z
  .object({
    mergeRequest: providerMergeRequestDetailsSchema,
    head: providerCommitSchema.nullable(),
    base: providerCommitSchema,
    sourceProtected: z.boolean().nullable(),
    sourceDefault: z.boolean().nullable(),
    canMerge: z.boolean().nullable(),
    squash: z.boolean(),
    removeSourceBranch: z.boolean().nullable(),
    forceRemoveSourceBranch: z.boolean().nullable(),
    mergeAfter: providerDateSchema.nullable(),
    autoMerge: z.boolean().nullable(),
    discussionsResolved: z.boolean().nullable(),
    pipeline: z
      .object({
        id: z.string().regex(/^[1-9][0-9]*$/),
        sha: providerCommitSchema,
        status: z.string().min(1).max(128),
      })
      .strict()
      .nullable(),
    policy: z
      .object({
        method: z.enum(['merge', 'rebase_merge', 'ff']),
        squash: z.enum(['never', 'always', 'default_on', 'default_off']),
        archived: z.boolean(),
        pipelineRequired: z.boolean().nullable(),
        discussionsRequired: z.boolean().nullable(),
        mergeTrainsEnabled: z.boolean().nullable().optional(),
      })
      .strict(),
  })
  .strict();
export const providerMergeRequestMergePreviewSchema = z
  .object({
    snapshot: providerMergeRequestMergeStateSchema,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerMergeMergeRequestSchema = z
  .object({
    intent: providerMergeRequestMergeIntentSchema,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerMergeRequestMergedSchema = z
  .object({
    mergeRequest: providerPullSummarySchema,
    mergeCommit: providerCommitSchema.nullable(),
    squashCommit: providerCommitSchema.nullable(),
    autoMergeScheduled: z.boolean().optional(),
    mergeTrainAdded: z.boolean().optional(),
  })
  .strict();
export type ProviderMergeRequestMergeIntent = z.infer<typeof providerMergeRequestMergeIntentSchema>;
export type ProviderMergeRequestMergeState = z.infer<typeof providerMergeRequestMergeStateSchema>;
export type ProviderMergeRequestMergePreview = z.infer<
  typeof providerMergeRequestMergePreviewSchema
>;
export type ProviderMergeMergeRequest = z.infer<typeof providerMergeMergeRequestSchema>;
export type ProviderMergeRequestMerged = z.infer<typeof providerMergeRequestMergedSchema>;
export const providerPullTemplatesOptionsSchema = z
  .object({ repository: providerRepositoryTargetSchema })
  .strict();
const providerTemplatePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .regex(
    /^(?:(?:\.github|docs)\/)?(?:pull_request_template(?:\.(?:md|txt))?|pull_request_template\/[^/\\]+)$/i,
  )
  .refine(
    (path) =>
      ![...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
      path.split('/').every((part) => part !== '.' && part !== '..'),
  );
export const providerPullTemplatesSchema = z
  .object({
    defaultBranch: providerBranchNameSchema,
    revision: providerCommitSchema,
    templates: z
      .array(
        z
          .object({
            path: providerTemplatePathSchema,
            sha: providerCommitSchema,
            size: providerCountSchema,
          })
          .strict(),
      )
      .max(50),
    limited: z.boolean(),
  })
  .strict();
export const providerPullTemplateOptionsSchema = providerPullTemplatesOptionsSchema
  .extend({ revision: providerCommitSchema, path: providerTemplatePathSchema })
  .strict();
export const providerPullTemplateSchema = z.object({ body: z.string().max(65536) }).strict();
export type ProviderPullTemplatesOptions = z.infer<typeof providerPullTemplatesOptionsSchema>;
export type ProviderPullTemplateOptions = z.infer<typeof providerPullTemplateOptionsSchema>;
export type ProviderPullTemplates = z.infer<typeof providerPullTemplatesSchema>;
export type ProviderPullTemplate = z.infer<typeof providerPullTemplateSchema>;

const mergeTemplateKeySchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (key) =>
      key !== '.' &&
      key !== '..' &&
      !key.includes('/') &&
      !key.includes('\\') &&
      ![...key].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
    'Invalid template key',
  );
export const providerMergeTemplatesSchema = z
  .object({
    defaultBranch: providerBranchNameSchema.nullable(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    templates: z
      .array(z.object({ key: mergeTemplateKeySchema, name: z.string().min(1).max(1024) }).strict())
      .max(50),
    limited: z.boolean(),
  })
  .strict();
export const providerMergeTemplateOptionsSchema = providerPullTemplatesOptionsSchema
  .extend({ revision: z.string().regex(/^[0-9a-f]{64}$/), key: mergeTemplateKeySchema })
  .strict();
export type ProviderMergeTemplates = z.infer<typeof providerMergeTemplatesSchema>;
export type ProviderMergeTemplateOptions = z.infer<typeof providerMergeTemplateOptionsSchema>;

export const providerMergeMethodSchema = z.enum(['merge', 'squash', 'rebase']);
export const providerMergePreviewSchema = z
  .object({
    pullRequest: providerPullDetailsSchema,
    methods: z.array(providerMergeMethodSchema).max(3),
    archived: z.boolean(),
    canPush: z.boolean().nullable(),
  })
  .strict();
export const providerMergeRevisionSchema = providerPullRevisionSchema
  .extend({ headRef: providerBranchNameSchema, baseRef: providerBranchNameSchema })
  .strict();
export const providerMergePullSchema = providerPullOptionsSchema
  .extend({
    revision: providerMergeRevisionSchema,
    method: providerMergeMethodSchema,
    commitTitle: z
      .string()
      .min(1)
      .max(256)
      .refine((value) => !!value.trim() && !/[\r\n]/.test(value), 'Enter a single-line title')
      .optional(),
    commitMessage: z.string().max(65536).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.method !== 'rebase' ||
      (value.commitTitle === undefined && value.commitMessage === undefined),
    'Rebase preserves commit messages',
  );
export const providerMergeResultSchema = z.object({ sha: providerCommitSchema }).strict();
export type ProviderMergeMethod = z.infer<typeof providerMergeMethodSchema>;
export type ProviderMergePreview = z.infer<typeof providerMergePreviewSchema>;
export type ProviderMergePull = z.infer<typeof providerMergePullSchema>;
export type ProviderMergeResult = z.infer<typeof providerMergeResultSchema>;

export const providerPullMergeQueueOptionsSchema = providerPullOptionsSchema
  .extend({
    head: providerCommitSchema,
    baseRef: providerBranchNameSchema,
  })
  .strict();
export const providerMergeQueueEntrySchema = z
  .object({
    id: providerPullThreadIdSchema,
    position: providerCountSchema.nullable(),
    state: z.string().min(1).max(64),
    estimatedTimeToMerge: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
    enqueuedAt: providerDateSchema.nullable(),
  })
  .strict();
export const providerPullMergeQueueStateSchema = z
  .object({
    pullRequestId: providerPullThreadIdSchema,
    head: providerCommitSchema,
    baseRef: providerBranchNameSchema,
    state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
    draft: z.boolean(),
    mergeStateStatus: z.string().min(1).max(64),
    queueAvailable: z.boolean(),
    queueEntriesCount: providerCountSchema.nullable(),
    autoMerge: z
      .object({
        enabledAt: providerDateSchema.nullable(),
        mergeMethod: z.string().min(1).max(32).nullable(),
      })
      .strict()
      .nullable(),
    entry: providerMergeQueueEntrySchema.nullable(),
    eligible: z.boolean(),
  })
  .strict();
export const providerEnqueuePullRequestSchema = providerPullMergeQueueOptionsSchema
  .extend({
    jump: z.boolean().optional(),
  })
  .strict();
export type ProviderPullMergeQueueOptions = z.infer<typeof providerPullMergeQueueOptionsSchema>;
export type ProviderMergeQueueEntry = z.infer<typeof providerMergeQueueEntrySchema>;
export type ProviderPullMergeQueueState = z.infer<typeof providerPullMergeQueueStateSchema>;
export type ProviderEnqueuePullRequest = z.infer<typeof providerEnqueuePullRequestSchema>;

const providerCheckCursorSchema = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[\x21-\x7e]+$/);
export const providerPullChecksOptionsSchema = providerPullOptionsSchema
  .extend({
    head: providerCommitSchema,
    after: providerCheckCursorSchema.nullable(),
  })
  .strict();
export const providerCheckStateSchema = z.enum([
  'ERROR',
  'EXPECTED',
  'FAILURE',
  'PENDING',
  'SUCCESS',
]);
export const providerCheckRunStatusSchema = z.enum([
  'COMPLETED',
  'IN_PROGRESS',
  'PENDING',
  'QUEUED',
  'REQUESTED',
  'WAITING',
]);
export const providerCheckConclusionSchema = z.enum([
  'ACTION_REQUIRED',
  'CANCELLED',
  'FAILURE',
  'NEUTRAL',
  'SKIPPED',
  'STALE',
  'STARTUP_FAILURE',
  'SUCCESS',
  'TIMED_OUT',
]);
const providerCheckCommon = z.object({
  id: z.string().min(1).max(512),
  name: z.string().min(1).max(1024),
  description: z.string().max(4096),
});
export const providerCheckSchema = z.discriminatedUnion('kind', [
  providerCheckCommon
    .extend({
      kind: z.literal('check'),
      status: providerCheckRunStatusSchema,
      conclusion: providerCheckConclusionSchema.nullable(),
    })
    .strict(),
  providerCheckCommon
    .extend({ kind: z.literal('status'), status: providerCheckStateSchema, conclusion: z.null() })
    .strict(),
]);
export const providerPullChecksPageSchema = z
  .object({
    head: providerCommitSchema,
    state: providerCheckStateSchema.nullable(),
    total: providerCountSchema,
    checks: z.array(providerCheckSchema).max(100),
    nextCursor: providerCheckCursorSchema.nullable(),
  })
  .strict();
export type ProviderPullChecksOptions = z.infer<typeof providerPullChecksOptionsSchema>;
export type ProviderPullChecksPage = z.infer<typeof providerPullChecksPageSchema>;
export type ProviderCheck = z.infer<typeof providerCheckSchema>;

export const providerIssueListOptionsSchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    state: z.enum(['open', 'closed', 'all']),
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerIssueOptionsSchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const providerGitHubIssueSummarySchema = z
  .object({
    number: providerIssueOptionsSchema.shape.number,
    title: z.string().min(1).max(4096),
    author: z.string().min(1).max(255).nullable(),
    state: z.enum(['open', 'closed']),
    stateReason: z.string().min(1).max(64).nullable(),
    createdAt: providerDateSchema,
    updatedAt: providerDateSchema,
    closedAt: providerDateSchema.nullable(),
    labels: z.array(z.string().min(1).max(255)).max(100),
    assignees: z.array(z.string().min(1).max(255)).max(100),
    milestone: z.string().min(1).max(255).nullable(),
    locked: z.boolean(),
    comments: providerCountSchema,
    url: z
      .string()
      .url()
      .max(4096)
      .refine((value) => {
        try {
          const url = new URL(value),
            parts = url.pathname.split('/');
          return (
            value === `${url.origin}${url.pathname}` &&
            providerOriginSchema.safeParse(url.origin).success &&
            parts.length === 5 &&
            providerRepositoryNameSchema.safeParse(parts[1]).success &&
            providerRepositoryNameSchema.safeParse(parts[2]).success &&
            parts[3] === 'issues' &&
            /^[1-9][0-9]*$/.test(parts[4]!)
          );
        } catch {
          return false;
        }
      }),
  })
  .strict();
export const providerGitLabIssueSummarySchema = providerGitHubIssueSummarySchema
  .extend({
    provider: z.literal('gitlab'),
    id: providerCiIdSchema,
    projectId: providerCiIdSchema,
    confidential: z.boolean(),
    locked: z.boolean().nullable(),
    issueType: z.string().min(1).max(64),
    dueDate: z.string().date().nullable(),
    weight: providerCountSchema.nullable(),
    url: z
      .string()
      .url()
      .max(4096)
      .refine((value) => {
        try {
          const url = new URL(value),
            parts = url.pathname.split('/');
          return (
            value === `${url.origin}${url.pathname}` &&
            providerOriginSchema.safeParse(url.origin).success &&
            parts.length >= 6 &&
            parts.at(-3) === '-' &&
            parts.at(-2) === 'issues' &&
            providerNamespaceSchema.safeParse(parts.slice(1, -4).join('/')).success &&
            providerRepositoryPathComponentSchema.safeParse(parts.at(-4)).success &&
            /^[1-9][0-9]*$/.test(parts.at(-1)!)
          );
        } catch {
          return false;
        }
      }),
  })
  .strict();
export const providerBitbucketIssueStateSchema = z.enum([
  'new',
  'open',
  'resolved',
  'on hold',
  'invalid',
  'duplicate',
  'wontfix',
  'closed',
]);
export const providerBitbucketIssueKindSchema = z.enum(['bug', 'enhancement', 'proposal', 'task']);
export const providerBitbucketIssuePrioritySchema = z.enum([
  'trivial',
  'minor',
  'major',
  'critical',
  'blocker',
]);
export type ProviderBitbucketIssueState = z.infer<typeof providerBitbucketIssueStateSchema>;
export type ProviderBitbucketIssueKind = z.infer<typeof providerBitbucketIssueKindSchema>;
export type ProviderBitbucketIssuePriority = z.infer<typeof providerBitbucketIssuePrioritySchema>;
export const providerBitbucketIssueSummarySchema = providerGitHubIssueSummarySchema
  .extend({
    provider: z.literal('bitbucket'),
    repositoryId: providerBitbucketIdSchema,
    nativeState: providerBitbucketIssueStateSchema,
    kind: providerBitbucketIssueKindSchema.nullable(),
    priority: providerBitbucketIssuePrioritySchema.nullable(),
    component: z.string().min(1).max(255).nullable(),
    version: z.string().min(1).max(255).nullable(),
    votes: providerCountSchema.nullable(),
    url: z
      .string()
      .url()
      .max(4096)
      .refine((value) => {
        try {
          const url = new URL(value),
            parts = url.pathname.split('/');
          return (
            value === `${url.origin}${url.pathname}` &&
            url.origin === 'https://bitbucket.org' &&
            parts.length === 5 &&
            providerRepositoryPathComponentSchema.safeParse(parts[1]).success &&
            providerRepositoryPathComponentSchema.safeParse(parts[2]).success &&
            parts[3] === 'issues' &&
            /^[1-9][0-9]*$/.test(parts[4]!)
          );
        } catch {
          return false;
        }
      }),
  })
  .strict();
export const providerIssueSummarySchema = z.union([
  providerGitHubIssueSummarySchema,
  providerGitLabIssueSummarySchema,
  providerBitbucketIssueSummarySchema,
]);
export const providerIssuePageSchema = z
  .object({
    issues: z.array(providerIssueSummarySchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderIssueListOptions = z.infer<typeof providerIssueListOptionsSchema>;
export type ProviderIssueOptions = z.infer<typeof providerIssueOptionsSchema>;
export type ProviderIssueSummary = z.infer<typeof providerIssueSummarySchema>;
export type ProviderIssuePage = z.infer<typeof providerIssuePageSchema>;
export const providerGitLabIssueDetailsSchema = providerGitLabIssueSummarySchema
  .extend({ body: z.string().max(262144) })
  .strict();
export const providerBitbucketIssueDetailsSchema = providerBitbucketIssueSummarySchema
  .extend({ body: z.string().max(262144) })
  .strict();
export const providerIssueDetailsSchema = z.union([
  providerGitHubIssueSummarySchema.extend({ body: z.string().max(262144) }).strict(),
  providerGitLabIssueDetailsSchema,
  providerBitbucketIssueDetailsSchema,
]);
export const providerIssueCommentsOptionsSchema = providerIssueOptionsSchema
  .extend({ page: providerRepositoryPageNumberSchema })
  .strict();
const providerGitHubIssueCommentSchema = z
  .object({
    id: z.string().regex(/^[1-9][0-9]{0,19}$/),
    author: z.string().min(1).max(255).nullable(),
    body: z.string().max(262144),
    createdAt: providerDateSchema,
    updatedAt: providerDateSchema,
  })
  .strict();
export const providerGitLabIssueCommentSchema = providerGitHubIssueCommentSchema
  .extend({
    provider: z.literal('gitlab'),
    system: z.boolean(),
    internal: z.boolean().nullable(),
    confidential: z.boolean().nullable(),
    noteType: z.string().min(1).max(64).nullable(),
  })
  .strict();
export const providerBitbucketIssueCommentSchema = providerGitHubIssueCommentSchema
  .extend({
    provider: z.literal('bitbucket'),
  })
  .strict();
export const providerIssueCommentSchema = z.union([
  providerGitHubIssueCommentSchema,
  providerGitLabIssueCommentSchema,
  providerBitbucketIssueCommentSchema,
]);
export const providerIssueCommentsPageSchema = z
  .object({
    comments: z.array(providerIssueCommentSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderIssueDetails = z.infer<typeof providerIssueDetailsSchema>;
export type ProviderIssueCommentsOptions = z.infer<typeof providerIssueCommentsOptionsSchema>;
export type ProviderIssueComment = z.infer<typeof providerIssueCommentSchema>;
export type ProviderIssueCommentsPage = z.infer<typeof providerIssueCommentsPageSchema>;

export const providerCreateIssueSchema = z
  .object({
    action: z.literal('create'),
    repository: providerRepositoryTargetSchema,
    title: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((value) => !/[\r\n]/.test(value), 'Enter a single-line title'),
    body: z.string().max(65536),
  })
  .strict();
export const providerIssueActionPreviewSchema = z
  .object({ issue: providerIssueDetailsSchema, revision: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
const providerIssueActionTargetSchema = providerIssueOptionsSchema
  .extend({ revision: providerIssueActionPreviewSchema.shape.revision })
  .strict();
export const providerWriteIssueSchema = z.discriminatedUnion('action', [
  providerCreateIssueSchema,
  providerIssueActionTargetSchema
    .extend({
      action: z.literal('comment'),
      body: z
        .string()
        .min(1)
        .max(65536)
        .refine((value) => !!value.trim(), 'Enter a comment'),
    })
    .strict(),
  providerIssueActionTargetSchema
    .extend({
      action: z.literal('state'),
      state: z.enum(['open', 'closed']),
      reason: z.enum(['completed', 'not_planned', 'reopened']),
    })
    .strict()
    .refine((value) =>
      value.state === 'open' ? value.reason === 'reopened' : value.reason !== 'reopened',
    ),
]);
export type ProviderIssueActionPreview = z.infer<typeof providerIssueActionPreviewSchema>;
export const providerIssueWriteResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), issue: providerIssueDetailsSchema }).strict(),
  z.object({ kind: z.literal('updated'), issue: providerIssueDetailsSchema }).strict(),
  z.object({ kind: z.literal('commented'), comment: providerIssueCommentSchema }).strict(),
]);
export type ProviderWriteIssue = z.infer<typeof providerWriteIssueSchema>;
export type ProviderIssueWriteResult = z.infer<typeof providerIssueWriteResultSchema>;

export const providerEditIssueCommentSchema = providerIssueOptionsSchema
  .extend({
    commentId: providerNumericIdSchema,
    expectedUpdatedAt: providerDateSchema,
    body: z
      .string()
      .min(1)
      .max(65536)
      .refine((value) => !!value.trim(), 'Enter a comment'),
  })
  .strict();
export const providerDeleteIssueCommentSchema = providerIssueOptionsSchema
  .extend({
    commentId: providerNumericIdSchema,
    expectedUpdatedAt: providerDateSchema,
  })
  .strict();
export type ProviderEditIssueComment = z.infer<typeof providerEditIssueCommentSchema>;
export type ProviderDeleteIssueComment = z.infer<typeof providerDeleteIssueCommentSchema>;

export const providerGitLabIssueIntentSchema = z.discriminatedUnion('action', [
  providerCreateIssueSchema
    .extend({ title: providerCreateIssueSchema.shape.title.max(255), confidential: z.boolean() })
    .strict(),
  providerIssueOptionsSchema
    .extend({
      action: z.literal('comment'),
      body: z
        .string()
        .min(1)
        .max(65536)
        .refine((value) => !!value.trim(), 'Enter a comment'),
      internal: z.boolean(),
    })
    .strict(),
  providerIssueOptionsSchema
    .extend({ action: z.literal('state'), state: z.enum(['open', 'closed']) })
    .strict(),
  providerIssueOptionsSchema
    .extend({
      action: z.literal('edit'),
      title: providerCreateIssueSchema.shape.title.max(255),
      body: z.string().max(65536),
      labels: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .max(255)
            .refine((value) => !value.includes(','), 'Label names cannot include commas'),
        )
        .max(100),
      assignees: z.array(z.string().trim().min(1).max(255)).max(100),
      confidential: z.boolean(),
    })
    .strict(),
]);
export const providerGitLabIssueActionPreviewSchema = z
  .object({
    project: z
      .object({
        id: providerCiIdSchema,
        archived: z.boolean(),
        issuesEnabled: z.boolean().nullable(),
        issuesAccessLevel: z.enum(['disabled', 'private', 'enabled']).nullable(),
      })
      .strict(),
    issue: providerGitLabIssueDetailsSchema.nullable(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const providerWriteGitLabIssueSchema = z
  .object({
    intent: providerGitLabIssueIntentSchema,
    revision: providerGitLabIssueActionPreviewSchema.shape.revision,
  })
  .strict();
export type ProviderGitLabIssueIntent = z.infer<typeof providerGitLabIssueIntentSchema>;
export type ProviderGitLabIssueActionPreview = z.infer<
  typeof providerGitLabIssueActionPreviewSchema
>;
export type ProviderWriteGitLabIssue = z.infer<typeof providerWriteGitLabIssueSchema>;

const bitbucketRevisionHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const bitbucketCommentBodySchema = z
  .string()
  .min(1)
  .max(65536)
  .refine((body) => body.trim().length > 0, 'Enter comment text');
const bitbucketTitleSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !!value.trim() && !/[\r\n]/.test(value), 'Enter a single-line title');

export const providerBitbucketInlineTargetSchema = z
  .object({
    path: z.string().min(1).max(4096),
    oldLine: providerBitbucketLineSchema,
    newLine: providerBitbucketLineSchema,
    oldStart: providerBitbucketLineSchema.optional(),
    newStart: providerBitbucketLineSchema.optional(),
  })
  .strict()
  .refine(
    (position) =>
      (position.oldLine !== null || position.newLine !== null) &&
      (position.oldStart === undefined ||
        position.oldStart === null ||
        (position.oldLine !== null && position.oldStart <= position.oldLine)) &&
      (position.newStart === undefined ||
        position.newStart === null ||
        (position.newLine !== null && position.newStart <= position.newLine)),
  );
export type ProviderBitbucketInlineTarget = z.infer<typeof providerBitbucketInlineTargetSchema>;

export const providerBitbucketCommentIntentSchema = z.discriminatedUnion('action', [
  providerPullOptionsSchema
    .extend({
      action: z.literal('comment'),
      repositoryId: providerBitbucketIdSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('reply'),
      repositoryId: providerBitbucketIdSchema,
      parentId: providerPullNumberSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('inline'),
      repositoryId: providerBitbucketIdSchema,
      revision: providerBitbucketRevisionSchema,
      page: providerRepositoryPageNumberSchema,
      inline: providerBitbucketInlineTargetSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('edit'),
      repositoryId: providerBitbucketIdSchema,
      commentId: providerPullNumberSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('delete'),
      repositoryId: providerBitbucketIdSchema,
      commentId: providerPullNumberSchema,
    })
    .strict(),
]);
export const providerBitbucketCommentPreviewSchema = z
  .object({
    pullRequest: providerBitbucketPullDetailsSchema,
    targetComment: providerBitbucketCommentSchema.nullable(),
    inline: z
      .object({
        target: providerBitbucketInlineTargetSchema,
        text: z.string().max(262144),
      })
      .strict()
      .nullable(),
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerWriteBitbucketCommentSchema = z
  .object({
    intent: providerBitbucketCommentIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketCommentWrittenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), comment: providerBitbucketCommentSchema }).strict(),
  z.object({ kind: z.literal('updated'), comment: providerBitbucketCommentSchema }).strict(),
  z.object({ kind: z.literal('deleted'), commentId: providerPullNumberSchema }).strict(),
]);
export type ProviderBitbucketCommentIntent = z.infer<typeof providerBitbucketCommentIntentSchema>;
export type ProviderBitbucketCommentPreview = z.infer<typeof providerBitbucketCommentPreviewSchema>;
export type ProviderWriteBitbucketComment = z.infer<typeof providerWriteBitbucketCommentSchema>;
export type ProviderBitbucketCommentWritten = z.infer<typeof providerBitbucketCommentWrittenSchema>;

export const providerBitbucketReviewActionSchema = z.enum([
  'approve',
  'unapprove',
  'request_changes',
  'remove_change_request',
]);
export const providerBitbucketReviewIntentSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerBitbucketIdSchema,
    sourceCommit: providerBitbucketCommitSchema,
    action: providerBitbucketReviewActionSchema,
  })
  .strict();
export const providerBitbucketReviewPreviewSchema = z
  .object({
    pullRequest: providerBitbucketPullDetailsSchema,
    currentState: z.enum(['approved', 'changes_requested', 'none']),
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerWriteBitbucketReviewSchema = z
  .object({
    intent: providerBitbucketReviewIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketReviewWrittenSchema = z
  .object({
    action: providerBitbucketReviewActionSchema,
    approved: z.boolean(),
    state: z.enum(['approved', 'changes_requested']).nullable(),
    pullRequest: providerBitbucketPullDetailsSchema.nullable(),
  })
  .strict();
export type ProviderBitbucketReviewAction = z.infer<typeof providerBitbucketReviewActionSchema>;
export type ProviderBitbucketReviewIntent = z.infer<typeof providerBitbucketReviewIntentSchema>;
export type ProviderBitbucketReviewPreview = z.infer<typeof providerBitbucketReviewPreviewSchema>;
export type ProviderWriteBitbucketReview = z.infer<typeof providerWriteBitbucketReviewSchema>;
export type ProviderBitbucketReviewWritten = z.infer<typeof providerBitbucketReviewWrittenSchema>;

export const providerBitbucketCreatePullIntentSchema = z
  .object({
    repository: providerRepositoryTargetSchema,
    source: providerRepositoryTargetSchema,
    head: providerBranchNameSchema,
    base: providerBranchNameSchema,
    title: bitbucketTitleSchema,
    body: z.string().max(65536),
    closeSourceBranch: z.boolean(),
    draft: z.boolean(),
  })
  .strict();
export const providerBitbucketCreatePullPreviewSchema = z
  .object({
    head: providerBitbucketCommitSchema,
    base: providerBitbucketCommitSchema,
    sourceRepositoryId: providerBitbucketIdSchema,
    targetRepositoryId: providerBitbucketIdSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketCreatePullSchema = z
  .object({
    intent: providerBitbucketCreatePullIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export type ProviderBitbucketCreatePullIntent = z.infer<
  typeof providerBitbucketCreatePullIntentSchema
>;
export type ProviderBitbucketCreatePullPreview = z.infer<
  typeof providerBitbucketCreatePullPreviewSchema
>;
export type ProviderBitbucketCreatePull = z.infer<typeof providerBitbucketCreatePullSchema>;

export const providerBitbucketMergeStrategySchema = z.enum([
  'merge_commit',
  'squash',
  'fast_forward',
]);
export const providerBitbucketMergeIntentSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerBitbucketIdSchema,
    sourceCommit: providerBitbucketCommitSchema,
    destinationCommit: providerBitbucketCommitSchema,
    strategy: providerBitbucketMergeStrategySchema,
    closeSourceBranch: z.boolean(),
    message: z
      .string()
      .min(1)
      .max(65536)
      .refine((text) => !!text.trim())
      .optional(),
  })
  .strict()
  .refine(
    (value) => value.strategy !== 'fast_forward' || value.message === undefined,
    'Fast-forward merging does not use a custom commit message',
  );
export const providerBitbucketMergePreviewSchema = z
  .object({
    pullRequest: providerBitbucketPullDetailsSchema,
    checks: providerBitbucketMergeChecksSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketMergePullSchema = z
  .object({
    intent: providerBitbucketMergeIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketMergedSchema = z
  .object({
    pullRequest: providerPullSummarySchema,
    mergeCommit: providerBitbucketCommitSchema.nullable(),
  })
  .strict();
export type ProviderBitbucketMergeStrategy = z.infer<typeof providerBitbucketMergeStrategySchema>;
export type ProviderBitbucketMergeIntent = z.infer<typeof providerBitbucketMergeIntentSchema>;
export type ProviderBitbucketMergePreview = z.infer<typeof providerBitbucketMergePreviewSchema>;
export type ProviderBitbucketMergePull = z.infer<typeof providerBitbucketMergePullSchema>;
export type ProviderBitbucketMerged = z.infer<typeof providerBitbucketMergedSchema>;

export const providerBitbucketIssueIntentSchema = z.discriminatedUnion('action', [
  providerCreateIssueSchema
    .extend({
      title: providerCreateIssueSchema.shape.title.max(255),
      kind: providerBitbucketIssueKindSchema.optional(),
      priority: providerBitbucketIssuePrioritySchema.optional(),
    })
    .strict(),
  providerIssueOptionsSchema
    .extend({
      action: z.literal('comment'),
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerIssueOptionsSchema
    .extend({
      action: z.literal('state'),
      state: providerBitbucketIssueStateSchema,
    })
    .strict(),
]);
export const providerBitbucketIssueActionPreviewSchema = z
  .object({
    repositoryId: providerBitbucketIdSchema,
    issue: providerBitbucketIssueDetailsSchema.nullable(),
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerWriteBitbucketIssueSchema = z
  .object({
    intent: providerBitbucketIssueIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export type ProviderBitbucketIssueIntent = z.infer<typeof providerBitbucketIssueIntentSchema>;
export type ProviderBitbucketIssueActionPreview = z.infer<
  typeof providerBitbucketIssueActionPreviewSchema
>;
export type ProviderWriteBitbucketIssue = z.infer<typeof providerWriteBitbucketIssueSchema>;

// Bitbucket Data Center (Server) schemas
export const providerBitbucketDcProjectSchema = z
  .object({
    id: providerNumericIdSchema,
    key: providerRepositoryPathComponentSchema,
    name: z.string().min(1).max(255),
    description: z.string().max(4096),
  })
  .strict();
export const providerBitbucketDcProjectPageSchema = z
  .object({
    projects: z.array(providerBitbucketDcProjectSchema).max(100),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerBitbucketDcRepositoriesOptionsSchema = z
  .object({
    projectKey: providerRepositoryPathComponentSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export type ProviderBitbucketDcProject = z.infer<typeof providerBitbucketDcProjectSchema>;
export type ProviderBitbucketDcProjectPage = z.infer<typeof providerBitbucketDcProjectPageSchema>;
export type ProviderBitbucketDcRepositoriesOptions = z.infer<
  typeof providerBitbucketDcRepositoriesOptionsSchema
>;

const providerBitbucketDcPersonSchema = z
  .object({
    id: providerNumericIdSchema,
    login: z.string().min(1).max(255),
    name: z.string().min(1).max(255),
  })
  .strict();
const providerBitbucketDcEndpointSchema = z
  .object({
    repository: providerRepositoryTargetSchema
      .extend({ id: providerNumericIdSchema })
      .strict()
      .refine((repo) => !repo.owner.includes('/'))
      .nullable(),
    branch: z.string().min(1).max(1024).nullable(),
    commit: providerBitbucketCommitSchema.nullable(),
  })
  .strict();
export const providerBitbucketDcPullDetailsSchema = providerPullSummarySchema
  .extend({
    provider: z.literal('bitbucket-dc'),
    state: z.enum(['open', 'merged', 'declined']),
    version: providerCountSchema,
    repositoryId: providerNumericIdSchema,
    body: z.string().max(262144),
    source: providerBitbucketDcEndpointSchema,
    destination: providerBitbucketDcEndpointSchema,
    comments: providerCountSchema.nullable(),
    openTasks: providerCountSchema.nullable(),
    mergeOutcome: z.string().max(64).nullable(),
    reviewers: z
      .array(
        z
          .object({
            user: providerBitbucketDcPersonSchema,
            role: z.enum(['AUTHOR', 'REVIEWER', 'PARTICIPANT']),
            approved: z.boolean(),
            status: z.enum(['UNAPPROVED', 'NEEDS_WORK', 'APPROVED']),
          })
          .strict(),
      )
      .max(1000),
    participants: z
      .array(
        z
          .object({
            user: providerBitbucketDcPersonSchema,
            role: z.enum(['AUTHOR', 'REVIEWER', 'PARTICIPANT']),
            approved: z.boolean(),
            status: z.enum(['UNAPPROVED', 'NEEDS_WORK', 'APPROVED']),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();
export type ProviderBitbucketDcPullDetails = z.infer<typeof providerBitbucketDcPullDetailsSchema>;

export const providerBitbucketDcRevisionSchema = z
  .object({
    repositoryId: providerNumericIdSchema,
    sourceCommit: providerBitbucketCommitSchema,
    destinationCommit: providerBitbucketCommitSchema,
  })
  .strict();
export const providerBitbucketDcFilesOptionsSchema = providerPullOptionsSchema
  .extend({
    revision: providerBitbucketDcRevisionSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerBitbucketDcDiffOptionsSchema = providerBitbucketDcFilesOptionsSchema
  .extend({ path: z.string().min(1).max(4096) })
  .strict();
export type ProviderBitbucketDcRevision = z.infer<typeof providerBitbucketDcRevisionSchema>;
export type ProviderBitbucketDcFilesOptions = z.infer<typeof providerBitbucketDcFilesOptionsSchema>;
export type ProviderBitbucketDcDiffOptions = z.infer<typeof providerBitbucketDcDiffOptionsSchema>;

export const providerBitbucketDcCommentsOptionsSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerNumericIdSchema,
    page: providerRepositoryPageNumberSchema,
  })
  .strict();
export const providerBitbucketDcCommentSchema = z
  .object({
    id: providerPullNumberSchema,
    version: providerCountSchema,
    author: providerBitbucketDcPersonSchema.nullable(),
    body: z.string().max(262144),
    createdAt: providerDateSchema.nullable(),
    updatedAt: providerDateSchema.nullable(),
    parentId: providerPullNumberSchema.nullable(),
    inline: providerBitbucketCommentPositionSchema.nullable(),
    resolved: z.boolean().nullable(),
  })
  .strict()
  .refine((comment) => comment.parentId !== comment.id);
export const providerBitbucketDcCommentsPageSchema = z
  .object({
    comments: z.array(providerBitbucketDcCommentSchema).max(500),
    nextPage: providerRepositoryPageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderBitbucketDcCommentsOptions = z.infer<
  typeof providerBitbucketDcCommentsOptionsSchema
>;
export type ProviderBitbucketDcComment = z.infer<typeof providerBitbucketDcCommentSchema>;
export type ProviderBitbucketDcCommentsPage = z.infer<typeof providerBitbucketDcCommentsPageSchema>;

export const providerBitbucketDcMergeabilitySchema = z
  .object({
    canMerge: z.boolean(),
    conflicted: z.boolean(),
    outcome: z.string().max(64).nullable(),
    vetoes: z
      .array(
        z
          .object({
            summary: z.string().max(1024),
            detail: z.string().max(16384),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type ProviderBitbucketDcMergeability = z.infer<typeof providerBitbucketDcMergeabilitySchema>;

export const providerBitbucketDcCommentIntentSchema = z.discriminatedUnion('action', [
  providerPullOptionsSchema
    .extend({
      action: z.literal('comment'),
      repositoryId: providerNumericIdSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('reply'),
      repositoryId: providerNumericIdSchema,
      parentId: providerPullNumberSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('inline'),
      repositoryId: providerNumericIdSchema,
      revision: providerBitbucketDcRevisionSchema,
      page: providerRepositoryPageNumberSchema,
      inline: providerBitbucketInlineTargetSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('edit'),
      repositoryId: providerNumericIdSchema,
      commentId: providerPullNumberSchema,
      body: bitbucketCommentBodySchema,
    })
    .strict(),
  providerPullOptionsSchema
    .extend({
      action: z.literal('delete'),
      repositoryId: providerNumericIdSchema,
      commentId: providerPullNumberSchema,
    })
    .strict(),
]);
export const providerBitbucketDcCommentPreviewSchema = z
  .object({
    pullRequest: providerBitbucketDcPullDetailsSchema,
    targetComment: providerBitbucketDcCommentSchema.nullable(),
    inline: z
      .object({
        target: providerBitbucketInlineTargetSchema,
        text: z.string().max(262144),
      })
      .strict()
      .nullable(),
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerWriteBitbucketDcCommentSchema = z
  .object({
    intent: providerBitbucketDcCommentIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketDcCommentWrittenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), comment: providerBitbucketDcCommentSchema }).strict(),
  z.object({ kind: z.literal('updated'), comment: providerBitbucketDcCommentSchema }).strict(),
  z.object({ kind: z.literal('deleted'), commentId: providerPullNumberSchema }).strict(),
]);
export type ProviderBitbucketDcCommentIntent = z.infer<
  typeof providerBitbucketDcCommentIntentSchema
>;
export type ProviderBitbucketDcCommentPreview = z.infer<
  typeof providerBitbucketDcCommentPreviewSchema
>;
export type ProviderWriteBitbucketDcComment = z.infer<typeof providerWriteBitbucketDcCommentSchema>;
export type ProviderBitbucketDcCommentWritten = z.infer<
  typeof providerBitbucketDcCommentWrittenSchema
>;

export const providerBitbucketDcReviewIntentSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerNumericIdSchema,
    sourceCommit: providerBitbucketCommitSchema,
    action: providerBitbucketReviewActionSchema,
  })
  .strict();
export const providerBitbucketDcReviewPreviewSchema = z
  .object({
    pullRequest: providerBitbucketDcPullDetailsSchema,
    currentState: z.enum(['approved', 'changes_requested', 'none']),
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerWriteBitbucketDcReviewSchema = z
  .object({
    intent: providerBitbucketDcReviewIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketDcReviewWrittenSchema = z
  .object({
    action: providerBitbucketReviewActionSchema,
    approved: z.boolean(),
    status: z.enum(['UNAPPROVED', 'NEEDS_WORK', 'APPROVED']),
    pullRequest: providerBitbucketDcPullDetailsSchema.nullable(),
  })
  .strict();
export type ProviderBitbucketDcReviewIntent = z.infer<typeof providerBitbucketDcReviewIntentSchema>;
export type ProviderBitbucketDcReviewPreview = z.infer<
  typeof providerBitbucketDcReviewPreviewSchema
>;
export type ProviderWriteBitbucketDcReview = z.infer<typeof providerWriteBitbucketDcReviewSchema>;
export type ProviderBitbucketDcReviewWritten = z.infer<
  typeof providerBitbucketDcReviewWrittenSchema
>;

export const providerBitbucketDcCreatePullIntentSchema = providerBitbucketCreatePullIntentSchema;
export const providerBitbucketDcCreatePullPreviewSchema = z
  .object({
    head: providerBitbucketCommitSchema,
    base: providerBitbucketCommitSchema,
    sourceRepositoryId: providerNumericIdSchema,
    targetRepositoryId: providerNumericIdSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketDcCreatePullSchema = z
  .object({
    intent: providerBitbucketDcCreatePullIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export type ProviderBitbucketDcCreatePullIntent = z.infer<
  typeof providerBitbucketDcCreatePullIntentSchema
>;
export type ProviderBitbucketDcCreatePullPreview = z.infer<
  typeof providerBitbucketDcCreatePullPreviewSchema
>;
export type ProviderBitbucketDcCreatePull = z.infer<typeof providerBitbucketDcCreatePullSchema>;

export const providerBitbucketDcMergeIntentSchema = providerPullOptionsSchema
  .extend({
    repositoryId: providerNumericIdSchema,
    version: providerCountSchema,
    sourceCommit: providerBitbucketCommitSchema,
    destinationCommit: providerBitbucketCommitSchema,
    strategy: providerBitbucketMergeStrategySchema,
    closeSourceBranch: z.boolean(),
    message: z
      .string()
      .min(1)
      .max(65536)
      .refine((text) => !!text.trim())
      .optional(),
  })
  .strict()
  .refine(
    (value) => value.strategy !== 'fast_forward' || value.message === undefined,
    'Fast-forward merging does not use a custom commit message',
  );
export const providerBitbucketDcMergePreviewSchema = z
  .object({
    pullRequest: providerBitbucketDcPullDetailsSchema,
    mergeability: providerBitbucketDcMergeabilitySchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export const providerBitbucketDcMergePullSchema = z
  .object({
    intent: providerBitbucketDcMergeIntentSchema,
    revision: bitbucketRevisionHashSchema,
  })
  .strict();
export type ProviderBitbucketDcMergeIntent = z.infer<typeof providerBitbucketDcMergeIntentSchema>;
export type ProviderBitbucketDcMergePreview = z.infer<typeof providerBitbucketDcMergePreviewSchema>;
export type ProviderBitbucketDcMergePull = z.infer<typeof providerBitbucketDcMergePullSchema>;
