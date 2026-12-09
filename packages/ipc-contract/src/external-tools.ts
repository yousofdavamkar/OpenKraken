import { z } from 'zod';

const requestId = z.string().uuid();
const repoId = z.string().regex(/^[0-9a-f]{64}$/);
const pathBytes = z
  .string()
  .min(1)
  .max(65536)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);
const diffSide = z.enum(['worktree', 'index']);

export const externalEditorPresetIds = [
  'code',
  'codium',
  'cursor',
  'zed',
  'subl',
  'nvim',
  'vim',
  'kate',
  'gedit',
] as const;
export type ExternalEditorPresetId = (typeof externalEditorPresetIds)[number];

export const externalDiffPresetIds = [
  'git-difftool',
  'meld',
  'kdiff3',
  'bcompare',
  'code',
  'codium',
  'cursor',
  'vimdiff',
  'opendiff',
] as const;
export type ExternalDiffPresetId = (typeof externalDiffPresetIds)[number];

export const externalEditorLabels: Record<ExternalEditorPresetId, string> = {
  code: 'Visual Studio Code',
  codium: 'VSCodium',
  cursor: 'Cursor',
  zed: 'Zed',
  subl: 'Sublime Text',
  nvim: 'Neovim',
  vim: 'Vim',
  kate: 'Kate',
  gedit: 'gedit',
};

export const externalDiffLabels: Record<ExternalDiffPresetId, string> = {
  'git-difftool': 'Git configured difftool',
  meld: 'Meld',
  kdiff3: 'KDiff3',
  bcompare: 'Beyond Compare',
  code: 'Visual Studio Code (--diff)',
  codium: 'VSCodium (--diff)',
  cursor: 'Cursor (--diff)',
  vimdiff: 'Vimdiff',
  opendiff: 'FileMerge (opendiff)',
};

export const executablePathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value), {
    message: 'Executable path contains invalid characters.',
  });

export const externalEditorSelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('auto') }).strict(),
  z.object({ kind: z.literal('preset'), id: z.enum(externalEditorPresetIds) }).strict(),
  z.object({ kind: z.literal('custom'), path: executablePathSchema }).strict(),
]);
export type ExternalEditorSelection = z.infer<typeof externalEditorSelectionSchema>;

export const externalDiffSelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('auto') }).strict(),
  z.object({ kind: z.literal('preset'), id: z.enum(externalDiffPresetIds) }).strict(),
  z.object({ kind: z.literal('custom'), path: executablePathSchema }).strict(),
]);
export type ExternalDiffSelection = z.infer<typeof externalDiffSelectionSchema>;

export const externalToolsSettingsSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    editor: externalEditorSelectionSchema,
    diff: externalDiffSelectionSchema,
  })
  .strict();
export type ExternalToolsSettings = z.infer<typeof externalToolsSettingsSchema>;

export const detectedExternalToolSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(128),
    command: z.string().min(1).max(4096),
    available: z.boolean(),
  })
  .strict();
export type DetectedExternalTool = z.infer<typeof detectedExternalToolSchema>;

export const externalToolsStateSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    editor: externalEditorSelectionSchema,
    diff: externalDiffSelectionSchema,
    detectedEditors: z.array(detectedExternalToolSchema).max(32),
    detectedDiffTools: z.array(detectedExternalToolSchema).max(32),
    warning: z.enum(['corrupt', 'unreadable', 'unsupported-version']).nullable(),
  })
  .strict();
export type ExternalToolsState = z.infer<typeof externalToolsStateSchema>;

export const externalToolsRequests = [
  z.object({ id: requestId, method: z.literal('externalToolsRead') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('externalToolsSave'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      editor: externalEditorSelectionSchema,
      diff: externalDiffSelectionSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('externalToolsPickExecutable'),
      tool: z.enum(['editor', 'diff']),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('openInExternalEditor'),
      repoId,
      pathBytes: pathBytes.optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('openInExternalDiff'),
      repoId,
      pathBytes,
      side: diffSide,
    })
    .strict(),
] as const;

export const externalToolsResults = [
  z.object({ kind: z.literal('externalTools'), state: externalToolsStateSchema }).strict(),
  z
    .object({ kind: z.literal('externalToolPicked'), path: executablePathSchema.nullable() })
    .strict(),
  z.object({ kind: z.literal('externalToolLaunched'), tool: z.string().min(1).max(128) }).strict(),
] as const;
