import { z } from 'zod';

const identity = z.string().regex(/^[0-9a-f]{64}$/);
const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
export const submoduleUrlSchema = z
  .string()
  .min(1)
  .max(32768)
  // eslint-disable-next-line no-control-regex -- Reject control bytes and leading dashes at the IPC boundary.
  .regex(/^[^-\x00-\x1f\x7f][^\x00-\x1f\x7f]*$/);
export const submodulePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      !value.startsWith('/') &&
      !value.endsWith('/') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
      value.split('/').length <= 128 &&
      !value.split('/').some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase())),
    'Use a repository-relative destination path separated by / without traversal or .git segments',
  );
export const submoduleBranchSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      ![...value].some(
        (char) => /\s/.test(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ),
    'Enter a valid branch name',
  );
export const submoduleTransportSchema = z.enum(['https', 'http', 'ssh', 'git', 'file']);
export type SubmoduleTransport = z.infer<typeof submoduleTransportSchema>;
export const submoduleStateSchema = z
  .object({
    revision: identity,
    entries: z
      .array(
        z
          .object({
            id: identity,
            parentId: identity.optional(),
            path: z.string().max(32768),
            depth: z.number().int().min(0).max(15),
            name: z.string().max(4096).optional(),
            url: z.string().max(32768).optional(),
            indexOid: oid.optional(),
            head: oid.optional(),
            initialized: z.boolean(),
            available: z.boolean(),
            outOfDate: z.boolean(),
            changedFiles: z.number().int().nonnegative().nullable(),
            state: z.enum([
              'uninitialized',
              'clean',
              'modified',
              'out-of-date',
              'conflict',
              'unavailable',
            ]),
            problem: z.string().optional(),
          })
          .strict(),
      )
      .max(256),
  })
  .strict();
export type SubmoduleState = z.infer<typeof submoduleStateSchema>;
export type Submodule = SubmoduleState['entries'][number];
export const submoduleUpdatePreviewSchema = z
  .object({
    token: z.string().uuid(),
    entries: submoduleStateSchema.shape.entries,
    sources: z
      .array(
        z
          .object({
            repository: z.string().max(32768),
            setting: z.string().max(32768),
            value: z.string().max(32768),
          })
          .strict(),
      )
      .max(2048),
  })
  .strict();
export type SubmoduleUpdatePreview = z.infer<typeof submoduleUpdatePreviewSchema>;
export const submoduleSyncPreviewSchema = z
  .object({
    token: z.string().uuid(),
    entries: z
      .array(
        z
          .object({
            path: z.string().max(32768),
            declaredUrl: z.string().max(32768),
            configuredUrl: z.string().max(32768).optional(),
            registered: z.boolean(),
          })
          .strict(),
      )
      .max(256),
    sources: submoduleUpdatePreviewSchema.shape.sources,
  })
  .strict();
export type SubmoduleSyncPreview = z.infer<typeof submoduleSyncPreviewSchema>;
export const submoduleAddPreviewSchema = z
  .object({
    token: z.string().uuid(),
    url: z.string().min(1).max(32768),
    path: submodulePathSchema,
    branch: submoduleBranchSchema.optional(),
    transport: submoduleTransportSchema,
    requiresLocalOptIn: z.boolean(),
    sources: submoduleUpdatePreviewSchema.shape.sources,
  })
  .strict();
export type SubmoduleAddPreview = z.infer<typeof submoduleAddPreviewSchema>;
export const submoduleRemovePreviewSchema = z
  .object({
    token: z.string().uuid(),
    submoduleId: identity,
    path: z.string().min(1).max(32768),
    name: z.string().max(4096).optional(),
    url: z.string().max(32768).optional(),
    initialized: z.boolean(),
    moduleGitDir: z.string().max(32768).optional(),
    hasStoredMetadata: z.boolean(),
  })
  .strict();
export type SubmoduleRemovePreview = z.infer<typeof submoduleRemovePreviewSchema>;
export const submoduleRequests = [
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('submoduleAddPreview'),
      repoId: identity,
      url: submoduleUrlSchema,
      path: submodulePathSchema,
      branch: submoduleBranchSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('addSubmodule'),
      repoId: identity,
      token: z.string().uuid(),
      allowLocal: z.boolean(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('submoduleRemovePreview'),
      repoId: identity,
      submoduleId: identity,
      revision: identity,
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('removeSubmodule'),
      repoId: identity,
      token: z.string().uuid(),
    })
    .strict(),
  z
    .object({ id: z.string().uuid(), method: z.literal('submoduleSyncPreview'), repoId: identity })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('syncSubmodules'),
      repoId: identity,
      token: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('submoduleUpdatePreview'),
      repoId: identity,
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('updateSubmodules'),
      repoId: identity,
      token: z.string().uuid(),
      allowLocal: z.boolean(),
    })
    .strict(),
  z.object({ id: z.string().uuid(), method: z.literal('submodules'), repoId: identity }).strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('openSubmodule'),
      repoId: identity,
      submoduleId: identity,
      revision: identity,
    })
    .strict(),
] as const;
