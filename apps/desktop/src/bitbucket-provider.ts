import {
  previewBitbucketCommentAction,
  writeBitbucketCommentAction,
} from './bitbucket-comment-actions.js';
import { previewBitbucketReview, writeBitbucketReview } from './bitbucket-reviews.js';
import { previewBitbucketCreatePull, createBitbucketPull } from './bitbucket-create-pull.js';
import { previewBitbucketMerge, mergeBitbucketPull } from './bitbucket-merge.js';
import {
  loadBitbucketIssues,
  loadBitbucketIssue,
  loadBitbucketIssueComments,
  previewBitbucketIssueAction,
  writeBitbucketIssue,
} from './bitbucket-issues.js';
import { loadBitbucketMergeability } from './bitbucket-mergeability.js';
import type {
  ProviderBitbucketCommentIntent,
  ProviderBitbucketCreatePull,
  ProviderBitbucketCreatePullIntent,
  ProviderBitbucketIssueIntent,
  ProviderBitbucketMergeIntent,
  ProviderBitbucketMergePull,
  ProviderBitbucketMergeabilityOptions,
  ProviderBitbucketReviewIntent,
  ProviderIssueCommentsOptions,
  ProviderIssueListOptions,
  ProviderIssueOptions,
  ProviderWriteBitbucketComment,
  ProviderWriteBitbucketIssue,
  ProviderWriteBitbucketReview,
} from '@openkraken/ipc-contract';
import { loadBitbucketStatuses } from './bitbucket-statuses.js';
import type { ProviderBitbucketStatusesOptions } from '@openkraken/ipc-contract';
import { loadBitbucketComments } from './bitbucket-comments.js';
import type { ProviderBitbucketCommentsOptions } from '@openkraken/ipc-contract';
import { loadBitbucketFiles, loadBitbucketDiff } from './bitbucket-files.js';
import type {
  ProviderBitbucketFilesOptions,
  ProviderBitbucketDiffOptions,
} from '@openkraken/ipc-contract';
import { loadBitbucketPulls, loadBitbucketPull } from './bitbucket-pulls.js';
import type { ProviderPullListOptions, ProviderPullOptions } from '@openkraken/ipc-contract';
import { bitbucketPagination, bitbucketPageSchema, bitbucketUnique } from './bitbucket-response.js';
import {
  providerBitbucketWorkspacePageSchema,
  providerBitbucketRepositoriesOptionsSchema,
  providerRepositoryPageNumberSchema,
  providerRepositoryPageSchema,
  providerRepositoryPathComponentSchema,
  type ProviderBitbucketRepositoriesOptions,
} from '@openkraken/ipc-contract';
import { z } from 'zod';
import { providerBitbucketIdSchema, providerOriginSchema } from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';
import { ProviderPollingPolicy } from './provider-polling-policy.js';
import { ProviderReadCache } from './provider-read-cache.js';

const workspaceSchema = z.object({
  uuid: providerBitbucketIdSchema,
  slug: providerRepositoryPathComponentSchema,
});
const repositorySchema = z.object({
  uuid: providerBitbucketIdSchema,
  full_name: z.string().min(3).max(511),
  workspace: workspaceSchema,
  slug: providerRepositoryPathComponentSchema.optional(),
  scm: z.literal('git'),
  is_private: z.boolean(),
  description: z.string().max(4096).nullish(),
});
/** Cloud API only; caller-supplied and server-returned URLs never receive credentials. */
export class BitbucketProvider {
  private policy = new ProviderPollingPolicy();
  private cache = new ProviderReadCache();
  constructor(private fetcher: typeof fetch = (...args) => fetch(...args)) {}
  clearReadCache() {
    this.cache.clear();
  }
  pollingPolicy(origin: string, token: string) {
    return this.policy.get(origin, token);
  }
  async identity(origin: string, token: string, signal?: AbortSignal) {
    return this.request(origin, token, 'user', signal, (data) => {
      const user = z
        .object({ uuid: providerBitbucketIdSchema, display_name: z.string().min(1).max(255) })
        .parse(data);
      return { id: user.uuid, login: user.display_name };
    });
  }
  async workspaces(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    return this.request(
      origin,
      token,
      `user/workspaces?page=${page}&pagelen=100&sort=slug`,
      signal,
      (data) => {
        const result = bitbucketPageSchema(z.object({ workspace: workspaceSchema })).parse(data);
        bitbucketUnique(result.values.map((value) => value.workspace.uuid));
        bitbucketUnique(result.values.map((value) => value.workspace.slug));
        return providerBitbucketWorkspacePageSchema.parse({
          workspaces: result.values.map(({ workspace }) => ({
            id: workspace.uuid,
            slug: workspace.slug,
          })),
          ...bitbucketPagination(result, page, 'user/workspaces'),
        });
      },
    );
  }
  async repositories(
    origin: string,
    token: string,
    input: ProviderBitbucketRepositoriesOptions,
    signal?: AbortSignal,
  ) {
    const { workspace, page } = providerBitbucketRepositoriesOptionsSchema.parse(input);
    const endpoint = `repositories/${workspace.slug}`;
    return this.request(
      origin,
      token,
      `${endpoint}?page=${page}&pagelen=100&sort=name`,
      signal,
      (data) => {
        const result = bitbucketPageSchema(repositorySchema).parse(data);
        bitbucketUnique(result.values.map((repo) => repo.uuid));
        bitbucketUnique(result.values.map((repo) => repo.full_name));
        return providerRepositoryPageSchema.parse({
          repositories: result.values.map((repo) => {
            const [owner, name, ...extra] = repo.full_name.split('/');
            if (
              owner !== workspace.slug ||
              repo.workspace.uuid !== workspace.id ||
              repo.workspace.slug !== workspace.slug ||
              extra.length ||
              (repo.slug !== undefined && repo.slug !== name)
            )
              throw new ProviderError(
                'PROVIDER_RESPONSE',
                'Bitbucket returned a repository outside the selected workspace.',
              );
            providerRepositoryPathComponentSchema.parse(name);
            return {
              id: repo.uuid,
              owner,
              name,
              description: repo.description ?? '',
              private: repo.is_private,
              visibility: repo.is_private ? 'private' : 'public',
              archived: false,
              cloneUrl: `https://bitbucket.org/${owner}/${name}.git`,
            };
          }),
          ...bitbucketPagination(result, page, endpoint),
        });
      },
    );
  }
  pullRequests(
    origin: string,
    token: string,
    input: ProviderPullListOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketPulls(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  pullRequest(origin: string, token: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return loadBitbucketPull(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  pullMergeability(
    origin: string,
    token: string,
    input: ProviderBitbucketMergeabilityOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketMergeability(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  pullStatuses(
    origin: string,
    token: string,
    input: ProviderBitbucketStatusesOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketStatuses(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  pullComments(
    origin: string,
    token: string,
    input: ProviderBitbucketCommentsOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketComments(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  pullFiles(
    origin: string,
    token: string,
    input: ProviderBitbucketFilesOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketFiles(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint) =>
        this.request(
          origin,
          token,
          endpoint,
          signal,
          (value) => z.string().min(1).max(4096).parse(value),
          'redirect',
        ),
      input,
    );
  }
  pullDiff(
    origin: string,
    token: string,
    input: ProviderBitbucketDiffOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketDiff(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint) =>
        this.request(
          origin,
          token,
          endpoint,
          signal,
          (value) => z.string().min(1).max(4096).parse(value),
          'redirect',
        ),
      (endpoint) =>
        this.request(origin, token, endpoint, signal, (value) => z.string().parse(value), 'text'),
      input,
    );
  }
  previewCommentAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketCommentIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewBitbucketCommentAction(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint) =>
        this.request(
          origin,
          token,
          endpoint,
          signal,
          (value) => z.string().min(1).max(4096).parse(value),
          'redirect',
        ),
      (endpoint) =>
        this.request(origin, token, endpoint, signal, (value) => z.string().parse(value), 'text'),
      userId,
      input,
    );
  }
  writeCommentAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteBitbucketComment,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeBitbucketCommentAction(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint) =>
        this.request(
          origin,
          token,
          endpoint,
          signal,
          (value) => z.string().min(1).max(4096).parse(value),
          'redirect',
        ),
      (endpoint) =>
        this.request(origin, token, endpoint, signal, (value) => z.string().parse(value), 'text'),
      (endpoint, method, body, parse, expected) =>
        this.write(origin, token, endpoint, method, body, signal, parse, expected),
      userId,
      input,
    );
  }
  previewReview(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketReviewIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewBitbucketReview(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      userId,
      input,
    );
  }
  writeReview(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteBitbucketReview,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeBitbucketReview(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint, method, body, parse, expected) =>
        this.write(origin, token, endpoint, method, body, signal, parse, expected),
      userId,
      input,
    );
  }
  previewCreatePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketCreatePullIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewBitbucketCreatePull(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      userId,
      input,
    );
  }
  createPull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketCreatePull,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return createBitbucketPull(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint, method, body, parse, expected) =>
        this.write(origin, token, endpoint, method, body, signal, parse, expected),
      userId,
      input,
    );
  }
  previewMerge(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketMergeIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewBitbucketMerge(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      userId,
      input,
    );
  }
  mergePull(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketMergePull,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return mergeBitbucketPull(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint, method, body, parse, expected) =>
        this.write(origin, token, endpoint, method, body, signal, parse, expected),
      userId,
      input,
    );
  }
  issues(origin: string, token: string, input: ProviderIssueListOptions, signal?: AbortSignal) {
    return loadBitbucketIssues(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  issue(origin: string, token: string, input: ProviderIssueOptions, signal?: AbortSignal) {
    return loadBitbucketIssue(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  issueComments(
    origin: string,
    token: string,
    input: ProviderIssueCommentsOptions,
    signal?: AbortSignal,
  ) {
    return loadBitbucketIssueComments(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      input,
    );
  }
  previewIssueAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderBitbucketIssueIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewBitbucketIssueAction(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      userId,
      input,
    );
  }
  writeIssue(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteBitbucketIssue,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeBitbucketIssue(
      (endpoint, parse) => this.request(origin, token, endpoint, signal, parse),
      (endpoint, method, body, parse, expected) =>
        this.write(origin, token, endpoint, method, body, signal, parse, expected),
      userId,
      input,
    );
  }
  async uploadSshKey(
    origin: string,
    token: string,
    userId: string,
    title: string,
    publicKey: string,
    signal?: AbortSignal,
  ) {
    if (providerOriginSchema.parse(origin) !== 'https://bitbucket.org')
      throw new ProviderError('PROVIDER_ORIGIN', 'Bitbucket Cloud uses https://bitbucket.org.');
    const selectedUser = providerBitbucketIdSchema.parse(userId);
    this.policy.assertAllowed(origin, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const expectedParts = publicKey.trim().split(/\s+/).slice(0, 2).join(' ');
    let dispatched = false;
    try {
      combined.throwIfAborted();
      this.cache.clear();
      const url = `https://api.bitbucket.org/2.0/users/${encodeURIComponent(selectedUser)}/ssh-keys`;
      dispatched = true;
      const response = await this.fetcher(url, {
        method: 'POST',
        headers: new Headers({
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'OpenKraken/0.1.0',
        }),
        body: JSON.stringify({ label: title, key: publicKey }),
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(origin, token, url, response.status, response.headers);
      if ([400, 401, 403, 404, 409, 422, 429].includes(response.status)) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError(
          'PROVIDER_SSH_KEY_REJECTED',
          'Bitbucket rejected uploading this SSH key. Check that the key is not already added and that your API token has account write access.',
        );
      }
      if (response.status !== 201 && response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'Bitbucket may have uploaded this SSH key. Check your Bitbucket SSH key settings before retrying.',
        );
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        if (reader)
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            length += chunk.value.length;
            if (length > 65536) throw new Error('size');
            chunks.push(chunk.value);
          }
      } finally {
        await reader?.cancel().catch(() => {});
      }
      const parsed = z
        .object({
          uuid: z.string().min(1).max(256),
          label: z.string().min(1).max(255),
          key: z.string().min(1).max(16384),
        })
        .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const returnedParts = parsed.key.trim().split(/\s+/).slice(0, 2).join(' ');
      if (parsed.label !== title || returnedParts !== expectedParts)
        throw new Error('Unexpected SSH key acknowledgment');
      return { id: parsed.uuid, title: parsed.label };
    } catch (error) {
      if (dispatched) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_SSH_KEY_REJECTED')
          throw error;
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'Bitbucket may have uploaded this SSH key. Check your Bitbucket SSH key settings before retrying.',
        );
      }
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Bitbucket request cancelled.');
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Bitbucket request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
  private async write<T>(
    origin: string,
    token: string,
    endpoint: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body: unknown,
    signal: AbortSignal | undefined,
    parse: (data: unknown) => T,
    expectedStatuses?: number[],
  ) {
    if (providerOriginSchema.parse(origin) !== 'https://bitbucket.org')
      throw new ProviderError('PROVIDER_ORIGIN', 'Bitbucket Cloud uses https://bitbucket.org.');
    this.policy.assertAllowed(origin, token);
    this.cache.clear();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let dispatched = false;
    try {
      combined.throwIfAborted();
      const url = `https://api.bitbucket.org/2.0/${endpoint}`;
      const headers = new Headers({
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'OpenKraken/0.1.0',
      });
      let encoded: string | undefined;
      if (body !== undefined) {
        headers.set('Content-Type', 'application/json');
        encoded = JSON.stringify(body);
      }
      // Strictly one transport dispatch; never retry mutations after sending.
      dispatched = true;
      const response = await this.fetcher(url, {
        method,
        ...(encoded !== undefined ? { body: encoded } : {}),
        headers,
        signal: combined,
        credentials: 'omit',
        redirect: 'error',
      });
      this.policy.observe(origin, token, url, response.status, response.headers);
      const reader = response.body?.getReader();
      let payload: Buffer<ArrayBuffer>;
      try {
        if (!response.ok) {
          throw new ProviderError(
            [400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)
              ? 'PROVIDER_WRITE_REJECTED'
              : 'PROVIDER_WRITE_UNCERTAIN',
            [400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)
              ? 'Bitbucket rejected this action. Check permissions and current state before trying again.'
              : 'This Bitbucket action may have completed. Check existing results before trying again.',
            undefined,
            response.status,
          );
        }
        if (expectedStatuses && !expectedStatuses.includes(response.status))
          throw new ProviderError(
            'PROVIDER_WRITE_UNCERTAIN',
            'Bitbucket did not acknowledge completion of this action. Check existing results before trying again.',
            undefined,
            response.status,
          );
        if (response.status === 204) {
          await reader?.cancel().catch(() => {});
          return parse(null);
        }
        const chunks: Uint8Array[] = [];
        let length = 0;
        if (reader)
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            length += chunk.value.length;
            if (length > 4 * 1024 * 1024) throw new Error('size');
            chunks.push(chunk.value);
          }
        payload = Buffer.concat(chunks);
      } finally {
        await reader?.cancel().catch(() => {});
      }
      combined.throwIfAborted();
      return parse(payload.length ? JSON.parse(payload.toString('utf8')) : null);
    } catch (error) {
      if (dispatched) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED') throw error;
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'This Bitbucket action may have completed. Check existing results before trying again.',
        );
      }
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Bitbucket request cancelled.');
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Bitbucket request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
  private async request<T>(
    origin: string,
    token: string,
    endpoint: string,
    signal: AbortSignal | undefined,
    parse: (data: unknown) => T,
    mode: 'json' | 'redirect' | 'text' = 'json',
  ) {
    if (providerOriginSchema.parse(origin) !== 'https://bitbucket.org')
      throw new ProviderError('PROVIDER_ORIGIN', 'Bitbucket Cloud uses https://bitbucket.org.');
    this.policy.assertAllowed(origin, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
      combined.throwIfAborted();
      const url = `https://api.bitbucket.org/2.0/${endpoint}`;
      const headers = new Headers({
        Authorization: `Bearer ${token}`,
        Accept: mode === 'text' ? 'text/plain' : 'application/json',
        'User-Agent': 'OpenKraken/0.1.0',
      });
      const key = this.cache.key(origin, token, url, headers);
      const cached = mode !== 'redirect' ? this.cache.get(key) : undefined;
      if (cached) headers.set('If-None-Match', cached.etag);
      const response = await this.fetcher(url, {
        method: 'GET',
        headers,
        signal: combined,
        credentials: 'omit',
        redirect: mode === 'redirect' ? 'manual' : 'error',
      });
      this.policy.observe(origin, token, url, response.status, response.headers);
      if ([401, 403, 404].includes(response.status)) this.cache.clear();
      if (mode === 'redirect') {
        await response.body?.cancel().catch(() => {});
        combined.throwIfAborted();
        if (response.status !== 302) {
          this.policy.assertAllowed(origin, token);
          throw new ProviderError(
            [401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_RESPONSE',
            'Bitbucket did not return a pull-request comparison redirect.',
          );
        }
        return parse(response.headers.get('location'));
      }
      const reader = response.body?.getReader();
      let body: Buffer<ArrayBuffer>;
      try {
        if (response.status === 304 && cached) {
          body = cached.body;
          if (!this.cache.storageAllowed(response.headers)) this.cache.discard(key);
        } else {
          if (response.status !== 200) {
            this.policy.assertAllowed(origin, token);
            throw new ProviderError(
              [401, 403].includes(response.status) ? 'PROVIDER_AUTH' : 'PROVIDER_REQUEST',
              'Bitbucket rejected this request. Check your connection and API token permissions.',
              undefined,
              response.status,
            );
          }
          const chunks: Uint8Array[] = [];
          let length = 0;
          if (reader)
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              length += chunk.value.length;
              if (length > (endpoint === 'user' ? 32768 : 4 * 1024 * 1024)) throw new Error('size');
              chunks.push(chunk.value);
            }
          body = Buffer.concat(chunks);
        }
      } finally {
        await reader?.cancel().catch(() => {});
      }
      combined.throwIfAborted();
      if (
        mode === 'text' &&
        response.status === 200 &&
        response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/plain'
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned a non-text diff response.',
        );
      const result = parse(
        mode === 'text'
          ? new TextDecoder('utf-8', { fatal: true }).decode(body)
          : JSON.parse(body.toString('utf8')),
      );
      if (response.status === 200) this.cache.set(key, response.headers, body);
      return result;
    } catch (error) {
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Bitbucket request cancelled.');
      if (error instanceof ProviderError) throw error;
      if (error instanceof z.ZodError)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned invalid response metadata.',
        );
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The Bitbucket request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
