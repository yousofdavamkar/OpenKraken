import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import {
  jiraAccountIdSchema,
  jiraAccountSchema,
  jiraAccountsStateSchema,
  jiraCommentSchema,
  jiraConnectSchema,
  jiraEmailSchema,
  jiraIssueDetailsSchema,
  jiraIssueKeySchema,
  jiraIssueListOptionsSchema,
  jiraIssuePageSchema,
  jiraIssueSummarySchema,
  jiraOriginSchema,
  jiraProjectKeySchema,
  jiraProjectSchema,
  jiraProjectsPageSchema,
  jiraStatusCategorySchema,
  jiraTransitionIdSchema,
  jiraTransitionSchema,
  jiraWriteIntentSchema,
  jiraWriteIssueOptionsSchema,
  jiraWritePreviewSchema,
  jiraWriteResultSchema,
  type JiraAccount,
  type JiraAccountsState,
  type JiraComment,
  type JiraConnect,
  type JiraDeployment,
  type JiraIssueDetails,
  type JiraIssueListOptions,
  type JiraIssuePage,
  type JiraIssueSummary,
  type JiraProject,
  type JiraProjectsPage,
  type JiraStatusCategory,
  type JiraTransition,
  type JiraWriteIntent,
  type JiraWriteIssueOptions,
  type JiraWritePreview,
  type JiraWriteResult,
} from '@openkraken/ipc-contract';
import { JiraCredentialError, type JiraStoredCredential, type JiraVault } from './jira-vault.js';

export const DEFAULT_JIRA_TIMEOUT_MS = 20_000;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_IDENTITY_BYTES = 32 * 1024;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_ADF_DEPTH = 32;
const MAX_ADF_NODES = 10_000;
const ISSUES_PAGE_SIZE = 50;
const PROJECTS_PAGE_SIZE = 50;

export class JiraError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryAt?: number,
    public readonly httpStatus?: number,
  ) {
    super(message);
  }
}

function accountScope(account: Pick<JiraAccount, 'deployment' | 'origin' | 'accountIdentity'>) {
  return JSON.stringify(['jira', account.deployment, account.origin, account.accountIdentity]);
}

function accountIdFor(account: Pick<JiraAccount, 'deployment' | 'origin' | 'accountIdentity'>) {
  return createHash('sha256').update(accountScope(account)).digest('hex');
}

function cleanText(value: string): string {
  return value.replace(/\0/g, '').replace(/\r\n?/g, '\n');
}

/** Escape a literal text search query safely for JQL double-quoted string matching. */
export function escapeJqlLiteral(raw: string): string {
  return raw
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/** Build a strictly bounded JQL query from validated preset, project key, and literal text. */
export function buildSafeJql(input: JiraIssueListOptions): string {
  const options = jiraIssueListOptionsSchema.parse(input);
  const clauses: string[] = [];

  if (options.projectKey) {
    clauses.push(`project = "${options.projectKey}"`);
  }

  switch (options.preset) {
    case 'assigned_to_me':
      clauses.push('assignee = currentUser() AND statusCategory != Done');
      break;
    case 'open_in_project':
      clauses.push('statusCategory != Done');
      break;
    case 'recently_updated':
      clauses.push('updated >= -30d');
      break;
  }

  const trimmedQuery = options.query?.trim() ?? '';
  if (trimmedQuery) {
    const escaped = escapeJqlLiteral(trimmedQuery);
    if (escaped) {
      const upper = trimmedQuery.toUpperCase();
      if (jiraIssueKeySchema.safeParse(upper).success) {
        clauses.push(`(key = "${upper}" OR text ~ "${escaped}")`);
      } else {
        clauses.push(`text ~ "${escaped}"`);
      }
    }
  }

  return `${clauses.join(' AND ')} ORDER BY updated DESC`;
}

interface AdfWalkState {
  nodes: number;
}

function adfInline(node: unknown, depth: number, state: AdfWalkState): string {
  if (!node || typeof node !== 'object' || depth > MAX_ADF_DEPTH || state.nodes >= MAX_ADF_NODES)
    return '';
  state.nodes++;
  const record = node as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  const attrs =
    record.attrs && typeof record.attrs === 'object' && !Array.isArray(record.attrs)
      ? (record.attrs as Record<string, unknown>)
      : {};

  if (type === 'text') {
    return typeof record.text === 'string' ? cleanText(record.text) : '';
  }
  if (type === 'hardBreak') return '\n';
  if (type === 'mention') {
    const text = typeof attrs.text === 'string' ? cleanText(attrs.text).trim() : '';
    if (!text) return '@user';
    return text.startsWith('@') ? text : `@${text}`;
  }
  if (type === 'emoji') {
    const text =
      typeof attrs.text === 'string' && attrs.text.trim()
        ? attrs.text
        : typeof attrs.shortName === 'string'
          ? attrs.shortName
          : '';
    return cleanText(text);
  }
  if (type === 'inlineCard' || type === 'blockCard' || type === 'embedCard') {
    return typeof attrs.url === 'string' ? cleanText(attrs.url) : '';
  }
  if (type === 'status') {
    const label = typeof attrs.text === 'string' ? cleanText(attrs.text).trim() : '';
    return label ? `[${label}]` : '';
  }
  if (type === 'date') {
    const ts = Number(attrs.timestamp);
    if (Number.isFinite(ts)) return new Date(ts).toISOString().slice(0, 10);
    return '';
  }
  if (type === 'media' || type === 'mediaSingle' || type === 'mediaGroup') {
    return '[attachment]';
  }
  if (Array.isArray(record.content)) {
    return record.content.map((child) => adfInline(child, depth + 1, state)).join('');
  }
  return '';
}

function adfBlock(node: unknown, depth: number, state: AdfWalkState): string {
  if (!node || typeof node !== 'object' || depth > MAX_ADF_DEPTH || state.nodes >= MAX_ADF_NODES)
    return '';
  state.nodes++;
  const record = node as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  const content = Array.isArray(record.content) ? record.content : [];
  const attrs =
    record.attrs && typeof record.attrs === 'object' && !Array.isArray(record.attrs)
      ? (record.attrs as Record<string, unknown>)
      : {};

  switch (type) {
    case 'doc':
      return content
        .map((child) => adfBlock(child, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n\n');
    case 'paragraph':
      return content.map((child) => adfInline(child, depth + 1, state)).join('');
    case 'heading': {
      const levelRaw = Number(attrs.level);
      const level = Number.isInteger(levelRaw) && levelRaw >= 1 && levelRaw <= 6 ? levelRaw : 1;
      const text = content
        .map((child) => adfInline(child, depth + 1, state))
        .join('')
        .trim();
      return text ? `${'#'.repeat(level)} ${text}` : '';
    }
    case 'blockquote': {
      const inner = content
        .map((child) => adfBlock(child, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n\n');
      return inner
        ? inner
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n')
        : '';
    }
    case 'codeBlock': {
      const language =
        typeof attrs.language === 'string' && /^[A-Za-z0-9_+#.-]{1,32}$/.test(attrs.language)
          ? attrs.language
          : '';
      const code = content.map((child) => adfInline(child, depth + 1, state)).join('');
      return `\`\`\`${language}\n${code}\n\`\`\``;
    }
    case 'bulletList':
      return content
        .map((item) => {
          const inner = adfBlock(item, depth + 1, state);
          if (!inner) return '';
          const lines = inner.split('\n');
          return [`- ${lines[0]}`, ...lines.slice(1).map((line) => `  ${line}`)].join('\n');
        })
        .filter((part) => part.length > 0)
        .join('\n');
    case 'orderedList': {
      const start =
        typeof attrs.order === 'number' && Number.isInteger(attrs.order) && attrs.order > 0
          ? attrs.order
          : 1;
      return content
        .map((item, index) => {
          const inner = adfBlock(item, depth + 1, state);
          if (!inner) return '';
          const prefix = `${start + index}. `;
          const indent = ' '.repeat(prefix.length);
          const lines = inner.split('\n');
          return [`${prefix}${lines[0]}`, ...lines.slice(1).map((line) => `${indent}${line}`)].join(
            '\n',
          );
        })
        .filter((part) => part.length > 0)
        .join('\n');
    }
    case 'listItem':
      return content
        .map((child) => adfBlock(child, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n');
    case 'taskList':
      return content
        .map((item) => adfBlock(item, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n');
    case 'taskItem': {
      const checked = attrs.state === 'DONE';
      const inner = content
        .map((child) => adfInline(child, depth + 1, state))
        .join('')
        .trim();
      return inner ? `${checked ? '[x]' : '[ ]'} ${inner}` : '';
    }
    case 'rule':
      return '---';
    case 'table':
      return content
        .map((row) => adfBlock(row, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n');
    case 'tableRow':
      return content
        .map((cell) =>
          adfBlock(cell, depth + 1, state)
            .replace(/\n+/g, ' ')
            .trim(),
        )
        .join(' | ');
    case 'tableHeader':
    case 'tableCell':
      return content
        .map((child) => adfBlock(child, depth + 1, state))
        .filter((part) => part.length > 0)
        .join(' ');
    case 'panel':
    case 'expand':
    case 'nestedExpand': {
      const title = typeof attrs.title === 'string' ? cleanText(attrs.title).trim() : '';
      const inner = content
        .map((child) => adfBlock(child, depth + 1, state))
        .filter((part) => part.length > 0)
        .join('\n\n');
      return title && inner ? `${title}\n${inner}` : inner || title;
    }
    case 'mediaSingle':
    case 'mediaGroup':
    case 'media':
      return '[attachment]';
    default:
      if (content.length > 0) {
        return content
          .map((child) => adfBlock(child, depth + 1, state))
          .filter((part) => part.length > 0)
          .join('\n');
      }
      return adfInline(node, depth + 1, state);
  }
}

/** Safely convert Jira Cloud ADF or Jira Server plain text into readable literal plain text. */
export function adfToPlainText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return cleanText(value);
  if (typeof value !== 'object') return '';
  const state: AdfWalkState = { nodes: 0 };
  return cleanText(adfBlock(value, 0, state)).trimEnd();
}

/** Encode plain text into valid Jira Cloud REST v3 Atlassian Document Format (ADF). */
export function plainTextToAdf(text: string): {
  type: 'doc';
  version: 1;
  content: Array<{
    type: 'paragraph';
    content: Array<{ type: 'text'; text: string } | { type: 'hardBreak' }>;
  }>;
} {
  const normalized = cleanText(text);
  const paragraphs = normalized.split(/\n{2,}/);
  const content: Array<{
    type: 'paragraph';
    content: Array<{ type: 'text'; text: string } | { type: 'hardBreak' }>;
  }> = [];

  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n');
    const nodes: Array<{ type: 'text'; text: string } | { type: 'hardBreak' }> = [];
    lines.forEach((line, index) => {
      if (line.length > 0) nodes.push({ type: 'text', text: line });
      if (index < lines.length - 1) nodes.push({ type: 'hardBreak' });
    });
    if (nodes.length > 0) {
      content.push({ type: 'paragraph', content: nodes });
    }
  }

  return { type: 'doc', version: 1, content };
}

function statusCategoryFrom(value: unknown): JiraStatusCategory {
  const parsed = jiraStatusCategorySchema.safeParse(value);
  return parsed.success ? parsed.data : 'unknown';
}

const rawUserSchema = z
  .object({
    accountId: z.string().min(1).max(255).optional(),
    key: z.string().min(1).max(255).optional(),
    name: z.string().min(1).max(255).optional(),
    displayName: z.string().min(1).max(255).optional(),
    emailAddress: z.string().max(320).optional(),
  })
  .nullable()
  .optional();

function userDisplayName(user: z.infer<typeof rawUserSchema>): string | null {
  if (!user) return null;
  const candidate =
    user.displayName ?? user.name ?? user.emailAddress ?? user.key ?? user.accountId;
  return candidate ? cleanText(candidate).trim().slice(0, 255) || null : null;
}

const rawMyselfSchema = z.object({
  accountId: z.string().min(1).max(255).optional(),
  key: z.string().min(1).max(255).optional(),
  name: z.string().min(1).max(255).optional(),
  displayName: z.string().min(1).max(255).optional(),
  emailAddress: z.string().max(320).optional(),
});

const rawProjectSchema = z.object({
  id: z.union([z.string().min(1).max(64), z.number().int().nonnegative()]),
  key: jiraProjectKeySchema,
  name: z.string().min(1).max(255),
  projectTypeKey: z.string().max(64).nullish(),
  issueTypes: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]).optional(),
        name: z.string().min(1).max(128),
        subtask: z.boolean().optional(),
      }),
    )
    .max(200)
    .optional(),
});

const rawCommentSchema = z.object({
  id: z.union([z.string().min(1).max(64), z.number().int().nonnegative()]),
  author: rawUserSchema,
  body: z.unknown(),
  created: z.string().min(1).max(64),
  updated: z.string().min(1).max(64).optional(),
});

const rawIssueSchema = z.object({
  id: z.union([z.string().min(1).max(64), z.number().int().nonnegative()]),
  key: jiraIssueKeySchema,
  fields: z.object({
    summary: z.string().min(1).max(1024),
    description: z.unknown().optional(),
    status: z.object({
      name: z.string().min(1).max(128),
      statusCategory: z.object({ key: z.string().optional() }).nullish(),
    }),
    issuetype: z.object({
      name: z.string().min(1).max(128),
    }),
    priority: z.object({ name: z.string().min(1).max(128) }).nullish(),
    assignee: rawUserSchema,
    reporter: rawUserSchema,
    labels: z.array(z.string().max(255)).max(200).nullish(),
    created: z.string().min(1).max(64),
    updated: z.string().min(1).max(64),
    project: z.object({ key: jiraProjectKeySchema }).nullish(),
    comment: z
      .object({
        comments: z.array(rawCommentSchema).max(1000).optional(),
        total: z.number().int().nonnegative().optional(),
      })
      .nullish(),
  }),
});

const rawTransitionsResponseSchema = z.object({
  transitions: z
    .array(
      z.object({
        id: z.union([jiraTransitionIdSchema, z.number().int().nonnegative()]),
        name: z.string().min(1).max(128),
        to: z.object({
          name: z.string().min(1).max(128),
          statusCategory: z.object({ key: z.string().optional() }).nullish(),
        }),
      }),
    )
    .max(100),
});

function parseRetryAfter(headers: Headers, now: () => number): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (!retryAfter) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0 && seconds <= 3600) {
    return now() + Math.ceil(seconds) * 1000;
  }
  return undefined;
}

function parseProject(raw: unknown): JiraProject {
  const parsed = rawProjectSchema.safeParse(raw);
  if (!parsed.success)
    throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid project metadata.');
  const data = parsed.data;
  const issueTypes = data.issueTypes
    ? [
        ...new Set(
          data.issueTypes
            .filter((item) => !item.subtask)
            .map((item) => cleanText(item.name).trim())
            .filter((name) => name.length > 0),
        ),
      ].slice(0, 50)
    : undefined;
  return jiraProjectSchema.parse({
    id: String(data.id),
    key: data.key,
    name: cleanText(data.name).trim(),
    projectTypeKey:
      data.projectTypeKey && data.projectTypeKey.trim() ? data.projectTypeKey.trim() : null,
    ...(issueTypes !== undefined ? { issueTypes } : {}),
  });
}

function parseIssueSummary(origin: string, raw: unknown): JiraIssueSummary {
  const parsed = rawIssueSchema.safeParse(raw);
  if (!parsed.success)
    throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue metadata.');
  const data = parsed.data;
  const keyProject = data.key.split('-')[0]!;
  const projectKey = data.fields.project?.key ?? keyProject;
  if (!data.key.startsWith(`${projectKey}-`)) {
    throw new JiraError('JIRA_RESPONSE', 'Jira returned an issue key mismatched with its project.');
  }
  const labels = (data.fields.labels ?? [])
    .map((label) => cleanText(label).trim())
    .filter((label) => label.length > 0)
    .slice(0, 100);
  return jiraIssueSummarySchema.parse({
    id: String(data.id),
    key: data.key,
    projectKey,
    summary: cleanText(data.fields.summary).trim() || data.key,
    status: cleanText(data.fields.status.name).trim(),
    statusCategory: statusCategoryFrom(data.fields.status.statusCategory?.key),
    issueType: cleanText(data.fields.issuetype.name).trim(),
    priority: data.fields.priority?.name ? cleanText(data.fields.priority.name).trim() : null,
    assignee: userDisplayName(data.fields.assignee),
    reporter: userDisplayName(data.fields.reporter),
    labels,
    createdAt: data.fields.created,
    updatedAt: data.fields.updated,
    url: `${origin}/browse/${data.key}`,
  });
}

function parseComment(raw: unknown): JiraComment {
  const parsed = rawCommentSchema.safeParse(raw);
  if (!parsed.success)
    throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue comment metadata.');
  const data = parsed.data;
  const body = adfToPlainText(data.body).slice(0, 131072);
  return jiraCommentSchema.parse({
    id: String(data.id),
    author: userDisplayName(data.author),
    body,
    createdAt: data.created,
    updatedAt: data.updated ?? data.created,
  });
}

function parseTransitions(raw: unknown): JiraTransition[] {
  const parsed = rawTransitionsResponseSchema.safeParse(raw);
  if (!parsed.success)
    throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid workflow transitions.');
  return parsed.data.transitions.map((item) =>
    jiraTransitionSchema.parse({
      id: String(item.id),
      name: cleanText(item.name).trim(),
      toStatus: cleanText(item.to.name).trim(),
      toStatusCategory: statusCategoryFrom(item.to.statusCategory?.key),
    }),
  );
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declaredHeader = response.headers.get('content-length');
  if (declaredHeader) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new JiraError(
        'JIRA_RESPONSE_TOO_LARGE',
        'The Jira response exceeded the maximum allowed size.',
      );
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new JiraError(
        'JIRA_RESPONSE_TOO_LARGE',
        'The Jira response exceeded the maximum allowed size.',
      );
    }
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > maxBytes) {
        throw new JiraError(
          'JIRA_RESPONSE_TOO_LARGE',
          'The Jira response exceeded the maximum allowed size.',
        );
      }
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

function isRedirectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  const cause =
    error instanceof Error && error.cause && typeof error.cause === 'object'
      ? (error.cause as { code?: unknown; message?: unknown })
      : undefined;
  const causeCode = cause && 'code' in cause ? String(cause.code ?? '') : '';
  const causeMessage = cause && 'message' in cause ? String(cause.message ?? '') : '';
  return (
    /redirect/i.test(message) ||
    /redirect/i.test(causeMessage) ||
    /ERR_UNSAFE_REDIRECT|ERR_REDIRECT/i.test(causeCode)
  );
}

export interface JiraServiceOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/** Main-process only Jira Cloud (v3) & Jira Server/Data Center (v2) issue tracker service. */
export class JiraService {
  private accountQueue: Promise<void> = Promise.resolve();
  private readonly manifest: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;

  constructor(
    private readonly directory: string,
    private readonly vault: JiraVault,
    options: JiraServiceOptions = {},
  ) {
    this.manifest = join(directory, 'jira-accounts.json');
    this.fetchFn = options.fetchFn ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_JIRA_TIMEOUT_MS;
  }

  private runAccount<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.accountQueue.then(work, work);
    // Never retain credentials or sensitive values in queue chain.
    this.accountQueue = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  async idle() {
    await this.accountQueue;
    await this.vault.idle();
  }

  private async loadAccounts(): Promise<JiraAccount[]> {
    let file;
    try {
      file = await open(this.manifest, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new JiraError('JIRA_SETTINGS', 'Jira account settings could not be read.');
    }
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > MAX_MANIFEST_BYTES) throw new Error('size');
      const buffer = Buffer.alloc(MAX_MANIFEST_BYTES + 1);
      let bytes = 0;
      while (bytes < buffer.length) {
        const read = await file.read(buffer, bytes, buffer.length - bytes, null);
        if (!read.bytesRead) break;
        bytes += read.bytesRead;
      }
      if (bytes > MAX_MANIFEST_BYTES) throw new Error('size');
      const parsed = jiraAccountsStateSchema.parse({
        keychainAvailable: false,
        accounts: JSON.parse(buffer.subarray(0, bytes).toString('utf8')),
      }).accounts;
      if (
        new Set(parsed.map((item) => item.id)).size !== parsed.length ||
        parsed.some((item) => accountIdFor(item) !== item.id)
      ) {
        throw new Error('identity');
      }
      return parsed;
    } catch {
      throw new JiraError(
        'JIRA_SETTINGS',
        'Jira account settings are damaged. Restore or remove them before reconnecting.',
      );
    } finally {
      await file.close();
    }
  }

  private async saveAccounts(accounts: JiraAccount[]): Promise<void> {
    const raw = JSON.stringify(accounts);
    if (Buffer.byteLength(raw, 'utf8') > MAX_MANIFEST_BYTES) {
      throw new JiraError('JIRA_SETTINGS', 'Jira account settings exceed the maximum size.');
    }
    const temporary = `${this.manifest}.${randomUUID()}.tmp`;
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(raw);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.manifest);
    } catch {
      throw new JiraError('JIRA_SETTINGS', 'Jira account settings could not be saved.');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  private apiVersion(deployment: JiraDeployment): '3' | '2' {
    return deployment === 'cloud' ? '3' : '2';
  }

  private authHeader(credential: JiraStoredCredential): string {
    if (credential.deployment === 'cloud') {
      if (!credential.email) throw new JiraCredentialError('CREDENTIAL_INVALID');
      const encoded = Buffer.from(`${credential.email}:${credential.token}`, 'utf8').toString(
        'base64',
      );
      return `Basic ${encoded}`;
    }
    return `Bearer ${credential.token}`;
  }

  private async requestJson(
    target: { deployment: JiraDeployment; origin: string },
    credential: JiraStoredCredential,
    endpoint: string,
    options: {
      method: 'GET' | 'POST';
      body?: unknown;
      expectedStatuses: number[];
      maxBytes?: number;
      signal?: AbortSignal;
    },
  ): Promise<{ status: number; data: unknown }> {
    const origin = jiraOriginSchema.parse(target.origin);
    const version = this.apiVersion(target.deployment);
    const urlText = `${origin}/rest/api/${version}/${endpoint}`;
    const parsedUrl = new URL(urlText);
    if (parsedUrl.protocol !== 'https:' || parsedUrl.origin !== origin) {
      throw new JiraError('JIRA_ORIGIN', 'Jira requests require a validated HTTPS site origin.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (options.signal?.aborted) throw new JiraError('CANCELLED', 'Jira request cancelled.');
    options.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    timer.unref?.();

    const headers = new Headers({
      Authorization: this.authHeader(credential),
      Accept: 'application/json',
      'User-Agent': 'OpenKraken/0.1.0',
    });
    let payload: string | undefined;
    if (options.method === 'POST') {
      headers.set('Content-Type', 'application/json');
      payload = JSON.stringify(options.body ?? {});
    }

    let dispatched = false;
    try {
      controller.signal.throwIfAborted();
      dispatched = true;
      const response = await this.fetchFn(parsedUrl.href, {
        method: options.method,
        headers,
        ...(payload !== undefined ? { body: payload } : {}),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {});
        throw new JiraError(
          'JIRA_REDIRECT_REFUSED',
          'Redirects are not allowed for Jira requests.',
        );
      }

      if (!options.expectedStatuses.includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        const retryAt = parseRetryAfter(response.headers, this.now);
        if (options.method === 'POST') {
          if ([400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)) {
            throw new JiraError(
              'JIRA_WRITE_REJECTED',
              'Jira rejected this action. Check permissions and review it again before retrying.',
              retryAt,
              response.status,
            );
          }
          throw new JiraError(
            'JIRA_WRITE_UNCERTAIN',
            'This Jira action may have completed. Check existing Jira results before trying again.',
            retryAt,
            response.status,
          );
        }
        if (response.status === 401) {
          throw new JiraError(
            'JIRA_AUTH',
            'Jira rejected the credentials. Verify your token or reconnect the account.',
            undefined,
            401,
          );
        }
        if (response.status === 403) {
          throw new JiraError(
            'JIRA_FORBIDDEN',
            'Jira denied access to this resource. Check your account permissions.',
            undefined,
            403,
          );
        }
        if (response.status === 404) {
          throw new JiraError(
            'JIRA_NOT_FOUND',
            'The requested Jira resource was not found.',
            undefined,
            404,
          );
        }
        if (response.status === 429) {
          throw new JiraError(
            'JIRA_RATE_LIMITED',
            'Jira rate-limited this request. Wait and try again.',
            retryAt,
            429,
          );
        }
        if (response.status >= 500) {
          throw new JiraError(
            'JIRA_SERVER_ERROR',
            'Jira returned a server error. Try again later.',
            retryAt,
            response.status,
          );
        }
        throw new JiraError(
          'JIRA_REQUEST',
          'Jira rejected this request. Check the site origin and permissions.',
          retryAt,
          response.status,
        );
      }

      if (response.status === 204) {
        await response.body?.cancel().catch(() => {});
        return { status: 204, data: null };
      }

      const bytes = await readBoundedBytes(response, options.maxBytes ?? MAX_RESPONSE_BYTES);
      if (bytes.byteLength === 0) return { status: response.status, data: null };
      let data: unknown;
      try {
        data = JSON.parse(bytes.toString('utf8'));
      } catch {
        if (options.method === 'POST') {
          throw new JiraError(
            'JIRA_WRITE_UNCERTAIN',
            'This Jira action may have completed, but Jira returned unreadable confirmation data. Check existing results before retrying.',
          );
        }
        throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid JSON.');
      }
      return { status: response.status, data };
    } catch (error) {
      if (error instanceof JiraError) {
        if (
          options.method === 'POST' &&
          dispatched &&
          error.code !== 'JIRA_WRITE_REJECTED' &&
          error.code !== 'JIRA_REDIRECT_REFUSED'
        ) {
          throw new JiraError(
            'JIRA_WRITE_UNCERTAIN',
            'This Jira action may have completed. Check existing Jira results before trying again.',
          );
        }
        throw error;
      }
      if (isRedirectError(error)) {
        throw new JiraError(
          'JIRA_REDIRECT_REFUSED',
          'Redirects are not allowed for Jira requests.',
        );
      }
      if (options.method === 'POST' && dispatched) {
        throw new JiraError(
          'JIRA_WRITE_UNCERTAIN',
          'This Jira action may have completed. Check existing Jira results before trying again.',
        );
      }
      if (options.signal?.aborted) throw new JiraError('CANCELLED', 'Jira request cancelled.');
      if (timedOut) throw new JiraError('JIRA_TIMEOUT', 'The Jira request timed out.');
      throw new JiraError('JIRA_NETWORK_ERROR', 'Could not reach the configured HTTPS Jira site.');
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async fetchMyself(
    target: { deployment: JiraDeployment; origin: string },
    credential: JiraStoredCredential,
    signal?: AbortSignal,
  ): Promise<{ accountIdentity: string; displayName: string; email: string | null }> {
    const { data } = await this.requestJson(target, credential, 'myself', {
      method: 'GET',
      expectedStatuses: [200],
      maxBytes: MAX_IDENTITY_BYTES,
      signal,
    });
    const parsed = rawMyselfSchema.safeParse(data);
    if (!parsed.success)
      throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid user identity metadata.');
    const user = parsed.data;
    const identity =
      target.deployment === 'cloud'
        ? (user.accountId ?? user.key ?? user.name)
        : (user.key ?? user.name ?? user.accountId);
    if (!identity || !identity.trim()) {
      throw new JiraError('JIRA_RESPONSE', 'Jira did not return a valid user identifier.');
    }
    const emailCandidate =
      target.deployment === 'cloud'
        ? (credential.email ?? null)
        : user.emailAddress && jiraEmailSchema.safeParse(user.emailAddress).success
          ? jiraEmailSchema.parse(user.emailAddress)
          : null;
    const displayName =
      cleanText(user.displayName ?? user.name ?? emailCandidate ?? identity)
        .trim()
        .slice(0, 255) || identity.trim();
    return {
      accountIdentity: identity.trim().slice(0, 255),
      displayName,
      email: emailCandidate,
    };
  }

  private async authorizeAccount(accountId: string): Promise<{
    account: JiraAccount;
    credential: JiraStoredCredential;
  }> {
    const id = jiraAccountIdSchema.parse(accountId);
    const accounts = await this.loadAccounts();
    const account = accounts.find((item) => item.id === id);
    if (!account) {
      throw new JiraError('JIRA_ACCOUNT', 'This Jira account is no longer connected.');
    }
    const credential = await this.vault.read(accountScope(account));
    if (!credential) {
      throw new JiraCredentialError('CREDENTIAL_INVALID');
    }
    if (
      credential.deployment !== account.deployment ||
      (account.deployment === 'cloud' && credential.email !== account.email)
    ) {
      throw new JiraCredentialError('CREDENTIAL_INVALID');
    }
    return { account, credential };
  }

  accounts(): Promise<JiraAccountsState> {
    return this.runAccount(async () =>
      jiraAccountsStateSchema.parse({
        keychainAvailable: await this.vault.available(),
        accounts: await this.loadAccounts(),
      }),
    );
  }

  connect(input: JiraConnect, signal?: AbortSignal): Promise<JiraAccountsState> {
    return this.runAccount(async () => {
      const options = jiraConnectSchema.parse(input);
      if (!(await this.vault.available())) {
        throw new JiraCredentialError('KEYCHAIN_UNAVAILABLE');
      }
      signal?.throwIfAborted();
      const accounts = await this.loadAccounts();
      const credential: JiraStoredCredential =
        options.deployment === 'cloud'
          ? { deployment: 'cloud', email: options.email, token: options.token }
          : { deployment: 'server', token: options.token };
      const identity = await this.fetchMyself(
        { deployment: options.deployment, origin: options.origin },
        credential,
        signal,
      );
      const base = {
        deployment: options.deployment,
        origin: options.origin,
        accountIdentity: identity.accountIdentity,
        displayName: identity.displayName,
        email: identity.email,
      };
      const account = jiraAccountSchema.parse({
        ...base,
        id: accountIdFor(base),
      });
      const existing = accounts.findIndex((item) => item.id === account.id);
      if (existing < 0 && accounts.length >= 50) {
        throw new JiraError('JIRA_LIMIT', 'Remove a Jira account before connecting another.');
      }
      signal?.throwIfAborted();
      await this.vault.write(accountScope(account), credential);
      if (existing < 0) accounts.push(account);
      else accounts[existing] = account;
      try {
        await this.saveAccounts(accounts);
      } catch (error) {
        if (existing < 0) await this.vault.remove(accountScope(account)).catch(() => {});
        throw error;
      }
      return jiraAccountsStateSchema.parse({ keychainAvailable: true, accounts });
    });
  }

  verify(accountId: string, signal?: AbortSignal): Promise<JiraAccountsState> {
    return this.runAccount(async () => {
      const id = jiraAccountIdSchema.parse(accountId);
      const accounts = await this.loadAccounts();
      const index = accounts.findIndex((item) => item.id === id);
      if (index < 0) {
        throw new JiraError('JIRA_ACCOUNT', 'This Jira account is no longer connected.');
      }
      const account = accounts[index]!;
      const credential = await this.vault.read(accountScope(account));
      if (
        !credential ||
        credential.deployment !== account.deployment ||
        (account.deployment === 'cloud' && credential.email !== account.email)
      ) {
        throw new JiraCredentialError('CREDENTIAL_INVALID');
      }
      const identity = await this.fetchMyself(account, credential, signal);
      if (identity.accountIdentity !== account.accountIdentity) {
        throw new JiraError(
          'JIRA_AUTH',
          'The saved Jira credential now resolves to a different account. Reconnect the account.',
        );
      }
      const updated = jiraAccountSchema.parse({
        ...account,
        displayName: identity.displayName,
        email: account.deployment === 'cloud' ? account.email : identity.email,
      });
      if (updated.displayName !== account.displayName || updated.email !== account.email) {
        accounts[index] = updated;
        await this.saveAccounts(accounts);
      }
      return jiraAccountsStateSchema.parse({ keychainAvailable: true, accounts });
    });
  }

  disconnect(accountId: string): Promise<JiraAccountsState> {
    return this.runAccount(async () => {
      const id = jiraAccountIdSchema.parse(accountId);
      const accounts = await this.loadAccounts();
      const index = accounts.findIndex((item) => item.id === id);
      if (index >= 0) {
        const [removed] = accounts.splice(index, 1);
        await this.saveAccounts(accounts);
        await this.vault.remove(accountScope(removed!)).catch(() => {});
      }
      return jiraAccountsStateSchema.parse({
        keychainAvailable: await this.vault.available(),
        accounts,
      });
    });
  }

  async projects(accountId: string, startAt = 0, signal?: AbortSignal): Promise<JiraProjectsPage> {
    const safeStartAt = z.number().int().min(0).max(5000).parse(startAt);
    const { account, credential } = await this.authorizeAccount(accountId);

    if (account.deployment === 'cloud') {
      const { data } = await this.requestJson(
        account,
        credential,
        `project/search?startAt=${safeStartAt}&maxResults=${PROJECTS_PAGE_SIZE}&orderBy=name`,
        { method: 'GET', expectedStatuses: [200], signal },
      );
      const pageSchema = z.object({
        values: z.array(z.unknown()).max(100),
        startAt: z.number().int().min(0).optional(),
        maxResults: z.number().int().positive().optional(),
        total: z.number().int().min(0).optional(),
        isLast: z.boolean().optional(),
      });
      const parsed = pageSchema.safeParse(data);
      if (!parsed.success)
        throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid project search data.');
      const projects = parsed.data.values.map((item) => parseProject(item));
      const baseStart = parsed.data.startAt ?? safeStartAt;
      const nextOffset = baseStart + projects.length;
      const hasMore =
        parsed.data.isLast === false ||
        (parsed.data.isLast === undefined &&
          parsed.data.total !== undefined &&
          nextOffset < parsed.data.total);
      const limited = hasMore && nextOffset > 5000;
      return jiraProjectsPageSchema.parse({
        projects,
        nextStartAt: hasMore && !limited && nextOffset > safeStartAt ? nextOffset : null,
        limited,
      });
    }

    // Jira Server / Data Center REST v2 GET /rest/api/2/project returns a flat project array.
    const { data } = await this.requestJson(account, credential, 'project', {
      method: 'GET',
      expectedStatuses: [200],
      signal,
    });
    const listSchema = z.array(z.unknown()).max(5000);
    const parsed = listSchema.safeParse(data);
    if (!parsed.success)
      throw new JiraError('JIRA_RESPONSE', 'Jira returned an invalid project list.');
    const allProjects = parsed.data
      .map((item) => parseProject(item))
      .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    const slice = allProjects.slice(safeStartAt, safeStartAt + PROJECTS_PAGE_SIZE);
    const nextOffset = safeStartAt + slice.length;
    const hasMore = nextOffset < allProjects.length;
    const limited = hasMore && nextOffset > 5000;
    return jiraProjectsPageSchema.parse({
      projects: slice,
      nextStartAt: hasMore && !limited ? nextOffset : null,
      limited,
    });
  }

  private async loadProjectDetails(
    account: JiraAccount,
    credential: JiraStoredCredential,
    projectKey: string,
    signal?: AbortSignal,
  ): Promise<JiraProject> {
    const safeKey = jiraProjectKeySchema.parse(projectKey);
    const { data } = await this.requestJson(account, credential, `project/${safeKey}`, {
      method: 'GET',
      expectedStatuses: [200],
      signal,
    });
    const project = parseProject(data);
    if (project.key !== safeKey) {
      throw new JiraError('JIRA_RESPONSE', 'Jira returned a different project than requested.');
    }
    return project;
  }

  async projectDetails(
    accountId: string,
    projectKey: string,
    signal?: AbortSignal,
  ): Promise<JiraProject> {
    const { account, credential } = await this.authorizeAccount(accountId);
    return this.loadProjectDetails(account, credential, projectKey, signal);
  }

  async issues(
    accountId: string,
    rawOptions: JiraIssueListOptions,
    signal?: AbortSignal,
  ): Promise<JiraIssuePage> {
    const options = jiraIssueListOptionsSchema.parse(rawOptions);
    const { account, credential } = await this.authorizeAccount(accountId);
    const jql = buildSafeJql(options);
    const fields =
      'summary,status,issuetype,priority,assignee,reporter,labels,created,updated,project';

    const params = new URLSearchParams({
      jql,
      maxResults: String(ISSUES_PAGE_SIZE),
      fields,
    });

    if (account.deployment === 'cloud') {
      if (options.nextPageToken) params.set('nextPageToken', options.nextPageToken);
      const { data } = await this.requestJson(
        account,
        credential,
        `search/jql?${params.toString()}`,
        {
          method: 'GET',
          expectedStatuses: [200],
          signal,
        },
      );
      const responseSchema = z.object({
        issues: z.array(z.unknown()).max(ISSUES_PAGE_SIZE),
        nextPageToken: z.string().min(1).max(1024).nullish(),
        isLast: z.boolean().optional(),
        startAt: z.number().int().min(0).optional(),
        total: z.number().int().min(0).optional(),
      });
      const parsed = responseSchema.safeParse(data);
      if (!parsed.success)
        throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue search results.');
      const issues = parsed.data.issues.map((item) => parseIssueSummary(account.origin, item));
      const nextPageToken =
        parsed.data.isLast === true ? null : (parsed.data.nextPageToken ?? null);
      return jiraIssuePageSchema.parse({
        issues,
        nextStartAt: null,
        nextPageToken,
        limited: false,
      });
    }

    const startAt = options.startAt ?? 0;
    params.set('startAt', String(startAt));
    const { data } = await this.requestJson(account, credential, `search?${params.toString()}`, {
      method: 'GET',
      expectedStatuses: [200],
      signal,
    });
    const responseSchema = z.object({
      issues: z.array(z.unknown()).max(ISSUES_PAGE_SIZE),
      startAt: z.number().int().min(0).optional(),
      maxResults: z.number().int().positive().optional(),
      total: z.number().int().min(0).optional(),
    });
    const parsed = responseSchema.safeParse(data);
    if (!parsed.success)
      throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue search results.');
    const issues = parsed.data.issues.map((item) => parseIssueSummary(account.origin, item));
    const baseStart = parsed.data.startAt ?? startAt;
    const nextOffset = baseStart + issues.length;
    const total = parsed.data.total ?? nextOffset;
    const hasMore = nextOffset < total && issues.length > 0;
    const limited = hasMore && nextOffset > 5000;
    return jiraIssuePageSchema.parse({
      issues,
      nextStartAt: hasMore && !limited ? nextOffset : null,
      nextPageToken: null,
      limited,
    });
  }

  private async loadIssueDetails(
    account: JiraAccount,
    credential: JiraStoredCredential,
    issueKey: string,
    signal?: AbortSignal,
  ): Promise<JiraIssueDetails> {
    const safeKey = jiraIssueKeySchema.parse(issueKey);
    const fields =
      'summary,description,status,issuetype,priority,assignee,reporter,labels,created,updated,project,comment';
    const [issueResponse, transitionsResponse] = await Promise.all([
      this.requestJson(account, credential, `issue/${safeKey}?fields=${fields}`, {
        method: 'GET',
        expectedStatuses: [200],
        signal,
      }),
      this.requestJson(account, credential, `issue/${safeKey}/transitions`, {
        method: 'GET',
        expectedStatuses: [200],
        signal,
      }),
    ]);

    const parsedRaw = rawIssueSchema.safeParse(issueResponse.data);
    if (!parsedRaw.success)
      throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue details.');
    if (parsedRaw.data.key !== safeKey) {
      throw new JiraError('JIRA_RESPONSE', 'Jira returned a different issue than requested.');
    }

    const summary = parseIssueSummary(account.origin, parsedRaw.data);
    const description = adfToPlainText(parsedRaw.data.fields.description).slice(0, 262144);

    let rawComments = parsedRaw.data.fields.comment?.comments;
    let totalComments = parsedRaw.data.fields.comment?.total;

    if (!rawComments) {
      const commentResponse = await this.requestJson(
        account,
        credential,
        `issue/${safeKey}/comment?startAt=0&maxResults=100`,
        { method: 'GET', expectedStatuses: [200], signal },
      );
      const commentPage = z
        .object({
          comments: z.array(rawCommentSchema).max(500),
          total: z.number().int().nonnegative().optional(),
        })
        .safeParse(commentResponse.data);
      if (!commentPage.success) {
        throw new JiraError('JIRA_RESPONSE', 'Jira returned invalid issue comments.');
      }
      rawComments = commentPage.data.comments;
      totalComments = commentPage.data.total;
    }

    const parsedComments = rawComments
      .map((item) => parseComment(item))
      .sort((a, b) => {
        const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
        return Number.isFinite(diff) && diff !== 0 ? diff : a.id.localeCompare(b.id);
      });
    const boundedComments = parsedComments.slice(0, 500);
    const commentsTruncated =
      parsedComments.length > 500 ||
      (totalComments !== undefined && totalComments > boundedComments.length);

    const transitions = parseTransitions(transitionsResponse.data);

    return jiraIssueDetailsSchema.parse({
      ...summary,
      description,
      comments: boundedComments,
      commentsTruncated,
      transitions,
    });
  }

  async issue(
    accountId: string,
    issueKey: string,
    signal?: AbortSignal,
  ): Promise<JiraIssueDetails> {
    const { account, credential } = await this.authorizeAccount(accountId);
    return this.loadIssueDetails(account, credential, issueKey, signal);
  }

  private async buildPreview(
    account: JiraAccount,
    credential: JiraStoredCredential,
    intent: JiraWriteIntent,
    signal?: AbortSignal,
  ): Promise<JiraWritePreview> {
    if (intent.action === 'create') {
      const project = await this.loadProjectDetails(account, credential, intent.projectKey, signal);
      const availableIssueTypes = project.issueTypes ?? [];
      if (availableIssueTypes.length > 0 && !availableIssueTypes.includes(intent.issueType)) {
        throw new JiraError(
          'JIRA_ISSUE_TYPE_INVALID',
          'The selected issue type is not available in this Jira project.',
        );
      }
      const revision = createHash('sha256')
        .update(
          JSON.stringify({
            origin: account.origin,
            accountIdentity: account.accountIdentity,
            intent,
            project,
          }),
        )
        .digest('hex');
      return jiraWritePreviewSchema.parse({
        revision,
        intent,
        issue: null,
        project,
        selectedTransition: null,
        availableIssueTypes,
      });
    }

    const issue = await this.loadIssueDetails(account, credential, intent.issueKey, signal);
    let selectedTransition: JiraTransition | null = null;
    if (intent.action === 'transition') {
      selectedTransition =
        issue.transitions.find((item) => item.id === intent.transitionId) ?? null;
      if (!selectedTransition) {
        throw new JiraError(
          'JIRA_TRANSITION_UNAVAILABLE',
          'This status transition is no longer available. Refresh the issue and review again.',
        );
      }
    }

    const revision = createHash('sha256')
      .update(
        JSON.stringify({
          origin: account.origin,
          accountIdentity: account.accountIdentity,
          intent,
          issue,
        }),
      )
      .digest('hex');

    return jiraWritePreviewSchema.parse({
      revision,
      intent,
      issue,
      project: null,
      selectedTransition,
      availableIssueTypes: [],
    });
  }

  async previewWrite(
    accountId: string,
    rawIntent: JiraWriteIntent,
    signal?: AbortSignal,
  ): Promise<JiraWritePreview> {
    const intent = jiraWriteIntentSchema.parse(rawIntent);
    const { account, credential } = await this.authorizeAccount(accountId);
    return this.buildPreview(account, credential, intent, signal);
  }

  async writeIssue(
    accountId: string,
    rawOptions: JiraWriteIssueOptions,
    signal?: AbortSignal,
  ): Promise<JiraWriteResult> {
    const { intent, revision } = jiraWriteIssueOptionsSchema.parse(rawOptions);
    const { account, credential } = await this.authorizeAccount(accountId);

    // Fresh preflight verification before dispatching any write.
    const current = await this.buildPreview(account, credential, intent, signal);
    if (current.revision !== revision) {
      throw new JiraError(
        'STALE_JIRA_ISSUE',
        'The Jira issue or project changed since your review. Review the current details before submitting again.',
      );
    }
    signal?.throwIfAborted();

    if (intent.action === 'comment') {
      const bodyPayload =
        account.deployment === 'cloud'
          ? { body: plainTextToAdf(intent.body) }
          : { body: intent.body };
      const { data } = await this.requestJson(
        account,
        credential,
        `issue/${intent.issueKey}/comment`,
        {
          method: 'POST',
          body: bodyPayload,
          expectedStatuses: [200, 201],
          signal,
        },
      );
      try {
        const comment = parseComment(data);
        return jiraWriteResultSchema.parse({
          kind: 'commented',
          issueKey: intent.issueKey,
          comment,
        });
      } catch {
        throw new JiraError(
          'JIRA_WRITE_UNCERTAIN',
          'This Jira comment may have been posted, but the confirmation payload was invalid. Check existing comments before trying again.',
        );
      }
    }

    if (intent.action === 'transition') {
      const selectedTransition = current.selectedTransition!;
      await this.requestJson(account, credential, `issue/${intent.issueKey}/transitions`, {
        method: 'POST',
        body: { transition: { id: intent.transitionId } },
        expectedStatuses: [200, 204],
        signal,
      });
      // Jira confirmed the transition (204/200). Refresh issue details best-effort.
      let refreshed: JiraIssueDetails;
      try {
        refreshed = await this.loadIssueDetails(account, credential, intent.issueKey, signal);
      } catch {
        refreshed = {
          ...current.issue!,
          status: selectedTransition.toStatus,
          statusCategory: selectedTransition.toStatusCategory,
        };
      }
      return jiraWriteResultSchema.parse({
        kind: 'transitioned',
        issue: refreshed,
        transition: selectedTransition,
      });
    }

    const descriptionField = intent.description.trim()
      ? account.deployment === 'cloud'
        ? { description: plainTextToAdf(intent.description) }
        : { description: intent.description }
      : {};
    const { data } = await this.requestJson(account, credential, 'issue', {
      method: 'POST',
      body: {
        fields: {
          project: { key: intent.projectKey },
          issuetype: { name: intent.issueType },
          summary: intent.summary,
          ...descriptionField,
        },
      },
      expectedStatuses: [200, 201],
      signal,
    });
    const createdSchema = z.object({
      id: z.union([z.string().min(1).max(64), z.number().int().nonnegative()]),
      key: jiraIssueKeySchema,
    });
    const parsed = createdSchema.safeParse(data);
    if (!parsed.success || !parsed.data.key.startsWith(`${intent.projectKey}-`)) {
      throw new JiraError(
        'JIRA_WRITE_UNCERTAIN',
        'The Jira issue may have been created, but the confirmation payload was invalid. Check existing project issues before trying again.',
      );
    }
    return jiraWriteResultSchema.parse({
      kind: 'created',
      issueKey: parsed.data.key,
      issueId: String(parsed.data.id),
      url: `${account.origin}/browse/${parsed.data.key}`,
    });
  }
}
