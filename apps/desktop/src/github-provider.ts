import { Octokit } from '@octokit/rest';
import {
  providerMergePreviewSchema,
  type ProviderPollingPolicy as PollingPolicy,
  providerPullChecksOptionsSchema,
  type ProviderPullChecksOptions,
  type ProviderPullChecksPage,
  providerIssueOptionsSchema,
  providerIssueCommentsOptionsSchema,
  type ProviderIssueOptions,
  type ProviderIssueCommentsOptions,
  type ProviderIssueDetails,
  type ProviderIssueCommentsPage,
  type ProviderIssueActionPreview,
  providerWriteIssueSchema,
  type ProviderWriteIssue,
  type ProviderIssueWriteResult,
  providerEditIssueCommentSchema,
  providerDeleteIssueCommentSchema,
  type ProviderEditIssueComment,
  type ProviderDeleteIssueComment,
  type ProviderIssueComment,
  providerEditPullCommentSchema,
  providerDeletePullCommentSchema,
  type ProviderEditPullComment,
  type ProviderDeletePullComment,
  providerPullThreadsOptionsSchema,
  providerResolvePullThreadSchema,
  type ProviderPullThreadsOptions,
  type ProviderPullThreadsPage,
  type ProviderResolvePullThread,
  type ProviderPullThread,
  providerPullMergeQueueOptionsSchema,
  providerEnqueuePullRequestSchema,
  type ProviderPullMergeQueueOptions,
  type ProviderPullMergeQueueState,
  type ProviderEnqueuePullRequest,
  type ProviderMergeQueueEntry,
  providerNamespacePageSchema,
  type ProviderNamespacePage,
  providerForkRepositorySchema,
  type ProviderForkRepository,
  providerIssueListOptionsSchema,
  type ProviderIssueListOptions,
  type ProviderIssuePage,
  providerMergePullSchema,
  providerMergeResultSchema,
  type ProviderMergePreview,
  type ProviderMergePull,
  type ProviderMergeResult,
  type ProviderMergeMethod,
  providerPullTemplatesOptionsSchema,
  providerPullTemplateOptionsSchema,
  type ProviderPullTemplatesOptions,
  type ProviderPullTemplateOptions,
  type ProviderPullTemplates,
  type ProviderPullTemplate,
  providerPullSourceSchema,
  providerCreatePullSchema,
  providerPullRevisionSchema,
  type ProviderPullSource,
  type ProviderCreatePull,
  type ProviderPullRevision,
  type ProviderPullSummary,
  providerCreateCommentSchema,
  type ProviderCreateComment,
  type ProviderPullComment,
  providerPullCommentSchema,
  providerPullCommentsPageSchema,
  type ProviderPullCommentsPage,
  providerPullReviewsOptionsSchema,
  providerPullReviewsPageSchema,
  providerPullReviewSchema,
  providerSubmitReviewSchema,
  type ProviderPullReviewsOptions,
  type ProviderPullReviewsPage,
  type ProviderPullReview,
  type ProviderSubmitReview,
  providerPullFilesOptionsSchema,
  providerPullFilesPageSchema,
  type ProviderPullFilesOptions,
  type ProviderPullFilesPage,
  providerPullListOptionsSchema,
  providerPullOptionsSchema,
  providerPullSummarySchema,
  providerPullPageSchema,
  providerPullDetailsSchema,
  type ProviderPullListOptions,
  type ProviderPullOptions,
  type ProviderPullPage,
  type ProviderPullDetails,
  providerOriginSchema,
  providerRepositoryPageSchema,
  providerRepositorySchema,
  type ProviderCreateRepository,
  type PersonalRepositoryTarget,
  type ProviderRepository,
  providerRepositoryNameSchema,
  providerRepositoryPageNumberSchema,
  type ProviderRepositoryPage,
} from '@openkraken/ipc-contract';

import {
  loadIssues,
  loadIssue,
  loadIssueComments,
  writeIssue,
  previewIssueAction,
  editIssueComment,
  deleteIssueComment,
} from './github-issues.js';
import { loadPullChecks } from './github-checks.js';
import {
  loadPullThreads,
  inspectPullThread,
  mutatePullThreadResolution,
} from './github-threads.js';
import { loadPullMergeQueue, mutateEnqueuePullRequest } from './github-merge-queue.js';
import { ProviderError } from './provider-error.js';
import { ProviderReadCache } from './provider-read-cache.js';
import { ProviderPollingPolicy } from './provider-polling-policy.js';
export { ProviderError } from './provider-error.js';
import { loadPullTemplates, loadPullTemplate } from './github-templates.js';
export interface ProviderDriver {
  namespaces(
    origin: string,
    token: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<ProviderNamespacePage>;
  forkRepository(
    origin: string,
    token: string,
    login: string,
    options: ProviderForkRepository,
    signal?: AbortSignal,
  ): Promise<ProviderRepository>;
  uploadSshKey(
    origin: string,
    token: string,
    title: string,
    publicKey: string,
    signal?: AbortSignal,
  ): Promise<{ id: string; title: string }>;
  editIssueComment(
    origin: string,
    token: string,
    options: ProviderEditIssueComment,
    signal?: AbortSignal,
  ): Promise<ProviderIssueComment>;
  deleteIssueComment(
    origin: string,
    token: string,
    options: ProviderDeleteIssueComment,
    signal?: AbortSignal,
  ): Promise<string>;
  editPullComment(
    origin: string,
    token: string,
    options: ProviderEditPullComment,
    signal?: AbortSignal,
  ): Promise<ProviderPullComment>;
  deletePullComment(
    origin: string,
    token: string,
    options: ProviderDeletePullComment,
    signal?: AbortSignal,
  ): Promise<number>;
  pullThreads(
    origin: string,
    token: string,
    options: ProviderPullThreadsOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullThreadsPage>;
  resolvePullThread(
    origin: string,
    token: string,
    options: ProviderResolvePullThread,
    signal?: AbortSignal,
  ): Promise<ProviderPullThread>;
  pullMergeQueue(
    origin: string,
    token: string,
    options: ProviderPullMergeQueueOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullMergeQueueState>;
  enqueuePullRequest(
    origin: string,
    token: string,
    options: ProviderEnqueuePullRequest,
    signal?: AbortSignal,
  ): Promise<ProviderMergeQueueEntry>;
  inspectRepository(
    origin: string,
    token: string,
    userId: string,
    target: PersonalRepositoryTarget,
    signal?: AbortSignal,
  ): Promise<ProviderRepository>;
  createRepository(
    origin: string,
    token: string,
    userId: string,
    options: ProviderCreateRepository,
    signal?: AbortSignal,
  ): Promise<ProviderRepository>;
  clearReadCache(): void;
  pollingPolicy(origin: string, token: string): PollingPolicy;
  previewIssueAction(
    origin: string,
    token: string,
    options: ProviderIssueOptions,
    signal?: AbortSignal,
  ): Promise<ProviderIssueActionPreview>;
  writeIssue(
    origin: string,
    token: string,
    options: ProviderWriteIssue,
    signal?: AbortSignal,
  ): Promise<ProviderIssueWriteResult>;
  issue(
    origin: string,
    token: string,
    options: ProviderIssueOptions,
    signal?: AbortSignal,
  ): Promise<ProviderIssueDetails>;
  issueComments(
    origin: string,
    token: string,
    options: ProviderIssueCommentsOptions,
    signal?: AbortSignal,
  ): Promise<ProviderIssueCommentsPage>;
  issues(
    origin: string,
    token: string,
    options: ProviderIssueListOptions,
    signal?: AbortSignal,
  ): Promise<ProviderIssuePage>;
  pullChecks(
    origin: string,
    token: string,
    options: ProviderPullChecksOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullChecksPage>;
  previewMerge(
    origin: string,
    token: string,
    options: ProviderPullOptions,
    signal?: AbortSignal,
  ): Promise<ProviderMergePreview>;
  mergePull(
    origin: string,
    token: string,
    options: ProviderMergePull,
    signal?: AbortSignal,
  ): Promise<ProviderMergeResult>;
  pullTemplates(
    origin: string,
    token: string,
    options: ProviderPullTemplatesOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullTemplates>;
  pullTemplate(
    origin: string,
    token: string,
    options: ProviderPullTemplateOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullTemplate>;
  previewPull(
    origin: string,
    token: string,
    options: ProviderPullSource,
    signal?: AbortSignal,
  ): Promise<ProviderPullRevision>;
  createPull(
    origin: string,
    token: string,
    options: ProviderCreatePull,
    signal?: AbortSignal,
  ): Promise<ProviderPullSummary>;
  createComment(
    origin: string,
    token: string,
    options: ProviderCreateComment,
    signal?: AbortSignal,
  ): Promise<ProviderPullComment>;
  pullComments(
    origin: string,
    token: string,
    options: ProviderPullReviewsOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullCommentsPage>;
  pullReviews(
    origin: string,
    token: string,
    options: ProviderPullReviewsOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullReviewsPage>;
  submitReview(
    origin: string,
    token: string,
    options: ProviderSubmitReview,
    signal?: AbortSignal,
  ): Promise<ProviderPullReview>;
  pullFiles(
    origin: string,
    token: string,
    options: ProviderPullFilesOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullFilesPage>;
  pullRequests(
    origin: string,
    token: string,
    options: ProviderPullListOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullPage>;
  pullRequest(
    origin: string,
    token: string,
    options: ProviderPullOptions,
    signal?: AbortSignal,
  ): Promise<ProviderPullDetails>;
  repositories(
    origin: string,
    token: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<ProviderRepositoryPage>;
  identity(
    origin: string,
    token: string,
    signal?: AbortSignal,
  ): Promise<{ id: string; login: string }>;
}
export class GitHubProvider implements ProviderDriver {
  private readCache = new ProviderReadCache();
  private polling = new ProviderPollingPolicy();
  pollingPolicy(origin: string, token: string) {
    return this.polling.get(origin, token);
  }
  clearReadCache() {
    this.readCache.clear();
  }
  constructor(private fetcher: typeof fetch = (...args) => fetch(...args)) {}
  async pullChecks(
    origin: string,
    token: string,
    input: ProviderPullChecksOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullChecksOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(
      host,
      token,
      signal,
      (client, headers) => loadPullChecks(client, headers, host, options),
      { readOnlyGraphQL: true },
    );
  }
  async issues(
    origin: string,
    token: string,
    input: ProviderIssueListOptions,
    signal?: AbortSignal,
  ) {
    const options = providerIssueListOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, (client, headers) =>
      loadIssues(client, headers, host, options),
    );
  }
  async issue(origin: string, token: string, input: ProviderIssueOptions, signal?: AbortSignal) {
    const options = providerIssueOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, (client, headers) =>
      loadIssue(client, headers, host, options),
    );
  }
  async issueComments(
    origin: string,
    token: string,
    input: ProviderIssueCommentsOptions,
    signal?: AbortSignal,
  ) {
    const options = providerIssueCommentsOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, (client, headers) =>
      loadIssueComments(client, headers, host, options),
    );
  }
  async writeIssue(origin: string, token: string, input: ProviderWriteIssue, signal?: AbortSignal) {
    const options = providerWriteIssueSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    signal?.throwIfAborted();
    return this.request(host, token, signal, (client, headers) =>
      writeIssue(client, headers, host, options, signal),
    );
  }
  async previewIssueAction(
    origin: string,
    token: string,
    input: ProviderIssueOptions,
    signal?: AbortSignal,
  ) {
    const options = providerIssueOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, (client, headers) =>
      previewIssueAction(client, headers, host, options),
    );
  }
  async editIssueComment(
    origin: string,
    token: string,
    input: ProviderEditIssueComment,
    signal?: AbortSignal,
  ) {
    const options = providerEditIssueCommentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    signal?.throwIfAborted();
    return this.request(host, token, signal, (client, headers) =>
      editIssueComment(client, headers, host, options, signal),
    );
  }
  async deleteIssueComment(
    origin: string,
    token: string,
    input: ProviderDeleteIssueComment,
    signal?: AbortSignal,
  ) {
    const options = providerDeleteIssueCommentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    signal?.throwIfAborted();
    return this.request(host, token, signal, (client, headers) =>
      deleteIssueComment(client, headers, host, options, signal),
    );
  }
  async pullThreads(
    origin: string,
    token: string,
    input: ProviderPullThreadsOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullThreadsOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(
      host,
      token,
      signal,
      (client, headers) => loadPullThreads(client, headers, host, options),
      { readOnlyGraphQL: true },
    );
  }
  async resolvePullThread(
    origin: string,
    token: string,
    input: ProviderResolvePullThread,
    signal?: AbortSignal,
  ) {
    const options = providerResolvePullThreadSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    await this.request(
      host,
      token,
      signal,
      (client, headers) => inspectPullThread(client, headers, host, options),
      { readOnlyGraphQL: true },
    );
    signal?.throwIfAborted();
    return this.request(host, token, signal, (client, headers) =>
      mutatePullThreadResolution(client, headers, host, options),
    );
  }
  async pullMergeQueue(
    origin: string,
    token: string,
    input: ProviderPullMergeQueueOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullMergeQueueOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(
      host,
      token,
      signal,
      (client, headers) => loadPullMergeQueue(client, headers, host, options),
      { readOnlyGraphQL: true },
    );
  }
  async enqueuePullRequest(
    origin: string,
    token: string,
    input: ProviderEnqueuePullRequest,
    signal?: AbortSignal,
  ) {
    const options = providerEnqueuePullRequestSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const current = await this.pullMergeQueue(
      host,
      token,
      {
        repository: options.repository,
        number: options.number,
        head: options.head,
        baseRef: options.baseRef,
      },
      signal,
    );
    if (!current.queueAvailable)
      throw new ProviderError(
        'PROVIDER_MERGE_QUEUE_UNAVAILABLE',
        'This target branch does not have a GitHub merge queue configured.',
      );
    if (current.state !== 'OPEN')
      throw new ProviderError(
        'PROVIDER_PULL_CLOSED',
        'This pull request is closed. Refresh details before continuing.',
      );
    if (current.draft)
      throw new ProviderError(
        'PROVIDER_PULL_DRAFT',
        'Draft pull requests cannot be added to a merge queue.',
      );
    if (current.entry !== null)
      throw new ProviderError(
        'PROVIDER_MERGE_QUEUE_ALREADY_ENQUEUED',
        'This pull request is already in the merge queue.',
      );
    if (!current.eligible)
      throw new ProviderError(
        'PROVIDER_MERGE_NOT_READY',
        'This pull request is not currently eligible for the merge queue. Resolve conflicts or refresh.',
      );
    signal?.throwIfAborted();
    return this.request(host, token, signal, (client, headers) =>
      mutateEnqueuePullRequest(client, headers, host, current.pullRequestId, options),
    );
  }
  async namespaces(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.orgs.listForAuthenticatedUser({
        headers,
        page,
        per_page: 100,
      });
      if (
        !Array.isArray(data) ||
        data.length > 100 ||
        data.some(
          (org) =>
            !Number.isSafeInteger(org?.id) ||
            org.id <= 0 ||
            !providerRepositoryNameSchema.safeParse(org.login).success,
        )
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'GitHub returned an invalid organization page.',
        );
      const parsed = providerNamespacePageSchema.safeParse({
        namespaces: data.map((org) => ({
          id: String(org.id),
          path: org.login,
          name: org.login,
          kind: 'organization' as const,
        })),
        nextPage: data.length === 100 && page < 100 ? page + 1 : null,
        limited: data.length === 100 && page === 100,
      });
      if (!parsed.success)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'GitHub returned an invalid organization page.',
        );
      return parsed.data;
    });
  }
  async forkRepository(
    origin: string,
    token: string,
    login: string,
    input: ProviderForkRepository,
    signal?: AbortSignal,
  ) {
    const options = providerForkRepositorySchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    if (options.targetNamespaceId !== undefined)
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'GitHub forks use an organization login rather than a numeric namespace ID.',
      );
    if (
      options.targetNamespace !== undefined &&
      !providerRepositoryNameSchema.safeParse(options.targetNamespace).success
    )
      throw new ProviderError(
        'PROVIDER_FORK_REJECTED',
        'Choose a valid GitHub organization login for the fork target.',
      );
    await this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.repos.get({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
      });
      if (
        !Number.isSafeInteger(data?.id) ||
        data.owner?.login?.toLowerCase() !== options.repository.owner.toLowerCase() ||
        data.name?.toLowerCase() !== options.repository.name.toLowerCase()
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'GitHub returned an unexpected source repository.',
        );
    });
    signal?.throwIfAborted();
    return this.request(host, token, signal, async (client, headers) => {
      try {
        const { data, status } = await client.repos.createFork({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          ...(options.targetNamespace ? { organization: options.targetNamespace } : {}),
          ...(options.name ? { name: options.name } : {}),
        });
        const expectedOwner = options.targetNamespace ?? login;
        if (
          (status !== 202 && status !== 201) ||
          !Number.isSafeInteger(data?.id) ||
          data.owner?.login?.toLowerCase() !== expectedOwner.toLowerCase() ||
          (options.name && data.name?.toLowerCase() !== options.name.toLowerCase())
        )
          throw new Error('Unexpected fork acknowledgment');
        const parsed = providerRepositorySchema.safeParse({
          id: String(data.id),
          owner: data.owner.login,
          name: data.name,
          description: data.description ?? '',
          private: data.private,
          visibility: data.visibility,
          archived: data.archived,
          cloneUrl: `${host}/${data.owner.login}/${data.name}.git`,
        });
        if (!parsed.success) throw new Error('Invalid fork metadata');
        return parsed.data;
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
        if ([400, 401, 403, 404, 409, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_FORK_REJECTED',
            'GitHub rejected forking this repository. Check permissions and target organization settings.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'GitHub may have started creating the fork. Check your repositories before trying again.',
        );
      }
    });
  }
  async uploadSshKey(
    origin: string,
    token: string,
    title: string,
    publicKey: string,
    signal?: AbortSignal,
  ) {
    const host = providerOriginSchema.parse(origin);
    const expectedParts = publicKey.trim().split(/\s+/).slice(0, 2).join(' ');
    return this.request(host, token, signal, async (client, headers) => {
      try {
        const { data, status } = await client.users.createPublicSshKeyForAuthenticatedUser({
          headers,
          title,
          key: publicKey,
        });
        const returnedParts =
          typeof data?.key === 'string' ? data.key.trim().split(/\s+/).slice(0, 2).join(' ') : '';
        if (
          status !== 201 ||
          !Number.isSafeInteger(data?.id) ||
          data.id <= 0 ||
          data.title !== title ||
          returnedParts !== expectedParts
        )
          throw new Error('Unexpected SSH key acknowledgment');
        return { id: String(data.id), title: data.title };
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0;
        if ([400, 401, 403, 404, 409, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_SSH_KEY_REJECTED',
            'GitHub rejected uploading this SSH key. Check that the key is not already added and that your token has write:public_key access.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'GitHub may have uploaded this SSH key. Check your GitHub SSH key settings before retrying.',
        );
      }
    });
  }
  async identity(origin: string, token: string, signal?: AbortSignal) {
    return this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.users.getAuthenticated({ headers });
      if (!Number.isSafeInteger(data.id) || data.id <= 0 || typeof data.login !== 'string')
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid account identity.',
        );
      return { id: String(data.id), login: data.login };
    });
  }
  inspectRepository(
    origin: string,
    token: string,
    userId: string,
    target: PersonalRepositoryTarget,
    signal?: AbortSignal,
  ) {
    return this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.repos.get({ headers, owner: target.owner, repo: target.name });
      return createdRepository(origin, userId, target, data);
    });
  }
  async createRepository(
    origin: string,
    token: string,
    userId: string,
    options: ProviderCreateRepository,
    signal?: AbortSignal,
  ) {
    return this.request(origin, token, signal, async (client, headers) => {
      try {
        const isOrg = options.namespaceKind === 'organization';
        const { data, status } = isOrg
          ? await client.repos.createInOrg({
              headers,
              org: options.owner,
              name: options.name,
              description: options.description,
              private: options.visibility === 'private',
              auto_init: options.readme,
            })
          : await client.repos.createForAuthenticatedUser({
              headers,
              name: options.name,
              description: options.description,
              private: options.visibility === 'private',
              auto_init: options.readme,
            });
        const repo = createdRepository(origin, userId, options, data);
        if (
          status !== 201 ||
          repo.private !== (options.visibility === 'private') ||
          (repo.visibility && repo.visibility !== options.visibility)
        )
          throw new Error('Unexpected repository acknowledgment');
        return repo;
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error ? error.status : undefined;
        if ([400, 401, 403, 404, 409, 422, 429].includes(Number(status)))
          throw new ProviderError(
            'PROVIDER_WRITE_REJECTED',
            'GitHub rejected repository creation. Check the name and your account permissions.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'GitHub may have created the repository. Check your repositories before trying again.',
        );
      }
    });
  }
  async repositories(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.repos.listForAuthenticatedUser({
        headers,
        page,
        per_page: 100,
        sort: 'full_name',
        direction: 'asc',
      });
      if (
        !Array.isArray(data) ||
        data.length > 100 ||
        data.some(
          (repo) =>
            !Number.isSafeInteger(repo?.id) ||
            repo.id <= 0 ||
            !providerRepositoryNameSchema.safeParse(repo.owner?.login).success ||
            !providerRepositoryNameSchema.safeParse(repo.name).success,
        )
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid repository page.',
        );
      const result = providerRepositoryPageSchema.safeParse({
        repositories: data.map((repo) => ({
          id: String(repo.id),
          owner: repo.owner?.login,
          name: repo.name,
          description: repo.description ?? '',
          private: repo.private,
          archived: repo.archived,
          cloneUrl: `${host}/${repo.owner?.login}/${repo.name}.git`,
        })),
        nextPage: data.length === 100 && page < 100 ? page + 1 : null,
        limited: data.length === 100 && page === 100,
      });
      if (!result.success)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid repository page.',
        );
      return result.data;
    });
  }
  async pullTemplates(
    origin: string,
    token: string,
    input: ProviderPullTemplatesOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullTemplatesOptionsSchema.parse(input);
    return this.request(origin, token, signal, (client, headers) =>
      loadPullTemplates(client, headers, options),
    );
  }
  async pullTemplate(
    origin: string,
    token: string,
    input: ProviderPullTemplateOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullTemplateOptionsSchema.parse(input);
    return this.request(origin, token, signal, (client, headers) =>
      loadPullTemplate(client, headers, options),
    );
  }
  async previewPull(
    origin: string,
    token: string,
    input: ProviderPullSource,
    signal?: AbortSignal,
  ) {
    const options = providerPullSourceSchema.parse(input);
    return this.request(origin, token, signal, async (client, headers) => {
      const branch = async (repo: ProviderPullSource['repository'], name: string) => {
        const { data } = await client.repos.getBranch({
          headers,
          owner: repo.owner,
          repo: repo.name,
          branch: name,
        });
        if (data?.name !== name)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'The provider returned an unexpected branch.',
          );
        return data.commit?.sha;
      };
      const parsed = providerPullRevisionSchema.safeParse({
        head: await branch(options.source, options.head),
        base: await branch(options.repository, options.base),
      });
      if (!parsed.success)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned invalid branch commits.',
        );
      if (parsed.data.head === parsed.data.base)
        throw new ProviderError(
          'PROVIDER_PULL_EMPTY',
          'The selected branches point to the same commit. Push your changes or choose different branches.',
        );
      return parsed.data;
    });
  }
  async createPull(origin: string, token: string, input: ProviderCreatePull, signal?: AbortSignal) {
    const options = providerCreatePullSchema.parse(input);
    const current = await this.previewPull(
      origin,
      token,
      {
        repository: options.repository,
        source: options.source,
        head: options.head,
        base: options.base,
      },
      signal,
    );
    if (current.head !== options.revision.head || current.base !== options.revision.base)
      throw new ProviderError(
        'STALE_PROVIDER_PULL',
        'The branch commits changed. Preview the pull request again before creating it.',
      );
    signal?.throwIfAborted();
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, async (client, headers) => {
      try {
        const sameRepository =
          options.repository.owner.toLowerCase() === options.source.owner.toLowerCase() &&
          options.repository.name.toLowerCase() === options.source.name.toLowerCase();
        const { data } = await client.pulls.create({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          head: sameRepository ? options.head : `${options.source.owner}:${options.head}`,
          ...(sameRepository ? {} : { head_repo: options.source.name }),
          base: options.base,
          title: options.title,
          body: options.body,
          draft: options.draft,
          maintainer_can_modify: options.maintainerCanModify,
        });
        const summary = pullSummary(host, options.repository, data);
        const matchesRepository = (
          actual: typeof data.head.repo,
          expected: ProviderPullSource['repository'],
        ) =>
          actual?.owner?.login?.toLowerCase() === expected.owner.toLowerCase() &&
          actual?.name?.toLowerCase() === expected.name.toLowerCase();
        if (
          data.head?.sha !== options.revision.head ||
          data.base?.sha !== options.revision.base ||
          data.head.ref !== options.head ||
          data.base.ref !== options.base ||
          !matchesRepository(data.head.repo, options.source) ||
          !matchesRepository(data.base.repo, options.repository) ||
          summary.state !== 'open' ||
          summary.draft !== options.draft
        )
          throw new Error('Unexpected PR acknowledgment');
        return summary;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_PULL_REJECTED',
            'The provider rejected the pull request. Check permissions, branches and whether a matching pull request already exists.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'The provider may have created the pull request. Check existing pull requests before trying again.',
        );
      }
    });
  }
  async pullRequests(
    origin: string,
    token: string,
    input: ProviderPullListOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullListOptionsSchema.parse(input);
    const state = options.state;
    if (state !== 'open' && state !== 'closed' && state !== 'all')
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'Choose an open, closed or all pull-request filter for GitHub.',
      );
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.pulls.list({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        state,
        page: options.page,
        per_page: 100,
        sort: 'created',
        direction: 'desc',
      });
      if (!Array.isArray(data) || data.length > 100)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid pull-request page.',
        );
      const result = providerPullPageSchema.safeParse({
        pullRequests: data.map((pr) => pullSummary(host, options.repository, pr)),
        nextPage: data.length === 100 && options.page < 100 ? options.page + 1 : null,
        limited: data.length === 100 && options.page === 100,
      });
      if (!result.success)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid pull-request page.',
        );
      return result.data;
    });
  }
  async pullRequest(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullOptionsSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    return this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.pulls.get({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        pull_number: options.number,
      });
      const branch = (value: typeof data.head) => ({
        label: value?.label,
        ref: value?.ref,
        sha: value?.sha,
      });
      const result = providerPullDetailsSchema.safeParse({
        ...pullSummary(host, options.repository, data),
        body: data.body ?? '',
        head: branch(data.head),
        base: branch(data.base),
        merged: data.merged,
        mergeable: data.mergeable,
        mergeableState: data.mergeable_state,
        comments: data.comments,
        reviewComments: data.review_comments,
        commits: data.commits,
        changedFiles: data.changed_files,
        additions: data.additions,
        deletions: data.deletions,
      });
      if (!result.success || result.data.number !== options.number)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned invalid pull-request details.',
        );
      return result.data;
    });
  }
  async pullFiles(
    origin: string,
    token: string,
    input: ProviderPullFilesOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullFilesOptionsSchema.parse(input);
    await this.checkPullRevision(origin, token, options, signal);
    const result = await this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.pulls.listFiles({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        pull_number: options.number,
        page: options.page,
        per_page: 100,
      });
      if (
        !Array.isArray(data) ||
        data.length > 100 ||
        data.some(
          (file) =>
            file?.patch !== null && file?.patch !== undefined && typeof file.patch !== 'string',
        )
      )
        throw new ProviderError('PROVIDER_RESPONSE', 'The provider returned an invalid file page.');
      const parsed = providerPullFilesPageSchema.safeParse({
        files: data.map((file) => ({
          path: file?.filename,
          previousPath: file?.previous_filename ?? null,
          status: file?.status,
          additions: file?.additions,
          deletions: file?.deletions,
          changes: file?.changes,
          sha: file?.sha,
          patch: file?.patch?.slice(0, 262144) ?? null,
          patchTruncated: (file?.patch?.length ?? 0) > 262144,
        })),
        nextPage: data.length === 100 && options.page < 30 ? options.page + 1 : null,
        limited: data.length === 100 && options.page === 30,
      });
      if (!parsed.success)
        throw new ProviderError('PROVIDER_RESPONSE', 'The provider returned an invalid file page.');
      return parsed.data;
    });
    await this.checkPullRevision(origin, token, options, signal);
    return result;
  }
  async pullComments(
    origin: string,
    token: string,
    input: ProviderPullReviewsOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullReviewsOptionsSchema.parse(input);
    return this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.pulls.listReviewComments({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        pull_number: options.number,
        page: options.page,
        per_page: 100,
        sort: 'created',
        direction: 'asc',
      });
      if (!Array.isArray(data) || data.length > 100)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid comment page.',
        );
      return providerPullCommentsPageSchema.parse({
        comments: data.map(pullComment),
        nextPage: data.length === 100 && options.page < 100 ? options.page + 1 : null,
        limited: data.length === 100 && options.page === 100,
      });
    });
  }
  async pullReviews(
    origin: string,
    token: string,
    input: ProviderPullReviewsOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullReviewsOptionsSchema.parse(input);
    return this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.pulls.listReviews({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        pull_number: options.number,
        page: options.page,
        per_page: 100,
      });
      if (!Array.isArray(data) || data.length > 100)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned an invalid review page.',
        );
      return providerPullReviewsPageSchema.parse({
        reviews: data.map(pullReview),
        nextPage: data.length === 100 && options.page < 100 ? options.page + 1 : null,
        limited: data.length === 100 && options.page === 100,
      });
    });
  }
  async submitReview(
    origin: string,
    token: string,
    input: ProviderSubmitReview,
    signal?: AbortSignal,
  ) {
    const options = providerSubmitReviewSchema.parse(input);
    const current = await this.checkPullRevision(origin, token, options, signal);
    if (current.state !== 'open' || current.merged)
      throw new ProviderError(
        'PROVIDER_PULL_CLOSED',
        'This pull request is closed. Refresh details before continuing.',
      );
    if (current.draft && options.event !== 'COMMENT')
      throw new ProviderError(
        'PROVIDER_PULL_DRAFT',
        'Draft pull requests accept comments but cannot be approved or receive requests for changes.',
      );
    signal?.throwIfAborted();
    return this.request(origin, token, signal, async (client, headers) => {
      try {
        const { data } = await client.pulls.createReview({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          pull_number: options.number,
          commit_id: options.revision.head,
          event: options.event,
          body: options.body,
        });
        const review = pullReview(data);
        const expected =
          options.event === 'APPROVE'
            ? 'APPROVED'
            : options.event === 'COMMENT'
              ? 'COMMENTED'
              : 'CHANGES_REQUESTED';
        if (
          review.commitId !== options.revision.head ||
          review.state !== expected ||
          !review.submittedAt
        )
          throw new Error('Unexpected review acknowledgment');
        return review;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_REVIEW_REJECTED',
            'The provider rejected the review. Check access, review permissions and account limits before retrying.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'The provider may have received this review. Refresh the reviews and check before submitting again.',
        );
      }
    });
  }
  async createComment(
    origin: string,
    token: string,
    input: ProviderCreateComment,
    signal?: AbortSignal,
  ) {
    const options = providerCreateCommentSchema.parse(input);
    const current = await this.checkPullRevision(origin, token, options, signal);
    if (current.state !== 'open' || current.merged)
      throw new ProviderError(
        'PROVIDER_PULL_CLOSED',
        'This pull request is closed. Refresh details before continuing.',
      );
    const host = providerOriginSchema.parse(origin);
    const api = host === 'https://github.com' ? 'https://api.github.com' : `${host}/api/v3`;
    const expectedUrl =
      `${api}/repos/${options.repository.owner}/${options.repository.name}/pulls/${options.number}`.toLowerCase();
    const belongs = (url: unknown) => typeof url === 'string' && url.toLowerCase() === expectedUrl;
    const target = options.target;
    if (target.kind === 'reply') {
      await this.request(origin, token, signal, async (client, headers) => {
        const { data } = await client.pulls.getReviewComment({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          comment_id: target.commentId,
        });
        const parent = pullComment(data);
        if (
          parent.id !== target.commentId ||
          parent.replyTo !== null ||
          !belongs(data.pull_request_url)
        )
          throw new ProviderError(
            'PROVIDER_COMMENT_TARGET',
            'The original comment is no longer available in this pull request. Refresh comments before replying.',
          );
      });
    }
    signal?.throwIfAborted();
    return this.request(origin, token, signal, async (client, headers) => {
      try {
        const common = {
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          pull_number: options.number,
          body: options.body,
        };
        const { data } =
          target.kind === 'reply'
            ? await client.pulls.createReplyForReviewComment({
                ...common,
                comment_id: target.commentId,
              })
            : target.kind === 'file'
              ? await client.pulls.createReviewComment({
                  ...common,
                  commit_id: options.revision.head,
                  path: target.path,
                  subject_type: 'file',
                })
              : await client.pulls.createReviewComment({
                  ...common,
                  commit_id: options.revision.head,
                  path: target.path,
                  line: target.line,
                  side: target.side,
                  ...(target.startLine !== undefined && target.startSide !== undefined
                    ? { start_line: target.startLine, start_side: target.startSide }
                    : {}),
                });
        const comment = pullComment(data);
        const matches =
          target.kind === 'reply'
            ? comment.replyTo === target.commentId
            : target.kind === 'file'
              ? comment.replyTo === null &&
                comment.commitId === options.revision.head &&
                comment.path === target.path &&
                comment.line === null
              : comment.replyTo === null &&
                comment.commitId === options.revision.head &&
                comment.path === target.path &&
                comment.line === target.line &&
                comment.side === target.side &&
                (target.startLine === undefined ||
                  (comment.startLine === target.startLine &&
                    comment.startSide === target.startSide));
        if (!belongs(data.pull_request_url) || !matches)
          throw new Error('Unexpected comment acknowledgment');
        return comment;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_COMMENT_REJECTED',
            'The provider rejected the comment. Check access and the selected location or thread before retrying.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'The provider may have received this comment. Refresh comments and check before submitting again.',
        );
      }
    });
  }
  async editPullComment(
    origin: string,
    token: string,
    input: ProviderEditPullComment,
    signal?: AbortSignal,
  ) {
    const options = providerEditPullCommentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const api = host === 'https://github.com' ? 'https://api.github.com' : `${host}/api/v3`;
    const expectedUrl =
      `${api}/repos/${options.repository.owner}/${options.repository.name}/pulls/${options.number}`.toLowerCase();
    const belongs = (url: unknown) => typeof url === 'string' && url.toLowerCase() === expectedUrl;
    await this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.pulls.getReviewComment({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        comment_id: options.commentId,
      });
      const existing = pullComment(data);
      if (existing.id !== options.commentId || !belongs(data.pull_request_url))
        throw new ProviderError(
          'PROVIDER_COMMENT_TARGET',
          'This review comment does not belong to the selected pull request. Refresh comments before retrying.',
        );
      if (existing.updatedAt !== options.expectedUpdatedAt)
        throw new ProviderError(
          'STALE_PROVIDER_COMMENT',
          'This review comment was edited elsewhere. Refresh comments and review it again before saving.',
        );
    });
    signal?.throwIfAborted();
    return this.request(host, token, signal, async (client, headers) => {
      try {
        const { data } = await client.pulls.updateReviewComment({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          comment_id: options.commentId,
          body: options.body,
        });
        const updated = pullComment(data);
        if (
          updated.id !== options.commentId ||
          updated.body !== options.body ||
          !belongs(data.pull_request_url)
        )
          throw new Error('Unexpected comment edit acknowledgment');
        return updated;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 405, 409, 410, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_COMMENT_REJECTED',
            'GitHub rejected editing this review comment. Check your permissions and refresh comments before retrying.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'GitHub may have saved this comment edit. Refresh comments before trying again.',
        );
      }
    });
  }
  async deletePullComment(
    origin: string,
    token: string,
    input: ProviderDeletePullComment,
    signal?: AbortSignal,
  ) {
    const options = providerDeletePullCommentSchema.parse(input);
    const host = providerOriginSchema.parse(origin);
    const api = host === 'https://github.com' ? 'https://api.github.com' : `${host}/api/v3`;
    const expectedUrl =
      `${api}/repos/${options.repository.owner}/${options.repository.name}/pulls/${options.number}`.toLowerCase();
    const belongs = (url: unknown) => typeof url === 'string' && url.toLowerCase() === expectedUrl;
    await this.request(host, token, signal, async (client, headers) => {
      const { data } = await client.pulls.getReviewComment({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
        comment_id: options.commentId,
      });
      const existing = pullComment(data);
      if (existing.id !== options.commentId || !belongs(data.pull_request_url))
        throw new ProviderError(
          'PROVIDER_COMMENT_TARGET',
          'This review comment does not belong to the selected pull request. Refresh comments before retrying.',
        );
      if (existing.updatedAt !== options.expectedUpdatedAt)
        throw new ProviderError(
          'STALE_PROVIDER_COMMENT',
          'This review comment changed since you last viewed it. Refresh comments before deleting.',
        );
    });
    signal?.throwIfAborted();
    return this.request(host, token, signal, async (client, headers) => {
      try {
        const { status } = await client.pulls.deleteReviewComment({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          comment_id: options.commentId,
        });
        if (status !== 204 && status !== 200)
          throw new Error('Unexpected comment delete acknowledgment');
        return options.commentId;
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 405, 409, 410, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_COMMENT_REJECTED',
            'GitHub rejected deleting this review comment. Check your permissions and refresh comments before retrying.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'GitHub may have deleted this review comment. Refresh comments before trying again.',
        );
      }
    });
  }
  async previewMerge(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    const options = providerPullOptionsSchema.parse(input);
    const settings = await this.request(origin, token, signal, async (client, headers) => {
      const { data } = await client.repos.get({
        headers,
        owner: options.repository.owner,
        repo: options.repository.name,
      });
      const flags = [data.allow_merge_commit, data.allow_squash_merge, data.allow_rebase_merge];
      if (
        typeof data.archived !== 'boolean' ||
        flags.some((flag) => flag !== undefined && typeof flag !== 'boolean') ||
        (data.permissions?.push !== undefined && typeof data.permissions.push !== 'boolean')
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'The provider returned invalid repository merge settings.',
        );
      const methods: ProviderMergeMethod[] = [];
      if (data.allow_merge_commit === true) methods.push('merge');
      if (data.allow_squash_merge === true) methods.push('squash');
      if (data.allow_rebase_merge === true) methods.push('rebase');
      return { methods, archived: data.archived, canPush: data.permissions?.push ?? null };
    });
    const pullRequest = await this.pullRequest(origin, token, options, signal);
    return providerMergePreviewSchema.parse({ ...settings, pullRequest });
  }
  async mergePull(origin: string, token: string, input: ProviderMergePull, signal?: AbortSignal) {
    const options = providerMergePullSchema.parse(input);
    const preview = await this.previewMerge(
      origin,
      token,
      { repository: options.repository, number: options.number },
      signal,
    );
    const current = preview.pullRequest;
    if (
      current.head.sha !== options.revision.head ||
      current.base.sha !== options.revision.base ||
      current.head.ref !== options.revision.headRef ||
      current.base.ref !== options.revision.baseRef
    )
      throw new ProviderError(
        'STALE_PROVIDER_PULL',
        'The pull-request commits or branches changed. Refresh the merge preview before continuing.',
      );
    if (current.state !== 'open' || current.merged)
      throw new ProviderError(
        'PROVIDER_PULL_CLOSED',
        'This pull request is closed. Refresh the merge preview before continuing.',
      );
    if (current.draft)
      throw new ProviderError('PROVIDER_PULL_DRAFT', 'Draft pull requests cannot be merged.');
    if (preview.archived || preview.canPush === false)
      throw new ProviderError(
        'PROVIDER_MERGE_ACCESS',
        'The repository is archived or this account cannot push to it.',
      );
    if (!preview.methods.includes(options.method))
      throw new ProviderError(
        'PROVIDER_MERGE_METHOD',
        'The selected merge method is no longer available. Refresh the merge preview.',
      );
    if (current.mergeable !== true)
      throw new ProviderError(
        'PROVIDER_MERGE_NOT_READY',
        'The provider has not confirmed this pull request can merge. Resolve conflicts or refresh the merge preview.',
      );
    signal?.throwIfAborted();
    return this.request(origin, token, signal, async (client, headers) => {
      try {
        const { data } = await client.pulls.merge({
          headers,
          owner: options.repository.owner,
          repo: options.repository.name,
          pull_number: options.number,
          sha: options.revision.head,
          merge_method: options.method,
          ...(options.commitTitle === undefined ? {} : { commit_title: options.commitTitle }),
          ...(options.commitMessage === undefined ? {} : { commit_message: options.commitMessage }),
        });
        if (data?.merged === false)
          throw new ProviderError(
            'PROVIDER_MERGE_REJECTED',
            'The provider did not merge this pull request. Refresh its state and review the repository requirements before trying again.',
          );
        const parsed = providerMergeResultSchema.safeParse({ sha: data?.sha });
        if (data?.merged !== true || !parsed.success)
          throw new Error('Unexpected merge acknowledgment');
        return parsed.data;
      } catch (error) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_MERGE_REJECTED') throw error;
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number(error.status)
            : 0;
        if ([400, 401, 403, 404, 405, 409, 422, 429].includes(status))
          throw new ProviderError(
            'PROVIDER_MERGE_REJECTED',
            'The provider rejected the merge. Refresh the preview and check permissions, branch protection, required reviews and checks, or whether a merge queue is required.',
          );
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'The provider may have merged this pull request. Check its current merge status before trying again.',
        );
      }
    });
  }
  private async checkPullRevision(
    origin: string,
    token: string,
    options: ProviderPullOptions & { revision: { head: string; base: string } },
    signal?: AbortSignal,
  ) {
    const current = await this.pullRequest(
      origin,
      token,
      { repository: options.repository, number: options.number },
      signal,
    );
    if (current.head.sha !== options.revision.head || current.base.sha !== options.revision.base)
      throw new ProviderError(
        'STALE_PROVIDER_PULL',
        'The pull-request commits changed. Refresh details before continuing.',
      );
    return current;
  }
  private async request<T>(
    origin: string,
    token: string,
    signal: AbortSignal | undefined,
    perform: (client: Octokit, headers: Record<string, string>) => Promise<T>,
    options: { readOnlyGraphQL?: boolean } = {},
  ): Promise<T> {
    const host = providerOriginSchema.parse(origin);
    const baseUrl = host === 'https://github.com' ? 'https://api.github.com' : `${host}/api/v3`;
    if (signal?.aborted) throw new ProviderError('CANCELLED', 'Provider request cancelled.');
    this.polling.assertAllowed(host, token);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const boundedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let blockedBeforeDispatch: ProviderError | undefined;
    let writeDispatched = false;
    const guardedFetch: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== new URL(baseUrl).origin || url.username || url.password)
        throw new ProviderError('PROVIDER_HOST', 'Provider request changed its configured host.');
      try {
        this.polling.assertAllowed(host, token);
      } catch (error) {
        if (error instanceof ProviderError) blockedBeforeDispatch = error;
        throw error;
      }
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      // Only the fixed check-rollup query opts in; future GraphQL mutations invalidate reads.
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !options.readOnlyGraphQL) {
        this.readCache.clear();
        writeDispatched = true;
      }
      const key =
        method === 'GET' && !headers.has('if-none-match') && !headers.has('if-modified-since')
          ? this.readCache.key(host, token, url.href, headers)
          : undefined;
      const cached = key === undefined ? undefined : this.readCache.get(key);
      if (cached) headers.set('if-none-match', cached.etag);
      const response = await this.fetcher(input, {
        ...init,
        headers,
        signal: boundedSignal,
        redirect: 'error',
        credentials: 'omit',
      });
      this.polling.observe(host, token, url.href, response.status, response.headers);
      boundedSignal.throwIfAborted();
      if ([401, 403, 404].includes(response.status)) this.readCache.clear();
      if (response.status === 304 && cached) {
        await response.body?.cancel();
        if (!this.readCache.storageAllowed(response.headers)) this.readCache.discard(key!);
        return new Response(cached.body, {
          status: 200,
          headers: cached.contentType ? { 'content-type': cached.contentType } : {},
        });
      }
      if (response.status >= 300 && response.status < 400)
        throw new ProviderError(
          'PROVIDER_REDIRECT',
          'The provider redirected the request. Check the configured host.',
        );
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        if (reader)
          for (;;) {
            const item = await reader.read();
            if (item.done) break;
            bytes += item.value.length;
            if (bytes > 4 * 1024 * 1024)
              throw new ProviderError(
                'PROVIDER_LIMIT',
                'The provider response exceeded the display limit.',
              );
            chunks.push(item.value);
          }
      } finally {
        await reader?.cancel().catch(() => {});
      }
      const body = Buffer.concat(chunks);
      boundedSignal.throwIfAborted();
      if (response.status === 403) this.polling.observeForbiddenBody(host, token, url.href, body);
      if (key !== undefined && response.status === 200)
        this.readCache.set(key, response.headers, body);
      return new Response(bytes ? body : null, {
        status: response.status,
        headers: response.headers,
      });
    };
    const client = new Octokit({
      auth: token,
      baseUrl,
      userAgent: 'OpenKraken/0.1.0',
      request: { fetch: guardedFetch },
      log: { debug() {}, info() {}, warn() {}, error() {} },
    });
    try {
      return await perform(client, {
        'X-GitHub-Api-Version': host === 'https://github.com' ? '2026-03-10' : '2022-11-28',
      });
    } catch (error) {
      // SDK/write wrappers may obscure a local refusal. No write was sent in this case.
      if (blockedBeforeDispatch && !writeDispatched) throw blockedBeforeDispatch;
      if (error instanceof ProviderError) error.retryAt = this.polling.retryAt(host, token);
      if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_UNCERTAIN') throw error;
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'Provider request cancelled.');
      if (controller.signal.aborted)
        throw new ProviderError('PROVIDER_TIMEOUT', 'The provider did not respond in time.');
      if (error instanceof ProviderError) throw error;
      const status = (error as { status?: number }).status;
      throw new ProviderError(
        status === 401
          ? 'PROVIDER_AUTH'
          : status === 403
            ? 'PROVIDER_FORBIDDEN'
            : status === 429
              ? 'PROVIDER_RATE_LIMIT'
              : 'PROVIDER_REQUEST',
        status === 401
          ? 'The provider rejected this token. Check its validity and permissions.'
          : status === 403
            ? 'The provider denied access. Check account permissions or rate limits.'
            : status === 429
              ? 'The provider rate limit was reached. Try again later.'
              : 'The provider request failed. Check the host and connection.',
        this.polling.retryAt(host, token),
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

function createdRepository(
  origin: string,
  userId: string,
  target: PersonalRepositoryTarget,
  data: {
    id: number;
    owner: { id: number; login: string };
    name: string;
    private: boolean;
    archived: boolean;
    description: string | null;
    visibility?: string;
  },
) {
  const isOrg = target.namespaceKind === 'organization';
  if (
    !Number.isSafeInteger(data?.id) ||
    (!isOrg && String(data.owner?.id) !== userId) ||
    data.owner.login?.toLowerCase() !== target.owner.toLowerCase() ||
    data.name?.toLowerCase() !== target.name.toLowerCase()
  )
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      isOrg
        ? 'GitHub returned a different organization repository.'
        : 'GitHub returned a different personal repository.',
    );
  const result = providerRepositorySchema.safeParse({
    id: String(data.id),
    owner: data.owner.login,
    name: data.name,
    description: data.description ?? '',
    archived: data.archived,
    private: data.private,
    visibility: data.visibility,
    cloneUrl: `${origin}/${data.owner.login}/${data.name}.git`,
  });
  if (!result.success)
    throw new ProviderError('PROVIDER_RESPONSE', 'GitHub returned invalid repository details.');
  return result.data;
}
type GitHubPullSummary = {
  number: unknown;
  title: unknown;
  state: unknown;
  draft?: unknown;
  user?: { login?: unknown } | null;
  created_at?: unknown;
  updated_at?: unknown;
  merged_at?: unknown;
};
function pullSummary(
  host: string,
  repository: ProviderPullOptions['repository'],
  data: GitHubPullSummary,
) {
  if (data?.state !== 'open' && data?.state !== 'closed')
    throw new ProviderError('PROVIDER_RESPONSE', 'GitHub returned an invalid pull-request state.');
  const result = providerPullSummarySchema.safeParse({
    number: data?.number,
    title: data?.title,
    author: data?.user?.login ?? null,
    state: data?.state,
    draft: data?.draft ?? false,
    createdAt: data?.created_at,
    updatedAt: data?.updated_at,
    mergedAt: data?.merged_at,
    url: `${host}/${repository.owner}/${repository.name}/pull/${data?.number}`,
  });
  if (!result.success)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'The provider returned invalid pull-request metadata.',
    );
  return result.data;
}

function pullReview(data: {
  id: number;
  user: { login?: string } | null;
  state: string;
  body: string;
  submitted_at?: string | null;
  commit_id: string | null;
}) {
  if (!Number.isSafeInteger(data?.id) || data.id <= 0)
    throw new ProviderError('PROVIDER_RESPONSE', 'The provider returned an invalid review.');
  const parsed = providerPullReviewSchema.safeParse({
    id: String(data.id),
    author: data.user?.login ?? null,
    state: data.state,
    body: data.body,
    submittedAt: data.submitted_at ?? null,
    commitId: data.commit_id,
  });
  if (!parsed.success)
    throw new ProviderError('PROVIDER_RESPONSE', 'The provider returned an invalid review.');
  return parsed.data;
}

function pullComment(data: {
  id: number;
  in_reply_to_id?: number;
  user: { login?: string } | null;
  body: string;
  path: string;
  diff_hunk?: string | null;
  subject_type?: string;
  commit_id: string;
  original_commit_id: string;
  line?: number | null;
  original_line?: number | null;
  start_line?: number | null;
  original_start_line?: number | null;
  side?: string;
  start_side?: string | null;
  created_at: string;
  updated_at: string;
}) {
  const isFileComment = data?.subject_type === 'file';
  const hunk =
    typeof data?.diff_hunk === 'string'
      ? data.diff_hunk
      : isFileComment && (data.diff_hunk === undefined || data.diff_hunk === null)
        ? ''
        : undefined;
  if (hunk === undefined)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'The provider returned an invalid review comment.',
    );
  const parsed = providerPullCommentSchema.safeParse({
    id: data.id,
    replyTo: data.in_reply_to_id ?? null,
    author: data.user?.login ?? null,
    body: data.body,
    path: data.path,
    hunk: hunk.slice(0, 262144),
    hunkTruncated: hunk.length > 262144,
    commitId: data.commit_id,
    originalCommitId: data.original_commit_id,
    line: data.line ?? null,
    originalLine: data.original_line ?? null,
    startLine: data.start_line ?? null,
    originalStartLine: data.original_start_line ?? null,
    side: data.side ?? null,
    startSide: data.start_side ?? null,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  });
  if (!parsed.success)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'The provider returned an invalid review comment.',
    );
  return parsed.data;
}
