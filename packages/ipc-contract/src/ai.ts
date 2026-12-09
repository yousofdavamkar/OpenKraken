import { z } from 'zod';
import { objectIdPattern } from './compact-refs.js';

const requestId = z.string().uuid();
const repoId = z.string().regex(/^[0-9a-f]{64}$/);
const oidSchema = z.string().regex(objectIdPattern);
const pathBytes = z
  .string()
  .min(1)
  .max(65536)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);
const consentTokenSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const aiProviders = ['openai-compatible', 'anthropic'] as const;
export const aiProviderSchema = z.enum(aiProviders);
export type AiProvider = z.infer<typeof aiProviderSchema>;

export const defaultAiBaseUrls: Record<AiProvider, string> = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
};

export const defaultAiModels: Record<AiProvider, string> = {
  'openai-compatible': 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-20241022',
};

export const aiBaseUrlSchema = z
  .string()
  .min(8)
  .max(2048)
  .refine((value) => {
    if (value !== value.trim() || /[\p{Cc}\s]/u.test(value)) return false;
    if (!value.toLowerCase().startsWith('https://')) return false;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:') return false;
    if (!url.hostname) return false;
    if (url.username || url.password || url.search || url.hash) return false;
    const afterScheme = value.slice('https://'.length);
    const slashIndex = afterScheme.indexOf('/');
    const rawPath = slashIndex >= 0 ? afterScheme.slice(slashIndex) : '';
    if (
      rawPath.includes('..') ||
      rawPath.includes('//') ||
      rawPath.includes('\\') ||
      /%2e|%2f|%5c/i.test(rawPath)
    )
      return false;
    return true;
  }, 'Use an HTTPS endpoint URL without credentials, query parameters, or fragments.')
  .transform((value) => {
    const url = new URL(value);
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${pathname}`;
  });

export const aiModelSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:/-]+$/, 'Model name contains unsupported characters.');

export const aiApiKeySchema = z
  .string()
  .min(1)
  .max(16384)
  .regex(/^[\x21-\x7e]+$/, 'API key must contain only visible ASCII characters without spaces.');

export const aiBaseRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      !value.includes('..') &&
      !value.includes('@{') &&
      !/[\p{Cc}\s~^:?*[\]\\]/u.test(value),
    'Base reference is invalid.',
  );

export const aiActions = [
  'commitMessage',
  'explainCommit',
  'resolveConflict',
  'draftPullRequest',
] as const;
export const aiActionSchema = z.enum(aiActions);
export type AiAction = z.infer<typeof aiActionSchema>;

export const aiActionLabels: Record<AiAction, string> = {
  commitMessage: 'Generate commit message',
  explainCommit: 'Explain commit',
  resolveConflict: 'Suggest conflict resolution',
  draftPullRequest: 'Draft PR/MR description',
};

export const aiSettingsSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    enabled: z.boolean(),
    provider: aiProviderSchema,
    baseUrl: aiBaseUrlSchema,
    model: aiModelSchema,
  })
  .strict();
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export const aiStateSchema = aiSettingsSchema
  .extend({
    hasKey: z.boolean(),
    keychainAvailable: z.boolean(),
    warning: z.enum(['corrupt', 'unreadable', 'unsupported-version']).nullable(),
  })
  .strict();
export type AiState = z.infer<typeof aiStateSchema>;

export const aiConfigUpdateSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    enabled: z.boolean(),
    provider: aiProviderSchema,
    baseUrl: aiBaseUrlSchema,
    model: aiModelSchema,
    apiKey: aiApiKeySchema.optional(),
    clearKey: z.boolean().optional(),
  })
  .strict()
  .refine(
    (input) => !(input.apiKey !== undefined && input.clearKey),
    'Cannot set and clear the API key at the same time.',
  );
export type AiConfigUpdate = z.infer<typeof aiConfigUpdateSchema>;

export const aiPreviewTargetSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('commitMessage'),
      repoId,
    })
    .strict(),
  z
    .object({
      action: z.literal('explainCommit'),
      repoId,
      oid: oidSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('resolveConflict'),
      repoId,
      pathBytes,
    })
    .strict(),
  z
    .object({
      action: z.literal('draftPullRequest'),
      repoId,
      baseRef: aiBaseRefSchema.optional(),
    })
    .strict(),
]);
export type AiPreviewTarget = z.infer<typeof aiPreviewTargetSchema>;

export const aiPreviewSchema = z
  .object({
    consentToken: consentTokenSchema,
    action: aiActionSchema,
    provider: aiProviderSchema,
    host: z.string().min(1).max(512),
    endpoint: aiBaseUrlSchema,
    model: aiModelSchema,
    payloadText: z.string().max(65536),
    payloadBytes: z.number().int().nonnegative().max(65536),
    truncated: z.boolean(),
    redactedCount: z.number().int().nonnegative().max(10000),
    contextSummary: z.string().min(1).max(256),
    expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export type AiPreview = z.infer<typeof aiPreviewSchema>;

export const aiOutputSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('commitMessage'),
      subject: z.string().min(1).max(256),
      body: z.string().max(16384),
      message: z.string().min(1).max(16896),
    })
    .strict(),
  z
    .object({
      action: z.literal('explainCommit'),
      explanation: z.string().min(1).max(32768),
    })
    .strict(),
  z
    .object({
      action: z.literal('resolveConflict'),
      resolvedText: z.string().max(2 * 1024 * 1024),
      explanation: z.string().max(8192).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('draftPullRequest'),
      title: z.string().min(1).max(256),
      description: z.string().max(32768),
    })
    .strict(),
]);
export type AiOutput = z.infer<typeof aiOutputSchema>;

export const aiRequests = [
  z.object({ id: requestId, method: z.literal('aiRead') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('aiSaveConfig'),
      config: aiConfigUpdateSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('aiPreview'),
      target: aiPreviewTargetSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('aiExecute'),
      consentToken: consentTokenSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('aiDiscardPreview'),
      consentToken: consentTokenSchema,
    })
    .strict(),
] as const;

export const aiResults = [
  z.object({ kind: z.literal('aiState'), state: aiStateSchema }).strict(),
  z.object({ kind: z.literal('aiPreview'), preview: aiPreviewSchema }).strict(),
  z.object({ kind: z.literal('aiOutput'), output: aiOutputSchema }).strict(),
  z.object({ kind: z.literal('aiPreviewDiscarded') }).strict(),
] as const;
