import { z } from 'zod';

const requestId = z.string().uuid();
const repoId = z.string().regex(/^[0-9a-f]{64}$/);

const noControlChars = (value: string) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);

export const agentStates = ['idle', 'working', 'waiting', 'error'] as const;
export const agentStateSchema = z.enum(agentStates);
export type AgentState = z.infer<typeof agentStateSchema>;

export const agentSessionIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:@-]+$/, 'Session identifier contains unsupported characters.');

export const agentHookPostSchema = z
  .object({
    agentName: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(noControlChars, 'Agent name contains invalid characters.'),
    sessionId: agentSessionIdSchema,
    repoPath: z
      .string()
      .min(1)
      .max(4096)
      .refine(noControlChars, 'Repository path contains invalid characters.'),
    state: agentStateSchema,
    summary: z
      .string()
      .max(200)
      .refine(noControlChars, 'Summary contains invalid characters.')
      .optional(),
    updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();
export type AgentHookPost = z.infer<typeof agentHookPostSchema>;

export const agentSessionSchema = z
  .object({
    sessionId: agentSessionIdSchema,
    agentName: z.string().min(1).max(64).refine(noControlChars),
    state: agentStateSchema,
    summary: z.string().max(200).refine(noControlChars).optional(),
    updatedAt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export type AgentSession = z.infer<typeof agentSessionSchema>;

export const agentStatusSettingsSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    enabled: z.boolean(),
  })
  .strict();
export type AgentStatusSettings = z.infer<typeof agentStatusSettingsSchema>;

export const agentStatusStateSchema = z
  .object({
    revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    enabled: z.boolean(),
    running: z.boolean(),
    port: z.number().int().min(1).max(65535).nullable(),
    hookConfigPath: z.string().max(4096).nullable(),
    sessions: z.array(agentSessionSchema).max(32),
    warning: z.enum(['corrupt', 'unreadable', 'unsupported-version']).nullable(),
    runtimeError: z.string().max(512).nullable(),
  })
  .strict();
export type AgentStatusState = z.infer<typeof agentStatusStateSchema>;

export const agentStatusRequests = [
  z
    .object({
      id: requestId,
      method: z.literal('agentStatusRead'),
      repoId: repoId.optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('agentStatusSetEnabled'),
      revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      enabled: z.boolean(),
      repoId: repoId.optional(),
    })
    .strict(),
] as const;

export const agentStatusResults = [
  z.object({ kind: z.literal('agentStatus'), state: agentStatusStateSchema }).strict(),
] as const;

export const agentStatusEvents = [
  z
    .object({
      type: z.literal('agentStatusChanged'),
      repoId: repoId.nullable(),
      state: agentStatusStateSchema,
    })
    .strict(),
] as const;
