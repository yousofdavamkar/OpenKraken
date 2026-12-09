import { z } from 'zod';

const requestIdSchema = z.string().uuid();
const accountIdSchema = z.string().regex(/^[0-9a-f]{64}$/);
const revisionSchema = z.string().regex(/^[0-9a-f]{64}$/);
const pageNumberSchema = z.number().int().min(1).max(100);
const positiveIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const dateSchema = z.string().datetime({ offset: true });
const commitSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

/** Normalized lowercase RFC 4122 UUID used by Azure DevOps users, projects, repositories and policies. */
export const providerAzureUuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/**
 * Safe Azure DevOps project or repository display/path name.
 * Spaces are permitted internally because Azure DevOps projects commonly contain spaces;
 * slash, backslash, percent, query, fragment, dot segments and reserved API prefixes are refused.
 */
export const providerAzureNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_.-](?:[A-Za-z0-9 _.-]*[A-Za-z0-9_.-])?$/)
  .refine((value) => value !== '.' && value !== '..' && value !== '_apis' && value !== '_git');

export function encodeAzurePathSegment(name: string): string {
  return providerAzureNameSchema.parse(name).replace(/ /g, '%20');
}

/**
 * Validated HTTPS Azure DevOps organization or self-hosted server collection URL.
 * - Azure DevOps Services: https://dev.azure.com/{organization}
 * - Azure DevOps Server: https://{host}[:port]/{collection} or /{virtualDir}/{collection}
 */
export const providerAzureOriginSchema = z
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
    if (
      value !== value.trim() ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return false;
    const trimmedPath = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
    if (!trimmedPath || trimmedPath.includes('//')) return false;
    const segments = trimmedPath.slice(1).split('/');
    if (url.hostname.toLowerCase() === 'dev.azure.com' && segments.length !== 1) return false;
    if (segments.length < 1 || segments.length > 3) return false;
    return segments.every(
      (segment) =>
        /^[A-Za-z0-9_.-]+$/.test(segment) &&
        segment.length <= 255 &&
        segment !== '.' &&
        segment !== '..' &&
        segment !== '_apis' &&
        segment !== '_git',
    );
  }, 'Use an HTTPS Azure DevOps organization or server collection URL (for example https://dev.azure.com/organization)')
  .transform((value) => {
    const url = new URL(value);
    const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
    return `${url.origin}${path}`;
  });

const encodedAzureSegmentPattern = /^[A-Za-z0-9_.-]+(?:%20[A-Za-z0-9_.-]+)*$/;

/** Canonical Azure DevOps HTTPS Git clone URL: {azureOrigin}/{project}/_git/{repository}. */
export const providerAzureCloneUrlSchema = z
  .string()
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      if (
        value !== `${url.origin}${url.pathname}` ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return false;
      const parts = url.pathname.split('/');
      if (parts.length < 5 || parts.at(-2) !== '_git') return false;
      const rawOrgPath = parts.slice(1, -3).join('/');
      const rawProject = parts.at(-3)!;
      const rawRepo = parts.at(-1)!;
      if (!encodedAzureSegmentPattern.test(rawProject) || !encodedAzureSegmentPattern.test(rawRepo))
        return false;
      const project = rawProject.replace(/%20/g, ' ');
      const repo = rawRepo.replace(/%20/g, ' ');
      return (
        providerAzureOriginSchema.safeParse(`${url.origin}/${rawOrgPath}`).success &&
        providerAzureNameSchema.safeParse(project).success &&
        providerAzureNameSchema.safeParse(repo).success
      );
    } catch {
      return false;
    }
  });

export const providerAzureBranchNameSchema = z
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

export const providerAzureProjectSchema = z
  .object({
    id: providerAzureUuidSchema,
    name: providerAzureNameSchema,
    description: z.string().max(4096),
    visibility: z.enum(['private', 'public']),
  })
  .strict();
export const providerAzureProjectPageSchema = z
  .object({
    projects: z.array(providerAzureProjectSchema).max(100),
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export const providerAzureRepositoriesOptionsSchema = z
  .object({
    project: providerAzureProjectSchema.optional(),
    page: pageNumberSchema,
  })
  .strict();
export type ProviderAzureProject = z.infer<typeof providerAzureProjectSchema>;
export type ProviderAzureProjectPage = z.infer<typeof providerAzureProjectPageSchema>;
export type ProviderAzureRepositoriesOptions = z.infer<
  typeof providerAzureRepositoriesOptionsSchema
>;

export const providerAzureRepositoryTargetSchema = z
  .object({
    project: providerAzureNameSchema,
    repositoryId: providerAzureUuidSchema,
    repositoryName: providerAzureNameSchema,
  })
  .strict();
export type ProviderAzureRepositoryTarget = z.infer<typeof providerAzureRepositoryTargetSchema>;

export const providerAzurePullStatusSchema = z.enum(['active', 'completed', 'abandoned']);
export const providerAzurePullStatusFilterSchema = z.enum([
  'active',
  'completed',
  'abandoned',
  'all',
]);
export const providerAzureVoteSchema = z.union([
  z.literal(10),
  z.literal(5),
  z.literal(0),
  z.literal(-5),
  z.literal(-10),
]);
export type ProviderAzureVote = z.infer<typeof providerAzureVoteSchema>;

export const providerAzureMergeStrategySchema = z.enum([
  'noFastForward',
  'squash',
  'rebase',
  'rebaseMerge',
]);
export type ProviderAzureMergeStrategy = z.infer<typeof providerAzureMergeStrategySchema>;

export const providerAzureThreadStatusSchema = z.enum([
  'unknown',
  'active',
  'fixed',
  'wontFix',
  'closed',
  'byDesign',
  'pending',
]);
export type ProviderAzureThreadStatus = z.infer<typeof providerAzureThreadStatusSchema>;

export const providerAzureWritableThreadStatusSchema = z.enum([
  'active',
  'fixed',
  'wontFix',
  'closed',
  'byDesign',
  'pending',
]);
export type ProviderAzureWritableThreadStatus = z.infer<
  typeof providerAzureWritableThreadStatusSchema
>;

export const providerAzurePersonSchema = z
  .object({
    id: providerAzureUuidSchema,
    displayName: z.string().min(1).max(255),
  })
  .strict();
export type ProviderAzurePerson = z.infer<typeof providerAzurePersonSchema>;

export const providerAzureReviewerSchema = z
  .object({
    id: providerAzureUuidSchema,
    displayName: z.string().min(1).max(255),
    vote: providerAzureVoteSchema,
    isRequired: z.boolean(),
    hasDeclined: z.boolean(),
    isContainer: z.boolean(),
  })
  .strict();
export type ProviderAzureReviewer = z.infer<typeof providerAzureReviewerSchema>;

export const providerAzurePullWebUrlSchema = z
  .string()
  .url()
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      if (
        value !== `${url.origin}${url.pathname}` ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return false;
      const parts = url.pathname.split('/');
      if (parts.length < 7 || parts.at(-4) !== '_git' || parts.at(-2) !== 'pullrequest')
        return false;
      const cloneCandidate = `${url.origin}/${parts.slice(1, -2).join('/')}`;
      return (
        providerAzureCloneUrlSchema.safeParse(cloneCandidate).success &&
        /^[1-9][0-9]*$/.test(parts.at(-1)!)
      );
    } catch {
      return false;
    }
  });

export const providerAzurePullSummarySchema = z
  .object({
    id: positiveIdSchema,
    title: z.string().min(1).max(4096),
    status: providerAzurePullStatusSchema,
    isDraft: z.boolean(),
    author: providerAzurePersonSchema.nullable(),
    createdAt: dateSchema,
    closedAt: dateSchema.nullable(),
    sourceRefName: z.string().min(1).max(1024),
    targetRefName: z.string().min(1).max(1024),
    mergeStatus: z.string().min(1).max(128),
    url: providerAzurePullWebUrlSchema,
  })
  .strict();
export type ProviderAzurePullSummary = z.infer<typeof providerAzurePullSummarySchema>;

export const providerAzurePullPageSchema = z
  .object({
    pullRequests: z.array(providerAzurePullSummarySchema).max(100),
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderAzurePullPage = z.infer<typeof providerAzurePullPageSchema>;

export const providerAzurePullListOptionsSchema = z
  .object({
    repository: providerAzureRepositoryTargetSchema,
    status: providerAzurePullStatusFilterSchema,
    page: pageNumberSchema,
  })
  .strict();
export type ProviderAzurePullListOptions = z.infer<typeof providerAzurePullListOptionsSchema>;

export const providerAzurePullOptionsSchema = z
  .object({
    repository: providerAzureRepositoryTargetSchema,
    number: positiveIdSchema,
  })
  .strict();
export type ProviderAzurePullOptions = z.infer<typeof providerAzurePullOptionsSchema>;

export const providerAzurePullDetailsSchema = providerAzurePullSummarySchema
  .extend({
    projectId: providerAzureUuidSchema,
    repositoryId: providerAzureUuidSchema,
    description: z.string().max(262144),
    lastMergeSourceCommit: commitSchema.nullable(),
    lastMergeTargetCommit: commitSchema.nullable(),
    lastMergeCommit: commitSchema.nullable(),
    reviewers: z.array(providerAzureReviewerSchema).max(500),
    commitsCount: countSchema.nullable(),
    commitsLimited: z.boolean(),
    workItemsCount: countSchema.nullable(),
    currentUserId: providerAzureUuidSchema,
  })
  .strict();
export type ProviderAzurePullDetails = z.infer<typeof providerAzurePullDetailsSchema>;

export const providerAzureIterationSchema = z
  .object({
    id: positiveIdSchema,
    description: z.string().max(4096),
    createdAt: dateSchema.nullable(),
    sourceCommit: commitSchema.nullable(),
    targetCommit: commitSchema.nullable(),
    commonCommit: commitSchema.nullable(),
  })
  .strict();
export type ProviderAzureIteration = z.infer<typeof providerAzureIterationSchema>;

export const providerAzurePullIterationsSchema = z
  .object({
    iterations: z.array(providerAzureIterationSchema).max(200),
  })
  .strict();
export type ProviderAzurePullIterations = z.infer<typeof providerAzurePullIterationsSchema>;

export const providerAzureFilePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (path) =>
      path.startsWith('/') &&
      !path.includes('\0') &&
      !path.includes('\\') &&
      path
        .slice(1)
        .split('/')
        .every((part) => part !== '.' && part !== '..'),
    'Invalid repository file path',
  );

export const providerAzurePullFilesOptionsSchema = providerAzurePullOptionsSchema
  .extend({
    iterationId: positiveIdSchema,
    page: pageNumberSchema,
  })
  .strict();
export type ProviderAzurePullFilesOptions = z.infer<typeof providerAzurePullFilesOptionsSchema>;

export const providerAzurePullFileSchema = z
  .object({
    changeId: positiveIdSchema,
    changeTrackingId: countSchema,
    path: providerAzureFilePathSchema,
    previousPath: providerAzureFilePathSchema.nullable(),
    changeType: z.enum(['added', 'modified', 'deleted', 'renamed', 'other']),
    objectId: commitSchema.nullable(),
    originalObjectId: commitSchema.nullable(),
  })
  .strict();
export type ProviderAzurePullFile = z.infer<typeof providerAzurePullFileSchema>;

export const providerAzurePullFilesPageSchema = z
  .object({
    iteration: providerAzureIterationSchema,
    files: z.array(providerAzurePullFileSchema).max(100),
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderAzurePullFilesPage = z.infer<typeof providerAzurePullFilesPageSchema>;

export const providerAzurePullFileDiffOptionsSchema = providerAzurePullOptionsSchema
  .extend({
    iterationId: positiveIdSchema,
    path: providerAzureFilePathSchema,
    previousPath: providerAzureFilePathSchema.nullable(),
    changeType: providerAzurePullFileSchema.shape.changeType,
    sourceCommit: commitSchema,
    baseCommit: commitSchema,
  })
  .strict();
export type ProviderAzurePullFileDiffOptions = z.infer<
  typeof providerAzurePullFileDiffOptionsSchema
>;

export const providerAzurePullFileDiffSchema = z
  .object({
    path: providerAzureFilePathSchema,
    previousPath: providerAzureFilePathSchema.nullable(),
    text: z.string().max(262144),
    binary: z.boolean(),
    tooLarge: z.boolean(),
    truncated: z.boolean(),
  })
  .strict();
export type ProviderAzurePullFileDiff = z.infer<typeof providerAzurePullFileDiffSchema>;

export const providerAzureThreadContextSchema = z
  .object({
    filePath: providerAzureFilePathSchema,
    leftLine: positiveIdSchema.nullable(),
    leftEndLine: positiveIdSchema.nullable(),
    rightLine: positiveIdSchema.nullable(),
    rightEndLine: positiveIdSchema.nullable(),
  })
  .strict();
export type ProviderAzureThreadContext = z.infer<typeof providerAzureThreadContextSchema>;

export const providerAzureCommentSchema = z
  .object({
    id: positiveIdSchema,
    parentCommentId: countSchema,
    author: providerAzurePersonSchema.nullable(),
    content: z.string().max(262144),
    createdAt: dateSchema.nullable(),
    updatedAt: dateSchema.nullable(),
    commentType: z.enum(['text', 'codeChange', 'system', 'unknown']),
    isDeleted: z.boolean(),
  })
  .strict();
export type ProviderAzureComment = z.infer<typeof providerAzureCommentSchema>;

export const providerAzureThreadSchema = z
  .object({
    id: positiveIdSchema,
    status: providerAzureThreadStatusSchema,
    createdAt: dateSchema.nullable(),
    updatedAt: dateSchema.nullable(),
    isDeleted: z.boolean(),
    context: providerAzureThreadContextSchema.nullable(),
    comments: z.array(providerAzureCommentSchema).max(500),
  })
  .strict();
export type ProviderAzureThread = z.infer<typeof providerAzureThreadSchema>;

export const providerAzurePullThreadsOptionsSchema = providerAzurePullOptionsSchema
  .extend({ page: pageNumberSchema })
  .strict();
export type ProviderAzurePullThreadsOptions = z.infer<typeof providerAzurePullThreadsOptionsSchema>;

export const providerAzurePullThreadsPageSchema = z
  .object({
    threads: z.array(providerAzureThreadSchema).max(100),
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderAzurePullThreadsPage = z.infer<typeof providerAzurePullThreadsPageSchema>;

export const providerAzurePullStatusesOptionsSchema = providerAzurePullOptionsSchema
  .extend({ projectId: providerAzureUuidSchema })
  .strict();
export type ProviderAzurePullStatusesOptions = z.infer<
  typeof providerAzurePullStatusesOptionsSchema
>;

export const providerAzurePullStatusEntrySchema = z
  .object({
    id: positiveIdSchema,
    state: z.enum(['succeeded', 'failed', 'pending', 'error', 'notApplicable', 'notSet']),
    name: z.string().min(1).max(512),
    genre: z.string().max(512),
    description: z.string().max(4096),
    iterationId: countSchema.nullable(),
    updatedAt: dateSchema.nullable(),
  })
  .strict();
export type ProviderAzurePullStatusEntry = z.infer<typeof providerAzurePullStatusEntrySchema>;

export const providerAzurePolicyEvaluationSchema = z
  .object({
    evaluationId: providerAzureUuidSchema,
    status: z.enum([
      'queued',
      'running',
      'approved',
      'rejected',
      'notApplicable',
      'broken',
      'unknown',
    ]),
    displayName: z.string().min(1).max(512),
    isBlocking: z.boolean(),
    isEnabled: z.boolean(),
    startedAt: dateSchema.nullable(),
    completedAt: dateSchema.nullable(),
  })
  .strict();
export type ProviderAzurePolicyEvaluation = z.infer<typeof providerAzurePolicyEvaluationSchema>;

export const providerAzurePullStatusesResultSchema = z
  .object({
    statuses: z.array(providerAzurePullStatusEntrySchema).max(500),
    policies: z.array(providerAzurePolicyEvaluationSchema).max(500),
    policiesUnavailable: z.boolean(),
  })
  .strict();
export type ProviderAzurePullStatusesResult = z.infer<typeof providerAzurePullStatusesResultSchema>;

// --- Reviewed PR Write Actions ---

const nonEmptyBodySchema = z
  .string()
  .min(1)
  .max(65536)
  .refine((body) => body.trim().length > 0, 'Enter comment text');

export const providerAzureThreadIntentSchema = z.discriminatedUnion('action', [
  providerAzurePullOptionsSchema
    .extend({
      action: z.literal('comment'),
      body: nonEmptyBodySchema,
    })
    .strict(),
  providerAzurePullOptionsSchema
    .extend({
      action: z.literal('inline'),
      body: nonEmptyBodySchema,
      iterationId: positiveIdSchema,
      filePath: providerAzureFilePathSchema,
      side: z.enum(['left', 'right']),
      line: positiveIdSchema,
      page: pageNumberSchema.optional(),
    })
    .strict(),
  providerAzurePullOptionsSchema
    .extend({
      action: z.literal('reply'),
      threadId: positiveIdSchema,
      body: nonEmptyBodySchema,
    })
    .strict(),
  providerAzurePullOptionsSchema
    .extend({
      action: z.literal('status'),
      threadId: positiveIdSchema,
      status: providerAzureWritableThreadStatusSchema,
    })
    .strict(),
]);
export type ProviderAzureThreadIntent = z.infer<typeof providerAzureThreadIntentSchema>;

export const providerAzureThreadPreviewSchema = z
  .object({
    pullRequest: providerAzurePullDetailsSchema,
    thread: providerAzureThreadSchema.nullable(),
    inline: z
      .object({
        filePath: providerAzureFilePathSchema,
        side: z.enum(['left', 'right']),
        line: positiveIdSchema,
        iterationId: positiveIdSchema,
      })
      .strict()
      .nullable(),
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureThreadPreview = z.infer<typeof providerAzureThreadPreviewSchema>;

export const providerAzureThreadWriteSchema = z
  .object({
    intent: providerAzureThreadIntentSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureThreadWrite = z.infer<typeof providerAzureThreadWriteSchema>;

export const providerAzureThreadWrittenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), thread: providerAzureThreadSchema }).strict(),
  z.object({ kind: z.literal('replied'), comment: providerAzureCommentSchema }).strict(),
  z.object({ kind: z.literal('updated'), thread: providerAzureThreadSchema }).strict(),
]);
export type ProviderAzureThreadWritten = z.infer<typeof providerAzureThreadWrittenSchema>;

export const providerAzureVoteIntentSchema = providerAzurePullOptionsSchema
  .extend({
    vote: providerAzureVoteSchema,
  })
  .strict();
export type ProviderAzureVoteIntent = z.infer<typeof providerAzureVoteIntentSchema>;

export const providerAzureVotePreviewSchema = z
  .object({
    pullRequest: providerAzurePullDetailsSchema,
    currentVote: providerAzureVoteSchema.nullable(),
    requestedVote: providerAzureVoteSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureVotePreview = z.infer<typeof providerAzureVotePreviewSchema>;

export const providerAzureVoteWriteSchema = z
  .object({
    intent: providerAzureVoteIntentSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureVoteWrite = z.infer<typeof providerAzureVoteWriteSchema>;

export const providerAzureCreatePullIntentSchema = z
  .object({
    repository: providerAzureRepositoryTargetSchema,
    sourceBranch: providerAzureBranchNameSchema,
    targetBranch: providerAzureBranchNameSchema,
    title: z
      .string()
      .min(1)
      .max(256)
      .refine((value) => !!value.trim() && !/[\r\n]/.test(value), 'Enter a single-line title'),
    description: z.string().max(65536),
    isDraft: z.boolean(),
  })
  .strict()
  .refine(
    (intent) => intent.sourceBranch !== intent.targetBranch,
    'Source and target branches must differ',
  );
export type ProviderAzureCreatePullIntent = z.infer<typeof providerAzureCreatePullIntentSchema>;

export const providerAzureCreatePullPreviewSchema = z
  .object({
    sourceBranch: providerAzureBranchNameSchema,
    targetBranch: providerAzureBranchNameSchema,
    sourceCommit: commitSchema,
    targetCommit: commitSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureCreatePullPreview = z.infer<typeof providerAzureCreatePullPreviewSchema>;

export const providerAzureCreatePullWriteSchema = z
  .object({
    intent: providerAzureCreatePullIntentSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureCreatePullWrite = z.infer<typeof providerAzureCreatePullWriteSchema>;

export const providerAzureCompletePullIntentSchema = providerAzurePullOptionsSchema
  .extend({
    lastMergeSourceCommit: commitSchema,
    mergeStrategy: providerAzureMergeStrategySchema,
    deleteSourceBranch: z.boolean(),
    mergeCommitMessage: z
      .string()
      .min(1)
      .max(65536)
      .refine((value) => !!value.trim(), 'Enter a commit message')
      .optional(),
  })
  .strict();
export type ProviderAzureCompletePullIntent = z.infer<typeof providerAzureCompletePullIntentSchema>;

export const providerAzureCompletePullPreviewSchema = z
  .object({
    pullRequest: providerAzurePullDetailsSchema,
    policies: z.array(providerAzurePolicyEvaluationSchema).max(500),
    policiesUnavailable: z.boolean(),
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureCompletePullPreview = z.infer<
  typeof providerAzureCompletePullPreviewSchema
>;

export const providerAzureCompletePullWriteSchema = z
  .object({
    intent: providerAzureCompletePullIntentSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureCompletePullWrite = z.infer<typeof providerAzureCompletePullWriteSchema>;

// --- Work Items ---

export const providerAzureWorkItemWebUrlSchema = z
  .string()
  .url()
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      if (
        value !== `${url.origin}${url.pathname}` ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return false;
      const parts = url.pathname.split('/');
      if (parts.length < 6 || parts.at(-3) !== '_workitems' || parts.at(-2) !== 'edit')
        return false;
      const rawOrgPath = parts.slice(1, -4).join('/');
      const rawProject = parts.at(-4)!;
      if (!encodedAzureSegmentPattern.test(rawProject)) return false;
      return (
        providerAzureOriginSchema.safeParse(`${url.origin}/${rawOrgPath}`).success &&
        providerAzureNameSchema.safeParse(rawProject.replace(/%20/g, ' ')).success &&
        /^[1-9][0-9]*$/.test(parts.at(-1)!)
      );
    } catch {
      return false;
    }
  });

export const providerAzureWorkItemListOptionsSchema = z
  .object({
    project: providerAzureNameSchema,
    state: z.enum(['open', 'closed', 'all']),
    page: pageNumberSchema,
  })
  .strict();
export type ProviderAzureWorkItemListOptions = z.infer<
  typeof providerAzureWorkItemListOptionsSchema
>;

export const providerAzureWorkItemOptionsSchema = z
  .object({
    project: providerAzureNameSchema,
    id: positiveIdSchema,
  })
  .strict();
export type ProviderAzureWorkItemOptions = z.infer<typeof providerAzureWorkItemOptionsSchema>;

export const providerAzureWorkItemSummarySchema = z
  .object({
    id: positiveIdSchema,
    rev: countSchema,
    title: z.string().min(1).max(4096),
    workItemType: z.string().min(1).max(255),
    state: z.string().min(1).max(255),
    assignedTo: z.string().min(1).max(255).nullable(),
    createdBy: z.string().min(1).max(255).nullable(),
    createdAt: dateSchema.nullable(),
    changedAt: dateSchema.nullable(),
    tags: z.array(z.string().min(1).max(255)).max(100),
    url: providerAzureWorkItemWebUrlSchema,
  })
  .strict();
export type ProviderAzureWorkItemSummary = z.infer<typeof providerAzureWorkItemSummarySchema>;

export const providerAzureWorkItemPageSchema = z
  .object({
    workItems: z.array(providerAzureWorkItemSummarySchema).max(100),
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderAzureWorkItemPage = z.infer<typeof providerAzureWorkItemPageSchema>;

export const providerAzureWorkItemDetailsSchema = providerAzureWorkItemSummarySchema
  .extend({
    description: z.string().max(262144),
  })
  .strict();
export type ProviderAzureWorkItemDetails = z.infer<typeof providerAzureWorkItemDetailsSchema>;

export const providerAzureWorkItemCommentsOptionsSchema = providerAzureWorkItemOptionsSchema
  .extend({ page: pageNumberSchema })
  .strict();
export type ProviderAzureWorkItemCommentsOptions = z.infer<
  typeof providerAzureWorkItemCommentsOptionsSchema
>;

export const providerAzureWorkItemCommentSchema = z
  .object({
    id: positiveIdSchema,
    workItemId: positiveIdSchema,
    author: z.string().min(1).max(255).nullable(),
    text: z.string().max(262144),
    createdAt: dateSchema.nullable(),
    modifiedAt: dateSchema.nullable(),
  })
  .strict();
export type ProviderAzureWorkItemComment = z.infer<typeof providerAzureWorkItemCommentSchema>;

export const providerAzureWorkItemCommentsPageSchema = z
  .object({
    comments: z.array(providerAzureWorkItemCommentSchema).max(100),
    totalCount: countSchema,
    nextPage: pageNumberSchema.nullable(),
    limited: z.boolean(),
  })
  .strict();
export type ProviderAzureWorkItemCommentsPage = z.infer<
  typeof providerAzureWorkItemCommentsPageSchema
>;

export const providerAzureWorkItemCommentIntentSchema = providerAzureWorkItemOptionsSchema
  .extend({
    body: nonEmptyBodySchema,
  })
  .strict();
export type ProviderAzureWorkItemCommentIntent = z.infer<
  typeof providerAzureWorkItemCommentIntentSchema
>;

export const providerAzureWorkItemCommentPreviewSchema = z
  .object({
    workItem: providerAzureWorkItemDetailsSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureWorkItemCommentPreview = z.infer<
  typeof providerAzureWorkItemCommentPreviewSchema
>;

export const providerAzureWorkItemCommentWriteSchema = z
  .object({
    intent: providerAzureWorkItemCommentIntentSchema,
    revision: revisionSchema,
  })
  .strict();
export type ProviderAzureWorkItemCommentWrite = z.infer<
  typeof providerAzureWorkItemCommentWriteSchema
>;

// --- IPC Request & Result Schemas ---

export const azureRequests = [
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureProjects'),
      accountId: accountIdSchema,
      page: pageNumberSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureRepositories'),
      accountId: accountIdSchema,
      options: providerAzureRepositoriesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullRequests'),
      accountId: accountIdSchema,
      options: providerAzurePullListOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullRequest'),
      accountId: accountIdSchema,
      options: providerAzurePullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullIterations'),
      accountId: accountIdSchema,
      options: providerAzurePullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullFiles'),
      accountId: accountIdSchema,
      options: providerAzurePullFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullFileDiff'),
      accountId: accountIdSchema,
      options: providerAzurePullFileDiffOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullThreads'),
      accountId: accountIdSchema,
      options: providerAzurePullThreadsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullStatuses'),
      accountId: accountIdSchema,
      options: providerAzurePullStatusesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullThreadPreview'),
      accountId: accountIdSchema,
      options: providerAzureThreadIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullThreadWrite'),
      accountId: accountIdSchema,
      options: providerAzureThreadWriteSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullVotePreview'),
      accountId: accountIdSchema,
      options: providerAzureVoteIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzurePullVoteWrite'),
      accountId: accountIdSchema,
      options: providerAzureVoteWriteSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureCreatePullPreview'),
      accountId: accountIdSchema,
      options: providerAzureCreatePullIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureCreatePull'),
      accountId: accountIdSchema,
      options: providerAzureCreatePullWriteSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureCompletePullPreview'),
      accountId: accountIdSchema,
      options: providerAzureCompletePullIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureCompletePull'),
      accountId: accountIdSchema,
      options: providerAzureCompletePullWriteSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureWorkItems'),
      accountId: accountIdSchema,
      options: providerAzureWorkItemListOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureWorkItem'),
      accountId: accountIdSchema,
      options: providerAzureWorkItemOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureWorkItemComments'),
      accountId: accountIdSchema,
      options: providerAzureWorkItemCommentsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureWorkItemCommentPreview'),
      accountId: accountIdSchema,
      options: providerAzureWorkItemCommentIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      method: z.literal('providerAzureWorkItemCommentWrite'),
      accountId: accountIdSchema,
      options: providerAzureWorkItemCommentWriteSchema,
    })
    .strict(),
] as const;

export const azureResults = [
  z
    .object({
      kind: z.literal('providerAzureProjects'),
      page: providerAzureProjectPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullRequests'),
      page: providerAzurePullPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullRequest'),
      pullRequest: providerAzurePullDetailsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullIterations'),
      iterations: providerAzurePullIterationsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullFiles'),
      page: providerAzurePullFilesPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullFileDiff'),
      diff: providerAzurePullFileDiffSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullThreads'),
      page: providerAzurePullThreadsPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullStatuses'),
      statuses: providerAzurePullStatusesResultSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullThreadPreview'),
      preview: providerAzureThreadPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullThreadWritten'),
      result: providerAzureThreadWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullVotePreview'),
      preview: providerAzureVotePreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullVoteWritten'),
      reviewer: providerAzureReviewerSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureCreatePullPreview'),
      preview: providerAzureCreatePullPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullCreated'),
      pullRequest: providerAzurePullSummarySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureCompletePullPreview'),
      preview: providerAzureCompletePullPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzurePullCompleted'),
      pullRequest: providerAzurePullSummarySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureWorkItems'),
      page: providerAzureWorkItemPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureWorkItem'),
      workItem: providerAzureWorkItemDetailsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureWorkItemComments'),
      page: providerAzureWorkItemCommentsPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureWorkItemCommentPreview'),
      preview: providerAzureWorkItemCommentPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerAzureWorkItemCommentWritten'),
      comment: providerAzureWorkItemCommentSchema,
    })
    .strict(),
] as const;

export type AzureRequest = z.infer<(typeof azureRequests)[number]>;
export type AzureResult = z.infer<(typeof azureResults)[number]>;

const azureMethodNames = new Set<string>(azureRequests.map((schema) => schema.shape.method.value));
export function isAzureRequest(request: { method: string }): request is AzureRequest {
  return azureMethodNames.has(request.method);
}
