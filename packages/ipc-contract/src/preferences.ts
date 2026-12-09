import { z } from 'zod';

const requestId = z.string().uuid();
const repoId = z.string().regex(/^[0-9a-f]{64}$/);

export const uiLanguages = ['system', 'en', 'es'] as const;
export const uiLanguageSchema = z.enum(uiLanguages);
export type UiLanguage = z.infer<typeof uiLanguageSchema>;

export const autoFetchIntervals = [0, 5, 15, 30] as const;
export const autoFetchIntervalSchema = z.union([
  z.literal(0),
  z.literal(5),
  z.literal(15),
  z.literal(30),
]);
export type AutoFetchInterval = z.infer<typeof autoFetchIntervalSchema>;

export const historyColumnWidthsPatchSchema = z
  .object({
    refs: z.number().int().min(60).max(480).optional(),
    commit: z.number().int().min(56).max(240).optional(),
    author: z.number().int().min(60).max(480).optional(),
    date: z.number().int().min(60).max(320).optional(),
  })
  .strict();
export type HistoryColumnWidthsPatch = z.infer<typeof historyColumnWidthsPatchSchema>;

export const repoPreferencesEntrySchema = z
  .object({
    autoFetchInterval: autoFetchIntervalSchema.optional(),
    historyColumns: historyColumnWidthsPatchSchema.nullable().optional(),
  })
  .strict();
export type RepoPreferencesEntry = z.infer<typeof repoPreferencesEntrySchema>;

export const maxRepoPreferencesEntries = 256;
export const repoPreferencesMapSchema = z
  .record(repoId, repoPreferencesEntrySchema)
  .refine(
    (entries) => Object.keys(entries).length <= maxRepoPreferencesEntries,
    'Repository preferences exceed the supported limit.',
  );
export type RepoPreferencesMap = z.infer<typeof repoPreferencesMapSchema>;

export const userPreferencesSettingsSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    reopenLastTabOnLaunch: z.boolean(),
    autoFetchInterval: autoFetchIntervalSchema,
    language: uiLanguageSchema.default('system'),
    repoPreferences: repoPreferencesMapSchema,
  })
  .strict();
export type UserPreferencesSettings = z.infer<typeof userPreferencesSettingsSchema>;

export const userPreferencesStateSchema = userPreferencesSettingsSchema
  .extend({
    initialized: z.boolean(),
    warning: z.enum(['corrupt', 'unreadable', 'unsupported-version']).nullable(),
  })
  .strict();
export type UserPreferencesState = z.infer<typeof userPreferencesStateSchema>;

export const userPreferencesRequests = [
  z.object({ id: requestId, method: z.literal('userPreferencesRead') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('userPreferencesMigrate'),
      reopenLastTabOnLaunch: z.boolean().optional(),
      autoFetchInterval: autoFetchIntervalSchema.optional(),
      language: uiLanguageSchema.optional(),
      repoPreferences: repoPreferencesMapSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('userPreferencesSave'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      reopenLastTabOnLaunch: z.boolean(),
      autoFetchInterval: autoFetchIntervalSchema,
      language: uiLanguageSchema.optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('repoPreferencesSave'),
      repoId,
      patch: repoPreferencesEntrySchema,
    })
    .strict(),
] as const;

export const userPreferencesResults = [
  z.object({ kind: z.literal('userPreferences'), state: userPreferencesStateSchema }).strict(),
] as const;
