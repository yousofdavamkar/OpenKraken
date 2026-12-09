import { z } from 'zod';

const path = z
  .string()
  .max(32768)
  .refine((value) => !value.includes('\0'));
const repoId = z.string().regex(/^[0-9a-f]{64}$/);
const remote = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      !Array.from(value).some(
        (character) =>
          /\s/.test(character) || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      ),
  );
export const lfsTransportSchema = z.enum(['https', 'http', 'ssh', 'file', 'custom']);
export type LfsTransport = z.infer<typeof lfsTransportSchema>;
const lfsEndpoint = z
  .string()
  .min(1)
  .max(32768)
  .refine((value) => !/[\r\n\0]/.test(value));
const customTransfers = z.array(z.string().min(1).max(256)).max(32);
export const lfsRelativePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      !value.startsWith('/') &&
      !value.endsWith('/') &&
      !value.includes('\0') &&
      !value.includes('\\') &&
      !value.includes(':') &&
      ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
      value.split('/').length <= 128 &&
      !value.split('/').some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase())),
    'Use a repository-relative tracked file path',
  );
export const lfsLockIdSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      ![...value].some(
        (char) => /\s/.test(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ),
    'Invalid LFS lock ID',
  );
export const lfsStateSchema = z
  .object({
    available: z.boolean(),
    version: z.string().max(1024).optional(),
    files: z
      .array(
        z
          .object({
            path,
            oid: z.string().regex(/^[0-9a-f]{64}$/),
            size: z.number().int().nonnegative(),
            checkout: z.boolean(),
            downloaded: z.boolean(),
          })
          .strict(),
      )
      .max(10000),
    locks: z
      .array(
        z
          .object({
            id: z.string().max(4096),
            path,
            owner: z.string().max(4096).optional(),
            lockedAt: z.string().max(128).optional(),
          })
          .strict(),
      )
      .max(10000),
    lockError: z.string().max(4096).optional(),
  })
  .strict();
export type LfsState = z.infer<typeof lfsStateSchema>;
export const lfsLocksSchema = z
  .object({
    remote: z.string().min(1).max(1024),
    endpoint: lfsEndpoint,
    transport: lfsTransportSchema,
    customTransfers,
    checkedAt: z.string().datetime(),
    locks: lfsStateSchema.shape.locks,
  })
  .strict();
export type LfsLocks = z.infer<typeof lfsLocksSchema>;
export const lfsSetupPreviewSchema = z
  .object({
    token: z.string().uuid(),
    scope: z.enum(['repository', 'worktree']),
    configPath: path,
    hooksPath: path,
    skipSmudge: z.boolean(),
  })
  .strict();
export type LfsSetupPreview = z.infer<typeof lfsSetupPreviewSchema>;
export const lfsRequests = [
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsSetupPreview'),
      repoId,
      skipSmudge: z.boolean(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsSetup'),
      repoId,
      token: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsState'),
      repoId,
    })
    .strict(),
] as const;

export const lfsPullPreviewSchema = z
  .object({
    token: z.string().uuid(),
    remote: z.string().min(1).max(1024),
    endpoint: lfsEndpoint,
    transport: lfsTransportSchema,
    requiresLocalOptIn: z.boolean(),
    customTransfers,
    files: lfsStateSchema.shape.files,
    filters: z.array(z.string().max(32768)).max(2),
  })
  .strict();
export type LfsPullPreview = z.infer<typeof lfsPullPreviewSchema>;
export const lfsLockPreviewSchema = z
  .object({
    token: z.string().uuid(),
    remote: z.string().min(1).max(1024),
    endpoint: lfsEndpoint,
    transport: lfsTransportSchema,
    customTransfers,
    path: lfsRelativePathSchema,
    trackedByLfs: z.boolean(),
    existingLock: lfsStateSchema.shape.locks.element.optional(),
  })
  .strict();
export type LfsLockPreview = z.infer<typeof lfsLockPreviewSchema>;
export const lfsUnlockPreviewSchema = z
  .object({
    token: z.string().uuid(),
    remote: z.string().min(1).max(1024),
    endpoint: lfsEndpoint,
    transport: lfsTransportSchema,
    customTransfers,
    path: lfsRelativePathSchema.optional(),
    lockId: lfsLockIdSchema.optional(),
    owner: z.string().max(4096).optional(),
    lockedAt: z.string().max(128).optional(),
    modified: z.boolean(),
    missing: z.boolean(),
    forceRecommended: z.boolean(),
    warnings: z.array(z.string().max(512)).max(8),
  })
  .strict()
  .refine((value) => Boolean(value.path || value.lockId));
export type LfsUnlockPreview = z.infer<typeof lfsUnlockPreviewSchema>;
export const lfsLockResultSchema = z
  .object({
    lock: lfsStateSchema.shape.locks.element,
    state: lfsStateSchema,
    serverLocks: lfsLocksSchema.optional(),
    refreshWarning: z.string().max(1024).optional(),
  })
  .strict();
export type LfsLockResult = z.infer<typeof lfsLockResultSchema>;
export const lfsUnlockResultSchema = z
  .object({
    unlocked: z.literal(true),
    state: lfsStateSchema,
    serverLocks: lfsLocksSchema.optional(),
    refreshWarning: z.string().max(1024).optional(),
  })
  .strict();
export type LfsUnlockResult = z.infer<typeof lfsUnlockResultSchema>;
export const lfsTransferRequests = [
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsLocks'),
      repoId,
      remote,
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsLockPreview'),
      repoId,
      remote,
      path: lfsRelativePathSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsLock'),
      repoId,
      token: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsUnlockPreview'),
      repoId,
      remote,
      path: lfsRelativePathSchema.optional(),
      lockId: lfsLockIdSchema.optional(),
    })
    .strict()
    .refine((value) => Boolean(value.path || value.lockId), 'Specify a file path or lock ID'),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsUnlock'),
      repoId,
      token: z.string().uuid(),
      force: z.boolean(),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsPullPreview'),
      repoId,
      remote,
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      method: z.literal('lfsPull'),
      repoId,
      token: z.string().uuid(),
      allowLocal: z.boolean().optional(),
    })
    .strict(),
] as const;
