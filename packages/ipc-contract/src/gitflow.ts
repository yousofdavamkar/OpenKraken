import { z } from 'zod';

const requestId = z.string().uuid();
const identity = z.string().regex(/^[0-9a-f]{64}$/);
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const forbiddenRefChars = /[\p{Cc}\s~^:?*[\\]/u;

function validRefPart(value: string, allowTrailingSlash: boolean) {
  return (
    !value.startsWith('-') &&
    !value.startsWith('/') &&
    !value.startsWith('.') &&
    (allowTrailingSlash || !value.endsWith('/')) &&
    !value.endsWith('.') &&
    !value.endsWith('.lock') &&
    !value.includes('\0') &&
    !value.includes('..') &&
    !value.includes('//') &&
    !value.includes('@{') &&
    !forbiddenRefChars.test(value)
  );
}

export const gitFlowKindSchema = z.enum(['feature', 'release', 'hotfix']);
export type GitFlowKind = z.infer<typeof gitFlowKindSchema>;

export const gitFlowMergeModeSchema = z.enum(['no-ff', 'ff', 'squash']);
export type GitFlowMergeMode = z.infer<typeof gitFlowMergeModeSchema>;

export const gitFlowTagTypeSchema = z.enum(['annotated', 'lightweight']);
export type GitFlowTagType = z.infer<typeof gitFlowTagTypeSchema>;

export const gitFlowNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((value) => validRefPart(value, false), 'Enter a valid Git branch name.');

const gitFlowPrefixInputSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => validRefPart(value, true), 'Enter a valid Git branch prefix.');

const gitFlowVersionTagInputSchema = z
  .string()
  .max(128)
  .refine(
    (value) => value === '' || validRefPart(value, false),
    'Enter a valid Git tag prefix or leave empty.',
  );

export const gitFlowConfigInputSchema = z
  .object({
    master: gitFlowNameSchema,
    develop: gitFlowNameSchema,
    feature: gitFlowPrefixInputSchema,
    release: gitFlowPrefixInputSchema,
    hotfix: gitFlowPrefixInputSchema,
    support: gitFlowPrefixInputSchema,
    versiontag: gitFlowVersionTagInputSchema,
  })
  .strict()
  .refine((config) => config.master !== config.develop, {
    message: 'Production and develop branches must be different.',
  })
  .refine(
    (config) => new Set([config.feature, config.release, config.hotfix, config.support]).size === 4,
    {
      message: 'Feature, release, hotfix, and support prefixes must be distinct.',
    },
  );
export type GitFlowConfig = z.infer<typeof gitFlowConfigInputSchema>;

export const gitFlowConfigStateSchema = z
  .object({
    master: z.string().min(1).max(256),
    develop: z.string().min(1).max(256),
    feature: z.string().min(1).max(128),
    release: z.string().min(1).max(128),
    hotfix: z.string().min(1).max(128),
    support: z.string().min(1).max(128),
    versiontag: z.string().max(128),
  })
  .strict();

export const gitFlowBranchSchema = z
  .object({
    kind: gitFlowKindSchema,
    name: z.string().min(1).max(512),
    branch: z.string().min(1).max(1024),
    ref: z.string().min(1).max(1024),
    oid,
    current: z.boolean(),
  })
  .strict();
export type GitFlowBranch = z.infer<typeof gitFlowBranchSchema>;

export const gitFlowStateSchema = z
  .object({
    revision: identity,
    initialized: z.boolean(),
    configPresent: z.boolean(),
    masterExists: z.boolean(),
    developExists: z.boolean(),
    hasCommits: z.boolean(),
    currentBranch: z.string().max(1024).nullable(),
    dirtyTracked: z.boolean(),
    operationInProgress: z.boolean(),
    config: gitFlowConfigStateSchema,
    localBranches: z.array(z.string().min(1).max(1024)).max(5000),
    features: z.array(gitFlowBranchSchema).max(1000),
    releases: z.array(gitFlowBranchSchema).max(1000),
    hotfixes: z.array(gitFlowBranchSchema).max(1000),
  })
  .strict();
export type GitFlowState = z.infer<typeof gitFlowStateSchema>;

export const gitFlowInitOptionsSchema = z
  .object({
    revision: identity,
    config: gitFlowConfigInputSchema,
  })
  .strict();
export type GitFlowInitOptions = z.infer<typeof gitFlowInitOptionsSchema>;

export const gitFlowStartOptionsSchema = z
  .object({
    revision: identity,
    kind: gitFlowKindSchema,
    name: gitFlowNameSchema,
  })
  .strict();
export type GitFlowStartOptions = z.infer<typeof gitFlowStartOptionsSchema>;

export const gitFlowFinishOptionsSchema = z
  .object({
    kind: gitFlowKindSchema,
    name: gitFlowNameSchema,
    mergeMode: gitFlowMergeModeSchema,
    deleteBranch: z.boolean(),
    createTag: z.boolean(),
    tagType: gitFlowTagTypeSchema,
    tagMessage: z
      .string()
      .max(4096)
      .refine((value) => !value.includes('\0'))
      .optional(),
  })
  .strict();
export type GitFlowFinishOptions = z.infer<typeof gitFlowFinishOptionsSchema>;

export const gitFlowFinishStepSchema = z
  .object({
    kind: z.enum(['merge', 'tag', 'delete-branch']),
    description: z.string().min(1).max(1024),
    source: z.string().max(1024).optional(),
    target: z.string().max(1024).optional(),
    predictedConflicts: z.array(z.string().max(4096)).max(1000).optional(),
  })
  .strict();
export type GitFlowFinishStep = z.infer<typeof gitFlowFinishStepSchema>;

export const gitFlowFinishPreviewSchema = z
  .object({
    token: z.string().uuid(),
    kind: gitFlowKindSchema,
    name: z.string().min(1).max(256),
    branch: z.string().min(1).max(1024),
    tagName: z.string().max(512).optional(),
    steps: z.array(gitFlowFinishStepSchema).min(1).max(8),
    hasPredictedConflicts: z.boolean(),
  })
  .strict();
export type GitFlowFinishPreview = z.infer<typeof gitFlowFinishPreviewSchema>;

export const gitFlowRequests = [
  z
    .object({
      id: requestId,
      method: z.literal('gitFlowState'),
      repoId: identity,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('gitFlowInit'),
      repoId: identity,
      options: gitFlowInitOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('gitFlowStart'),
      repoId: identity,
      options: gitFlowStartOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('gitFlowFinishPreview'),
      repoId: identity,
      options: gitFlowFinishOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('gitFlowFinish'),
      repoId: identity,
      token: z.string().uuid(),
    })
    .strict(),
] as const;

export const gitFlowResults = [
  z.object({ kind: z.literal('gitFlowState'), state: gitFlowStateSchema }).strict(),
  z
    .object({ kind: z.literal('gitFlowFinishPreview'), preview: gitFlowFinishPreviewSchema })
    .strict(),
  z
    .object({
      kind: z.literal('gitFlowFinished'),
      state: gitFlowStateSchema,
      completed: z.boolean(),
      conflicted: z.boolean(),
      summary: z.string().min(1).max(2048),
    })
    .strict(),
] as const;
