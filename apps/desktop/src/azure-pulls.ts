import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  encodeAzurePathSegment,
  providerAzureCompletePullIntentSchema,
  providerAzureCompletePullPreviewSchema,
  providerAzureCompletePullWriteSchema,
  providerAzureCreatePullIntentSchema,
  providerAzureCreatePullPreviewSchema,
  providerAzureCreatePullWriteSchema,
  providerAzureFilePathSchema,
  providerAzureIterationSchema,
  providerAzureOriginSchema,
  providerAzurePolicyEvaluationSchema,
  providerAzurePullDetailsSchema,
  providerAzurePullFileDiffOptionsSchema,
  providerAzurePullFileDiffSchema,
  providerAzurePullFilesOptionsSchema,
  providerAzurePullFilesPageSchema,
  providerAzurePullIterationsSchema,
  providerAzurePullListOptionsSchema,
  providerAzurePullOptionsSchema,
  providerAzurePullPageSchema,
  providerAzurePullStatusEntrySchema,
  providerAzurePullStatusesOptionsSchema,
  providerAzurePullStatusesResultSchema,
  providerAzurePullSummarySchema,
  providerAzurePullThreadsOptionsSchema,
  providerAzurePullThreadsPageSchema,
  providerAzureReviewerSchema,
  providerAzureThreadIntentSchema,
  providerAzureThreadPreviewSchema,
  providerAzureThreadSchema,
  providerAzureThreadStatusSchema,
  providerAzureThreadWriteSchema,
  providerAzureThreadWrittenSchema,
  providerAzureUuidSchema,
  providerAzureVoteIntentSchema,
  providerAzureVotePreviewSchema,
  providerAzureVoteSchema,
  providerAzureVoteWriteSchema,
  providerAzureCommentSchema,
  type ProviderAzureCompletePullIntent,
  type ProviderAzureCompletePullWrite,
  type ProviderAzureCreatePullIntent,
  type ProviderAzureCreatePullWrite,
  type ProviderAzurePullFileDiffOptions,
  type ProviderAzurePullFilesOptions,
  type ProviderAzurePullListOptions,
  type ProviderAzurePullOptions,
  type ProviderAzurePullStatusesOptions,
  type ProviderAzurePullThreadsOptions,
  type ProviderAzureRepositoryTarget,
  type ProviderAzureThreadIntent,
  type ProviderAzureThreadStatus,
  type ProviderAzureThreadWrite,
  type ProviderAzureVote,
  type ProviderAzureVoteIntent,
  type ProviderAzureVoteWrite,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';

export type AzureReadJson = <T>(
  pathAndQuery: string,
  parse: (data: unknown, headers: Headers) => T,
  options?: { maxBytes?: number },
) => Promise<T>;

export type AzureReadRaw = (
  pathAndQuery: string,
  options?: { maxBytes?: number; allowNotFound?: boolean },
) => Promise<{ bytes: Buffer; notFound: boolean; tooLarge: boolean }>;

export type AzureWriteJson = <T>(
  pathAndQuery: string,
  method: 'POST' | 'PUT' | 'PATCH',
  body: unknown,
  parse: (data: unknown) => T,
  options?: { expectedStatuses?: number[] },
) => Promise<T>;

const positiveInt = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nonNegInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const commitHex = z.string().regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/);

export function normalizeAzureUuid(value: string): string {
  return providerAzureUuidSchema.parse(value.toLowerCase());
}

export function normalizeAzureDate(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed))
    throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned an invalid timestamp.');
  return new Date(parsed).toISOString();
}

const rawUuidSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .transform((value) => value.toLowerCase());

const rawIdentitySchema = z.object({
  id: rawUuidSchema,
  displayName: z.string().min(1).max(255),
});

const rawReviewerSchema = z.object({
  id: rawUuidSchema,
  displayName: z.string().min(1).max(255),
  vote: z.number().int(),
  isRequired: z.boolean().nullish(),
  hasDeclined: z.boolean().nullish(),
  isContainer: z.boolean().nullish(),
});

const rawPullSchema = z.object({
  pullRequestId: positiveInt,
  title: z.string().min(1).max(4096),
  description: z.string().max(262144).nullish(),
  status: z.enum(['active', 'completed', 'abandoned']),
  isDraft: z.boolean().nullish(),
  createdBy: rawIdentitySchema.nullish(),
  creationDate: z.string().min(1).max(128),
  closedDate: z.string().min(1).max(128).nullish(),
  sourceRefName: z.string().min(1).max(1024),
  targetRefName: z.string().min(1).max(1024),
  mergeStatus: z.string().min(1).max(128).nullish(),
  lastMergeSourceCommit: z.object({ commitId: commitHex }).nullish(),
  lastMergeTargetCommit: z.object({ commitId: commitHex }).nullish(),
  lastMergeCommit: z.object({ commitId: commitHex }).nullish(),
  reviewers: z.array(rawReviewerSchema).max(500).nullish(),
  repository: z
    .object({
      id: rawUuidSchema,
      name: z.string().min(1).max(255).optional(),
      project: z
        .object({
          id: rawUuidSchema,
          name: z.string().min(1).max(255).optional(),
        })
        .optional(),
    })
    .optional(),
});

function normalizeVote(vote: number): ProviderAzureVote {
  const parsed = providerAzureVoteSchema.safeParse(vote);
  if (!parsed.success)
    throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned an unknown reviewer vote.');
  return parsed.data;
}

function repoApiPrefix(repository: ProviderAzureRepositoryTarget): string {
  return `/${encodeAzurePathSegment(repository.project)}/_apis/git/repositories/${repository.repositoryId}`;
}

function pullWebUrl(origin: string, repository: ProviderAzureRepositoryTarget, id: number): string {
  const base = providerAzureOriginSchema.parse(origin);
  return `${base}/${encodeAzurePathSegment(repository.project)}/_git/${encodeAzurePathSegment(repository.repositoryName)}/pullrequest/${id}`;
}

function verifyPullRepository(
  raw: z.infer<typeof rawPullSchema>,
  repository: ProviderAzureRepositoryTarget,
) {
  if (raw.repository && raw.repository.id !== repository.repositoryId)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Azure DevOps returned a pull request from another repository.',
    );
  if (
    raw.repository?.project?.name !== undefined &&
    raw.repository.project.name !== repository.project
  )
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Azure DevOps returned a pull request from another project.',
    );
}

function toPullSummary(
  raw: z.infer<typeof rawPullSchema>,
  origin: string,
  repository: ProviderAzureRepositoryTarget,
) {
  verifyPullRepository(raw, repository);
  return providerAzurePullSummarySchema.parse({
    id: raw.pullRequestId,
    title: raw.title,
    status: raw.status,
    isDraft: raw.isDraft ?? false,
    author: raw.createdBy ? { id: raw.createdBy.id, displayName: raw.createdBy.displayName } : null,
    createdAt: normalizeAzureDate(raw.creationDate),
    closedAt: raw.closedDate ? normalizeAzureDate(raw.closedDate) : null,
    sourceRefName: raw.sourceRefName,
    targetRefName: raw.targetRefName,
    mergeStatus: raw.mergeStatus ?? 'notSet',
    url: pullWebUrl(origin, repository, raw.pullRequestId),
  });
}

function normalizeThreadStatus(raw: unknown): ProviderAzureThreadStatus {
  if (typeof raw === 'number') {
    const map: Record<number, ProviderAzureThreadStatus> = {
      0: 'unknown',
      1: 'active',
      2: 'fixed',
      3: 'wontFix',
      4: 'closed',
      5: 'byDesign',
      6: 'pending',
    };
    return map[raw] ?? 'unknown';
  }
  if (typeof raw === 'string') {
    const parsed = providerAzureThreadStatusSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
  }
  return 'unknown';
}

function normalizeCommentType(raw: unknown): 'text' | 'codeChange' | 'system' | 'unknown' {
  if (raw === 1 || raw === 'text') return 'text';
  if (raw === 2 || raw === 'codeChange') return 'codeChange';
  if (raw === 3 || raw === 'system') return 'system';
  return 'unknown';
}

function normalizeChangeType(raw: unknown): 'added' | 'modified' | 'deleted' | 'renamed' | 'other' {
  if (typeof raw === 'string') {
    const lower = raw.toLowerCase();
    if (lower.includes('rename')) return 'renamed';
    if (lower.includes('add')) return 'added';
    if (lower.includes('delete')) return 'deleted';
    if (lower.includes('edit')) return 'modified';
  }
  if (typeof raw === 'number') {
    if ((raw & 8) !== 0) return 'renamed';
    if ((raw & 1) !== 0) return 'added';
    if ((raw & 16) !== 0) return 'deleted';
    if ((raw & 2) !== 0) return 'modified';
  }
  return 'other';
}

const rawCommentSchema = z.object({
  id: positiveInt,
  parentCommentId: nonNegInt.nullish(),
  author: rawIdentitySchema.nullish(),
  content: z.string().max(262144).nullish(),
  publishedDate: z.string().min(1).max(128).nullish(),
  lastUpdatedDate: z.string().min(1).max(128).nullish(),
  commentType: z.union([z.string(), z.number()]).nullish(),
  isDeleted: z.boolean().nullish(),
});

const rawLinePositionSchema = z
  .object({
    line: positiveInt,
    offset: nonNegInt.optional(),
  })
  .nullish();

const rawThreadContextSchema = z
  .object({
    filePath: z.string().min(1).max(4096).nullish(),
    leftFileStart: rawLinePositionSchema,
    leftFileEnd: rawLinePositionSchema,
    rightFileStart: rawLinePositionSchema,
    rightFileEnd: rawLinePositionSchema,
  })
  .nullish();

const rawThreadSchema = z.object({
  id: positiveInt,
  status: z.union([z.string(), z.number()]).nullish(),
  publishedDate: z.string().min(1).max(128).nullish(),
  lastUpdatedDate: z.string().min(1).max(128).nullish(),
  isDeleted: z.boolean().nullish(),
  threadContext: rawThreadContextSchema,
  comments: z.array(rawCommentSchema).max(500).nullish(),
});

function toComment(raw: z.infer<typeof rawCommentSchema>) {
  return providerAzureCommentSchema.parse({
    id: raw.id,
    parentCommentId: raw.parentCommentId ?? 0,
    author: raw.author ? { id: raw.author.id, displayName: raw.author.displayName } : null,
    content: raw.isDeleted ? '' : (raw.content ?? ''),
    createdAt: raw.publishedDate ? normalizeAzureDate(raw.publishedDate) : null,
    updatedAt: raw.lastUpdatedDate ? normalizeAzureDate(raw.lastUpdatedDate) : null,
    commentType: normalizeCommentType(raw.commentType),
    isDeleted: raw.isDeleted ?? false,
  });
}

function toThread(raw: z.infer<typeof rawThreadSchema>) {
  const ctx = raw.threadContext;
  let context = null;
  if (ctx?.filePath) {
    const filePath = providerAzureFilePathSchema.parse(
      ctx.filePath.startsWith('/') ? ctx.filePath : `/${ctx.filePath}`,
    );
    context = {
      filePath,
      leftLine: ctx.leftFileStart?.line ?? null,
      leftEndLine: ctx.leftFileEnd?.line ?? null,
      rightLine: ctx.rightFileStart?.line ?? null,
      rightEndLine: ctx.rightFileEnd?.line ?? null,
    };
  }
  return providerAzureThreadSchema.parse({
    id: raw.id,
    status: normalizeThreadStatus(raw.status),
    createdAt: raw.publishedDate ? normalizeAzureDate(raw.publishedDate) : null,
    updatedAt: raw.lastUpdatedDate ? normalizeAzureDate(raw.lastUpdatedDate) : null,
    isDeleted: raw.isDeleted ?? false,
    context,
    comments: (raw.comments ?? []).map(toComment),
  });
}

const rawIterationSchema = z.object({
  id: positiveInt,
  description: z.string().max(4096).nullish(),
  createdDate: z.string().min(1).max(128).nullish(),
  sourceRefCommit: z.object({ commitId: commitHex }).nullish(),
  targetRefCommit: z.object({ commitId: commitHex }).nullish(),
  commonRefCommit: z.object({ commitId: commitHex }).nullish(),
});

function toIteration(raw: z.infer<typeof rawIterationSchema>) {
  return providerAzureIterationSchema.parse({
    id: raw.id,
    description: raw.description ?? '',
    createdAt: raw.createdDate ? normalizeAzureDate(raw.createdDate) : null,
    sourceCommit: raw.sourceRefCommit?.commitId.toLowerCase() ?? null,
    targetCommit: raw.targetRefCommit?.commitId.toLowerCase() ?? null,
    commonCommit: raw.commonRefCommit?.commitId.toLowerCase() ?? null,
  });
}

export async function loadAzurePullRequests(
  read: AzureReadJson,
  origin: string,
  input: ProviderAzurePullListOptions,
) {
  const options = providerAzurePullListOptionsSchema.parse(input);
  const skip = (options.page - 1) * 100;
  const endpoint = `${repoApiPrefix(options.repository)}/pullrequests?api-version=7.1&searchCriteria.status=${options.status}&$top=100&$skip=${skip}`;
  return read(endpoint, (data) => {
    const parsed = z.object({ value: z.array(rawPullSchema).max(100) }).parse(data);
    const seen = new Set<number>();
    const pullRequests = parsed.value.map((item) => {
      if (seen.has(item.pullRequestId))
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps returned duplicate pull requests.',
        );
      seen.add(item.pullRequestId);
      return toPullSummary(item, origin, options.repository);
    });
    return providerAzurePullPageSchema.parse({
      pullRequests,
      nextPage: pullRequests.length === 100 && options.page < 100 ? options.page + 1 : null,
      limited: pullRequests.length === 100 && options.page === 100,
    });
  });
}

export async function loadAzurePullRequest(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzurePullOptions,
  includeCounts = true,
) {
  const options = providerAzurePullOptionsSchema.parse(input);
  const base = repoApiPrefix(options.repository);
  const raw = await read(`${base}/pullrequests/${options.number}?api-version=7.1`, (data) =>
    rawPullSchema.parse(data),
  );
  if (raw.pullRequestId !== options.number)
    throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned another pull request.');
  const summary = toPullSummary(raw, origin, options.repository);
  const projectId = raw.repository?.project?.id;
  if (!projectId)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Azure DevOps did not include project metadata for this pull request.',
    );
  const reviewers = (raw.reviewers ?? []).map((reviewer) =>
    providerAzureReviewerSchema.parse({
      id: reviewer.id,
      displayName: reviewer.displayName,
      vote: normalizeVote(reviewer.vote),
      isRequired: reviewer.isRequired ?? false,
      hasDeclined: reviewer.hasDeclined ?? false,
      isContainer: reviewer.isContainer ?? false,
    }),
  );

  let commitsCount: number | null = null;
  let commitsLimited = false;
  let workItemsCount: number | null = null;
  if (includeCounts) {
    try {
      const commits = await read(
        `${base}/pullrequests/${options.number}/commits?api-version=7.1&$top=101`,
        (data) => z.object({ value: z.array(z.unknown()).max(101) }).parse(data),
      );
      commitsLimited = commits.value.length > 100;
      commitsCount = Math.min(commits.value.length, 100);
    } catch (error) {
      if (!(
        error instanceof ProviderError &&
        (error.httpStatus === 403 || error.httpStatus === 404)
      ))
        throw error;
    }
    try {
      const workItems = await read(
        `${base}/pullrequests/${options.number}/workitems?api-version=7.1`,
        (data) => z.object({ value: z.array(z.unknown()).max(1000) }).parse(data),
      );
      workItemsCount = workItems.value.length;
    } catch (error) {
      if (!(
        error instanceof ProviderError &&
        (error.httpStatus === 403 || error.httpStatus === 404)
      ))
        throw error;
    }
  }

  return providerAzurePullDetailsSchema.parse({
    ...summary,
    projectId,
    repositoryId: options.repository.repositoryId,
    description: raw.description ?? '',
    lastMergeSourceCommit: raw.lastMergeSourceCommit?.commitId.toLowerCase() ?? null,
    lastMergeTargetCommit: raw.lastMergeTargetCommit?.commitId.toLowerCase() ?? null,
    lastMergeCommit: raw.lastMergeCommit?.commitId.toLowerCase() ?? null,
    reviewers,
    commitsCount,
    commitsLimited,
    workItemsCount,
    currentUserId: normalizeAzureUuid(userId),
  });
}

export async function loadAzurePullIterations(
  read: AzureReadJson,
  input: ProviderAzurePullOptions,
) {
  const options = providerAzurePullOptionsSchema.parse(input);
  const endpoint = `${repoApiPrefix(options.repository)}/pullrequests/${options.number}/iterations?api-version=7.1`;
  return read(endpoint, (data) => {
    const parsed = z.object({ value: z.array(rawIterationSchema).max(200) }).parse(data);
    const seen = new Set<number>();
    const iterations = parsed.value
      .map((item) => {
        if (seen.has(item.id))
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Azure DevOps returned duplicate pull-request iterations.',
          );
        seen.add(item.id);
        return toIteration(item);
      })
      .sort((a, b) => a.id - b.id);
    return providerAzurePullIterationsSchema.parse({ iterations });
  });
}

export async function loadAzurePullFiles(
  read: AzureReadJson,
  input: ProviderAzurePullFilesOptions,
) {
  const options = providerAzurePullFilesOptionsSchema.parse(input);
  const { iterations } = await loadAzurePullIterations(read, {
    repository: options.repository,
    number: options.number,
  });
  const iteration = iterations.find((item) => item.id === options.iterationId);
  if (!iteration)
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The selected pull-request iteration is no longer available. Refresh details.',
    );
  const skip = (options.page - 1) * 100;
  const endpoint = `${repoApiPrefix(options.repository)}/pullrequests/${options.number}/iterations/${options.iterationId}/changes?api-version=7.1&$top=100&$skip=${skip}`;
  return read(endpoint, (data) => {
    const rawChange = z.object({
      changeId: positiveInt.optional(),
      changeTrackingId: nonNegInt.optional(),
      changeType: z.union([z.string(), z.number()]),
      sourceServerItem: z.string().min(1).max(4096).nullish(),
      item: z.object({
        path: z.string().min(1).max(4096),
        objectId: commitHex.nullish(),
        originalObjectId: commitHex.nullish(),
      }),
    });
    const parsed = z
      .object({
        changeEntries: z.array(rawChange).max(100),
        nextSkip: nonNegInt.nullish(),
        nextTop: nonNegInt.nullish(),
      })
      .parse(data);
    const files = parsed.changeEntries.map((entry, index) => {
      const normalizedPath = providerAzureFilePathSchema.parse(
        entry.item.path.startsWith('/') ? entry.item.path : `/${entry.item.path}`,
      );
      const previousPath = entry.sourceServerItem
        ? providerAzureFilePathSchema.parse(
            entry.sourceServerItem.startsWith('/')
              ? entry.sourceServerItem
              : `/${entry.sourceServerItem}`,
          )
        : null;
      return {
        changeId: entry.changeId ?? skip + index + 1,
        changeTrackingId: entry.changeTrackingId ?? 0,
        path: normalizedPath,
        previousPath,
        changeType: normalizeChangeType(entry.changeType),
        objectId: entry.item.objectId?.toLowerCase() ?? null,
        originalObjectId: entry.item.originalObjectId?.toLowerCase() ?? null,
      };
    });
    const hasMore =
      (parsed.nextSkip !== undefined && parsed.nextSkip !== null && parsed.nextSkip > skip) ||
      files.length === 100;
    return providerAzurePullFilesPageSchema.parse({
      iteration,
      files,
      nextPage: hasMore && options.page < 100 ? options.page + 1 : null,
      limited: hasMore && options.page === 100,
    });
  });
}

function buildUnifiedDiff(oldPath: string, newPath: string, oldText: string, newText: string) {
  const oldLines = oldText ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = newText ? newText.replace(/\r\n/g, '\n').split('\n') : [];
  if (oldLines.length && oldLines.at(-1) === '') oldLines.pop();
  if (newLines.length && newLines.at(-1) === '') newLines.pop();

  const header = [`--- a${oldPath}`, `+++ b${newPath}`];
  const ops: { kind: ' ' | '-' | '+'; text: string }[] = [];

  if (oldLines.length * newLines.length <= 2_500_000) {
    // Classic LCS DP over bounded files for clean unified hunks
    const n = oldLines.length;
    const m = newLines.length;
    const dp = new Int32Array((n + 1) * (m + 1));
    const width = m + 1;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] =
          oldLines[i] === newLines[j]
            ? dp[(i + 1) * width + (j + 1)]! + 1
            : Math.max(dp[(i + 1) * width + j]!, dp[i * width + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (oldLines[i] === newLines[j]) {
        ops.push({ kind: ' ', text: oldLines[i]! });
        i++;
        j++;
      } else if (dp[(i + 1) * width + j]! >= dp[i * width + (j + 1)]!) {
        ops.push({ kind: '-', text: oldLines[i]! });
        i++;
      } else {
        ops.push({ kind: '+', text: newLines[j]! });
        j++;
      }
    }
    while (i < n) ops.push({ kind: '-', text: oldLines[i++]! });
    while (j < m) ops.push({ kind: '+', text: newLines[j++]! });
  } else {
    // Large-line-count linear fallback: common prefix + suffix
    let prefix = 0;
    while (
      prefix < oldLines.length &&
      prefix < newLines.length &&
      oldLines[prefix] === newLines[prefix]
    )
      prefix++;
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    )
      suffix++;
    for (let i = 0; i < prefix; i++) ops.push({ kind: ' ', text: oldLines[i]! });
    for (let i = prefix; i < oldLines.length - suffix; i++)
      ops.push({ kind: '-', text: oldLines[i]! });
    for (let j = prefix; j < newLines.length - suffix; j++)
      ops.push({ kind: '+', text: newLines[j]! });
    for (let i = oldLines.length - suffix; i < oldLines.length; i++)
      ops.push({ kind: ' ', text: oldLines[i]! });
  }

  // Group into unified hunks with 3 lines of context
  const changedIndexes: number[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]!.kind !== ' ') changedIndexes.push(idx);
  }
  if (!changedIndexes.length) return '';

  const context = 3;
  const ranges: [number, number][] = [];
  for (const idx of changedIndexes) {
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length - 1, idx + context);
    const last = ranges.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  const lines: string[] = [...header];
  let oldLineNum = 1;
  let newLineNum = 1;
  let cursor = 0;
  for (const [start, end] of ranges) {
    while (cursor < start) {
      const op = ops[cursor++]!;
      if (op.kind !== '+') oldLineNum++;
      if (op.kind !== '-') newLineNum++;
    }
    const hunkOldStart = oldLineNum;
    const hunkNewStart = newLineNum;
    let hunkOldCount = 0;
    let hunkNewCount = 0;
    const hunkLines: string[] = [];
    while (cursor <= end) {
      const op = ops[cursor++]!;
      hunkLines.push(`${op.kind}${op.text}`);
      if (op.kind !== '+') {
        hunkOldCount++;
        oldLineNum++;
      }
      if (op.kind !== '-') {
        hunkNewCount++;
        newLineNum++;
      }
    }
    lines.push(
      `@@ -${hunkOldCount === 0 ? Math.max(0, hunkOldStart - 1) : hunkOldStart},${hunkOldCount} +${hunkNewCount === 0 ? Math.max(0, hunkNewStart - 1) : hunkNewStart},${hunkNewCount} @@`,
    );
    lines.push(...hunkLines);
  }
  return lines.join('\n');
}

function decodeUtf8Text(bytes: Buffer): { binary: boolean; text: string } {
  if (bytes.includes(0)) return { binary: true, text: '' };
  try {
    return { binary: false, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { binary: true, text: '' };
  }
}

export async function loadAzurePullFileDiff(
  read: AzureReadJson,
  readRaw: AzureReadRaw,
  input: ProviderAzurePullFileDiffOptions,
) {
  const options = providerAzurePullFileDiffOptionsSchema.parse(input);
  const { iterations } = await loadAzurePullIterations(read, {
    repository: options.repository,
    number: options.number,
  });
  const iteration = iterations.find((item) => item.id === options.iterationId);
  const expectedBase = iteration?.commonCommit ?? iteration?.targetCommit;
  if (
    !iteration ||
    iteration.sourceCommit !== options.sourceCommit ||
    expectedBase !== options.baseCommit
  )
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull-request iteration commits changed. Refresh files before inspecting this diff.',
    );

  const base = repoApiPrefix(options.repository);
  const maxFileBytes = 512 * 1024;
  const oldTargetPath = options.previousPath ?? options.path;

  const oldRaw =
    options.changeType === 'added'
      ? { bytes: Buffer.alloc(0), notFound: true, tooLarge: false }
      : await readRaw(
          `${base}/items?path=${encodeURIComponent(oldTargetPath)}&versionDescriptor.version=${options.baseCommit}&versionDescriptor.versionType=commit&api-version=7.1`,
          { maxBytes: maxFileBytes, allowNotFound: true },
        );
  if (oldRaw.tooLarge)
    return providerAzurePullFileDiffSchema.parse({
      path: options.path,
      previousPath: options.previousPath,
      text: '',
      binary: false,
      tooLarge: true,
      truncated: false,
    });
  const newRaw =
    options.changeType === 'deleted'
      ? { bytes: Buffer.alloc(0), notFound: true, tooLarge: false }
      : await readRaw(
          `${base}/items?path=${encodeURIComponent(options.path)}&versionDescriptor.version=${options.sourceCommit}&versionDescriptor.versionType=commit&api-version=7.1`,
          { maxBytes: maxFileBytes, allowNotFound: true },
        );

  if (newRaw.tooLarge)
    return providerAzurePullFileDiffSchema.parse({
      path: options.path,
      previousPath: options.previousPath,
      text: '',
      binary: false,
      tooLarge: true,
      truncated: false,
    });

  const oldDecoded = decodeUtf8Text(oldRaw.bytes);
  const newDecoded = decodeUtf8Text(newRaw.bytes);
  if (oldDecoded.binary || newDecoded.binary)
    return providerAzurePullFileDiffSchema.parse({
      path: options.path,
      previousPath: options.previousPath,
      text: '',
      binary: true,
      tooLarge: false,
      truncated: false,
    });

  const diff = buildUnifiedDiff(oldTargetPath, options.path, oldDecoded.text, newDecoded.text);
  const truncated = diff.length > 262144;
  return providerAzurePullFileDiffSchema.parse({
    path: options.path,
    previousPath: options.previousPath,
    text: truncated ? diff.slice(0, 262144) : diff,
    binary: false,
    tooLarge: false,
    truncated,
  });
}

export async function loadAzurePullThreads(
  read: AzureReadJson,
  input: ProviderAzurePullThreadsOptions,
) {
  const options = providerAzurePullThreadsOptionsSchema.parse(input);
  const endpoint = `${repoApiPrefix(options.repository)}/pullrequests/${options.number}/threads?api-version=7.1`;
  return read(endpoint, (data) => {
    const parsed = z.object({ value: z.array(rawThreadSchema).max(2000) }).parse(data);
    const seen = new Set<number>();
    const all = parsed.value
      .filter((thread) => !thread.isDeleted)
      .map((thread) => {
        if (seen.has(thread.id))
          throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned duplicate threads.');
        seen.add(thread.id);
        return toThread(thread);
      });
    const pageSize = 50;
    const start = (options.page - 1) * pageSize;
    const slice = all.slice(start, start + pageSize);
    const hasMore = start + pageSize < all.length;
    return providerAzurePullThreadsPageSchema.parse({
      threads: slice,
      nextPage: hasMore && options.page < 100 ? options.page + 1 : null,
      limited: hasMore && options.page === 100,
    });
  });
}

export async function loadAzurePullStatuses(
  read: AzureReadJson,
  input: ProviderAzurePullStatusesOptions,
) {
  const options = providerAzurePullStatusesOptionsSchema.parse(input);
  const base = repoApiPrefix(options.repository);
  const rawStatus = z.object({
    id: positiveInt,
    state: z.enum(['succeeded', 'failed', 'pending', 'error', 'notApplicable', 'notSet']).nullish(),
    description: z.string().max(4096).nullish(),
    iterationId: nonNegInt.nullish(),
    updatedDate: z.string().min(1).max(128).nullish(),
    creationDate: z.string().min(1).max(128).nullish(),
    context: z.object({
      name: z.string().min(1).max(512),
      genre: z.string().max(512).nullish(),
    }),
  });
  const statuses = await read(
    `${base}/pullrequests/${options.number}/statuses?api-version=7.1`,
    (data) => {
      const parsed = z.object({ value: z.array(rawStatus).max(500) }).parse(data);
      return parsed.value.map((entry) =>
        providerAzurePullStatusEntrySchema.parse({
          id: entry.id,
          state: entry.state ?? 'notSet',
          name: entry.context.name,
          genre: entry.context.genre ?? '',
          description: entry.description ?? '',
          iterationId: entry.iterationId ?? null,
          updatedAt: entry.updatedDate
            ? normalizeAzureDate(entry.updatedDate)
            : entry.creationDate
              ? normalizeAzureDate(entry.creationDate)
              : null,
        }),
      );
    },
  );

  const artifactId = `vstfs:///CodeReview/CodeReviewId/${options.projectId}/${options.number}`;
  const rawPolicy = z.object({
    evaluationId: rawUuidSchema,
    status: z.string().min(1).max(64).nullish(),
    startedDate: z.string().min(1).max(128).nullish(),
    completedDate: z.string().min(1).max(128).nullish(),
    configuration: z.object({
      isEnabled: z.boolean().nullish(),
      isBlocking: z.boolean().nullish(),
      type: z.object({ displayName: z.string().min(1).max(512) }),
    }),
  });
  let policies: z.infer<typeof providerAzurePolicyEvaluationSchema>[] = [];
  let policiesUnavailable = false;
  try {
    policies = await read(
      `/${encodeAzurePathSegment(options.repository.project)}/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifactId)}&api-version=7.1-preview.1`,
      (data) => {
        const parsed = z.object({ value: z.array(rawPolicy).max(500) }).parse(data);
        const validStatuses = new Set([
          'queued',
          'running',
          'approved',
          'rejected',
          'notApplicable',
          'broken',
        ]);
        return parsed.value.map((item) =>
          providerAzurePolicyEvaluationSchema.parse({
            evaluationId: item.evaluationId,
            status: item.status && validStatuses.has(item.status) ? item.status : 'unknown',
            displayName: item.configuration.type.displayName,
            isBlocking: item.configuration.isBlocking ?? false,
            isEnabled: item.configuration.isEnabled ?? true,
            startedAt: item.startedDate ? normalizeAzureDate(item.startedDate) : null,
            completedAt: item.completedDate ? normalizeAzureDate(item.completedDate) : null,
          }),
        );
      },
    );
  } catch (error) {
    if (error instanceof ProviderError && (error.httpStatus === 403 || error.httpStatus === 404))
      policiesUnavailable = true;
    else throw error;
  }

  return providerAzurePullStatusesResultSchema.parse({
    statuses,
    policies,
    policiesUnavailable,
  });
}

// --- Reviewed Write Actions ---

export async function previewAzureThreadAction(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzureThreadIntent,
) {
  const intent = providerAzureThreadIntentSchema.parse(input);
  const pullRequest = await loadAzurePullRequest(
    read,
    origin,
    userId,
    { repository: intent.repository, number: intent.number },
    false,
  );
  const base = repoApiPrefix(intent.repository);
  let thread = null;
  if (intent.action === 'reply' || intent.action === 'status') {
    thread = await read(
      `${base}/pullrequests/${intent.number}/threads/${intent.threadId}?api-version=7.1`,
      (data) => {
        const parsed = toThread(rawThreadSchema.parse(data));
        if (parsed.id !== intent.threadId)
          throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned another thread.');
        return parsed;
      },
    );
    if (thread.isDeleted)
      throw new ProviderError(
        'PROVIDER_DISCUSSION_STATE',
        'This thread has been deleted. Refresh threads before continuing.',
      );
    if (intent.action === 'status' && thread.status === intent.status)
      throw new ProviderError(
        'PROVIDER_DISCUSSION_STATE',
        'This thread already has the requested status. Refresh threads.',
      );
  }

  let inline = null;
  let iterationSnapshot = null;
  if (intent.action === 'inline') {
    const page = await loadAzurePullFiles(read, {
      repository: intent.repository,
      number: intent.number,
      iterationId: intent.iterationId,
      page: intent.page ?? 1,
    });
    const found = page.files.find((file) => file.path === intent.filePath);
    if (!found)
      throw new ProviderError(
        'PROVIDER_COMMENT_TARGET',
        'This file was not found in the selected pull-request iteration. Refresh files before commenting.',
      );
    inline = {
      filePath: intent.filePath,
      side: intent.side,
      line: intent.line,
      iterationId: intent.iterationId,
    };
    iterationSnapshot = page.iteration;
  }

  const revision = createHash('sha256')
    .update(JSON.stringify({ origin, userId, intent, pullRequest, thread, iterationSnapshot }))
    .digest('hex');
  return providerAzureThreadPreviewSchema.parse({ pullRequest, thread, inline, revision });
}

export async function writeAzureThreadAction(
  read: AzureReadJson,
  write: AzureWriteJson,
  origin: string,
  userId: string,
  input: ProviderAzureThreadWrite,
) {
  const { intent, revision } = providerAzureThreadWriteSchema.parse(input);
  const current = await previewAzureThreadAction(read, origin, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_DISCUSSION',
      'The pull request or thread changed. Review the action again before submitting.',
    );
  const base = repoApiPrefix(intent.repository);
  const threadsUrl = `${base}/pullrequests/${intent.number}/threads`;

  if (intent.action === 'reply') {
    const parentId = current.thread?.comments[0]?.id ?? 1;
    return write(
      `${threadsUrl}/${intent.threadId}/comments?api-version=7.1`,
      'POST',
      {
        content: intent.body,
        parentCommentId: parentId,
        commentType: 1,
      },
      (data) => {
        const comment = toComment(rawCommentSchema.parse(data));
        return providerAzureThreadWrittenSchema.parse({ kind: 'replied', comment });
      },
      { expectedStatuses: [200, 201] },
    );
  }

  if (intent.action === 'status') {
    return write(
      `${threadsUrl}/${intent.threadId}?api-version=7.1`,
      'PATCH',
      { status: intent.status },
      (data) => {
        const updated = toThread(rawThreadSchema.parse(data));
        if (updated.id !== intent.threadId || updated.status !== intent.status)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Azure DevOps did not acknowledge the requested thread status.',
          );
        return providerAzureThreadWrittenSchema.parse({ kind: 'updated', thread: updated });
      },
      { expectedStatuses: [200] },
    );
  }

  const threadContext =
    intent.action === 'inline'
      ? {
          filePath: intent.filePath,
          ...(intent.side === 'left'
            ? {
                leftFileStart: { line: intent.line, offset: 1 },
                leftFileEnd: { line: intent.line, offset: 1 },
              }
            : {
                rightFileStart: { line: intent.line, offset: 1 },
                rightFileEnd: { line: intent.line, offset: 1 },
              }),
        }
      : undefined;

  return write(
    `${threadsUrl}?api-version=7.1`,
    'POST',
    {
      comments: [{ parentCommentId: 0, content: intent.body, commentType: 1 }],
      status: 'active',
      ...(threadContext ? { threadContext } : {}),
    },
    (data) => {
      const created = toThread(rawThreadSchema.parse(data));
      if (!created.comments.length)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps returned a thread without comments.',
        );
      if (intent.action === 'inline' && created.context?.filePath !== intent.filePath)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps did not acknowledge the inline file location for this thread.',
        );
      return providerAzureThreadWrittenSchema.parse({ kind: 'created', thread: created });
    },
    { expectedStatuses: [200, 201] },
  );
}

export async function previewAzurePullVote(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzureVoteIntent,
) {
  const intent = providerAzureVoteIntentSchema.parse(input);
  const normalizedUserId = normalizeAzureUuid(userId);
  const pullRequest = await loadAzurePullRequest(
    read,
    origin,
    normalizedUserId,
    { repository: intent.repository, number: intent.number },
    false,
  );
  if (pullRequest.status !== 'active')
    throw new ProviderError(
      'PROVIDER_REVIEW_STATE',
      'Votes can only be submitted on active pull requests.',
    );
  const existing = pullRequest.reviewers.find((reviewer) => reviewer.id === normalizedUserId);
  const currentVote = existing ? existing.vote : null;
  const revision = createHash('sha256')
    .update(JSON.stringify({ origin, userId: normalizedUserId, intent, pullRequest }))
    .digest('hex');
  return providerAzureVotePreviewSchema.parse({
    pullRequest,
    currentVote,
    requestedVote: intent.vote,
    revision,
  });
}

export async function submitAzurePullVote(
  read: AzureReadJson,
  write: AzureWriteJson,
  origin: string,
  userId: string,
  input: ProviderAzureVoteWrite,
) {
  const { intent, revision } = providerAzureVoteWriteSchema.parse(input);
  const normalizedUserId = normalizeAzureUuid(userId);
  const current = await previewAzurePullVote(read, origin, normalizedUserId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_REVIEW',
      'The pull request changed since this vote was reviewed. Review again before submitting.',
    );
  const endpoint = `${repoApiPrefix(intent.repository)}/pullrequests/${intent.number}/reviewers/${normalizedUserId}?api-version=7.1`;
  return write(
    endpoint,
    'PUT',
    { vote: intent.vote },
    (data) => {
      const reviewer = rawReviewerSchema.parse(data);
      const parsed = providerAzureReviewerSchema.parse({
        id: reviewer.id,
        displayName: reviewer.displayName,
        vote: normalizeVote(reviewer.vote),
        isRequired: reviewer.isRequired ?? false,
        hasDeclined: reviewer.hasDeclined ?? false,
        isContainer: reviewer.isContainer ?? false,
      });
      if (parsed.id !== normalizedUserId || parsed.vote !== intent.vote)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps did not acknowledge the submitted reviewer vote.',
        );
      return parsed;
    },
    { expectedStatuses: [200] },
  );
}

async function resolveBranchCommit(
  read: AzureReadJson,
  repository: ProviderAzureRepositoryTarget,
  branch: string,
): Promise<string> {
  const fullRef = `refs/heads/${branch}`;
  const endpoint = `${repoApiPrefix(repository)}/refs?filter=${encodeURIComponent(`heads/${branch}`)}&api-version=7.1`;
  return read(endpoint, (data) => {
    const parsed = z
      .object({
        value: z
          .array(
            z.object({
              name: z.string().min(1).max(1024),
              objectId: commitHex,
            }),
          )
          .max(200),
      })
      .parse(data);
    const exact = parsed.value.find((ref) => ref.name === fullRef);
    if (!exact)
      throw new ProviderError(
        'PROVIDER_PULL_BRANCH',
        `Remote branch "${branch}" was not found. Push the branch before creating a pull request.`,
      );
    return exact.objectId.toLowerCase();
  });
}

export async function previewAzureCreatePull(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzureCreatePullIntent,
) {
  const intent = providerAzureCreatePullIntentSchema.parse(input);
  const sourceCommit = await resolveBranchCommit(read, intent.repository, intent.sourceBranch);
  const targetCommit = await resolveBranchCommit(read, intent.repository, intent.targetBranch);
  if (sourceCommit === targetCommit)
    throw new ProviderError(
      'PROVIDER_PULL_STATE',
      'Source and target branches currently point to the same commit.',
    );
  const revision = createHash('sha256')
    .update(JSON.stringify({ origin, userId, intent, sourceCommit, targetCommit }))
    .digest('hex');
  return providerAzureCreatePullPreviewSchema.parse({
    sourceBranch: intent.sourceBranch,
    targetBranch: intent.targetBranch,
    sourceCommit,
    targetCommit,
    revision,
  });
}

export async function createAzurePull(
  read: AzureReadJson,
  write: AzureWriteJson,
  origin: string,
  userId: string,
  input: ProviderAzureCreatePullWrite,
) {
  const { intent, revision } = providerAzureCreatePullWriteSchema.parse(input);
  const current = await previewAzureCreatePull(read, origin, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_PULL',
      'Remote branch commits or pull-request options changed. Review again before creating.',
    );
  const endpoint = `${repoApiPrefix(intent.repository)}/pullrequests?api-version=7.1`;
  return write(
    endpoint,
    'POST',
    {
      sourceRefName: `refs/heads/${intent.sourceBranch}`,
      targetRefName: `refs/heads/${intent.targetBranch}`,
      title: intent.title,
      description: intent.description,
      isDraft: intent.isDraft,
    },
    (data) => {
      const raw = rawPullSchema.parse(data);
      const summary = toPullSummary(raw, origin, intent.repository);
      if (
        summary.sourceRefName !== `refs/heads/${intent.sourceBranch}` ||
        summary.targetRefName !== `refs/heads/${intent.targetBranch}` ||
        summary.isDraft !== intent.isDraft
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps returned an unexpected pull request.',
        );
      return summary;
    },
    { expectedStatuses: [200, 201] },
  );
}

export async function previewAzureCompletePull(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzureCompletePullIntent,
) {
  const intent = providerAzureCompletePullIntentSchema.parse(input);
  const pullRequest = await loadAzurePullRequest(
    read,
    origin,
    userId,
    { repository: intent.repository, number: intent.number },
    false,
  );
  if (pullRequest.status !== 'active')
    throw new ProviderError('PROVIDER_MERGE_STATE', 'This pull request is no longer active.');
  if (pullRequest.isDraft)
    throw new ProviderError('PROVIDER_MERGE_STATE', 'Draft pull requests cannot be completed.');
  if (
    !pullRequest.lastMergeSourceCommit ||
    pullRequest.lastMergeSourceCommit !== intent.lastMergeSourceCommit
  )
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull-request source commit changed. Refresh details before completing.',
    );
  if (
    pullRequest.mergeStatus === 'conflicts' ||
    pullRequest.mergeStatus === 'failure' ||
    pullRequest.mergeStatus === 'rejectedByPolicy'
  )
    throw new ProviderError(
      'PROVIDER_MERGE_STATE',
      `Azure DevOps reports merge status "${pullRequest.mergeStatus}". Resolve it before completing.`,
    );
  const statusResult = await loadAzurePullStatuses(read, {
    repository: intent.repository,
    number: intent.number,
    projectId: pullRequest.projectId,
  });
  const blockedPolicy = statusResult.policies.find(
    (policy) =>
      policy.isEnabled &&
      policy.isBlocking &&
      (policy.status === 'rejected' || policy.status === 'broken'),
  );
  if (blockedPolicy)
    throw new ProviderError(
      'PROVIDER_MERGE_STATE',
      `Blocking policy "${blockedPolicy.displayName}" is ${blockedPolicy.status}.`,
    );

  const revision = createHash('sha256')
    .update(
      JSON.stringify({
        origin,
        userId,
        intent,
        pullRequest,
        policies: statusResult.policies,
      }),
    )
    .digest('hex');
  return providerAzureCompletePullPreviewSchema.parse({
    pullRequest,
    policies: statusResult.policies,
    policiesUnavailable: statusResult.policiesUnavailable,
    revision,
  });
}

export async function completeAzurePull(
  read: AzureReadJson,
  write: AzureWriteJson,
  origin: string,
  userId: string,
  input: ProviderAzureCompletePullWrite,
) {
  const { intent, revision } = providerAzureCompletePullWriteSchema.parse(input);
  const current = await previewAzureCompletePull(read, origin, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull request, policy state or merge options changed. Review again before completing.',
    );
  const endpoint = `${repoApiPrefix(intent.repository)}/pullrequests/${intent.number}?api-version=7.1`;
  return write(
    endpoint,
    'PATCH',
    {
      status: 'completed',
      lastMergeSourceCommit: { commitId: intent.lastMergeSourceCommit },
      completionOptions: {
        mergeStrategy: intent.mergeStrategy,
        deleteSourceBranch: intent.deleteSourceBranch,
        ...(intent.mergeCommitMessage !== undefined
          ? { mergeCommitMessage: intent.mergeCommitMessage }
          : {}),
      },
    },
    (data) => {
      const raw = rawPullSchema.parse(data);
      const summary = toPullSummary(raw, origin, intent.repository);
      if (summary.id !== intent.number || summary.status !== 'completed')
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps did not acknowledge pull-request completion. Check its status before retrying.',
        );
      return summary;
    },
    { expectedStatuses: [200] },
  );
}
