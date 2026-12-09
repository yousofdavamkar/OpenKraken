import { z } from 'zod';
import { objectIdPattern } from './compact-refs.js';

const requestId = z.string().uuid();
const oidSchema = z.string().regex(objectIdPattern);
const safeSingleLine = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0') && !/[\r\n]/.test(value));

export const commitContextMenuActions = [
  'commit.viewDetails',
  'commit.copySha',
  'commit.createBranch',
  'commit.createTag',
  'commit.cherryPick',
  'commit.revert',
  'commit.resetSoft',
  'commit.resetMixed',
  'commit.resetHard',
  'commit.interactiveRebase',
] as const;

export const referenceContextMenuActions = [
  'reference.checkout',
  'reference.mergeIntoHead',
  'reference.rebaseHeadOnto',
  'reference.rename',
  'reference.setUpstream',
  'reference.delete',
  'reference.toggleHide',
  'reference.toggleSolo',
  'reference.togglePin',
] as const;

export const workingFileContextMenuActions = [
  'workingFile.resolve',
  'workingFile.stage',
  'workingFile.unstage',
  'workingFile.viewDiff',
  'workingFile.compare',
  'workingFile.edit',
  'workingFile.discard',
  'workingFile.copyPath',
] as const;

export const commitFileContextMenuActions = [
  'commitFile.compare',
  'commitFile.fileHistory',
  'commitFile.blame',
  'commitFile.copyPath',
] as const;

export const contextMenuActions = [
  ...commitContextMenuActions,
  ...referenceContextMenuActions,
  ...workingFileContextMenuActions,
  ...commitFileContextMenuActions,
] as const;

export const contextMenuActionSchema = z.enum(contextMenuActions);
export type ContextMenuAction = z.infer<typeof contextMenuActionSchema>;

export const contextMenuTargetSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('commit'),
      oid: oidSchema,
      isHead: z.boolean(),
      hasParent: z.boolean(),
      canCreateRef: z.boolean(),
      canIntegrate: z.boolean(),
      canReset: z.boolean(),
      canRebase: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('reference'),
      refKind: z.enum(['local', 'remote', 'tag', 'stash', 'other']),
      refName: safeSingleLine(1024),
      isHead: z.boolean(),
      isLocal: z.boolean(),
      canCheckout: z.boolean(),
      canIntegrate: z.boolean(),
      canRename: z.boolean(),
      canDelete: z.boolean(),
      canSetUpstream: z.boolean(),
      canToggleView: z.boolean(),
      canPin: z.boolean(),
      isHidden: z.boolean(),
      isSolo: z.boolean(),
      isPinned: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('workingFile'),
      path: safeSingleLine(4096),
      side: z.enum(['worktree', 'index']),
      canResolve: z.boolean(),
      canStage: z.boolean(),
      canUnstage: z.boolean(),
      canViewDiff: z.boolean(),
      canCompare: z.boolean(),
      canEdit: z.boolean(),
      canDiscard: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('commitFile'),
      oid: oidSchema,
      path: safeSingleLine(4096),
      hasParent: z.boolean(),
      canBlame: z.boolean(),
    })
    .strict(),
]);

export type ContextMenuTarget = z.infer<typeof contextMenuTargetSchema>;

export const contextMenuRequestSchema = z
  .object({
    id: requestId,
    method: z.literal('contextMenu'),
    target: contextMenuTargetSchema,
    x: z.number().int().min(0).max(32768).optional(),
    y: z.number().int().min(0).max(32768).optional(),
  })
  .strict();

export type ContextMenuRequest = z.infer<typeof contextMenuRequestSchema>;

export const contextMenuResultSchema = z
  .object({
    kind: z.literal('contextMenu'),
    action: contextMenuActionSchema.nullable(),
  })
  .strict();

export type ContextMenuResult = z.infer<typeof contextMenuResultSchema>;

export const contextMenuRequests = [contextMenuRequestSchema] as const;
export const contextMenuResults = [contextMenuResultSchema] as const;

export function isContextMenuActionForTarget(
  kind: ContextMenuTarget['kind'],
  action: ContextMenuAction,
): boolean {
  return action.startsWith(`${kind}.`);
}
