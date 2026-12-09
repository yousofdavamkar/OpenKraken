import { contextMenuRequests, contextMenuResults } from './context-menu.js';
export * from './context-menu.js';
import { sshKeyRequests, sshKeyResults } from './ssh-keys.js';
export * from './ssh-keys.js';
import { mergeDraftRequests, mergeDraftResults } from './merge-drafts.js';
export * from './merge-drafts.js';
import { pullDraftRequests, pullDraftResults } from './pull-drafts.js';
export * from './pull-drafts.js';
import type { HistoryPageReply, SnapshotBodies } from './page-transfer.js';
import {
  canCompactRef,
  isHexOid,
  objectIdPattern,
  packedRefKind,
  validCompactRef,
  validatePackedCompactRefs,
} from './compact-refs.js';
export {
  expandGitServiceResult,
  serializeLegacySnapshot,
  unpackCompactSnapshot,
  validatePackedCompactRefs,
} from './compact-refs.js';
import { crashReportingStateSchema } from './crash-reports.js';
import { updatesRequests, updatesStateSchema } from './updates.js';
export * from './updates.js';
import { diagnosticsRequests, diagnosticsStateSchema } from './diagnostics.js';
export * from './diagnostics.js';
import { repositoryLinkRequests, repositoryLinkSchema } from './repository-links.js';
export type { RepositoryLink } from './repository-links.js';
export * from './crash-reports.js';
import { activityRequests, activityStateSchema, activityEventSchema } from './activity.js';
import { repositoryTabRequests, repositoryTabsStateSchema } from './repository-tabs.js';
export * from './repository-tabs.js';
import { externalToolsRequests, externalToolsResults } from './external-tools.js';
export * from './external-tools.js';
import { aiRequests, aiResults } from './ai.js';
export * from './ai.js';
import { jiraRequests, jiraResults } from './jira.js';
export * from './jira.js';
import { agentStatusRequests, agentStatusResults, agentStatusEvents } from './agent-status.js';
export * from './agent-status.js';
import { userPreferencesRequests, userPreferencesResults } from './preferences.js';
export * from './preferences.js';
import { commitDraftRequests, commitDraftStateSchema } from './commit-drafts.js';
export * from './commit-drafts.js';
export * from './issue-drafts.js';
import { issueDraftRequests, issueDraftResults } from './issue-drafts.js';
import { reviewDraftRequests, reviewDraftResults } from './review-drafts.js';
export * from './review-drafts.js';
export * from './activity.js';
import {
  lfsRequests,
  lfsStateSchema,
  lfsTransferRequests,
  lfsPullPreviewSchema,
  lfsLocksSchema,
  lfsSetupPreviewSchema,
  lfsLockPreviewSchema,
  lfsUnlockPreviewSchema,
  lfsLockResultSchema,
  lfsUnlockResultSchema,
} from './lfs.js';
export * from './lfs.js';
import { commandIdSchema, commandUsageSchema, commandPreferencesSchema } from './commands.js';
import { terminalRequests, terminalEvents } from './terminal.js';
import {
  submoduleRequests,
  submoduleStateSchema,
  submoduleUpdatePreviewSchema,
  submoduleSyncPreviewSchema,
  submoduleAddPreviewSchema,
  submoduleRemovePreviewSchema,
} from './submodules.js';
export * from './submodules.js';
import {
  worktreeRequests,
  worktreeStateSchema,
  worktreeAddRequest,
  worktreePrunePreviewSchema,
} from './worktrees.js';
export * from './worktrees.js';
import { gitFlowRequests, gitFlowResults } from './gitflow.js';
export * from './gitflow.js';
export * from './terminal.js';
import {
  appearanceModeSchema,
  appearancePreferencesSchema,
  userThemeSchema,
} from './appearance.js';
export * from './appearance.js';
export * from './theme-colors.js';
export * from './commands.js';
import {
  providerBitbucketMergeabilityOptionsSchema,
  providerBitbucketMergeChecksSchema,
  providerBitbucketStatusesOptionsSchema,
  providerBitbucketStatusesPageSchema,
  providerBitbucketCommentsOptionsSchema,
  providerBitbucketCommentsPageSchema,
  providerBitbucketCommentIntentSchema,
  providerBitbucketCommentPreviewSchema,
  providerWriteBitbucketCommentSchema,
  providerBitbucketCommentWrittenSchema,
  providerBitbucketReviewIntentSchema,
  providerBitbucketReviewPreviewSchema,
  providerWriteBitbucketReviewSchema,
  providerBitbucketReviewWrittenSchema,
  providerBitbucketCreatePullIntentSchema,
  providerBitbucketCreatePullPreviewSchema,
  providerBitbucketCreatePullSchema,
  providerBitbucketMergeIntentSchema,
  providerBitbucketMergePreviewSchema,
  providerBitbucketMergePullSchema,
  providerBitbucketMergedSchema,
  providerBitbucketIssueIntentSchema,
  providerBitbucketIssueActionPreviewSchema,
  providerWriteBitbucketIssueSchema,
  bitbucketStartSchema,
  bitbucketChallengeSchema,
  providerBitbucketDcProjectPageSchema,
  providerBitbucketDcRepositoriesOptionsSchema,
  providerBitbucketDcPullDetailsSchema,
  providerBitbucketDcFilesOptionsSchema,
  providerBitbucketDcDiffOptionsSchema,
  providerBitbucketDcCommentsOptionsSchema,
  providerBitbucketDcCommentsPageSchema,
  providerBitbucketDcMergeabilitySchema,
  providerBitbucketDcCommentIntentSchema,
  providerBitbucketDcCommentPreviewSchema,
  providerWriteBitbucketDcCommentSchema,
  providerBitbucketDcCommentWrittenSchema,
  providerBitbucketDcReviewIntentSchema,
  providerBitbucketDcReviewPreviewSchema,
  providerWriteBitbucketDcReviewSchema,
  providerBitbucketDcReviewWrittenSchema,
  providerBitbucketDcCreatePullIntentSchema,
  providerBitbucketDcCreatePullPreviewSchema,
  providerBitbucketDcCreatePullSchema,
  providerBitbucketDcMergeIntentSchema,
  providerBitbucketDcMergePreviewSchema,
  providerBitbucketDcMergePullSchema,
} from './providers.js';
import {
  providerBitbucketFilesOptionsSchema,
  providerBitbucketFilesPageSchema,
  providerBitbucketDiffOptionsSchema,
  providerBitbucketDiffSchema,
} from './providers.js';
import { providerBitbucketPullDetailsSchema } from './providers.js';
import { z } from 'zod';
import {
  providerMergeRequestMergeStateSchema,
  providerMergeRequestMergeIntentSchema,
  providerMergeRequestMergePreviewSchema,
  providerMergeMergeRequestSchema,
  providerMergeRequestMergedSchema,
  providerMergeCreationIntentSchema,
  providerMergeCreationPreviewSchema,
  providerCreateMergeRequestSchema,
  providerMergeTemplatesSchema,
  providerMergeTemplateOptionsSchema,
  providerPollingPolicySchema,
  providerRetryAtSchema,
  providerPullChecksOptionsSchema,
  providerPullChecksPageSchema,
  providerWriteIssueSchema,
  providerIssueWriteResultSchema,
  providerGitLabIssueIntentSchema,
  providerGitLabIssueActionPreviewSchema,
  providerWriteGitLabIssueSchema,
  providerIssueActionPreviewSchema,
  providerIssueListOptionsSchema,
  providerIssueOptionsSchema,
  providerIssueCommentSchema,
  providerEditIssueCommentSchema,
  providerDeleteIssueCommentSchema,
  providerEditPullCommentSchema,
  providerDeletePullCommentSchema,
  providerPullThreadsOptionsSchema,
  providerPullThreadsPageSchema,
  providerPullThreadSchema,
  providerResolvePullThreadSchema,
  providerPullMergeQueueOptionsSchema,
  providerPullMergeQueueStateSchema,
  providerEnqueuePullRequestSchema,
  providerMergeQueueEntrySchema,
  providerNamespacePageSchema,
  providerForkRepositorySchema,
  providerMergeRequestVersionsSchema,
  providerMergeRequestVersionFilesOptionsSchema,
  providerMergeRequestVersionFilesSchema,
  providerIssueCommentsOptionsSchema,
  providerIssuePageSchema,
  providerIssueDetailsSchema,
  providerIssueCommentsPageSchema,
  providerMergePullSchema,
  providerMergePreviewSchema,
  providerMergeResultSchema,
  providerPullSummarySchema,
  providerPullSourceSchema,
  providerCreatePullSchema,
  providerPullRevisionSchema,
  providerPullTemplatesOptionsSchema,
  providerPullTemplateOptionsSchema,
  providerPullTemplatesSchema,
  providerPullTemplateSchema,
  providerCreateCommentSchema,
  providerPullCommentSchema,
  providerPullCommentsPageSchema,
  providerPullFilesOptionsSchema,
  providerPullFilesPageSchema,
  providerPullReviewsOptionsSchema,
  providerPullReviewsPageSchema,
  providerSubmitReviewSchema,
  providerPullReviewSchema,
  providerPullListOptionsSchema,
  providerPullOptionsSchema,
  providerPullPageSchema,
  providerPullDetailsSchema,
  providerMergeApprovalsSchema,
  providerMergeApprovalStateSchema,
  providerMergeApprovalOptionsSchema,
  providerMergeApprovalPreviewSchema,
  providerWriteMergeApprovalSchema,
  providerMergeDiscussionActionSchema,
  providerWriteMergeDiscussionSchema,
  providerMergeDiscussionPreviewSchema,
  providerMergeDiscussionWrittenSchema,
  providerMergeRequestDetailsSchema,
  providerMergeRequestDiscussionsOptionsSchema,
  providerMergeRequestDiscussionsPageSchema,
  providerMergePipelinesOptionsSchema,
  providerMergePipelinesPageSchema,
  providerMergePipelineJobsOptionsSchema,
  providerMergePipelineJobsPageSchema,
  providerMergeRequestFilesOptionsSchema,
  providerMergeRequestFilesPageSchema,
  providerAccountsSchema,
  providerGitCredentialSchema,
  providerRemoteTargetSchema,
  providerBitbucketWorkspacePageSchema,
  providerBitbucketRepositoriesOptionsSchema,
  providerRepositoryPageNumberSchema,
  providerRepositoryPageSchema,
  providerRepositorySchema,
  providerCreateRepositorySchema,
  personalRepositoryTargetSchema,
  providerConnectSchema,
  gitlabStartSchema,
  gitlabChallengeSchema,
  deviceStartSchema,
  deviceChallengeSchema,
} from './providers.js';
import { azureRequests, azureResults } from './azure.js';
export * from './azure.js';
export * from './providers.js';
export {
  providerPatchLines,
  bitbucketPatchLines,
  formatGitLabSuggestion,
  type ProviderPatchLine,
} from './provider-patch.js';

export const oidSchema = z.string().regex(objectIdPattern);
export const headSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('branch'), ref: z.string(), oid: oidSchema.optional() }).strict(),
  z.object({ kind: z.literal('detached'), oid: oidSchema }).strict(),
]);
// Intentionally strip mode (never passthrough): outbound rich ref records from the
// untrusted Git utility process strip extra keys rather than dropping the entire snapshot.
export const refSchema = z.object({
  name: z.string(),
  shortName: z.string(),
  kind: z.enum(['local', 'remote', 'tag', 'stash', 'other']),
  target: oidSchema,
  objectType: z.string(),
  peeled: oidSchema.optional(),
  peeledType: z.string(),
  isHead: z.boolean(),
  upstream: z
    .object({
      ref: z.string(),
      ahead: z.number().int().nonnegative(),
      behind: z.number().int().nonnegative(),
      gone: z.boolean(),
    })
    .strict()
    .optional(),
});
export const signatureSchema = z
  .object({
    name: z.string(),
    email: z.string(),
    time: z.number().int(),
    tzOffsetMin: z.number().int(),
  })
  .strict();
export const commitSchema = z
  .object({
    oid: oidSchema,
    parents: z.array(oidSchema),
    author: signatureSchema,
    committer: signatureSchema,
    summary: z.string(),
    body: z.string(),
    isStash: z.boolean(),
  })
  .strict();
function countKeys(obj: Record<string, unknown>) {
  let count = 0;
  for (const _ in obj) count++;
  return count;
}
function parseCommitValue(raw: unknown): z.infer<typeof commitSchema> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
  const rec = raw as Record<string, unknown>;
  if (
    !isHexOid(rec.oid) ||
    !Array.isArray(rec.parents) ||
    typeof rec.summary !== 'string' ||
    typeof rec.body !== 'string' ||
    typeof rec.isStash !== 'boolean'
  )
    return;
  const rawParents = rec.parents;
  for (let i = 0; i < rawParents.length; i++) {
    if (!isHexOid(rawParents[i])) return;
  }
  const authorRaw = rec.author;
  if (typeof authorRaw !== 'object' || authorRaw === null || Array.isArray(authorRaw)) return;
  const a = authorRaw as Record<string, unknown>;
  if (
    typeof a.name !== 'string' ||
    typeof a.email !== 'string' ||
    typeof a.time !== 'number' ||
    !Number.isSafeInteger(a.time) ||
    typeof a.tzOffsetMin !== 'number' ||
    !Number.isSafeInteger(a.tzOffsetMin)
  )
    return;
  const committerRaw = rec.committer;
  if (typeof committerRaw !== 'object' || committerRaw === null || Array.isArray(committerRaw))
    return;
  const c = committerRaw as Record<string, unknown>;
  if (
    typeof c.name !== 'string' ||
    typeof c.email !== 'string' ||
    typeof c.time !== 'number' ||
    !Number.isSafeInteger(c.time) ||
    typeof c.tzOffsetMin !== 'number' ||
    !Number.isSafeInteger(c.tzOffsetMin)
  )
    return;
  if (countKeys(rec) !== 7 || countKeys(a) !== 4 || countKeys(c) !== 4) return;
  if (
    Object.getPrototypeOf(rec) === Object.prototype &&
    Object.getPrototypeOf(a) === Object.prototype &&
    Object.getPrototypeOf(c) === Object.prototype
  ) {
    return rec as z.infer<typeof commitSchema>;
  }
  return {
    oid: rec.oid,
    parents: rawParents.slice() as string[],
    author: { name: a.name, email: a.email, time: a.time, tzOffsetMin: a.tzOffsetMin },
    committer: { name: c.name, email: c.email, time: c.time, tzOffsetMin: c.tzOffsetMin },
    summary: rec.summary,
    body: rec.body,
    isStash: rec.isStash,
  };
}
const commitListSchema = z.custom<unknown[]>(Array.isArray).transform((rows, ctx) => {
  const commits = new Array<z.infer<typeof commitSchema>>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const parsed = parseCommitValue(rows[i]);
    if (!parsed) {
      ctx.addIssue({ code: 'custom', path: [i], message: 'Invalid commit' });
      return z.NEVER;
    }
    commits[i] = parsed;
  }
  return commits;
});
export const statusEntrySchema = z
  .object({
    path: z.string(),
    pathBytes: z.string(),
    origPath: z.string().optional(),
    origPathBytes: z.string().optional(),
    index: z.string(),
    worktree: z.string(),
    submodule: z.string(),
    kind: z.enum(['ordinary', 'rename', 'untracked', 'ignored', 'conflict']),
    stages: z
      .object({ base: z.string(), ours: z.string(), theirs: z.string() })
      .strict()
      .optional(),
  })
  .strict();
export const statusSchema = z
  .object({
    entries: z.array(statusEntrySchema),
    ahead: z.number().int(),
    behind: z.number().int(),
    upstream: z.string().optional(),
  })
  .strict();
export const repositorySchema = z
  .object({
    id: z.string(),
    path: z.string(),
    gitDir: z.string(),
    commonDir: z.string(),
    isBare: z.boolean(),
    isShallow: z.boolean(),
    isSparse: z.boolean(),
    head: headSchema,
    state: z.enum([
      'clean',
      'merging',
      'rebasing',
      'rebasing-interactive',
      'cherry-picking',
      'reverting',
      'bisecting',
      'applying-mailbox',
    ]),
  })
  .strict();
export const operationStateSchema = z
  .object({
    kind: z.enum(['none', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'bisect']),
    token: z.string().regex(/^[0-9a-f]{64}$/),
    actions: z.array(z.enum(['continue', 'skip', 'abort'])),
    conflicts: z.number().int().nonnegative(),
    message: z.string().max(65536),
    originalHead: oidSchema.optional(),
    currentCommit: oidSchema.optional(),
    editStopped: z.boolean().optional(),
    branchRef: z.string().optional(),
    progress: z
      .object({ current: z.number().int().nonnegative(), total: z.number().int().positive() })
      .strict()
      .optional(),
  })
  .strict();
export type OperationState = z.infer<typeof operationStateSchema>;
export const operationActionSchema = z
  .object({
    action: z.enum(['continue', 'skip', 'abort']),
    token: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type OperationAction = z.infer<typeof operationActionSchema>;
export const mergePredictionSchema = z
  .object({
    head: oidSchema,
    target: oidSchema,
    tree: oidSchema,
    clean: z.boolean(),
    paths: z.array(z.object({ path: z.string(), pathBytes: z.string() }).strict()).max(10000),
  })
  .strict();
export type MergePrediction = z.infer<typeof mergePredictionSchema>;
export const resetSelectionSchema = z
  .object({ mode: z.enum(['soft', 'mixed', 'hard']), target: oidSchema })
  .strict();
export type ResetSelection = z.infer<typeof resetSelectionSchema>;
export const resetPreviewSchema = z
  .object({
    token: z.string().regex(/^[0-9a-f]{64}$/),
    head: headSchema,
    files: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
  })
  .strict();
export type ResetPreview = z.infer<typeof resetPreviewSchema>;
export const startOperationSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('merge'),
      mode: z.enum(['ff', 'ff-only', 'no-ff', 'squash']),
      target: oidSchema,
      revision: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal('rebase'),
      target: oidSchema,
      revision: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z
    .object({
      kind: z.enum(['cherry-pick', 'revert']),
      target: oidSchema,
      revision: z.string().regex(/^[0-9a-f]{64}$/),
      mainline: z.number().int().min(1).max(128).optional(),
    })
    .strict(),
]);
export type StartOperation = z.infer<typeof startOperationSchema>;
const rebaseMessageSchema = z
  .string()
  .max(65536)
  .refine((value) => !value.includes('\0') && new TextEncoder().encode(value).length <= 65536);
export const rebaseStepSchema = z
  .object({
    action: z.enum(['pick', 'reword', 'edit', 'squash', 'fixup', 'drop']),
    oid: oidSchema,
    newMessage: rebaseMessageSchema.optional(),
  })
  .strict()
  .refine(
    (step) => !['reword', 'squash'].includes(step.action) || !!step.newMessage?.trim(),
    'Reword and squash require a reviewed commit message',
  );
export const interactiveRebaseSchema = z
  .object({
    base: oidSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    steps: z.array(rebaseStepSchema).min(1).max(500),
  })
  .strict();
export const interactiveRebasePreviewSchema = z
  .object({
    base: oidSchema,
    head: headSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    commits: z
      .array(z.object({ oid: oidSchema, message: rebaseMessageSchema }).strict())
      .min(1)
      .max(500),
  })
  .strict();
export type InteractiveRebase = z.infer<typeof interactiveRebaseSchema>;
export type InteractiveRebasePreview = z.infer<typeof interactiveRebasePreviewSchema>;

export const graphViewSchema = z
  .object({
    hiddenRefs: z.array(z.string().min(1).max(1024)).max(10000),
    soloRef: z.string().min(1).max(1024).optional(),
    pinnedRef: z.string().min(1).max(1024).optional(),
  })
  .strict();
export type GraphView = z.infer<typeof graphViewSchema>;
/** Compile one membership lookup per graph view, shared by traversal and badge rendering. */
export function graphRefVisibility(view: GraphView): (name: string) => boolean {
  const { soloRef, hiddenRefs } = view;
  if (soloRef) return (name) => name === soloRef;
  if (!hiddenRefs.length) return () => true;
  const hidden = new Set(hiddenRefs);
  return (name) => !hidden.has(name);
}

export const snapshotSchema = z
  .object({
    view: graphViewSchema,
    worktrees: worktreeStateSchema.optional(),
    pinnedOid: oidSchema.optional(),
    repository: repositorySchema,
    refs: z.array(refSchema),
    status: statusSchema,
    commits: commitListSchema,
    hasMore: z.boolean(),
    cursor: z.string().uuid(),
    elapsedMs: z.number(),
  })
  .strict();
const requestId = z.string().uuid();
const historyRequests = [
  z
    .object({
      id: requestId,
      method: z.literal('page'),
      repoId: z.string().regex(/^[0-9a-f]{64}$/),
      cursor: z.string().uuid(),
      offset: z.number().int().nonnegative(),
      count: z.number().int().min(1).max(5000),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('search'),
      repoId: z.string().regex(/^[0-9a-f]{64}$/),
      cursor: z.string().uuid(),
      query: z.string().trim().min(1).max(200),
    })
    .strict(),
] as const;
const repoIdSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const commitOptionsSchema = z
  .object({
    message: z.string().min(1).max(65536),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    amend: z.boolean().optional(),
    sign: z.boolean().optional(),
  })
  .strict();
export type CommitOptions = z.infer<typeof commitOptionsSchema>;
export const workingStateSchema = z
  .object({
    operation: operationStateSchema.optional(),
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    messageTemplate: z.string().optional(),
    amendMessage: z.string().optional(),
    signing: z.boolean().optional(),
    commitWarning: z.string().optional(),
    status: statusSchema,
    head: headSchema,
    undo: z.object({ id: requestId, label: z.string() }).strict().optional(),
    redo: z.object({ id: requestId, label: z.string() }).strict().optional(),
  })
  .strict();
export type WorkingState = z.infer<typeof workingStateSchema>;
const pathBytesSchema = z
  .string()
  .min(1)
  .max(65536)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);
export const conflictVersionSchema = z
  .object({
    oid: oidSchema,
    mode: z.enum(['100644', '100755', '120000', '160000']),
    bytes: z.number().int().nonnegative(),
    text: z
      .string()
      .max(2 * 1024 * 1024)
      .optional(),
    binary: z.boolean(),
  })
  .strict();
export const conflictPreviewSchema = z
  .object({
    path: z.string(),
    pathBytes: pathBytesSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    base: conflictVersionSchema.optional(),
    ours: conflictVersionSchema.optional(),
    theirs: conflictVersionSchema.optional(),
    working: z
      .object({
        text: z
          .string()
          .max(2 * 1024 * 1024)
          .optional(),
        bytes: z.number().int().nonnegative(),
        kind: z.enum(['file', 'symlink', 'missing', 'submodule']),
      })
      .strict(),
    editable: z.boolean(),
    externalTool: z.string().max(128).optional(),
    operation: operationStateSchema.shape.kind,
  })
  .strict();
export type ConflictPreview = z.infer<typeof conflictPreviewSchema>;
export const resolveConflictSchema = z.discriminatedUnion('choice', [
  z
    .object({
      pathBytes: pathBytesSchema,
      token: z.string().regex(/^[0-9a-f]{64}$/),
      choice: z.literal('output'),
      text: z.string().max(2 * 1024 * 1024),
    })
    .strict(),
  z
    .object({
      pathBytes: pathBytesSchema,
      token: z.string().regex(/^[0-9a-f]{64}$/),
      choice: z.enum(['ours', 'theirs', 'delete', 'external']),
    })
    .strict(),
]);
export type ResolveConflict = z.infer<typeof resolveConflictSchema>;
export const diffSideSchema = z.enum(['worktree', 'index']);
export const changedFileSchema = z
  .object({
    path: z.string(),
    pathBytes: pathBytesSchema,
    oldPath: z.string().optional(),
    oldPathBytes: pathBytesSchema.optional(),
    newPath: z.string().optional(),
    newPathBytes: pathBytesSchema.optional(),
    oldMode: z.string().regex(/^[0-7]{6}$/),
    newMode: z.string().regex(/^[0-7]{6}$/),
    oldOid: oidSchema.optional(),
    newOid: oidSchema.optional(),
    status: z.enum(['added', 'modified', 'deleted', 'renamed', 'copied', 'typechange']),
    similarity: z.number().int().min(0).max(100).optional(),
  })
  .strict();
export const commitSignatureCodeSchema = z.enum(['G', 'B', 'U', 'X', 'Y', 'R', 'E', 'N']);
export const commitSignatureStatusSchema = z.enum([
  'valid',
  'bad',
  'unknown-validity',
  'expired',
  'expired-key',
  'revoked-key',
  'cannot-check',
  'unsigned',
]);
export const commitSignatureTrustSchema = z.enum([
  'ultimate',
  'fully',
  'marginal',
  'never',
  'undefined',
]);
export const commitSignatureSchema = z
  .object({
    code: commitSignatureCodeSchema,
    status: commitSignatureStatusSchema,
    signer: z.string().max(1024).optional(),
    keyId: z.string().max(256).optional(),
    fingerprint: z.string().max(256).optional(),
    trust: commitSignatureTrustSchema.optional(),
  })
  .strict();
export type CommitSignature = z.infer<typeof commitSignatureSchema>;
export const commitFilesSchema = z
  .object({
    commit: oidSchema,
    parent: oidSchema.optional(),
    parents: z.array(oidSchema).max(1024),
    files: z.array(changedFileSchema).max(10000),
    signature: commitSignatureSchema.optional(),
  })
  .strict();
export type ChangedFile = z.infer<typeof changedFileSchema>;
export type CommitFiles = z.infer<typeof commitFilesSchema>;
export const patchOptionsSchema = z
  .object({
    pathBytes: pathBytesSchema,
    side: diffSideSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    lines: z.array(z.number().int().nonnegative()).min(1).max(10000),
  })
  .strict();
export type PatchOptions = z.infer<typeof patchOptionsSchema>;
export const discardLinesOptionsSchema = z
  .object({
    pathBytes: pathBytesSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    lines: z.array(z.number().int().nonnegative()).min(1).max(10000),
  })
  .strict();
export type DiscardLinesOptions = z.infer<typeof discardLinesOptionsSchema>;
export const discoveredRepositorySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(1024),
    relativePath: z.string().min(1).max(32768),
    path: z.string().min(1).max(32768),
  })
  .strict();
export type DiscoveredRepository = z.infer<typeof discoveredRepositorySchema>;
export const workingDiffSchema = z
  .object({
    path: z.string(),
    pathBytes: pathBytesSchema,
    side: diffSideSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    oldExists: z.boolean(),
    newExists: z.boolean(),
    oldMode: z.string(),
    newMode: z.string(),
    binary: z.boolean(),
    partialReason: z.string().optional(),
    hunks: z.array(
      z
        .object({
          oldStart: z.number(),
          oldLines: z.number(),
          newStart: z.number(),
          newLines: z.number(),
          header: z.string(),
          lines: z.array(
            z
              .object({
                id: z.number().int(),
                kind: z.enum(['context', 'add', 'del']),
                text: z.string(),
                oldNo: z.number().optional(),
                newNo: z.number().optional(),
                noNewline: z.boolean().optional(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
export type WorkingDiff = z.infer<typeof workingDiffSchema>;
export const blameOptionsSchema = z
  .object({ commit: oidSchema, pathBytes: pathBytesSchema })
  .strict();
export const blameLineSchema = z
  .object({
    oid: oidSchema,
    originalLine: z.number().int().positive(),
    line: z.number().int().positive(),
    author: z.string(),
    email: z.string(),
    time: z.number().int(),
    summary: z.string(),
    text: z.string(),
  })
  .strict();
export type BlameOptions = z.infer<typeof blameOptionsSchema>;
export type BlameLine = z.infer<typeof blameLineSchema>;
export const fileHistoryOptionsSchema = z
  .object({
    commit: oidSchema,
    pathBytes: pathBytesSchema,
    offset: z.number().int().min(0).max(10000).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();
export const fileHistoryEntrySchema = z
  .object({
    oid: oidSchema,
    author: z.string(),
    time: z.number().int(),
    summary: z.string(),
    path: z.string(),
    pathBytes: pathBytesSchema,
    status: z.enum(['A', 'M', 'D', 'R', 'C', 'T']),
  })
  .strict();
export const fileHistoryPageSchema = z
  .object({
    entries: z.array(fileHistoryEntrySchema).max(200),
    truncated: z.boolean().optional(),
    nextOffset: z.number().int().nonnegative().optional(),
  })
  .strict();
export type FileHistoryOptions = z.infer<typeof fileHistoryOptionsSchema>;
export type FileHistoryEntry = z.infer<typeof fileHistoryEntrySchema>;
export type FileHistoryPage = z.infer<typeof fileHistoryPageSchema>;
export const MAX_TRACKED_FILES = 50000;
export const trackedFileEntrySchema = z
  .object({
    path: z.string().min(1).max(32768),
    pathBytes: pathBytesSchema,
  })
  .strict();
export const trackedFilesResultSchema = z
  .object({
    files: z.array(trackedFileEntrySchema).max(MAX_TRACKED_FILES),
    truncated: z.boolean(),
  })
  .strict();
export type TrackedFileEntry = z.infer<typeof trackedFileEntrySchema>;
export type TrackedFilesResult = z.infer<typeof trackedFilesResultSchema>;
export const textEncodingSchema = z.enum([
  'UTF-8',
  'UTF-16LE',
  'UTF-16BE',
  'Shift_JIS',
  'EUC-JP',
  'EUC-KR',
  'GB18030',
  'Big5',
  'windows-1252',
  'windows-1251',
  'ISO-8859-1',
]);
export type TextEncoding = z.infer<typeof textEncodingSchema>;
export const whitespaceSchema = z.enum(['exact', 'all', 'changes', 'eol']);
export const workingFileOptionsSchema = z.object({ pathBytes: pathBytesSchema }).strict();
export const workingFileSchema = z
  .object({
    path: z.string(),
    pathBytes: pathBytesSchema,
    text: z.string().max(2097152),
    encoding: textEncodingSchema,
    bom: z.boolean(),
    newline: z.enum(['lf', 'crlf', 'cr', 'mixed']),
    token: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export const saveWorkingFileSchema = z
  .object({
    pathBytes: pathBytesSchema,
    token: z.string().regex(/^[0-9a-f]{64}$/),
    text: z
      .string()
      .max(2097152)
      .refine((value) => !value.includes('\0')),
  })
  .strict();
export const workingFileDraftSchema = z
  .object({
    token: workingFileSchema.shape.token,
    text: saveWorkingFileSchema.shape.text,
    newline: z.enum(['', 'lf', 'crlf', 'cr']),
  })
  .strict();
const conflictChunkChoicesSchema = z
  .array(
    z
      .object({
        index: z.number().int().min(0).max(1999),
        ours: z
          .string()
          .max(10000)
          .regex(/^[01]*$/),
        theirs: z
          .string()
          .max(10000)
          .regex(/^[01]*$/),
      })
      .strict(),
  )
  .max(2000)
  .refine(
    (choices) =>
      new Set(choices.map((choice) => choice.index)).size === choices.length &&
      choices.reduce((total, choice) => total + choice.ours.length + choice.theirs.length, 0) <=
        20000,
  );
export const conflictDraftSchema = z
  .object({
    editor: z.literal('conflict'),
    token: workingFileSchema.shape.token,
    // Unresolved chunks can contain all three 2 MiB stages and up to 2,000 marker blocks.
    text: z
      .string()
      .max(3 * 2 * 1024 * 1024 + 2000 * 64)
      .refine((text) => !text.includes('\0')),
    choices: conflictChunkChoicesSchema.nullable(),
  })
  .strict();
export type ConflictDraft = z.infer<typeof conflictDraftSchema>;
export const fileEditorDraftSchema = z.union([workingFileDraftSchema, conflictDraftSchema]);
export type FileEditorDraft = z.infer<typeof fileEditorDraftSchema>;
export type WorkingFileDraft = z.infer<typeof workingFileDraftSchema>;
export type WorkingFileOptions = z.infer<typeof workingFileOptionsSchema>;
export type WorkingFile = z.infer<typeof workingFileSchema>;
export type SaveWorkingFile = z.infer<typeof saveWorkingFileSchema>;
export const commitComparisonOptionsSchema = z
  .object({
    commit: oidSchema,
    parent: oidSchema.optional(),
    pathBytes: pathBytesSchema,
    whitespace: whitespaceSchema.optional(),
    encoding: textEncodingSchema.optional(),
    allowLarge: z.boolean().optional(),
  })
  .strict();
export const workingComparisonOptionsSchema = commitComparisonOptionsSchema
  .omit({ commit: true, parent: true })
  .extend({ side: diffSideSchema })
  .strict();
export type WorkingComparisonOptions = z.infer<typeof workingComparisonOptionsSchema>;
export const fileVersionSchema = z
  .object({
    kind: z.enum(['missing', 'text', 'binary', 'submodule', 'large', 'image', 'lfs']),
    oid: oidSchema.optional(),
    mode: z.string().regex(/^[0-7]{6}$/),
    bytes: z.number().int().nonnegative(),
    text: z.string().optional(),
    encoding: z.string().optional(),
    lines: z.number().int().nonnegative().optional(),
    lfs: z
      .object({
        oid: z.string().regex(/^[0-9a-f]{64}$/),
        size: z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/),
      })
      .strict()
      .optional(),
    image: z
      .object({
        mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
        width: z.number().int().positive().max(16384),
        height: z.number().int().positive().max(16384),
        base64: z.string().max(27962028),
      })
      .strict()
      .optional(),
  })
  .strict();
export const fileComparisonSchema = z
  .object({
    file: changedFileSchema,
    oldVersion: fileVersionSchema,
    newVersion: fileVersionSchema,
    whitespace: whitespaceSchema,
    hunks: workingDiffSchema.shape.hunks,
    guard: z
      .object({
        reason: z.enum(['bytes', 'lines']),
        limit: z.number().int().positive(),
        canLoad: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CommitComparisonOptions = z.infer<typeof commitComparisonOptionsSchema>;
export type FileVersion = z.infer<typeof fileVersionSchema>;
export type FileComparison = z.infer<typeof fileComparisonSchema>;
export const discardPreviewSchema = z
  .object({
    token: z.string().regex(/^[0-9a-f]{64}$/),
    paths: z.array(z.string()),
    bytes: z.number().nonnegative(),
  })
  .strict();
export type DiscardPreview = z.infer<typeof discardPreviewSchema>;
export const referenceOptionsSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('deleteBranch'),
      name: z.string().min(1).max(1024),
      expected: oidSchema,
      force: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('setUpstream'),
      name: z.string().min(1).max(1024),
      expected: oidSchema,
      upstream: z.string().min(1).max(1024).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('renameBranch'),
      name: z.string().min(1).max(1024),
      newName: z.string().min(1).max(1024),
      expected: oidSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('checkoutBranch'),
      name: z.string().min(1).max(1024),
      expected: oidSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('createBranch'),
      name: z.string().min(1).max(1024),
      target: oidSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('createTag'),
      name: z.string().min(1).max(1024),
      target: oidSchema,
      message: z.string().max(65536).optional(),
      sign: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('deleteTag'),
      name: z.string().min(1).max(1024),
      expected: oidSchema,
    })
    .strict(),
]);
export type ReferenceOptions = z.infer<typeof referenceOptionsSchema>;
export const remoteStateSchema = z
  .object({
    token: z.string().regex(/^[0-9a-f]{64}$/),
    remotes: z.array(
      z
        .object({ name: z.string(), urls: z.array(z.string()), pushUrls: z.array(z.string()) })
        .strict(),
    ),
  })
  .strict();
export type RemoteState = z.infer<typeof remoteStateSchema>;
export const remoteNameSchema = z
  .string()
  .min(1)
  .max(1024)
  // eslint-disable-next-line no-control-regex -- Reject control bytes at the IPC boundary.
  .regex(/^[^-\s][^\s\x00-\x1f\x7f]*$/);
const remoteUrlSchema = z
  .string()
  .min(1)
  .max(32768)
  // eslint-disable-next-line no-control-regex -- Reject control bytes at the IPC boundary.
  .regex(/^[^-\x00-\x1f\x7f][^\x00-\x1f\x7f]*$/);
export const cloneOptionsSchema = z
  .object({
    url: remoteUrlSchema,
    branch: z.string().min(1).max(1024).optional(),
    depth: z.number().int().min(1).max(1000000).optional(),
    filter: z.literal('blob:none').optional(),
    sparse: z
      .array(
        z
          .string()
          .min(1)
          .max(1024)
          .refine(
            (path) =>
              !path.startsWith('/') &&
              !path
                .split('/')
                .some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase())) &&
              [...path].every((char) => char.charCodeAt(0) >= 32 && char !== '\\' && char !== ':'),
            'Use repository-relative directories separated by /',
          ),
      )
      .max(1000)
      .optional(),
  })
  .strict();
export type CloneOptions = z.infer<typeof cloneOptionsSchema>;
const remoteTokenSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const pullOptionsSchema = z
  .object({ mode: z.enum(['ff-only', 'merge', 'rebase']), revision: remoteTokenSchema })
  .strict();
export type PullOptions = z.infer<typeof pullOptionsSchema>;
export const remoteOptionsSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('add'),
      name: remoteNameSchema,
      url: remoteUrlSchema,
      token: remoteTokenSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('setUrl'),
      name: remoteNameSchema,
      url: remoteUrlSchema,
      push: z.boolean().optional(),
      token: remoteTokenSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('rename'),
      name: remoteNameSchema,
      newName: remoteNameSchema,
      token: remoteTokenSchema,
    })
    .strict(),
  z
    .object({ action: z.literal('remove'), name: remoteNameSchema, token: remoteTokenSchema })
    .strict(),
]);
export type RemoteOptions = z.infer<typeof remoteOptionsSchema>;
const pushRefSchema = z
  .string()
  .min(11)
  .max(1024)
  .regex(/^refs\/(heads|tags)\/.+/);
export const pushSelectionSchema = z
  .object({ name: remoteNameSchema, source: pushRefSchema, destination: pushRefSchema })
  .strict();
export type PushSelection = z.infer<typeof pushSelectionSchema>;
export const pushPlanSchema = pushSelectionSchema
  .extend({
    sourceOid: oidSchema,
    remoteOid: oidSchema.nullable(),
    token: remoteTokenSchema,
    url: z.string(),
  })
  .strict();
export type PushPlan = z.infer<typeof pushPlanSchema>;
export const pushOptionsSchema = z
  .object({ plan: pushPlanSchema, force: z.boolean().optional(), upstream: z.boolean().optional() })
  .strict();
export type PushOptions = z.infer<typeof pushOptionsSchema>;
export const deleteRemoteSelectionSchema = z
  .object({ name: remoteNameSchema, destination: pushRefSchema })
  .strict();
export type DeleteRemoteSelection = z.infer<typeof deleteRemoteSelectionSchema>;
export const deleteRemotePlanSchema = deleteRemoteSelectionSchema
  .extend({ remoteOid: oidSchema, token: remoteTokenSchema, url: z.string() })
  .strict();
export type DeleteRemotePlan = z.infer<typeof deleteRemotePlanSchema>;

export const stashStateSchema = z
  .object({
    token: remoteTokenSchema,
    entries: z
      .array(
        z
          .object({
            oid: oidSchema,
            selector: z.string().regex(/^stash@\{[0-9]+\}$/),
            subject: z.string(),
          })
          .strict(),
      )
      .max(10000),
  })
  .strict();
export type StashState = z.infer<typeof stashStateSchema>;
export const stashPushOptionsSchema = z
  .object({
    revision: remoteTokenSchema,
    message: z.string().max(4096).optional(),
    includeUntracked: z.boolean().optional(),
    stagedOnly: z.boolean().optional(),
    paths: z.array(pathBytesSchema).min(1).max(10000).optional(),
  })
  .strict()
  .refine(
    (value) => !(value.stagedOnly && value.includeUntracked),
    'Staged-only and untracked modes cannot be combined',
  );
export type StashPushOptions = z.infer<typeof stashPushOptionsSchema>;
const stashSelectionSchema = z.object({
  selector: z.string().regex(/^stash@\{[0-9]+\}$/),
  oid: oidSchema,
  token: remoteTokenSchema,
});
export const stashActionOptionsSchema = z.discriminatedUnion('action', [
  stashSelectionSchema
    .extend({ action: z.enum(['apply', 'pop']), restoreIndex: z.boolean().optional() })
    .strict(),
  stashSelectionSchema.extend({ action: z.literal('drop') }).strict(),
  stashSelectionSchema
    .extend({
      action: z.literal('rename'),
      message: z
        .string()
        .trim()
        .min(1)
        .max(4096)
        .refine((message) => !message.includes('\0'), 'Invalid stash message'),
    })
    .strict(),
]);
export type StashActionOptions = z.infer<typeof stashActionOptionsSchema>;
const authenticationAnswer = z
  .object({
    id: requestId,
    method: z.literal('answerPrompt'),
    requestId,
    promptId: requestId,
    answer: z
      .string()
      .max(4096)
      .refine((value) => !/[\r\n]/.test(value) && !value.includes('\0'), 'Use a single-line answer')
      .nullable(),
  })
  .strict();
export const editorTextSchema = z
  .string()
  .max(1048576)
  .refine((text) => !text.includes('\0') && new TextEncoder().encode(text).length <= 1048576);
export const nativeDraftEntrySchema = z
  .object({
    editor: z.literal('git'),
    promptId: requestId,
    path: z.string().min(1).max(16384),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type NativeDraftEntry = z.infer<typeof nativeDraftEntrySchema>;
export const editorWrittenSchema = z
  .object({
    type: z.literal('editorDocumentWritten'),
    id: requestId,
    promptId: requestId,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const editorAnswer = z
  .object({
    id: requestId,
    method: z.literal('answerEditor'),
    requestId,
    promptId: requestId,
    text: editorTextSchema.nullable(),
  })
  .strict();
export const providerGitOperationSchema = z.discriminatedUnion('method', [
  z
    .object({
      method: z.literal('deleteRemotePreview'),
      repoId: repoIdSchema,
      selection: deleteRemoteSelectionSchema,
      revision: remoteTokenSchema,
    })
    .strict(),
  z
    .object({
      method: z.literal('deleteRemote'),
      repoId: repoIdSchema,
      plan: deleteRemotePlanSchema,
    })
    .strict(),
  z
    .object({
      method: z.literal('pull'),
      repoId: repoIdSchema,
      options: pullOptionsSchema,
      revision: remoteTokenSchema,
    })
    .strict(),
  z
    .object({
      method: z.literal('fetch'),
      repoId: repoIdSchema,
      name: remoteNameSchema,
      revision: remoteTokenSchema,
    })
    .strict(),
  z
    .object({
      method: z.literal('pushPreview'),
      repoId: repoIdSchema,
      selection: pushSelectionSchema,
      revision: remoteTokenSchema,
    })
    .strict(),
  z
    .object({ method: z.literal('push'), repoId: repoIdSchema, options: pushOptionsSchema })
    .strict(),
]);
const workingRequests = [
  ...worktreeRequests,
  ...gitFlowRequests,
  ...submoduleRequests,
  ...lfsRequests,
  ...lfsTransferRequests,
  z
    .object({
      id: requestId,
      method: z.literal('providerPullPreview'),
      repoId: repoIdSchema,
      options: pullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingComparison'),
      repoId: repoIdSchema,
      options: workingComparisonOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingFile'),
      repoId: repoIdSchema,
      options: workingFileOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('saveWorkingFile'),
      repoId: repoIdSchema,
      options: saveWorkingFileSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('blame'),
      repoId: repoIdSchema,
      options: blameOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('fileHistory'),
      repoId: repoIdSchema,
      options: fileHistoryOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('trackedFiles'),
      repoId: repoIdSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('commitComparison'),
      repoId: repoIdSchema,
      options: commitComparisonOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('commitFiles'),
      repoId: repoIdSchema,
      oid: oidSchema,
      parent: oidSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('deleteRemotePreview'),
      repoId: repoIdSchema,
      selection: deleteRemoteSelectionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('deleteRemote'),
      repoId: repoIdSchema,
      plan: deleteRemotePlanSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('pull'),
      repoId: repoIdSchema,
      options: pullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('stashAction'),
      repoId: repoIdSchema,
      options: stashActionOptionsSchema,
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('stashes'), repoId: repoIdSchema }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('stashPush'),
      repoId: repoIdSchema,
      options: stashPushOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('pushPreview'),
      repoId: repoIdSchema,
      selection: pushSelectionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('push'),
      repoId: repoIdSchema,
      options: pushOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('fetch'),
      repoId: repoIdSchema,
      name: remoteNameSchema,
      background: z.boolean().optional(),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('remotes'), repoId: repoIdSchema }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('remote'),
      repoId: repoIdSchema,
      options: remoteOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('reference'),
      repoId: repoIdSchema,
      options: referenceOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('discardPreview'),
      repoId: repoIdSchema,
      paths: z.array(pathBytesSchema).min(1).max(10000),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('discard'),
      repoId: repoIdSchema,
      paths: z.array(pathBytesSchema).min(1).max(10000),
      token: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('diff'),
      repoId: repoIdSchema,
      pathBytes: pathBytesSchema,
      side: diffSideSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('patch'),
      repoId: repoIdSchema,
      options: patchOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('discardLines'),
      repoId: repoIdSchema,
      options: discardLinesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('commit'),
      repoId: repoIdSchema,
      options: commitOptionsSchema,
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('workingState'), repoId: repoIdSchema }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('conflictPreview'),
      repoId: repoIdSchema,
      pathBytes: pathBytesSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('resolveConflict'),
      repoId: repoIdSchema,
      options: resolveConflictSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('mergePrediction'),
      repoId: repoIdSchema,
      head: oidSchema,
      target: oidSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('resetPreview'),
      repoId: repoIdSchema,
      selection: resetSelectionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('reset'),
      repoId: repoIdSchema,
      selection: resetSelectionSchema,
      token: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('startOperation'),
      repoId: repoIdSchema,
      options: startOperationSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('interactiveRebasePreview'),
      repoId: repoIdSchema,
      base: oidSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('interactiveRebase'),
      repoId: repoIdSchema,
      options: interactiveRebaseSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('operationAction'),
      repoId: repoIdSchema,
      options: operationActionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('files'),
      repoId: repoIdSchema,
      action: z.enum(['stage', 'unstage']),
      paths: z.array(pathBytesSchema).min(1).max(10000),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('undo'),
      repoId: repoIdSchema,
      redo: z.boolean().optional(),
    })
    .strict(),
] as const;
export const requestSchema = z.discriminatedUnion('method', [
  ...updatesRequests,
  ...diagnosticsRequests,
  ...repositoryLinkRequests,
  z
    .object({
      id: requestId,
      method: z.literal('rendererFailure'),
      reason: z.enum(['unhandled-exception', 'unhandled-rejection']),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('crashReporting') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('crashReportingSave'),
      enabled: z.boolean(),
      revision: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable(),
    })
    .strict(),
  ...commitDraftRequests,
  ...reviewDraftRequests,
  ...issueDraftRequests,
  ...pullDraftRequests,
  ...mergeDraftRequests,
  z
    .object({
      id: requestId,
      method: z.literal('nativeDraftWrite'),
      requestId,
      promptId: requestId,
      text: editorTextSchema.nullable(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('nativeDraftDismiss'),
      requestId,
      promptId: requestId,
      discard: z.boolean(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('nativeDraftCandidates'),
      requestId,
      promptId: requestId,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('nativeDraftRead'),
      repoId: repoIdSchema,
      promptId: requestId,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('nativeDraftRemove'),
      repoId: repoIdSchema,
      promptId: requestId,
      revision: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingDraftList'),
      repoId: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingDraftOpen'),
      editor: z.literal('conflict').optional(),
      preview: z.literal(true).optional(),
      repoId: z.string().min(1).max(128),
      pathBytes: pathBytesSchema,
      session: requestId,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingDraftWrite'),
      session: requestId,
      draft: fileEditorDraftSchema.nullable(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('workingDraftClose'),
      session: requestId,
      discard: z.boolean(),
    })
    .strict(),
  ...activityRequests,
  ...repositoryTabRequests,
  ...contextMenuRequests,
  ...externalToolsRequests,
  ...aiRequests,
  ...jiraRequests,
  ...agentStatusRequests,
  ...userPreferencesRequests,
  worktreeAddRequest,
  ...terminalRequests,
  z
    .object({
      id: requestId,
      method: z.literal('commandContext'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      available: z.array(commandIdSchema).max(64),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('commandPreferences') }).strict(),
  z.object({ id: requestId, method: z.literal('appearancePreferences') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('appearanceSave'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      mode: appearanceModeSchema,
      custom: userThemeSchema.nullable().optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('commandKeymapSave'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      keymap: z.string().max(32768),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('commandPreferencesMigrate'),
      keymap: z.string().max(32768),
      usage: commandUsageSchema,
    })
    .strict(),
  z
    .object({ id: requestId, method: z.literal('commandInvoked'), command: commandIdSchema })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergePreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergePull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPreviewPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullSourceSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerCreatePull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerCreatePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullTemplates'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullTemplatesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullTemplate'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullTemplateOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullComments'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullReviewsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerCreateComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerCreateCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerEditPullComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerEditPullCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDeletePullComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerDeletePullCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullThreads'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullThreadsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerResolvePullThread'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerResolvePullThreadSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullMergeQueue'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullMergeQueueOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerEnqueuePullRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerEnqueuePullRequestSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerEditIssueComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerEditIssueCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDeleteIssueComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerDeleteIssueCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssueTemplates'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullTemplatesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssueTemplate'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeTemplateOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestVersions'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestVersionFiles'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeRequestVersionFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerNamespaces'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      page: providerRepositoryPageNumberSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerForkRepository'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerForkRepositorySchema,
    })
    .strict(),
  ...sshKeyRequests,
  z
    .object({
      id: requestId,
      method: z.literal('providerPullChecks'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullChecksOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteIssue'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteIssueSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGitLabIssueActionPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerGitLabIssueIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteGitLabIssue'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteGitLabIssueSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssueActionPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerIssueOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssues'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerIssueListOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssue'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerIssueOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerIssueComments'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerIssueCommentsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullFiles'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullReviews'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullReviewsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerSubmitReview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerSubmitReviewSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullRequests'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullListOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPullRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestMergeState'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestMergePreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeRequestMergeIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestMerge'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeMergeRequestSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPreviewMergeCreation'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeCreationIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerCreateMergeRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerCreateMergeRequestSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeTemplates'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullTemplatesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeTemplate'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeTemplateOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeApprovals'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeApprovalPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeApprovalOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteMergeApproval'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteMergeApprovalSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeDiscussionPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeDiscussionActionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteMergeDiscussion'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteMergeDiscussionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullFiles'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullDiff'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDiffOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullMergeability'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketMergeabilityOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullStatuses'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketStatusesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullComments'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketCommentsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPullRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketCommentPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketCommentIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteBitbucketComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteBitbucketCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketReviewPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketReviewIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteBitbucketReview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteBitbucketReviewSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPreviewBitbucketPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketCreatePullIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerCreateBitbucketPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketCreatePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketMergePreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketMergeIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeBitbucketPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketMergePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketIssueActionPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketIssueIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteBitbucketIssue'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteBitbucketIssueSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketStart'),
      options: bitbucketStartSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketPoll'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketOpen'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketCancel'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcProjects'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      page: providerRepositoryPageNumberSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcRepositories'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcRepositoriesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcPullRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcPullFiles'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcPullDiff'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcDiffOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcPullComments'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcCommentsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcPullMergeability'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcCommentPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcCommentIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteBitbucketDcComment'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteBitbucketDcCommentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcReviewPreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcReviewIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerWriteBitbucketDcReview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerWriteBitbucketDcReviewSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPreviewBitbucketDcPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcCreatePullIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerCreateBitbucketDcPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcCreatePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketDcMergePreview'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcMergeIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeBitbucketDcPull'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketDcMergePullSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequest'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerPullOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestPipelines'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergePipelinesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestPipelineJobs'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergePipelineJobsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestFiles'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeRequestFilesOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerMergeRequestDiscussions'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerMergeRequestDiscussionsOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGit'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      operation: providerGitOperationSchema,
    })
    .strict(),
  ...azureRequests,
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketWorkspaces'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      page: providerRepositoryPageNumberSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerBitbucketRepositories'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      options: providerBitbucketRepositoriesOptionsSchema,
    })
    .strict(),
  z.strictObject({
    id: requestId,
    method: z.literal('providerInspectRepository'),
    accountId: z.string().regex(/^[0-9a-f]{64}$/),
    target: personalRepositoryTargetSchema,
  }),
  z.strictObject({
    id: requestId,
    method: z.literal('providerCreateRepository'),
    accountId: z.string().regex(/^[0-9a-f]{64}$/),
    options: providerCreateRepositorySchema,
  }),
  z
    .object({
      id: requestId,
      method: z.literal('providerRepositories'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
      page: providerRepositoryPageNumberSchema,
    })
    .strict(),
  z
    .object({ id: requestId, method: z.literal('providerGitLabStart'), options: gitlabStartSchema })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGitLabPoll'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGitLabOpen'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGitLabCancel'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({ id: requestId, method: z.literal('providerDeviceStart'), options: deviceStartSchema })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDevicePoll'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDeviceCancel'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDeviceOpen'),
      challengeId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerVerify'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('providerAccounts') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerPollingPolicy'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z
    .object({ id: requestId, method: z.literal('providerConnect'), options: providerConnectSchema })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerDisconnect'),
      accountId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  authenticationAnswer,
  editorAnswer,
  z
    .object({
      id: requestId,
      method: z.literal('clone'),
      options: cloneOptionsSchema,
      providerAccountId: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
    })
    .strict(),
  ...workingRequests,
  z
    .object({
      id: requestId,
      method: z.literal('appearance'),
      remoteAvatars: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('avatars'),
      emails: z.array(z.string().max(320)).max(100),
    })
    .strict(),
  ...historyRequests,
  z.object({ id: requestId, method: z.literal('open') }).strict(),
  // Reopens a repository this session already opened; the main process owns its path.
  z
    .object({
      id: requestId,
      method: z.literal('reopenRepository'),
      repoId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  // Opens a repository discovered in this session; the main process owns its path.
  z
    .object({
      id: requestId,
      method: z.literal('openDiscoveredRepository'),
      discoveryId: z.string().uuid(),
    })
    .strict(),
  z
    .object({ id: requestId, method: z.literal('init'), branch: z.string().min(1).max(200) })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('refresh'),
      view: graphViewSchema.optional(),
      repoId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('discover') }).strict(),
]);
const repositoryPath = z.string().min(1).max(32768);
export const serviceRequestSchema = z.discriminatedUnion('method', [
  worktreeAddRequest.extend({ path: repositoryPath }),
  z
    .object({
      id: requestId,
      method: z.literal('providerGitTarget'),
      operation: providerGitOperationSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('providerGit'),
      operation: providerGitOperationSchema,
      credential: providerGitCredentialSchema,
      token: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  authenticationAnswer,
  editorAnswer,
  z
    .object({
      id: requestId,
      method: z.literal('clone'),
      path: repositoryPath,
      options: cloneOptionsSchema,
      credential: providerGitCredentialSchema.optional(),
    })
    .strict()
    .refine((request) => !request.credential || request.options.url === request.credential.url),
  ...workingRequests,
  ...historyRequests,
  z
    .object({
      id: requestId,
      method: z.literal('open'),
      path: repositoryPath,
      transferId: requestId.optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('init'),
      path: repositoryPath,
      branch: z.string().min(1).max(200),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('refresh'),
      view: graphViewSchema.optional(),
      repoId: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
  z.object({ id: requestId, method: z.literal('discover'), path: repositoryPath }).strict(),
]);
export const cancelSchema = z.object({ id: requestId }).strict();
export const resultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('nativeDraftUpdated') }).strict(),
  z
    .object({
      kind: z.literal('nativeDraftText'),
      text: editorTextSchema,
      revision: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal('nativeDraftCandidates'),
      repoId: repoIdSchema,
      entries: z.array(
        nativeDraftEntrySchema.extend({
          sameSource: z.boolean(),
          revision: z.string().regex(/^[a-f0-9]{64}$/),
        }),
      ),
      unreadable: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('rendererFailure') }).strict(),
  z.object({ kind: z.literal('crashReporting'), state: crashReportingStateSchema }).strict(),
  z.object({ kind: z.literal('diagnostics'), state: diagnosticsStateSchema }).strict(),
  z.object({ kind: z.literal('updates'), state: updatesStateSchema }).strict(),
  z.object({ kind: z.literal('repositoryLink'), link: repositoryLinkSchema.nullable() }).strict(),
  z
    .object({
      kind: z.literal('workingDraftList'),
      entries: z.array(
        z.union([
          nativeDraftEntrySchema,
          z
            .object({
              pathBytes: pathBytesSchema,
              path: z.string(),
              editor: z.literal('conflict').optional(),
            })
            .strict(),
        ]),
      ),
      unreadable: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('workingDraft'), draft: fileEditorDraftSchema.nullable() }).strict(),
  ...reviewDraftResults,
  ...issueDraftResults,
  ...pullDraftResults,
  ...mergeDraftResults,
  ...contextMenuResults,
  z.object({ kind: z.literal('commitDraft'), state: commitDraftStateSchema }).strict(),
  z.object({ kind: z.literal('activity'), state: activityStateSchema }).strict(),
  z.object({ kind: z.literal('repositoryTabs'), state: repositoryTabsStateSchema }).strict(),
  ...externalToolsResults,
  ...aiResults,
  ...jiraResults,
  ...agentStatusResults,
  ...userPreferencesResults,
  z
    .object({ kind: z.literal('worktreePrunePreview'), preview: worktreePrunePreviewSchema })
    .strict(),
  z.object({ kind: z.literal('worktrees'), state: worktreeStateSchema }).strict(),
  ...gitFlowResults,
  z
    .object({ kind: z.literal('submoduleUpdatePreview'), preview: submoduleUpdatePreviewSchema })
    .strict(),
  z.object({ kind: z.literal('submoduleAddPreview'), preview: submoduleAddPreviewSchema }).strict(),
  z
    .object({ kind: z.literal('submoduleRemovePreview'), preview: submoduleRemovePreviewSchema })
    .strict(),
  z.object({ kind: z.literal('lfsPullPreview'), preview: lfsPullPreviewSchema }).strict(),
  z.object({ kind: z.literal('lfsLockPreview'), preview: lfsLockPreviewSchema }).strict(),
  z.object({ kind: z.literal('lfsUnlockPreview'), preview: lfsUnlockPreviewSchema }).strict(),
  z.object({ kind: z.literal('lfsLockResult'), result: lfsLockResultSchema }).strict(),
  z.object({ kind: z.literal('lfsUnlockResult'), result: lfsUnlockResultSchema }).strict(),
  z.object({ kind: z.literal('lfsState'), state: lfsStateSchema }).strict(),
  z.object({ kind: z.literal('lfsLocks'), state: lfsLocksSchema }).strict(),
  z.object({ kind: z.literal('lfsSetupPreview'), preview: lfsSetupPreviewSchema }).strict(),
  z.object({ kind: z.literal('lfsInstalled') }).strict(),
  z
    .object({ kind: z.literal('submoduleSyncPreview'), preview: submoduleSyncPreviewSchema })
    .strict(),
  z.object({ kind: z.literal('submodules'), state: submoduleStateSchema }).strict(),
  z
    .object({
      kind: z.literal('terminalOpened'),
      sessionId: z.string().uuid(),
      shell: z.string().min(1).max(1024),
    })
    .strict(),
  z.object({ kind: z.literal('terminalAck') }).strict(),
  z.object({ kind: z.literal('commandContext') }).strict(),
  z.object({ kind: z.literal('commandPreferences'), state: commandPreferencesSchema }).strict(),
  z
    .object({ kind: z.literal('appearancePreferences'), state: appearancePreferencesSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerMergePreview'), preview: providerMergePreviewSchema })
    .strict(),
  z.object({ kind: z.literal('providerPullMerged'), merge: providerMergeResultSchema }).strict(),
  z
    .object({
      kind: z.literal('providerPullCreationPreview'),
      revision: providerPullRevisionSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('providerPullCreated'), pullRequest: providerPullSummarySchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullTemplates'), templates: providerPullTemplatesSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullTemplate'), template: providerPullTemplateSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullComments'), page: providerPullCommentsPageSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerCommentCreated'), comment: providerPullCommentSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullCommentEdited'), comment: providerPullCommentSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerPullCommentDeleted'),
      commentId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    })
    .strict(),
  z
    .object({ kind: z.literal('providerPullThreads'), page: providerPullThreadsPageSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullThreadResolved'), thread: providerPullThreadSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullMergeQueue'), queue: providerPullMergeQueueStateSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerPullEnqueued'), entry: providerMergeQueueEntrySchema })
    .strict(),
  z
    .object({ kind: z.literal('providerIssueCommentEdited'), comment: providerIssueCommentSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerIssueCommentDeleted'),
      commentId: z.string().regex(/^[1-9][0-9]{0,19}$/),
    })
    .strict(),
  z
    .object({ kind: z.literal('providerIssueTemplates'), templates: providerMergeTemplatesSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerIssueTemplate'), template: providerPullTemplateSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestVersions'),
      versions: providerMergeRequestVersionsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestVersionFiles'),
      diff: providerMergeRequestVersionFilesSchema,
    })
    .strict(),
  z.object({ kind: z.literal('providerNamespaces'), page: providerNamespacePageSchema }).strict(),
  z
    .object({ kind: z.literal('providerRepositoryForked'), repository: providerRepositorySchema })
    .strict(),
  ...sshKeyResults,
  z.object({ kind: z.literal('providerPullChecks'), page: providerPullChecksPageSchema }).strict(),
  z
    .object({ kind: z.literal('providerIssueWritten'), result: providerIssueWriteResultSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerGitLabIssueActionPreview'),
      preview: providerGitLabIssueActionPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerIssueActionPreview'),
      preview: providerIssueActionPreviewSchema,
    })
    .strict(),
  z.object({ kind: z.literal('providerIssues'), page: providerIssuePageSchema }).strict(),
  z.object({ kind: z.literal('providerIssue'), issue: providerIssueDetailsSchema }).strict(),
  z
    .object({ kind: z.literal('providerIssueComments'), page: providerIssueCommentsPageSchema })
    .strict(),
  z.object({ kind: z.literal('providerPullFiles'), page: providerPullFilesPageSchema }).strict(),
  z
    .object({ kind: z.literal('providerPullReviews'), page: providerPullReviewsPageSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerReviewSubmitted'), review: providerPullReviewSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestMergeState'),
      snapshot: providerMergeRequestMergeStateSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestMergePreview'),
      preview: providerMergeRequestMergePreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestMerged'),
      result: providerMergeRequestMergedSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeCreationPreview'),
      preview: providerMergeCreationPreviewSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('providerMergeCreated'), mergeRequest: providerPullSummarySchema })
    .strict(),
  z
    .object({ kind: z.literal('providerMergeTemplates'), templates: providerMergeTemplatesSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerMergeTemplate'), template: providerPullTemplateSchema })
    .strict(),
  z
    .object({ kind: z.literal('providerMergeApprovals'), approvals: providerMergeApprovalsSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeApprovalPreview'),
      preview: providerMergeApprovalPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeApprovalWritten'),
      state: providerMergeApprovalStateSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeDiscussionPreview'),
      preview: providerMergeDiscussionPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeDiscussionWritten'),
      result: providerMergeDiscussionWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestPipelines'),
      page: providerMergePipelinesPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestPipelineJobs'),
      page: providerMergePipelineJobsPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestFiles'),
      page: providerMergeRequestFilesPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequestDiscussions'),
      page: providerMergeRequestDiscussionsPageSchema,
    })
    .strict(),
  z.object({ kind: z.literal('providerPullRequests'), page: providerPullPageSchema }).strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullFiles'),
      page: providerBitbucketFilesPageSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('providerBitbucketPullDiff'), diff: providerBitbucketDiffSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullMergeability'),
      checks: providerBitbucketMergeChecksSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullStatuses'),
      page: providerBitbucketStatusesPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullComments'),
      page: providerBitbucketCommentsPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullRequest'),
      pullRequest: providerBitbucketPullDetailsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketCommentPreview'),
      preview: providerBitbucketCommentPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketCommentWritten'),
      result: providerBitbucketCommentWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketReviewPreview'),
      preview: providerBitbucketReviewPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketReviewWritten'),
      result: providerBitbucketReviewWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketPullCreationPreview'),
      preview: providerBitbucketCreatePullPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketMergePreview'),
      preview: providerBitbucketMergePreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketMerged'),
      result: providerBitbucketMergedSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketIssueActionPreview'),
      preview: providerBitbucketIssueActionPreviewSchema,
    })
    .strict(),
  z.object({ kind: z.literal('providerBitbucket'), challenge: bitbucketChallengeSchema }).strict(),
  z.object({ kind: z.literal('providerBitbucketOpened') }).strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcProjects'),
      page: providerBitbucketDcProjectPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcPullRequest'),
      pullRequest: providerBitbucketDcPullDetailsSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcPullComments'),
      page: providerBitbucketDcCommentsPageSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcPullMergeability'),
      mergeability: providerBitbucketDcMergeabilitySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcCommentPreview'),
      preview: providerBitbucketDcCommentPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcCommentWritten'),
      result: providerBitbucketDcCommentWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcReviewPreview'),
      preview: providerBitbucketDcReviewPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcReviewWritten'),
      result: providerBitbucketDcReviewWrittenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcPullCreationPreview'),
      preview: providerBitbucketDcCreatePullPreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerBitbucketDcMergePreview'),
      preview: providerBitbucketDcMergePreviewSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('providerMergeRequest'),
      mergeRequest: providerMergeRequestDetailsSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('providerPullRequest'), pullRequest: providerPullDetailsSchema })
    .strict(),
  z
    .object({
      kind: z.literal('providerPullPreview'),
      target: providerRemoteTargetSchema,
      upstream: z.string().min(1).max(1024),
    })
    .strict(),
  z.object({ kind: z.literal('providerGitTarget'), target: providerRemoteTargetSchema }).strict(),
  z.object({ kind: z.literal('providerGitLab'), challenge: gitlabChallengeSchema }).strict(),
  z.object({ kind: z.literal('providerGitLabOpened') }).strict(),
  z.object({ kind: z.literal('providerDevice'), challenge: deviceChallengeSchema }).strict(),
  z.object({ kind: z.literal('providerDeviceOpened') }).strict(),
  z.object({ kind: z.literal('providerAccounts'), state: providerAccountsSchema }).strict(),
  z
    .object({ kind: z.literal('providerPollingPolicy'), policy: providerPollingPolicySchema })
    .strict(),
  ...azureResults,
  z
    .object({
      kind: z.literal('providerBitbucketWorkspaces'),
      page: providerBitbucketWorkspacePageSchema,
    })
    .strict(),
  z.strictObject({
    kind: z.literal('providerRepositoryFound'),
    repository: providerRepositorySchema,
  }),
  z.strictObject({
    kind: z.literal('providerRepositoryCreated'),
    repository: providerRepositorySchema,
  }),
  z
    .object({ kind: z.literal('providerRepositories'), page: providerRepositoryPageSchema })
    .strict(),
  z.object({ kind: z.literal('deleteRemotePreview'), plan: deleteRemotePlanSchema }).strict(),
  z.object({ kind: z.literal('authenticationAnswered'), accepted: z.boolean() }).strict(),
  z.object({ kind: z.literal('editorAnswered'), accepted: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('stashAction'),
      state: workingStateSchema,
      stashes: stashStateSchema,
      warning: z.string().optional(),
    })
    .strict(),
  z.object({ kind: z.literal('stashes'), state: stashStateSchema }).strict(),
  z.object({ kind: z.literal('pushPreview'), plan: pushPlanSchema }).strict(),
  z
    .object({
      kind: z.literal('pushed'),
      state: remoteStateSchema,
      warning: z.string().optional(),
    })
    .strict(),
  z.object({ kind: z.literal('remotes'), state: remoteStateSchema }).strict(),
  z.object({ kind: z.literal('discardPreview'), preview: discardPreviewSchema }).strict(),
  z.object({ kind: z.literal('diff'), diff: workingDiffSchema }).strict(),
  z.object({ kind: z.literal('commitFiles'), files: commitFilesSchema }).strict(),
  z.object({ kind: z.literal('fileComparison'), comparison: fileComparisonSchema }).strict(),
  z.object({ kind: z.literal('fileHistory'), page: fileHistoryPageSchema }).strict(),
  z
    .object({
      kind: z.literal('trackedFiles'),
      files: z.array(trackedFileEntrySchema).max(MAX_TRACKED_FILES),
      truncated: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('workingFile'), file: workingFileSchema }).strict(),
  z
    .object({ kind: z.literal('blameComplete'), lines: z.number().int().min(0).max(50000) })
    .strict(),
  z.object({ kind: z.literal('workingState'), state: workingStateSchema }).strict(),
  z.object({ kind: z.literal('conflictPreview'), preview: conflictPreviewSchema }).strict(),
  z.object({ kind: z.literal('mergePrediction'), prediction: mergePredictionSchema }).strict(),
  z
    .object({
      kind: z.literal('interactiveRebasePreview'),
      preview: interactiveRebasePreviewSchema,
    })
    .strict(),
  z.object({ kind: z.literal('resetPreview'), preview: resetPreviewSchema }).strict(),
  z.object({ kind: z.literal('appearance'), remoteAvatars: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('avatars'),
      images: z.record(
        z.string(),
        z
          .string()
          .max(100000)
          .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
          .nullable(),
      ),
    })
    .strict(),
  z
    .object({
      kind: z.literal('page'),
      cursor: z.string().uuid(),
      offset: z.number().int().nonnegative(),
      commits: commitListSchema,
      hasMore: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('search'),
      cursor: z.string().uuid(),
      commits: commitListSchema,
      truncated: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('snapshot'), snapshot: snapshotSchema }).strict(),
  z
    .object({
      kind: z.literal('discovery'),
      paths: z.array(z.string()),
      root: z.string().max(32768).optional(),
      repositories: z.array(discoveredRepositorySchema).max(5000).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('cancelled') }).strict(),
  z
    .object({
      kind: z.literal('error'),
      code: z.string(),
      message: z.string(),
      retryAt: providerRetryAtSchema.optional(),
    })
    .strict(),
]);
const compactRefThreshold = 10000;
const compactRefsSchema = z.custom<unknown[]>(Array.isArray).transform((rows, ctx) => {
  let hasTarget = false;
  const refs = new Array<string | Ref>(rows.length);
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (typeof row === 'string') {
      if (
        row.charCodeAt(0) === 114 && row.startsWith('refs/')
          ? hasTarget && packedRefKind(row) !== undefined
          : validCompactRef(row)
      ) {
        hasTarget = true;
        refs[index] = row;
        continue;
      }
    } else {
      const parsed = refSchema.safeParse(row);
      if (parsed.success) {
        refs[index] = parsed.data;
        continue;
      }
    }
    ctx.addIssue({ code: 'custom', path: [index], message: 'Invalid compact reference' });
    return z.NEVER;
  }
  return refs;
});
const compactSnapshotResult = z
  .object({
    kind: z.literal('compactSnapshot'),
    snapshot: snapshotSchema.extend({ refs: compactRefsSchema }).strict(),
  })
  .strict();
const tagPrefix = 'refs/tags/';
function plainAnnotatedTag(ref: Ref) {
  return (
    ref.kind === 'tag' &&
    ref.name === tagPrefix + ref.shortName &&
    ref.objectType === 'tag' &&
    ref.peeled !== undefined &&
    ['commit', 'tree', 'blob'].includes(ref.peeledType) &&
    ref.isHead === false &&
    ref.upstream === undefined
  );
}
const aliasedTagRefsSchema = z.custom<unknown[]>(Array.isArray).transform((rows, ctx) => {
  let acceptsAlias = false;
  const refs = new Array<Ref | string>(rows.length);
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (typeof row === 'string') {
      if (acceptsAlias && row.startsWith(tagPrefix) && row.length > tagPrefix.length) {
        refs[index] = row;
        continue;
      }
    } else {
      const full = refSchema.safeParse(row);
      if (full.success) {
        acceptsAlias = plainAnnotatedTag(full.data);
        refs[index] = full.data;
        continue;
      }
    }
    ctx.addIssue({ code: 'custom', path: [index], message: 'Invalid annotated tag alias' });
    return z.NEVER;
  }
  return refs;
});

export function encodeAliasedTagRefs(source: Ref[]) {
  if (source.length < compactRefThreshold) return;
  let previous: Ref | undefined;
  let aliases = 0;
  const rows = new Array<Ref | string>(source.length);
  for (let i = 0; i < source.length; i++) {
    const ref = source[i]!;
    if (plainAnnotatedTag(ref)) {
      if (
        previous &&
        ref.target === previous.target &&
        ref.peeled === previous.peeled &&
        ref.peeledType === previous.peeledType &&
        ref.shortName.length
      ) {
        aliases++;
        rows[i] = ref.name;
        continue;
      }
      previous = ref;
    } else previous = undefined;
    rows[i] = ref;
  }
  if (aliases * 2 >= source.length) return rows;
}

export const snapshotPartSchema = z.discriminatedUnion('snapshotPart', [
  z
    .object({
      id: requestId,
      transferId: requestId,
      snapshotPart: z.literal('tagAliases'),
      refs: aliasedTagRefsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      transferId: requestId,
      snapshotPart: z.literal('refs'),
      refs: compactRefsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      transferId: requestId,
      snapshotPart: z.literal('packedRefs'),
      packedRefs: z.string(),
      richRefs: z.array(refSchema),
      refCount: z.number().int().min(compactRefThreshold),
    })
    .strict()
    .superRefine((part, ctx) => {
      if (!validatePackedCompactRefs(part.packedRefs, part.richRefs.length, part.refCount)) {
        ctx.addIssue({
          code: 'custom',
          path: ['packedRefs'],
          message: 'Invalid compact reference',
        });
      }
    }),
  z
    .object({
      id: requestId,
      transferId: requestId,
      snapshotPart: z.literal('complete'),
      refCount: z.number().int().min(compactRefThreshold),
      snapshot: snapshotSchema.omit({ refs: true }).strict(),
    })
    .strict(),
]);
export const serviceResponseSchema = z
  .object({
    id: requestId,
    transferId: requestId.optional(),
    result: z.union([resultSchema, compactSnapshotResult]),
  })
  .strict();

export function encodeSnapshotRefs(source: Ref[]) {
  if (source.length < compactRefThreshold) return;
  let previousTarget: string | undefined;
  let compactCount = 0;
  const refs = new Array<Ref | string>(source.length);
  for (let i = 0; i < source.length; i++) {
    const ref = source[i]!;
    if (!canCompactRef(ref)) {
      refs[i] = ref;
      continue;
    }
    compactCount++;
    if (ref.target === previousTarget) {
      refs[i] = ref.name;
      continue;
    }
    previousTarget = ref.target;
    refs[i] = ref.target + ':' + ref.name;
  }
  if (compactCount * 2 >= refs.length) return refs;
}

export function encodePackedRefSlice(source: readonly Ref[], start = 0, end = source.length) {
  const count = end - start;
  let previousTarget: string | undefined;
  let compactCount = 0;
  const tokens = new Array<string>(count);
  const richRefs: Ref[] = [];
  for (let i = start, out = 0; i < end; i++, out++) {
    const ref = source[i]!;
    if (
      ref.objectType === 'commit' &&
      ref.peeledType === '' &&
      ref.peeled === undefined &&
      ref.isHead === false &&
      ref.upstream === undefined
    ) {
      const kind = ref.kind;
      const prefix =
        kind === 'tag'
          ? 'refs/tags/'
          : kind === 'local'
            ? 'refs/heads/'
            : kind === 'remote'
              ? 'refs/remotes/'
              : '';
      if (
        prefix !== '' &&
        ref.name.length === prefix.length + ref.shortName.length &&
        ref.name.startsWith(prefix) &&
        ref.name.endsWith(ref.shortName) &&
        ref.target.indexOf(':') === -1 &&
        ref.name.indexOf('\0') === -1
      ) {
        compactCount++;
        if (ref.target === previousTarget) {
          tokens[out] = ref.name;
        } else {
          previousTarget = ref.target;
          tokens[out] = ref.target + ':' + ref.name;
        }
        continue;
      }
    }
    tokens[out] = '';
    richRefs.push(ref);
  }
  return { packed: tokens.join('\0'), richRefs, compactCount, count };
}

export function encodePackedSnapshotRefs(source: Ref[]) {
  if (source.length < compactRefThreshold) return;
  const slice = encodePackedRefSlice(source, 0, source.length);
  if (slice.compactCount * 2 >= source.length)
    return { packedRefs: slice.packed, richRefs: slice.richRefs, refCount: source.length };
}

export function encodeGitServiceResult(result: Result) {
  if (result.kind !== 'snapshot') return result;
  const refs = encodeSnapshotRefs(result.snapshot.refs);
  if (!refs) return result;
  return { kind: 'compactSnapshot' as const, snapshot: { ...result.snapshot, refs } };
}

export const CHANNEL = 'openkraken:request';
export const CANCEL_CHANNEL = 'openkraken:cancel';
export type Commit = z.infer<typeof commitSchema>;
export type Ref = z.infer<typeof refSchema>;
export type StatusEntry = z.infer<typeof statusEntrySchema>;
export type Status = z.infer<typeof statusSchema>;
export type Repository = z.infer<typeof repositorySchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export type Request = z.infer<typeof requestSchema>;
export type ServiceRequest = z.infer<typeof serviceRequestSchema>;
export type Result = z.infer<typeof resultSchema>;
// Only a validated, completed staged opening can produce a tag-alias or packed-compact snapshot.
export type ServiceResult =
  | z.infer<typeof serviceResponseSchema>['result']
  | {
      kind: 'tagAliasSnapshot';
      snapshot: Omit<Snapshot, 'refs'> & { refs: (Ref | string)[] };
    }
  | {
      kind: 'packedCompactSnapshot';
      snapshot: Omit<Snapshot, 'refs'> & {
        packedRefs: string;
        richRefs: Ref[];
        refCount: number;
      };
    };
export {
  encodeHistoryPage,
  decodeHistoryPage,
  encodeSnapshotBodies,
  decodeSnapshotBodies,
  prepareSnapshotBodies,
  expandSnapshotBodies,
} from './page-transfer.js';
export type {
  HistoryPageTransfer,
  HistoryPageReply,
  SnapshotBodies,
  PreparedSnapshotBodies,
} from './page-transfer.js';
export type SnapshotRequest = Extract<Request, { method: (typeof snapshotMethods)[number] }>;
const snapshotMethods = [
  'open',
  'init',
  'clone',
  'openSubmodule',
  'openWorktree',
  'repositoryLinkOpen',
  'reopenRepository',
  'openDiscoveredRepository',
  'refresh',
] as const;
export function validateResponseFormat(format: unknown, method: string): void {
  if (
    format !== undefined &&
    format !== 'json' &&
    !(
      (format === 'snapshot-json' ||
        format === 'snapshot-transfer' ||
        format === 'snapshot-bodies') &&
      snapshotMethods.some((item) => item === method)
    ) &&
    !(format === 'history-page' && method === 'page')
  )
    throw new Error('Invalid response format');
}

export type HistoryPageRequest = Extract<Request, { method: 'page' }>;
export interface DesktopApi {
  request(request: HistoryPageRequest, format: 'history-page'): Promise<HistoryPageReply>;
  request(request: SnapshotRequest, format: 'snapshot-bodies'): Promise<SnapshotBodies | string>;
  request(request: SnapshotRequest, format: 'snapshot-json' | 'snapshot-transfer'): Promise<string>;
  /** Main-validated result as JSON, avoiding nested object copies across contextBridge. */
  request(request: Request, format: 'json'): Promise<string>;
  request(request: Request): Promise<Result>;
  cancel(id: string): Promise<void>;
  subscribe(listener: (event: DesktopEvent) => void): () => void;
}

export const shutdownSchema = z.object({ shutdown: z.literal(true) }).strict();

export const repositoryEventSchema = z
  .object({
    type: z.literal('repositoryChanged'),
    repoId: z.string().regex(/^[0-9a-f]{64}$/),
    domains: z
      .array(
        z.enum([
          'status',
          'refs',
          'graph',
          'stash',
          'worktrees',
          'worktreeStatus',
          'operationState',
          'config',
          'remotes',
        ]),
      )
      .max(9),
    mode: z.enum(['native', 'polling']),
  })
  .strict();
export type RepositoryEvent = z.infer<typeof repositoryEventSchema>;
export const EVENT_CHANNEL = 'openkraken:repository-event';

export const authenticationPromptSchema = z
  .object({
    type: z.literal('authenticationPrompt'),
    id: requestId,
    promptId: requestId,
    context: z.string().max(1024),
    message: z.string().max(4096),
    kind: z.enum(['username', 'secret', 'confirm']),
  })
  .strict();
export const authenticationClosedSchema = z
  .object({ type: z.literal('authenticationClosed'), id: requestId, promptId: requestId })
  .strict();
export type AuthenticationEvent =
  z.infer<typeof authenticationPromptSchema> | z.infer<typeof authenticationClosedSchema>;
export const transportProblemSchema = z
  .object({
    type: z.literal('transportProblem'),
    id: requestId,
    code: z.literal('SSH_HOST_KEY_CHANGED'),
    message: z.string().max(8192),
  })
  .strict();
export const gitProgressEventSchema = z
  .object({ type: z.literal('gitProgress'), id: requestId, text: z.string().max(4096) })
  .strict();
export const desktopEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('repositoryLinkChanged') }).strict(),
  z
    .object({ type: z.literal('gitRequestsInterrupted'), requestIds: z.array(requestId).max(8) })
    .strict(),
  activityEventSchema,
  ...agentStatusEvents,
  ...terminalEvents,
  z.object({ type: z.literal('appearanceChanged'), state: appearancePreferencesSchema }).strict(),
  z
    .object({
      type: z.literal('commandExecute'),
      command: commandIdSchema,
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      source: z.enum(['menu', 'accelerator']),
    })
    .strict(),
  repositoryEventSchema,
  z
    .object({
      type: z.literal('blameLines'),
      id: requestId,
      lines: z.array(blameLineSchema).max(64),
    })
    .strict(),
  gitProgressEventSchema,
  authenticationPromptSchema,
  authenticationClosedSchema,
  transportProblemSchema,
  z
    .object({
      type: z.literal('editorPrompt'),
      id: requestId,
      promptId: requestId,
      path: z.string().max(16384),
      text: editorTextSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('editorClosed'),
      id: requestId,
      promptId: requestId,
      reason: z.enum(['submitted', 'cancelled', 'aborted']),
    })
    .strict(),
]);
export type DesktopEvent = z.infer<typeof desktopEventSchema>;
