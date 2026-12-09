import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import {
  aiActionLabels,
  aiBaseUrlSchema,
  aiConfigUpdateSchema,
  aiOutputSchema,
  aiPreviewSchema,
  aiPreviewTargetSchema,
  aiStateSchema,
  type AiAction,
  type AiConfigUpdate,
  type AiOutput,
  type AiPreview,
  type AiPreviewTarget,
  type AiProvider,
  type AiState,
} from '@openkraken/ipc-contract';
import type { AppSettings } from './app-settings.js';
import { AiCredentialError, type AiVault } from './ai-vault.js';
import { findExecutableOnPath, resolveRepoRelativePath } from './external-tools.js';

const execFileAsync = promisify(execFile);

export const MAX_AI_CONTEXT_BYTES = 24 * 1024;
export const MAX_AI_RESPONSE_BYTES = 256 * 1024;
export const DEFAULT_AI_TIMEOUT_MS = 45_000;
export const DEFAULT_CONSENT_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONSENTS = 16;
const MAX_GIT_READ_BYTES = 2 * 1024 * 1024;
const GIT_TIMEOUT_MS = 15_000;

export class AiServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface AiContextData {
  contextSummary: string;
  rawText: string;
}

export interface AiGitReader {
  readStagedDiff(repoPath: string, signal?: AbortSignal): Promise<AiContextData>;
  readCommitContext(repoPath: string, oid: string, signal?: AbortSignal): Promise<AiContextData>;
  readConflictContext(
    repoPath: string,
    pathBytes: string,
    signal?: AbortSignal,
  ): Promise<AiContextData>;
  readBranchPullRequestContext(
    repoPath: string,
    baseRef: string | undefined,
    signal?: AbortSignal,
  ): Promise<AiContextData>;
}

function sanitizedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG_COUNT|CONFIG_KEY_.*|CONFIG_VALUE_.*|CONFIG_PARAMETERS)$/.test(
        key,
      )
    )
      delete env[key];
  }
  delete env.GIT_SSL_NO_VERIFY;
  env.LC_ALL = 'C';
  env.GIT_OPTIONAL_LOCKS = '0';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_PAGER = 'cat';
  return env;
}

async function resolveGitExecutable(): Promise<string> {
  if (process.env.OPENKRAKEN_GIT) return process.env.OPENKRAKEN_GIT;
  const found = await findExecutableOnPath('git');
  if (!found) throw new AiServiceError('AI_GIT_UNAVAILABLE', 'Git executable was not found.');
  return found;
}

async function runReadOnlyGit(
  repoPath: string,
  args: string[],
  signal?: AbortSignal,
  allowFailure = false,
): Promise<Buffer | null> {
  if (signal?.aborted) throw new AiServiceError('CANCELLED', 'AI preview cancelled.');
  const git = await resolveGitExecutable();
  try {
    const { stdout } = await execFileAsync(git, ['--literal-pathspecs', ...args], {
      cwd: repoPath,
      env: sanitizedGitEnv(),
      shell: false,
      windowsHide: true,
      encoding: 'buffer',
      maxBuffer: MAX_GIT_READ_BYTES,
      timeout: GIT_TIMEOUT_MS,
      signal,
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  } catch (error) {
    if (signal?.aborted || (error as NodeJS.ErrnoException)?.name === 'AbortError')
      throw new AiServiceError('CANCELLED', 'AI preview cancelled.');
    if (allowFailure) return null;
    throw new AiServiceError('AI_GIT_FAILED', 'Could not read repository context for AI preview.');
  }
}

function isBinaryBuffer(buffer: Buffer): boolean {
  return buffer.subarray(0, 8192).includes(0);
}

function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false };
  const suffix = `\n... [truncated to ${Math.round(maxBytes / 1024)} KiB limit]`;
  const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let end = 0;
  let used = 0;
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (used + charBytes > budget) break;
    used += charBytes;
    end += char.length;
  }
  return { text: text.slice(0, end) + suffix, truncated: true };
}

export class DefaultAiGitReader implements AiGitReader {
  async readStagedDiff(repoPath: string, signal?: AbortSignal): Promise<AiContextData> {
    const [statBuf, diffBuf] = await Promise.all([
      runReadOnlyGit(
        repoPath,
        ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--stat'],
        signal,
      ),
      runReadOnlyGit(
        repoPath,
        ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=3'],
        signal,
      ),
    ]);
    const statText = statBuf?.toString('utf8').trim() ?? '';
    const diffText = diffBuf?.toString('utf8').trim() ?? '';
    if (!statText && !diffText) {
      throw new AiServiceError(
        'AI_EMPTY_CONTEXT',
        'Stage changes before generating a commit message.',
      );
    }
    const rawText = [
      'Staged file summary:',
      statText || '(none)',
      '',
      'Staged diff:',
      diffText || '(binary or empty diff)',
    ].join('\n');
    return { contextSummary: 'Staged working-tree diff', rawText };
  }

  async readCommitContext(
    repoPath: string,
    oid: string,
    signal?: AbortSignal,
  ): Promise<AiContextData> {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid))
      throw new AiServiceError('AI_INVALID_TARGET', 'Invalid commit object identifier.');
    const showBuf = await runReadOnlyGit(
      repoPath,
      [
        'show',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--stat',
        '--patch',
        '--format=fuller',
        oid,
        '--',
      ],
      signal,
    );
    const text = showBuf?.toString('utf8').trim() ?? '';
    if (!text)
      throw new AiServiceError('AI_EMPTY_CONTEXT', 'The selected commit could not be read.');
    return { contextSummary: `Commit ${oid.slice(0, 12)}`, rawText: text };
  }

  async readConflictContext(
    repoPath: string,
    pathBytes: string,
    signal?: AbortSignal,
  ): Promise<AiContextData> {
    let relPath: string;
    try {
      relPath = resolveRepoRelativePath(repoPath, pathBytes).relPath;
    } catch {
      throw new AiServiceError('AI_INVALID_TARGET', 'Invalid repository-relative conflict path.');
    }
    const unmerged = await runReadOnlyGit(
      repoPath,
      ['ls-files', '-u', '-z', '--', relPath],
      signal,
      true,
    );
    if (!unmerged || unmerged.length === 0) {
      throw new AiServiceError(
        'AI_EMPTY_CONTEXT',
        'The selected file does not currently have an unresolved merge conflict.',
      );
    }
    const [baseBuf, oursBuf, theirsBuf] = await Promise.all([
      runReadOnlyGit(repoPath, ['show', `:1:${relPath}`], signal, true),
      runReadOnlyGit(repoPath, ['show', `:2:${relPath}`], signal, true),
      runReadOnlyGit(repoPath, ['show', `:3:${relPath}`], signal, true),
    ]);
    if (!oursBuf && !theirsBuf) {
      throw new AiServiceError(
        'AI_EMPTY_CONTEXT',
        'No readable conflict stages were found for this file.',
      );
    }
    for (const stage of [baseBuf, oursBuf, theirsBuf]) {
      if (stage && isBinaryBuffer(stage)) {
        throw new AiServiceError(
          'AI_BINARY_CONFLICT',
          'Binary conflicts cannot be sent to the AI assistant.',
        );
      }
    }
    const stageLimit = 7 * 1024;
    const formatStage = (buf: Buffer | null) =>
      buf === null
        ? '(file absent on this side)'
        : truncateUtf8(buf.toString('utf8'), stageLimit).text;
    const rawText = [
      `Conflicted file: ${relPath}`,
      '',
      '<<< BASE >>>',
      formatStage(baseBuf),
      '<<< END BASE >>>',
      '',
      '<<< OURS >>>',
      formatStage(oursBuf),
      '<<< END OURS >>>',
      '',
      '<<< THEIRS >>>',
      formatStage(theirsBuf),
      '<<< END THEIRS >>>',
    ].join('\n');
    return { contextSummary: `Conflict stages for ${relPath}`, rawText };
  }

  async readBranchPullRequestContext(
    repoPath: string,
    baseRef: string | undefined,
    signal?: AbortSignal,
  ): Promise<AiContextData> {
    const headBuf = await runReadOnlyGit(
      repoPath,
      ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
      signal,
      true,
    );
    if (!headBuf || !headBuf.toString('utf8').trim()) {
      throw new AiServiceError(
        'AI_EMPTY_CONTEXT',
        'Create at least one commit before drafting a PR/MR description.',
      );
    }
    const branchBuf = await runReadOnlyGit(
      repoPath,
      ['symbolic-ref', '--short', '-q', 'HEAD'],
      signal,
      true,
    );
    const branchName = branchBuf?.toString('utf8').trim() || 'HEAD';

    let resolvedBase: string | undefined;
    const candidates = baseRef
      ? [baseRef]
      : ['@{upstream}', 'origin/main', 'main', 'origin/master', 'master'];
    for (const candidate of candidates) {
      const check = await runReadOnlyGit(
        repoPath,
        ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`],
        signal,
        true,
      );
      if (check && check.toString('utf8').trim()) {
        resolvedBase = candidate;
        break;
      }
      if (baseRef) {
        throw new AiServiceError(
          'AI_INVALID_TARGET',
          `Base reference "${baseRef}" was not found in this repository.`,
        );
      }
    }

    let mergeBase: string | undefined;
    if (resolvedBase) {
      const mbBuf = await runReadOnlyGit(
        repoPath,
        ['merge-base', resolvedBase, 'HEAD'],
        signal,
        true,
      );
      const mb = mbBuf?.toString('utf8').trim();
      const headOid = headBuf.toString('utf8').trim();
      if (mb && mb !== headOid) mergeBase = mb;
    }

    const logRange = mergeBase ? `${mergeBase}..HEAD` : 'HEAD';
    const maxCommits = mergeBase ? '30' : '10';
    const [logBuf, diffBuf] = await Promise.all([
      runReadOnlyGit(
        repoPath,
        ['log', '--no-color', '--stat', '-n', maxCommits, '--format=%h %s%n%b', logRange],
        signal,
      ),
      mergeBase
        ? runReadOnlyGit(
            repoPath,
            [
              'diff',
              '--no-color',
              '--no-ext-diff',
              '--no-textconv',
              '--stat',
              '--patch',
              `${mergeBase}..HEAD`,
            ],
            signal,
          )
        : runReadOnlyGit(
            repoPath,
            ['show', '--no-color', '--no-ext-diff', '--no-textconv', '--stat', '--patch', 'HEAD'],
            signal,
          ),
    ]);

    const logText = logBuf?.toString('utf8').trim() ?? '';
    const diffText = diffBuf?.toString('utf8').trim() ?? '';
    if (!logText && !diffText) {
      throw new AiServiceError(
        'AI_EMPTY_CONTEXT',
        'No branch commits or diff were found to draft a PR/MR description.',
      );
    }
    const summaryLabel = mergeBase
      ? `Branch ${branchName} vs ${resolvedBase}`
      : `Recent commits on ${branchName}`;
    const rawText = [
      `Branch: ${branchName}`,
      ...(resolvedBase ? [`Base: ${resolvedBase}`] : []),
      '',
      'Commits:',
      logText || '(none)',
      '',
      'Diff:',
      diffText || '(none)',
    ].join('\n');
    return { contextSummary: summaryLabel, rawText };
  }
}

const REDACTION_PATTERNS: Array<{ pattern: RegExp; replace: string }> = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: '[REDACTED PRIVATE KEY]',
  },
  {
    // Match any HTTP(S) userinfo (including username-only tokens, apostrophes, and unescaped @ in passwords).
    pattern: /\b(https?):\/\/[^/\s<>?#"]*@/gi,
    replace: '$1://[REDACTED]@',
  },
  {
    // Match password-bearing ssh/git/ftp userinfo while preserving non-secret usernames like ssh://git@host.
    pattern: /\b(ssh|git|ftp):\/\/[^/:@\s<>?#"]*:[^/\s<>?#"]*@/gi,
    replace: '$1://[REDACTED]@',
  },
  {
    pattern: /\b(Authorization:\s*(?:Bearer|Basic|Token)\s+)[^\s'"]+/gi,
    replace: '$1[REDACTED]',
  },
  {
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replace: '[REDACTED]',
  },
  {
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replace: '[REDACTED]',
  },
  {
    pattern: /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
    replace: '[REDACTED]',
  },
  {
    pattern: /\bsk-(?:ant-[A-Za-z0-9_-]{16,}|proj-[A-Za-z0-9_-]{16,}|[A-Za-z0-9]{20,})\b/g,
    replace: '[REDACTED]',
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replace: '[REDACTED]',
  },
];

const URL_QUERY_SECRET_PATTERN =
  /([?&#](?:access_token|refresh_token|id_token|private_token|token|api_key|apikey|client_secret|secret|password|passwd|auth|signature|sig|x-amz-signature|x-amz-security-token|x-amz-credential)=)[^&#\s"<>]+/gi;

export function redactAndBoundPayload(
  rawText: string,
  maxBytes: number = MAX_AI_CONTEXT_BYTES,
): { payloadText: string; payloadBytes: number; truncated: boolean; redactedCount: number } {
  let redactedCount = 0;
  let cleaned = rawText.replace(/\0/g, '');
  for (const { pattern, replace } of REDACTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, (...args) => {
      redactedCount++;
      if (replace.includes('$1')) return replace.replace('$1', String(args[1] ?? ''));
      return replace;
    });
  }
  cleaned = cleaned.replace(/\bhttps?:\/\/[^\s<>"]+/gi, (url) =>
    url.replace(URL_QUERY_SECRET_PATTERN, (_match, prefix: string) => {
      redactedCount++;
      return `${prefix}[REDACTED]`;
    }),
  );
  const bounded = truncateUtf8(cleaned, maxBytes);
  return {
    payloadText: bounded.text,
    payloadBytes: Buffer.byteLength(bounded.text, 'utf8'),
    truncated: bounded.truncated,
    redactedCount,
  };
}

function systemPromptFor(action: AiAction): string {
  switch (action) {
    case 'commitMessage':
      return [
        'You write concise, accurate Git commit messages.',
        'Respond with JSON only: {"subject": "<imperative summary <= 72 chars>", "body": "<optional bullet points or empty string>"}.',
        'Base your response strictly on the provided staged diff.',
      ].join(' ');
    case 'explainCommit':
      return [
        'You explain Git commits clearly and concisely for developers.',
        'Summarize what changed, why it appears to have changed, and any notable risks or edge cases based strictly on the provided commit metadata and diff.',
      ].join(' ');
    case 'resolveConflict':
      return [
        'You resolve Git three-way merge conflicts conservatively and accurately.',
        'Respond with JSON only: {"resolvedText": "<complete merged file text without conflict markers>", "explanation": "<brief summary of how conflicts were resolved>"}.',
      ].join(' ');
    case 'draftPullRequest':
      return [
        'You draft concise pull/merge request titles and markdown descriptions.',
        'Respond with JSON only: {"title": "<concise PR/MR title>", "description": "<markdown summary and testing notes>"}.',
      ].join(' ');
  }
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const candidates: string[] = [trimmed];
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  if (fence?.[1]) candidates.unshift(fence[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* Try next candidate. */
    }
  }
  return null;
}

function stripOuterFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```[A-Za-z0-9_.-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match?.[1] ?? text;
}

function parseAiOutput(action: AiAction, rawText: string): AiOutput {
  const trimmed = rawText.trim();
  if (!trimmed)
    throw new AiServiceError('AI_INVALID_RESPONSE', 'The AI provider returned an empty response.');

  if (action === 'commitMessage') {
    const json = extractJsonObject(trimmed);
    let subject: string;
    let body: string;
    if (json && typeof json.subject === 'string' && json.subject.trim()) {
      subject = json.subject.replace(/[\r\n]+/g, ' ').trim();
      body = typeof json.body === 'string' ? json.body.trim() : '';
    } else {
      const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
      const firstIndex = lines.findIndex((line) => line.trim().length > 0);
      subject = (firstIndex >= 0 ? lines[firstIndex]! : trimmed).trim();
      body = lines
        .slice(firstIndex + 1)
        .join('\n')
        .trim();
    }
    subject = subject.slice(0, 256);
    body = body.slice(0, 16384);
    const message = body ? `${subject}\n\n${body}` : subject;
    return aiOutputSchema.parse({ action: 'commitMessage', subject, body, message });
  }

  if (action === 'explainCommit') {
    return aiOutputSchema.parse({
      action: 'explainCommit',
      explanation: trimmed.slice(0, 32768),
    });
  }

  if (action === 'resolveConflict') {
    const json = extractJsonObject(trimmed);
    if (json && typeof json.resolvedText === 'string') {
      const explanation =
        typeof json.explanation === 'string' && json.explanation.trim()
          ? json.explanation.trim().slice(0, 8192)
          : undefined;
      return aiOutputSchema.parse({
        action: 'resolveConflict',
        resolvedText: json.resolvedText.slice(0, 2 * 1024 * 1024),
        ...(explanation ? { explanation } : {}),
      });
    }
    return aiOutputSchema.parse({
      action: 'resolveConflict',
      resolvedText: stripOuterFence(rawText).slice(0, 2 * 1024 * 1024),
    });
  }

  const json = extractJsonObject(trimmed);
  let title: string;
  let description: string;
  if (json && typeof json.title === 'string' && json.title.trim()) {
    title = json.title.replace(/[\r\n]+/g, ' ').trim();
    description = typeof json.description === 'string' ? json.description.trim() : '';
  } else {
    const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
    const firstIndex = lines.findIndex((line) => line.trim().length > 0);
    title = (firstIndex >= 0 ? lines[firstIndex]! : trimmed)
      .replace(/^#+\s*/, '')
      .replace(/^Title:\s*/i, '')
      .trim();
    description = lines
      .slice(firstIndex + 1)
      .join('\n')
      .trim();
  }
  return aiOutputSchema.parse({
    action: 'draftPullRequest',
    title: (title || 'Pull request draft').slice(0, 256),
    description: description.slice(0, 32768),
  });
}

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new AiServiceError(
        'AI_RESPONSE_TOO_LARGE',
        'The AI provider response exceeded the maximum allowed size.',
      );
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new AiServiceError(
        'AI_RESPONSE_TOO_LARGE',
        'The AI provider response exceeded the maximum allowed size.',
      );
    }
    return text;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        throw new AiServiceError(
          'AI_RESPONSE_TOO_LARGE',
          'The AI provider response exceeded the maximum allowed size.',
        );
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

function extractProviderContent(provider: AiProvider, rawJson: string): string {
  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch {
    throw new AiServiceError('AI_INVALID_RESPONSE', 'The AI provider returned invalid JSON.');
  }
  if (!data || typeof data !== 'object') {
    throw new AiServiceError(
      'AI_INVALID_RESPONSE',
      'The AI provider returned an unexpected response format.',
    );
  }
  if (provider === 'openai-compatible') {
    const choices = (data as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || !choices.length) {
      throw new AiServiceError(
        'AI_INVALID_RESPONSE',
        'The AI provider returned no completion choices.',
      );
    }
    const message = (choices[0] as { message?: { content?: unknown } })?.message;
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const parts = content
        .filter(
          (item): item is { type?: string; text?: string } =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as { text?: unknown }).text === 'string',
        )
        .map((item) => item.text!);
      if (parts.length) return parts.join('\n');
    }
    throw new AiServiceError(
      'AI_INVALID_RESPONSE',
      'The AI provider response did not include completion text.',
    );
  }

  const content = (data as { content?: unknown }).content;
  if (!Array.isArray(content) || !content.length) {
    throw new AiServiceError('AI_INVALID_RESPONSE', 'The AI provider returned no message content.');
  }
  const texts = content
    .filter(
      (item): item is { type?: string; text?: string } =>
        !!item &&
        typeof item === 'object' &&
        (item as { type?: unknown }).type === 'text' &&
        typeof (item as { text?: unknown }).text === 'string',
    )
    .map((item) => item.text!);
  if (!texts.length) {
    throw new AiServiceError(
      'AI_INVALID_RESPONSE',
      'The AI provider response did not include text blocks.',
    );
  }
  return texts.join('\n');
}

interface PendingConsent {
  token: string;
  action: AiAction;
  provider: AiProvider;
  baseUrl: string;
  endpoint: string;
  model: string;
  systemPrompt: string;
  payloadText: string;
  expiresAt: number;
}

export interface AiServiceOptions {
  fetchFn: typeof fetch;
  gitReader?: AiGitReader;
  now?: () => number;
  timeoutMs?: number;
  consentTtlMs?: number;
  maxResponseBytes?: number;
  maxContextBytes?: number;
}

export class AiService {
  private readonly fetchFn: typeof fetch;
  private readonly gitReader: AiGitReader;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly consentTtlMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxContextBytes: number;
  private readonly pendingConsents = new Map<string, PendingConsent>();

  constructor(
    private readonly settings: AppSettings,
    private readonly vault: AiVault,
    options: AiServiceOptions,
  ) {
    this.fetchFn = options.fetchFn;
    this.gitReader = options.gitReader ?? new DefaultAiGitReader();
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
    this.consentTtlMs = options.consentTtlMs ?? DEFAULT_CONSENT_TTL_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_AI_RESPONSE_BYTES;
    this.maxContextBytes = options.maxContextBytes ?? MAX_AI_CONTEXT_BYTES;
  }

  async readState(): Promise<AiState> {
    const [config, hasKey, keychainAvailable] = await Promise.all([
      this.settings.readAiSettings(),
      this.vault.has(),
      this.vault.available(),
    ]);
    return aiStateSchema.parse({
      revision: config.revision,
      enabled: config.enabled,
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      hasKey,
      keychainAvailable,
      warning: config.warning,
    });
  }

  async saveConfig(rawUpdate: AiConfigUpdate): Promise<AiState> {
    const update = aiConfigUpdateSchema.parse(rawUpdate);
    const current = await this.settings.readAiSettings();
    if (update.revision !== current.revision) {
      throw new AiServiceError(
        'AI_SETTINGS_STALE',
        'AI assistant settings changed. Reopen the dialog before saving.',
      );
    }

    if (current.warning === 'unreadable' || current.warning === 'unsupported-version') {
      throw new AiServiceError(
        'AI_SETTINGS_SAVE',
        current.warning === 'unsupported-version'
          ? 'Settings were created by a newer version of OpenKraken. Upgrade OpenKraken before saving changes.'
          : 'Saved settings cannot be read. Check the settings file and restart before saving.',
      );
    }

    const hadKey = await this.vault.has();
    const willHaveKey = update.apiKey !== undefined ? true : update.clearKey ? false : hadKey;
    if (update.enabled && !willHaveKey) {
      throw new AiServiceError(
        'AI_NO_KEY',
        'Save an API key in your OS keychain before enabling the AI assistant.',
      );
    }

    if (update.apiKey !== undefined) {
      await this.vault.write(update.apiKey);
    } else if (update.clearKey) {
      await this.vault.remove();
    }

    try {
      await this.settings.saveAiSettings(
        {
          enabled: update.enabled,
          provider: update.provider,
          baseUrl: update.baseUrl,
          model: update.model,
        },
        update.revision,
      );
    } catch (error) {
      throw new AiServiceError(
        'AI_SETTINGS_SAVE',
        error instanceof Error ? error.message : 'AI assistant settings could not be saved.',
      );
    }

    // Any configuration change invalidates outstanding consent previews.
    this.pendingConsents.clear();
    return this.readState();
  }

  private endpointFor(provider: AiProvider, baseUrl: string): { endpoint: string; host: string } {
    const normalizedBase = aiBaseUrlSchema.parse(baseUrl);
    const suffix = provider === 'anthropic' ? '/messages' : '/chat/completions';
    const endpoint = `${normalizedBase}${suffix}`;
    const parsed = new URL(endpoint);
    const baseParsed = new URL(normalizedBase);
    if (parsed.protocol !== 'https:' || parsed.origin !== baseParsed.origin) {
      throw new AiServiceError(
        'AI_INVALID_ENDPOINT',
        'AI endpoint must use HTTPS without changing origin.',
      );
    }
    return { endpoint, host: parsed.host };
  }

  private pruneConsents() {
    const now = this.now();
    for (const [token, entry] of this.pendingConsents) {
      if (entry.expiresAt <= now) this.pendingConsents.delete(token);
    }
    while (this.pendingConsents.size >= MAX_PENDING_CONSENTS) {
      const oldest = this.pendingConsents.keys().next().value;
      if (!oldest) break;
      this.pendingConsents.delete(oldest);
    }
  }

  async preview(
    rawTarget: AiPreviewTarget,
    resolveRepoPath: (repoId: string) => string | undefined,
    signal?: AbortSignal,
  ): Promise<AiPreview> {
    const target = aiPreviewTargetSchema.parse(rawTarget);
    const state = await this.readState();
    if (!state.enabled) {
      throw new AiServiceError(
        'AI_DISABLED',
        'The AI assistant is disabled. Enable it in AI assistant settings first.',
      );
    }
    if (!state.keychainAvailable) {
      throw new AiCredentialError('KEYCHAIN_UNAVAILABLE');
    }
    if (!state.hasKey) {
      throw new AiServiceError(
        'AI_NO_KEY',
        'Configure an API key in AI assistant settings before requesting AI assistance.',
      );
    }

    const repoPath = resolveRepoPath(target.repoId);
    if (!repoPath) {
      throw new AiServiceError(
        'UNKNOWN_REPOSITORY',
        'Open the repository before using the AI assistant.',
      );
    }

    let context: AiContextData;
    switch (target.action) {
      case 'commitMessage':
        context = await this.gitReader.readStagedDiff(repoPath, signal);
        break;
      case 'explainCommit':
        context = await this.gitReader.readCommitContext(repoPath, target.oid, signal);
        break;
      case 'resolveConflict':
        context = await this.gitReader.readConflictContext(repoPath, target.pathBytes, signal);
        break;
      case 'draftPullRequest':
        context = await this.gitReader.readBranchPullRequestContext(
          repoPath,
          target.baseRef,
          signal,
        );
        break;
    }

    const redacted = redactAndBoundPayload(context.rawText, this.maxContextBytes);
    const { endpoint, host } = this.endpointFor(state.provider, state.baseUrl);
    const consentToken = randomBytes(32).toString('hex');
    const expiresAt = this.now() + this.consentTtlMs;

    this.pruneConsents();
    this.pendingConsents.set(consentToken, {
      token: consentToken,
      action: target.action,
      provider: state.provider,
      baseUrl: state.baseUrl,
      endpoint,
      model: state.model,
      systemPrompt: systemPromptFor(target.action),
      payloadText: redacted.payloadText,
      expiresAt,
    });

    return aiPreviewSchema.parse({
      consentToken,
      action: target.action,
      provider: state.provider,
      host,
      endpoint,
      model: state.model,
      payloadText: redacted.payloadText,
      payloadBytes: redacted.payloadBytes,
      truncated: redacted.truncated,
      redactedCount: redacted.redactedCount,
      contextSummary: `${aiActionLabels[target.action]} · ${context.contextSummary}`.slice(0, 256),
      expiresAt,
    });
  }

  discardPreview(consentToken: string): void {
    this.pendingConsents.delete(consentToken);
  }

  discardAllPreviews(): void {
    this.pendingConsents.clear();
  }

  async execute(consentToken: string, signal?: AbortSignal): Promise<AiOutput> {
    const entry = this.pendingConsents.get(consentToken);
    if (!entry) {
      throw new AiServiceError(
        'AI_CONSENT_REQUIRED',
        'Preview and explicitly approve the payload before sending to the AI provider.',
      );
    }
    // Single-use consent token: consume immediately before any I/O.
    this.pendingConsents.delete(consentToken);

    if (entry.expiresAt <= this.now()) {
      throw new AiServiceError(
        'AI_CONSENT_EXPIRED',
        'This AI consent preview expired. Generate a fresh preview before sending.',
      );
    }

    const config = await this.settings.readAiSettings();
    if (!config.enabled) {
      throw new AiServiceError(
        'AI_DISABLED',
        'The AI assistant is disabled. Enable it in AI assistant settings first.',
      );
    }
    if (
      config.provider !== entry.provider ||
      config.baseUrl !== entry.baseUrl ||
      config.model !== entry.model
    ) {
      throw new AiServiceError(
        'AI_CONSENT_MISMATCH',
        'AI provider settings changed since this preview was generated. Preview again before sending.',
      );
    }

    const apiKey = await this.vault.read();
    if (!apiKey) {
      throw new AiServiceError(
        'AI_NO_KEY',
        'No AI API key is stored in the keychain. Configure one in AI assistant settings.',
      );
    }

    const { endpoint } = this.endpointFor(entry.provider, entry.baseUrl);
    const rawCompletion = await this.callProvider(entry, endpoint, apiKey, signal);
    return parseAiOutput(entry.action, rawCompletion);
  }

  private async callProvider(
    entry: PendingConsent,
    endpoint: string,
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const parsedUrl = new URL(endpoint);
    if (parsedUrl.protocol !== 'https:') {
      throw new AiServiceError('AI_INVALID_ENDPOINT', 'AI requests require HTTPS.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (signal?.aborted) throw new AiServiceError('CANCELLED', 'AI request cancelled.');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    timer.unref?.();

    const body =
      entry.provider === 'anthropic'
        ? JSON.stringify({
            model: entry.model,
            max_tokens: 2048,
            system: entry.systemPrompt,
            messages: [{ role: 'user', content: entry.payloadText }],
          })
        : JSON.stringify({
            model: entry.model,
            temperature: 0.2,
            messages: [
              { role: 'system', content: entry.systemPrompt },
              { role: 'user', content: entry.payloadText },
            ],
          });

    const headers: Record<string, string> =
      entry.provider === 'anthropic'
        ? {
            'content-type': 'application/json',
            accept: 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          }
        : {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${apiKey}`,
          };

    try {
      const response = await this.fetchFn(endpoint, {
        method: 'POST',
        headers,
        body,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {});
        throw new AiServiceError(
          'AI_REDIRECT_REFUSED',
          'Redirects are not allowed for AI requests.',
        );
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) {
          throw new AiServiceError(
            'AI_AUTH_FAILED',
            'The AI provider rejected the API key. Check your key in AI assistant settings.',
          );
        }
        if (response.status === 429) {
          throw new AiServiceError(
            'AI_RATE_LIMITED',
            'The AI provider rate-limited this request. Wait and try again.',
          );
        }
        if (response.status >= 500) {
          throw new AiServiceError(
            'AI_PROVIDER_ERROR',
            'The AI provider returned a server error. Try again later.',
          );
        }
        throw new AiServiceError(
          'AI_PROVIDER_ERROR',
          'The AI provider rejected the request. Check your endpoint URL and model name.',
        );
      }

      const rawBody = await readBoundedResponseText(response, this.maxResponseBytes);
      return extractProviderContent(entry.provider, rawBody);
    } catch (error) {
      if (error instanceof AiServiceError) throw error;
      if (signal?.aborted) throw new AiServiceError('CANCELLED', 'AI request cancelled.');
      if (timedOut) throw new AiServiceError('AI_TIMEOUT', 'The AI request timed out.');
      const message = error instanceof Error ? error.message : '';
      const causeCode =
        error instanceof Error &&
        error.cause &&
        typeof error.cause === 'object' &&
        'code' in error.cause
          ? String((error.cause as { code?: unknown }).code ?? '')
          : '';
      if (/redirect/i.test(message) || /ERR_UNSAFE_REDIRECT|ERR_REDIRECT/i.test(causeCode)) {
        throw new AiServiceError(
          'AI_REDIRECT_REFUSED',
          'Redirects are not allowed for AI requests.',
        );
      }
      throw new AiServiceError(
        'AI_NETWORK_ERROR',
        'Could not reach the configured HTTPS AI endpoint.',
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
}
