import { z } from 'zod';
import {
  encodeAzurePathSegment,
  providerAzureNameSchema,
  providerAzureOriginSchema,
  providerAzureProjectPageSchema,
  providerAzureRepositoriesOptionsSchema,
  providerRepositoryPageNumberSchema,
  providerRepositoryPageSchema,
  type ProviderAzureCompletePullIntent,
  type ProviderAzureCompletePullWrite,
  type ProviderAzureCreatePullIntent,
  type ProviderAzureCreatePullWrite,
  type ProviderAzurePullFileDiffOptions,
  type ProviderAzurePullFilesOptions,
  type ProviderAzurePullListOptions,
  type ProviderAzurePullOptions,
  type ProviderAzurePullStatusesOptions,
  type ProviderAzurePullThreadsOptions,
  type ProviderAzureRepositoriesOptions,
  type ProviderAzureThreadIntent,
  type ProviderAzureThreadWrite,
  type ProviderAzureVoteIntent,
  type ProviderAzureVoteWrite,
  type ProviderAzureWorkItemCommentIntent,
  type ProviderAzureWorkItemCommentsOptions,
  type ProviderAzureWorkItemCommentWrite,
  type ProviderAzureWorkItemListOptions,
  type ProviderAzureWorkItemOptions,
} from '@openkraken/ipc-contract';
import {
  completeAzurePull,
  createAzurePull,
  loadAzurePullFileDiff,
  loadAzurePullFiles,
  loadAzurePullIterations,
  loadAzurePullRequest,
  loadAzurePullRequests,
  loadAzurePullStatuses,
  loadAzurePullThreads,
  normalizeAzureUuid,
  previewAzureCompletePull,
  previewAzureCreatePull,
  previewAzurePullVote,
  previewAzureThreadAction,
  submitAzurePullVote,
  writeAzureThreadAction,
} from './azure-pulls.js';
import {
  createAzureWorkItemComment,
  loadAzureWorkItem,
  loadAzureWorkItemComments,
  loadAzureWorkItems,
  previewAzureWorkItemComment,
} from './azure-work-items.js';
import { ProviderError } from './provider-error.js';
import { ProviderPollingPolicy } from './provider-polling-policy.js';
import { ProviderReadCache } from './provider-read-cache.js';

const rawUuidSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .transform((value) => value.toLowerCase());

const rawProjectSchema = z.object({
  id: rawUuidSchema,
  name: providerAzureNameSchema,
  description: z.string().max(4096).nullish(),
  visibility: z.enum(['private', 'public']).nullish(),
});

const rawRepositorySchema = z.object({
  id: rawUuidSchema,
  name: providerAzureNameSchema,
  isDisabled: z.boolean().nullish(),
  project: z.object({
    id: rawUuidSchema,
    name: providerAzureNameSchema,
    description: z.string().max(4096).nullish(),
    visibility: z.enum(['private', 'public']).nullish(),
  }),
});

function basicAuthHeader(pat: string): string {
  return `Basic ${Buffer.from(`:${pat}`, 'utf8').toString('base64')}`;
}

function validateEndpointPath(pathAndQuery: string): string {
  if (
    !pathAndQuery.startsWith('/') ||
    pathAndQuery.startsWith('//') ||
    /[\r\n\0]/.test(pathAndQuery)
  )
    throw new ProviderError('PROVIDER_REQUEST', 'Invalid Azure DevOps endpoint.');
  const pathOnly = pathAndQuery.split('?')[0]!;
  if (pathOnly.split('/').some((part) => part === '.' || part === '..'))
    throw new ProviderError('PROVIDER_REQUEST', 'Invalid Azure DevOps endpoint.');
  return pathAndQuery;
}

/**
 * Native HTTPS Azure DevOps REST API v7.1 provider adapter.
 * Supports Azure DevOps Services (https://dev.azure.com/{org}) and self-hosted Azure DevOps Server.
 * Uses cookie-free, redirect-refusing fetch with Basic PAT auth and single-dispatch mutations.
 */
export class AzureDevOpsProvider {
  private policy = new ProviderPollingPolicy();
  private cache = new ProviderReadCache();
  private continuationTokens = new Map<string, string>();
  constructor(private fetcher: typeof fetch = (...args) => fetch(...args)) {}

  clearReadCache() {
    this.cache.clear();
    this.continuationTokens.clear();
  }

  pollingPolicy(origin: string, token: string) {
    return this.policy.get(origin, token);
  }

  async identity(origin: string, token: string, signal?: AbortSignal) {
    return this.readJson(
      origin,
      token,
      '/_apis/connectionData?api-version=7.1-preview',
      signal,
      (data) => {
        const parsed = z
          .object({
            authenticatedUser: z.object({
              id: rawUuidSchema,
              providerDisplayName: z.string().max(255).nullish(),
              customDisplayName: z.string().max(255).nullish(),
            }),
            authorizedUser: z.object({ id: rawUuidSchema }).nullish(),
          })
          .parse(data);
        const id = normalizeAzureUuid(parsed.authenticatedUser.id);
        if (parsed.authorizedUser && normalizeAzureUuid(parsed.authorizedUser.id) !== id)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Azure DevOps returned inconsistent user identities.',
          );
        const displayName =
          parsed.authenticatedUser.customDisplayName?.trim() ||
          parsed.authenticatedUser.providerDisplayName?.trim() ||
          '';
        if (!displayName || displayName.length > 255)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Azure DevOps did not return an authenticated user name.',
          );
        return { id, login: displayName };
      },
      { maxBytes: 65536 },
    );
  }

  async projects(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const skip = (page - 1) * 100;
    return this.readJson(
      origin,
      token,
      `/_apis/projects?api-version=7.1&$top=100&$skip=${skip}&stateFilter=wellFormed`,
      signal,
      (data, headers) => {
        const parsed = z.object({ value: z.array(rawProjectSchema).max(100) }).parse(data);
        const ids = new Set<string>();
        const names = new Set<string>();
        const projects = parsed.value.map((project) => {
          if (ids.has(project.id) || names.has(project.name.toLowerCase()))
            throw new ProviderError(
              'PROVIDER_RESPONSE',
              'Azure DevOps returned duplicate projects.',
            );
          ids.add(project.id);
          names.add(project.name.toLowerCase());
          return {
            id: project.id,
            name: project.name,
            description: project.description ?? '',
            visibility: project.visibility ?? ('private' as const),
          };
        });
        const hasMore = projects.length === 100 || !!headers.get('x-ms-continuationtoken');
        return providerAzureProjectPageSchema.parse({
          projects,
          nextPage: hasMore && page < 100 ? page + 1 : null,
          limited: hasMore && page === 100,
        });
      },
    );
  }

  async repositories(
    origin: string,
    token: string,
    input: ProviderAzureRepositoriesOptions,
    signal?: AbortSignal,
  ) {
    const options = providerAzureRepositoriesOptionsSchema.parse(input);
    const base = providerAzureOriginSchema.parse(origin);
    const endpoint = options.project
      ? `/${encodeAzurePathSegment(options.project.name)}/_apis/git/repositories?api-version=7.1`
      : '/_apis/git/repositories?api-version=7.1';
    return this.readJson(base, token, endpoint, signal, (data) => {
      const parsed = z.object({ value: z.array(rawRepositorySchema).max(10000) }).parse(data);
      const ids = new Set<string>();
      const keys = new Set<string>();
      const all = parsed.value
        .map((repo) => {
          if (
            options.project &&
            (repo.project.id !== options.project.id || repo.project.name !== options.project.name)
          )
            throw new ProviderError(
              'PROVIDER_RESPONSE',
              'Azure DevOps returned a repository outside the selected project.',
            );
          const uniqueKey = `${repo.project.name.toLowerCase()}/${repo.name.toLowerCase()}`;
          if (ids.has(repo.id) || keys.has(uniqueKey))
            throw new ProviderError(
              'PROVIDER_RESPONSE',
              'Azure DevOps returned duplicate repositories.',
            );
          ids.add(repo.id);
          keys.add(uniqueKey);
          const visibility = repo.project.visibility ?? 'private';
          return {
            id: repo.id,
            owner: repo.project.name,
            name: repo.name,
            description: repo.project.description ?? '',
            private: visibility !== 'public',
            visibility,
            archived: repo.isDisabled === true,
            cloneUrl: `${base}/${encodeAzurePathSegment(repo.project.name)}/_git/${encodeAzurePathSegment(repo.name)}`,
          };
        })
        .sort((a, b) =>
          `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`, undefined, {
            sensitivity: 'base',
          }),
        );
      const start = (options.page - 1) * 100;
      const slice = all.slice(start, start + 100);
      const hasMore = start + 100 < all.length;
      return providerRepositoryPageSchema.parse({
        repositories: slice,
        nextPage: hasMore && options.page < 100 ? options.page + 1 : null,
        limited: hasMore && options.page === 100,
      });
    });
  }

  pullRequests(
    origin: string,
    token: string,
    input: ProviderAzurePullListOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullRequests(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      input,
    );
  }

  pullRequest(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzurePullOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullRequest(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  pullIterations(
    origin: string,
    token: string,
    input: ProviderAzurePullOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullIterations(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      input,
    );
  }

  pullFiles(
    origin: string,
    token: string,
    input: ProviderAzurePullFilesOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullFiles(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      input,
    );
  }

  pullFileDiff(
    origin: string,
    token: string,
    input: ProviderAzurePullFileDiffOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullFileDiff(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, opts) => this.readRaw(origin, token, endpoint, signal, opts),
      input,
    );
  }

  pullThreads(
    origin: string,
    token: string,
    input: ProviderAzurePullThreadsOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullThreads(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      input,
    );
  }

  pullStatuses(
    origin: string,
    token: string,
    input: ProviderAzurePullStatusesOptions,
    signal?: AbortSignal,
  ) {
    return loadAzurePullStatuses(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      input,
    );
  }

  previewThreadAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureThreadIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewAzureThreadAction(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  writeThreadAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureThreadWrite,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeAzureThreadAction(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, method, body, parse, opts) =>
        this.writeJson(origin, token, endpoint, method, body, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  previewPullVote(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureVoteIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewAzurePullVote(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  submitPullVote(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureVoteWrite,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return submitAzurePullVote(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, method, body, parse, opts) =>
        this.writeJson(origin, token, endpoint, method, body, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  previewCreatePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureCreatePullIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewAzureCreatePull(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  createPull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureCreatePullWrite,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return createAzurePull(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, method, body, parse, opts) =>
        this.writeJson(origin, token, endpoint, method, body, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  previewCompletePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureCompletePullIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewAzureCompletePull(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  completePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureCompletePullWrite,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return completeAzurePull(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, method, body, parse, opts) =>
        this.writeJson(origin, token, endpoint, method, body, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  workItems(
    origin: string,
    token: string,
    input: ProviderAzureWorkItemListOptions,
    signal?: AbortSignal,
  ) {
    return loadAzureWorkItems(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, body, parse, opts) =>
        this.readPostJson(origin, token, endpoint, body, signal, parse, opts),
      origin,
      input,
    );
  }

  workItem(
    origin: string,
    token: string,
    input: ProviderAzureWorkItemOptions,
    signal?: AbortSignal,
  ) {
    return loadAzureWorkItem(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      input,
    );
  }

  workItemComments(
    origin: string,
    token: string,
    input: ProviderAzureWorkItemCommentsOptions,
    signal?: AbortSignal,
  ) {
    return loadAzureWorkItemComments(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      input,
    );
  }

  previewWorkItemComment(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureWorkItemCommentIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewAzureWorkItemComment(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  createWorkItemComment(
    origin: string,
    token: string,
    userId: string,
    input: ProviderAzureWorkItemCommentWrite,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return createAzureWorkItemComment(
      (endpoint, parse, opts) => this.readJson(origin, token, endpoint, signal, parse, opts),
      (endpoint, method, body, parse, opts) =>
        this.writeJson(origin, token, endpoint, method, body, signal, parse, opts),
      origin,
      userId,
      input,
    );
  }

  private async readBoundedBody(
    response: Response,
    maxBytes: number,
  ): Promise<{ body: Buffer<ArrayBuffer>; tooLarge: boolean }> {
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return { body: Buffer.alloc(0), tooLarge: true };
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      if (reader) {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.length;
          if (length > maxBytes) return { body: Buffer.alloc(0), tooLarge: true };
          chunks.push(chunk.value);
        }
      }
      return { body: Buffer.concat(chunks), tooLarge: false };
    } finally {
      await reader?.cancel().catch(() => {});
    }
  }

  private async readJson<T>(
    origin: string,
    token: string,
    pathAndQuery: string,
    signal: AbortSignal | undefined,
    parse: (data: unknown, headers: Headers) => T,
    options?: { maxBytes?: number },
  ): Promise<T> {
    const base = providerAzureOriginSchema.parse(origin);
    const endpoint = validateEndpointPath(pathAndQuery);
    this.policy.assertAllowed(base, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const maxBytes = options?.maxBytes ?? 4 * 1024 * 1024;
    try {
      combined.throwIfAborted();
      const url = `${base}${endpoint}`;
      const headers = new Headers({
        Authorization: basicAuthHeader(token),
        Accept: 'application/json',
        'User-Agent': 'OpenKraken/0.1.0',
      });
      const key = this.cache.key(base, token, url, headers);
      const cached = this.cache.get(key);
      if (cached) headers.set('If-None-Match', cached.etag);
      const response = await this.fetcher(url, {
        method: 'GET',
        headers,
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(base, token, url, response.status, response.headers);
      if ([203, 401, 403, 404].includes(response.status)) this.clearReadCache();
      let body: Buffer<ArrayBuffer>;
      let parseHeaders = response.headers;
      if (response.status === 304 && cached) {
        await response.body?.cancel().catch(() => {});
        body = cached.body;
        const savedToken = this.continuationTokens.get(key);
        if (savedToken && !response.headers.get('x-ms-continuationtoken')) {
          parseHeaders = new Headers(response.headers);
          parseHeaders.set('x-ms-continuationtoken', savedToken);
        }
        if (!this.cache.storageAllowed(response.headers)) {
          this.cache.discard(key);
          this.continuationTokens.delete(key);
        }
      } else {
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => {});
          this.policy.assertAllowed(base, token);
          throw new ProviderError(
            [203, 401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_REQUEST',
            [203, 401, 403].includes(response.status)
              ? 'Azure DevOps rejected this token. Check its validity and PAT scopes.'
              : 'The Azure DevOps request failed. Check the connection and try again.',
            undefined,
            response.status,
          );
        }
        const contentType = response.headers
          .get('content-type')
          ?.split(';')[0]
          ?.trim()
          .toLowerCase();
        if (contentType && contentType !== 'application/json') {
          await response.body?.cancel().catch(() => {});
          throw new ProviderError(
            contentType === 'text/html' ? 'PROVIDER_AUTH' : 'PROVIDER_RESPONSE',
            contentType === 'text/html'
              ? 'Azure DevOps returned a sign-in page. Check your Personal Access Token.'
              : 'Azure DevOps returned a non-JSON response.',
          );
        }
        const read = await this.readBoundedBody(response, maxBytes);
        if (read.tooLarge) throw new Error('size');
        body = read.body;
      }
      combined.throwIfAborted();
      const result = parse(JSON.parse(body.toString('utf8')), parseHeaders);
      if (response.status === 200) {
        this.cache.set(key, response.headers, body);
        const continuation = response.headers.get('x-ms-continuationtoken');
        if (continuation && this.cache.get(key)) this.continuationTokens.set(key, continuation);
        else this.continuationTokens.delete(key);
      }
      return result;
    } catch (error) {
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Azure DevOps request cancelled.');
      if (error instanceof ProviderError) throw error;
      if (error instanceof z.ZodError)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps returned invalid response metadata.',
        );
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Azure DevOps request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async readPostJson<T>(
    origin: string,
    token: string,
    pathAndQuery: string,
    payload: unknown,
    signal: AbortSignal | undefined,
    parse: (data: unknown, headers: Headers) => T,
    options?: { maxBytes?: number },
  ): Promise<T> {
    const base = providerAzureOriginSchema.parse(origin);
    const endpoint = validateEndpointPath(pathAndQuery);
    this.policy.assertAllowed(base, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const maxBytes = options?.maxBytes ?? 4 * 1024 * 1024;
    try {
      combined.throwIfAborted();
      const url = `${base}${endpoint}`;
      const response = await this.fetcher(url, {
        method: 'POST',
        headers: new Headers({
          Authorization: basicAuthHeader(token),
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'OpenKraken/0.1.0',
        }),
        body: JSON.stringify(payload),
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(base, token, url, response.status, response.headers);
      if ([203, 401, 403, 404].includes(response.status)) this.cache.clear();
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        this.policy.assertAllowed(base, token);
        throw new ProviderError(
          [203, 401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_REQUEST',
          [203, 401, 403].includes(response.status)
            ? 'Azure DevOps rejected this query. Check your Personal Access Token scopes.'
            : 'The Azure DevOps query failed. Check the connection and try again.',
          undefined,
          response.status,
        );
      }
      const read = await this.readBoundedBody(response, maxBytes);
      if (read.tooLarge) throw new Error('size');
      combined.throwIfAborted();
      return parse(JSON.parse(read.body.toString('utf8')), response.headers);
    } catch (error) {
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Azure DevOps request cancelled.');
      if (error instanceof ProviderError) throw error;
      if (error instanceof z.ZodError)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Azure DevOps returned invalid query metadata.',
        );
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Azure DevOps query failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async readRaw(
    origin: string,
    token: string,
    pathAndQuery: string,
    signal: AbortSignal | undefined,
    options?: { maxBytes?: number; allowNotFound?: boolean },
  ): Promise<{ bytes: Buffer; notFound: boolean; tooLarge: boolean }> {
    const base = providerAzureOriginSchema.parse(origin);
    const endpoint = validateEndpointPath(pathAndQuery);
    this.policy.assertAllowed(base, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const maxBytes = options?.maxBytes ?? 512 * 1024;
    try {
      combined.throwIfAborted();
      const url = `${base}${endpoint}`;
      const response = await this.fetcher(url, {
        method: 'GET',
        headers: new Headers({
          Authorization: basicAuthHeader(token),
          Accept: 'application/octet-stream, text/plain',
          'User-Agent': 'OpenKraken/0.1.0',
        }),
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(base, token, url, response.status, response.headers);
      if (response.status === 404 && options?.allowNotFound) {
        await response.body?.cancel().catch(() => {});
        return { bytes: Buffer.alloc(0), notFound: true, tooLarge: false };
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        this.policy.assertAllowed(base, token);
        throw new ProviderError(
          [203, 401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_REQUEST',
          'Azure DevOps could not load this file revision.',
          undefined,
          response.status,
        );
      }
      const read = await this.readBoundedBody(response, maxBytes);
      combined.throwIfAborted();
      if (read.tooLarge) return { bytes: Buffer.alloc(0), notFound: false, tooLarge: true };
      return { bytes: read.body, notFound: false, tooLarge: false };
    } catch (error) {
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Azure DevOps request cancelled.');
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('PROVIDER_REQUEST', 'Azure DevOps file content could not be loaded.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async writeJson<T>(
    origin: string,
    token: string,
    pathAndQuery: string,
    method: 'POST' | 'PUT' | 'PATCH',
    payload: unknown,
    signal: AbortSignal | undefined,
    parse: (data: unknown) => T,
    options?: { expectedStatuses?: number[] },
  ): Promise<T> {
    const base = providerAzureOriginSchema.parse(origin);
    const endpoint = validateEndpointPath(pathAndQuery);
    this.policy.assertAllowed(base, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const expectedStatuses = options?.expectedStatuses ?? (method === 'POST' ? [200, 201] : [200]);
    let dispatched = false;
    try {
      combined.throwIfAborted();
      this.cache.clear();
      const url = `${base}${endpoint}`;
      dispatched = true;
      const response = await this.fetcher(url, {
        method,
        headers: new Headers({
          Authorization: basicAuthHeader(token),
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'OpenKraken/0.1.0',
        }),
        body: JSON.stringify(payload),
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(base, token, url, response.status, response.headers);
      if (!response.ok || response.status === 203) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError(
          [203, 400, 401, 403, 404, 405, 409, 410, 412, 422, 429].includes(response.status)
            ? 'PROVIDER_WRITE_REJECTED'
            : 'PROVIDER_WRITE_UNCERTAIN',
          'The Azure DevOps action was not acknowledged. Check its current state before trying again.',
          undefined,
          response.status,
        );
      }
      if (!expectedStatuses.includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'Azure DevOps did not acknowledge completion of this action.',
          undefined,
          response.status,
        );
      }
      const read = await this.readBoundedBody(response, 4 * 1024 * 1024);
      if (read.tooLarge) throw new Error('size');
      combined.throwIfAborted();
      return parse(JSON.parse(read.body.toString('utf8')));
    } catch (error) {
      if (dispatched) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED') throw error;
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'This Azure DevOps action may have completed. Check existing results before trying again.',
        );
      }
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Azure DevOps request cancelled.');
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Azure DevOps request failed before dispatch.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
