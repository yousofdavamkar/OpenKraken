import { z } from 'zod';

const requestId = z.string().uuid();

export const jiraAccountIdSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const jiraRevisionSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const jiraDeploymentSchema = z.enum(['cloud', 'server']);
export type JiraDeployment = z.infer<typeof jiraDeploymentSchema>;

export const jiraOriginSchema = z
  .string()
  .min(8)
  .max(2048)
  .refine((value) => {
    if (value !== value.trim() || /[\p{Cc}\s]/u.test(value)) return false;
    if (!value.toLowerCase().startsWith('https://')) return false;
    const afterScheme = value.slice('https://'.length);
    if (!afterScheme || /[\\?#@]/.test(afterScheme)) return false;
    const slashIndex = afterScheme.indexOf('/');
    if (slashIndex >= 0 && slashIndex !== afterScheme.length - 1) return false;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return (
      url.protocol === 'https:' &&
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/'
    );
  }, 'Use an HTTPS Jira site origin without credentials, a path, query parameters, or fragments.')
  .transform((value) => new URL(value).origin);

export const jiraEmailSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .refine(
    (value) => !/[\p{Cc}\s:]/u.test(value) && /^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(value),
    'Enter a valid Jira Cloud account email address.',
  );

export const jiraTokenSchema = z
  .string()
  .min(1)
  .max(16384)
  .regex(/^[\x21-\x7e]+$/, 'Token must contain only visible ASCII characters without spaces.');

export const jiraProjectKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{0,29}$/, 'Project key must start with an uppercase letter.');

export const jiraIssueKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{0,29}-[1-9][0-9]{0,9}$/, 'Issue key must look like PROJ-123.');

export const jiraTransitionIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const jiraStatusCategorySchema = z.enum(['new', 'indeterminate', 'done', 'unknown']);
export type JiraStatusCategory = z.infer<typeof jiraStatusCategorySchema>;

export const jiraIssuePresetSchema = z.enum([
  'assigned_to_me',
  'open_in_project',
  'recently_updated',
]);
export type JiraIssuePreset = z.infer<typeof jiraIssuePresetSchema>;

export const jiraConnectSchema = z.discriminatedUnion('deployment', [
  z
    .object({
      deployment: z.literal('cloud'),
      origin: jiraOriginSchema,
      email: jiraEmailSchema,
      token: jiraTokenSchema,
    })
    .strict(),
  z
    .object({
      deployment: z.literal('server'),
      origin: jiraOriginSchema,
      token: jiraTokenSchema,
    })
    .strict(),
]);
export type JiraConnect = z.infer<typeof jiraConnectSchema>;

export const jiraAccountSchema = z
  .object({
    id: jiraAccountIdSchema,
    deployment: jiraDeploymentSchema,
    origin: jiraOriginSchema,
    accountIdentity: z.string().min(1).max(255),
    displayName: z.string().min(1).max(255),
    email: jiraEmailSchema.nullable(),
  })
  .strict()
  .refine(
    (account) => account.deployment !== 'cloud' || account.email !== null,
    'Jira Cloud accounts require an email address.',
  );
export type JiraAccount = z.infer<typeof jiraAccountSchema>;

export const jiraAccountsStateSchema = z
  .object({
    keychainAvailable: z.boolean(),
    accounts: z.array(jiraAccountSchema).max(50),
  })
  .strict();
export type JiraAccountsState = z.infer<typeof jiraAccountsStateSchema>;

export const jiraProjectSchema = z
  .object({
    id: z.string().min(1).max(64),
    key: jiraProjectKeySchema,
    name: z.string().min(1).max(255),
    projectTypeKey: z.string().min(1).max(64).nullable(),
    issueTypes: z.array(z.string().min(1).max(128)).max(50).optional(),
  })
  .strict();
export type JiraProject = z.infer<typeof jiraProjectSchema>;

export const jiraProjectsPageSchema = z
  .object({
    projects: z.array(jiraProjectSchema).max(100),
    nextStartAt: z.number().int().positive().max(5000).nullable(),
    limited: z.boolean(),
  })
  .strict();
export type JiraProjectsPage = z.infer<typeof jiraProjectsPageSchema>;

export const jiraIssueListOptionsSchema = z
  .object({
    projectKey: jiraProjectKeySchema.optional(),
    preset: jiraIssuePresetSchema,
    query: z
      .string()
      .trim()
      .max(200)
      .refine((value) => !/[\0\r\n]/.test(value), 'Search query cannot contain control characters.')
      .optional(),
    startAt: z.number().int().min(0).max(5000).optional(),
    nextPageToken: z
      .string()
      .min(1)
      .max(1024)
      .refine((value) => !/[\p{Cc}\s]/u.test(value))
      .optional(),
  })
  .strict()
  .refine(
    (options) => options.preset !== 'open_in_project' || !!options.projectKey,
    'Choose a project to browse open issues in a project.',
  )
  .refine(
    (options) => !(options.startAt !== undefined && options.startAt > 0 && options.nextPageToken),
    'Cannot combine offset and token pagination.',
  );
export type JiraIssueListOptions = z.infer<typeof jiraIssueListOptionsSchema>;

const jiraBrowseUrlSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      );
    } catch {
      return false;
    }
  });

export const jiraIssueSummarySchema = z
  .object({
    id: z.string().min(1).max(64),
    key: jiraIssueKeySchema,
    projectKey: jiraProjectKeySchema,
    summary: z.string().min(1).max(1024),
    status: z.string().min(1).max(128),
    statusCategory: jiraStatusCategorySchema,
    issueType: z.string().min(1).max(128),
    priority: z.string().min(1).max(128).nullable(),
    assignee: z.string().min(1).max(255).nullable(),
    reporter: z.string().min(1).max(255).nullable(),
    labels: z.array(z.string().min(1).max(255)).max(100),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
    url: jiraBrowseUrlSchema,
  })
  .strict();
export type JiraIssueSummary = z.infer<typeof jiraIssueSummarySchema>;

export const jiraIssuePageSchema = z
  .object({
    issues: z.array(jiraIssueSummarySchema).max(50),
    nextStartAt: z.number().int().positive().max(5000).nullable(),
    nextPageToken: z.string().min(1).max(1024).nullable(),
    limited: z.boolean(),
  })
  .strict();
export type JiraIssuePage = z.infer<typeof jiraIssuePageSchema>;

export const jiraCommentSchema = z
  .object({
    id: z.string().min(1).max(64),
    author: z.string().min(1).max(255).nullable(),
    body: z.string().max(131072),
    createdAt: z.string().min(1).max(64),
    updatedAt: z.string().min(1).max(64),
  })
  .strict();
export type JiraComment = z.infer<typeof jiraCommentSchema>;

export const jiraTransitionSchema = z
  .object({
    id: jiraTransitionIdSchema,
    name: z.string().min(1).max(128),
    toStatus: z.string().min(1).max(128),
    toStatusCategory: jiraStatusCategorySchema,
  })
  .strict();
export type JiraTransition = z.infer<typeof jiraTransitionSchema>;

export const jiraIssueDetailsSchema = jiraIssueSummarySchema
  .extend({
    description: z.string().max(262144),
    comments: z.array(jiraCommentSchema).max(500),
    commentsTruncated: z.boolean(),
    transitions: z.array(jiraTransitionSchema).max(100),
  })
  .strict();
export type JiraIssueDetails = z.infer<typeof jiraIssueDetailsSchema>;

const jiraCommentBodySchema = z
  .string()
  .trim()
  .min(1)
  .max(32768)
  .refine((value) => !value.includes('\0'));

const jiraDescriptionSchema = z
  .string()
  .max(32768)
  .refine((value) => !value.includes('\0'));

const jiraSummaryInputSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => !/[\0\r\n]/.test(value));

const jiraIssueTypeInputSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => !/[\0\r\n]/.test(value));

export const jiraWriteIntentSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('comment'),
      issueKey: jiraIssueKeySchema,
      body: jiraCommentBodySchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('transition'),
      issueKey: jiraIssueKeySchema,
      transitionId: jiraTransitionIdSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('create'),
      projectKey: jiraProjectKeySchema,
      issueType: jiraIssueTypeInputSchema,
      summary: jiraSummaryInputSchema,
      description: jiraDescriptionSchema,
    })
    .strict(),
]);
export type JiraWriteIntent = z.infer<typeof jiraWriteIntentSchema>;

export const jiraWritePreviewSchema = z
  .object({
    revision: jiraRevisionSchema,
    intent: jiraWriteIntentSchema,
    issue: jiraIssueDetailsSchema.nullable(),
    project: jiraProjectSchema.nullable(),
    selectedTransition: jiraTransitionSchema.nullable(),
    availableIssueTypes: z.array(z.string().min(1).max(128)).max(50),
  })
  .strict();
export type JiraWritePreview = z.infer<typeof jiraWritePreviewSchema>;

export const jiraWriteIssueOptionsSchema = z
  .object({
    intent: jiraWriteIntentSchema,
    revision: jiraRevisionSchema,
  })
  .strict();
export type JiraWriteIssueOptions = z.infer<typeof jiraWriteIssueOptionsSchema>;

export const jiraWriteResultSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('commented'),
      issueKey: jiraIssueKeySchema,
      comment: jiraCommentSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('transitioned'),
      issue: jiraIssueDetailsSchema,
      transition: jiraTransitionSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('created'),
      issueKey: jiraIssueKeySchema,
      issueId: z.string().min(1).max(64),
      url: jiraBrowseUrlSchema,
    })
    .strict(),
]);
export type JiraWriteResult = z.infer<typeof jiraWriteResultSchema>;

export function jiraBranchSlug(issueKey: string, summary: string): string {
  const safeKey = jiraIssueKeySchema.parse(issueKey);
  const slug = summary
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug ? `${safeKey}-${slug}` : safeKey;
}

export const jiraRequests = [
  z.object({ id: requestId, method: z.literal('jiraAccounts') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraConnect'),
      options: jiraConnectSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraVerify'),
      accountId: jiraAccountIdSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraDisconnect'),
      accountId: jiraAccountIdSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraProjects'),
      accountId: jiraAccountIdSchema,
      startAt: z.number().int().min(0).max(5000).optional(),
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraProjectDetails'),
      accountId: jiraAccountIdSchema,
      projectKey: jiraProjectKeySchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraIssues'),
      accountId: jiraAccountIdSchema,
      options: jiraIssueListOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraIssue'),
      accountId: jiraAccountIdSchema,
      issueKey: jiraIssueKeySchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraPreviewWrite'),
      accountId: jiraAccountIdSchema,
      intent: jiraWriteIntentSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraWriteIssue'),
      accountId: jiraAccountIdSchema,
      options: jiraWriteIssueOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('jiraCopyIssueKey'),
      issueKey: jiraIssueKeySchema,
    })
    .strict(),
] as const;

export const jiraResults = [
  z.object({ kind: z.literal('jiraAccounts'), state: jiraAccountsStateSchema }).strict(),
  z.object({ kind: z.literal('jiraProjects'), page: jiraProjectsPageSchema }).strict(),
  z.object({ kind: z.literal('jiraProjectDetails'), project: jiraProjectSchema }).strict(),
  z.object({ kind: z.literal('jiraIssues'), page: jiraIssuePageSchema }).strict(),
  z.object({ kind: z.literal('jiraIssue'), issue: jiraIssueDetailsSchema }).strict(),
  z.object({ kind: z.literal('jiraWritePreview'), preview: jiraWritePreviewSchema }).strict(),
  z.object({ kind: z.literal('jiraIssueWritten'), result: jiraWriteResultSchema }).strict(),
  z.object({ kind: z.literal('jiraKeyCopied'), issueKey: jiraIssueKeySchema }).strict(),
] as const;
