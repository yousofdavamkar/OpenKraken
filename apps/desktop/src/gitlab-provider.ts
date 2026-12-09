import {
  previewIssueAction,
  writeIssue,
  editIssueNote,
  deleteIssueNote,
} from './gitlab-issue-actions.js';
import { loadIssues, loadIssue, loadIssueComments } from './gitlab-issues.js';
import { loadMergeRequestPipelines, loadMergeRequestPipelineJobs } from './gitlab-pipelines.js';
import {
  loadMergeRequestMergeState,
  previewMergeRequestMerge,
  mergeMergeRequest,
} from './gitlab-merge-action.js';
import {
  loadMergeTemplates,
  loadMergeTemplate,
  loadIssueTemplates,
  loadIssueTemplate,
} from './gitlab-templates.js';
import { previewMergeCreation, createMergeRequest } from './gitlab-create.js';
import { previewMergeDiscussionAction, writeMergeDiscussion } from './gitlab-discussion-actions.js';
import {
  loadMergeApprovals,
  previewMergeApproval,
  writeMergeApproval,
} from './gitlab-approvals.js';
import { Users, Projects, Groups, UserSSHKeys } from '@gitbeaker/rest';
import { createRequesterFn, type BaseResourceOptions } from '@gitbeaker/requester-utils';
import { z } from 'zod';
import {
  providerOriginSchema,
  providerRepositoryPageNumberSchema,
  providerRepositoryPageSchema,
  providerRepositorySchema,
  providerNamespacePageSchema,
  providerForkRepositorySchema,
  type ProviderCreateRepository,
  type PersonalRepositoryTarget,
  type ProviderForkRepository,
  type ProviderEditIssueComment,
  type ProviderDeleteIssueComment,
  type ProviderMergeRequestVersionFilesOptions,
  providerNamespaceSchema,
  providerRepositoryPathComponentSchema,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';
import { ProviderPollingPolicy } from './provider-polling-policy.js';
import { loadMergeRequestDiscussions } from './gitlab-discussions.js';
import {
  loadMergeRequestFiles,
  loadMergeRequestVersions,
  loadMergeRequestVersionFiles,
} from './gitlab-files.js';
import { loadMergeRequest, loadMergeRequests } from './gitlab-merges.js';
import type {
  ProviderGitLabIssueIntent,
  ProviderWriteGitLabIssue,
  ProviderIssueOptions,
  ProviderIssueCommentsOptions,
  ProviderIssueListOptions,
  ProviderPullTemplatesOptions,
  ProviderMergeTemplateOptions,
  ProviderMergePipelinesOptions,
  ProviderMergePipelineJobsOptions,
  ProviderMergeRequestMergeIntent,
  ProviderMergeMergeRequest,
  ProviderMergeCreationIntent,
  ProviderCreateMergeRequest,
  ProviderMergeApprovalOptions,
  ProviderWriteMergeApproval,
  ProviderMergeDiscussionAction,
  ProviderWriteMergeDiscussion,
  ProviderMergeRequestDiscussionsOptions,
  ProviderMergeRequestFilesOptions,
  ProviderPullListOptions,
  ProviderPullOptions,
} from '@openkraken/ipc-contract';
import { ProviderReadCache } from './provider-read-cache.js';

const projectSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  path_with_namespace: z.string().min(3).max(2304),
  path: providerRepositoryPathComponentSchema,
  description: z.string().max(4096).nullable(),
  visibility: z.enum(['public', 'internal', 'private']),
  archived: z.boolean(),
});
function projectRepository(host: string, project: z.infer<typeof projectSchema>) {
  const parts = project.path_with_namespace.split('/');
  const owner = providerNamespaceSchema.parse(parts.slice(0, -1).join('/'));
  if (parts.at(-1) !== project.path)
    throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned an invalid repository path.');
  return providerRepositorySchema.parse({
    id: String(project.id),
    owner,
    name: project.path,
    description: project.description ?? '',
    private: project.visibility !== 'public',
    visibility: project.visibility,
    archived: project.archived,
    cloneUrl: `${host}/${owner}/${project.path}.git`,
  });
}
const personalProjectSchema = projectSchema.extend({
  owner: z.object({ id: z.number().int().positive() }).nullish(),
});
function createdProject(
  origin: string,
  userId: string,
  target: PersonalRepositoryTarget,
  raw: unknown,
) {
  const project = personalProjectSchema.parse(raw);
  const repo = projectRepository(origin, project);
  const isGroup = target.namespaceKind === 'group';
  if (
    repo.owner.toLowerCase() !== target.owner.toLowerCase() ||
    repo.name.toLowerCase() !== target.name.toLowerCase() ||
    (!isGroup && project.owner && String(project.owner.id) !== userId)
  )
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      isGroup
        ? 'GitLab returned a different group project.'
        : 'GitLab returned a different personal project.',
    );
  return repo;
}
/** Gitbeaker endpoints with a bounded, cancellable transport and no implicit retries. */
export class GitLabProvider {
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
    return this.request(
      origin,
      token,
      signal,
      async (options) => {
        const result = z
          .object({
            id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
            username: z.string().min(1).max(255),
          })
          .parse(await new Users(options).showCurrentUser());
        return { id: String(result.id), login: result.username };
      },
      'user',
    );
  }
  inspectRepository(
    origin: string,
    token: string,
    userId: string,
    target: PersonalRepositoryTarget,
    signal?: AbortSignal,
  ) {
    const path = `${target.owner}/${target.name}`;
    return this.request(
      origin,
      token,
      signal,
      async (options) =>
        createdProject(origin, userId, target, await new Projects(options).show(path)),
      `projects/${encodeURIComponent(path)}`,
    );
  }
  async createRepository(
    origin: string,
    token: string,
    userId: string,
    input: ProviderCreateRepository,
    signal?: AbortSignal,
  ) {
    const isGroup = input.namespaceKind === 'group';
    return this.request(
      origin,
      token,
      signal,
      async (options) => {
        const raw = await new Projects(options).create({
          name: input.name,
          path: input.name,
          description: input.description,
          visibility: input.visibility,
          initializeWithReadme: input.readme,
          ...(isGroup && input.namespaceId ? { namespaceId: Number(input.namespaceId) } : {}),
        });
        const repo = createdProject(origin, userId, input, raw);
        if (repo.visibility !== input.visibility)
          throw new Error('Unexpected project acknowledgment');
        return repo;
      },
      'projects',
      'POST',
    );
  }
  async namespaces(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const host = providerOriginSchema.parse(origin);
    return this.request(
      host,
      token,
      signal,
      async (options) => {
        const data = z
          .array(
            z.object({
              id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
              full_path: providerNamespaceSchema,
              name: z.string().min(1).max(255),
            }),
          )
          .max(100)
          .parse(
            await new Groups(options).all({
              minAccessLevel: 30,
              pagination: 'offset',
              page,
              perPage: 100,
              maxPages: 1,
              orderBy: 'path',
              sort: 'asc',
            }),
          );
        return providerNamespacePageSchema.parse({
          namespaces: data.map((group) => ({
            id: String(group.id),
            path: group.full_path,
            name: group.name,
            kind: 'group' as const,
          })),
          nextPage: data.length === 100 && page < 100 ? page + 1 : null,
          limited: data.length === 100 && page === 100,
        });
      },
      'groups',
    );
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
    const sourcePath = `${options.repository.owner}/${options.repository.name}`;
    const sourceId = await this.request(
      host,
      token,
      signal,
      async (clientOptions) => {
        const source = z
          .object({
            id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
            path_with_namespace: z.string().min(3).max(2304),
          })
          .parse(await new Projects(clientOptions).show(sourcePath));
        if (source.path_with_namespace !== sourcePath)
          throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned another source project.');
        return source.id;
      },
      `projects/${encodeURIComponent(sourcePath)}`,
    );
    signal?.throwIfAborted();
    try {
      return await this.request(
        host,
        token,
        signal,
        async (clientOptions) => {
          const raw = await new Projects(clientOptions).fork(sourceId, {
            ...(options.targetNamespaceId
              ? { namespaceId: Number(options.targetNamespaceId) }
              : options.targetNamespace
                ? { namespacePath: options.targetNamespace }
                : {}),
            ...(options.name ? { name: options.name, path: options.name } : {}),
          });
          const repo = projectRepository(host, projectSchema.parse(raw));
          const expectedOwner = options.targetNamespace ?? login;
          if (
            repo.owner.toLowerCase() !== expectedOwner.toLowerCase() ||
            (options.name && repo.name.toLowerCase() !== options.name.toLowerCase())
          )
            throw new Error('Unexpected fork acknowledgment');
          return repo;
        },
        `projects/${sourceId}/fork`,
        'POST',
      );
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED')
        throw new ProviderError(
          'PROVIDER_FORK_REJECTED',
          'GitLab rejected forking this project. Check permissions and target namespace settings.',
        );
      throw error;
    }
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
    try {
      return await this.request(
        host,
        token,
        signal,
        async (options) => {
          const data = z
            .object({
              id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
              title: z.string().min(1).max(255),
              key: z.string().min(1).max(16384),
            })
            .parse(await new UserSSHKeys(options).create(title, publicKey));
          const returnedParts = data.key.trim().split(/\s+/).slice(0, 2).join(' ');
          if (data.title !== title || returnedParts !== expectedParts)
            throw new Error('Unexpected SSH key acknowledgment');
          return { id: String(data.id), title: data.title };
        },
        'user/keys',
        'POST',
      );
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED')
        throw new ProviderError(
          'PROVIDER_SSH_KEY_REJECTED',
          'GitLab rejected uploading this SSH key. Check that the key is not already added and that your token has api scope.',
        );
      throw error;
    }
  }
  async repositories(origin: string, token: string, page: number, signal?: AbortSignal) {
    providerRepositoryPageNumberSchema.parse(page);
    const host = providerOriginSchema.parse(origin);
    return this.request(
      host,
      token,
      signal,
      async (options) => {
        const data = z
          .array(projectSchema)
          .max(100)
          .parse(
            await new Projects(options).all({
              membership: true,
              pagination: 'offset',
              page,
              perPage: 100,
              orderBy: 'id',
              sort: 'asc',
              maxPages: 1,
            }),
          );
        return providerRepositoryPageSchema.parse({
          repositories: data.map((project) => projectRepository(host, project)),
          nextPage: data.length === 100 && page < 100 ? page + 1 : null,
          limited: data.length === 100 && page === 100,
        });
      },
      'projects',
    );
  }
  pullRequests(
    origin: string,
    token: string,
    input: ProviderPullListOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequests(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  previewIssueAction(
    origin: string,
    token: string,
    userId: string,
    input: ProviderGitLabIssueIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewIssueAction(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      userId,
      input,
    );
  }
  writeIssue(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteGitLabIssue,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeIssue(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      origin,
      userId,
      input,
    );
  }
  editIssueComment(
    origin: string,
    token: string,
    input: ProviderEditIssueComment,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return editIssueNote(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  deleteIssueComment(
    origin: string,
    token: string,
    input: ProviderDeleteIssueComment,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return deleteIssueNote(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  issueTemplates(
    origin: string,
    token: string,
    input: ProviderPullTemplatesOptions,
    signal?: AbortSignal,
  ) {
    return loadIssueTemplates(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  issueTemplate(
    origin: string,
    token: string,
    input: ProviderMergeTemplateOptions,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return loadIssueTemplate(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  issue(origin: string, token: string, input: ProviderIssueOptions, signal?: AbortSignal) {
    return loadIssue(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  issueComments(
    origin: string,
    token: string,
    input: ProviderIssueCommentsOptions,
    signal?: AbortSignal,
  ) {
    return loadIssueComments(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  issues(origin: string, token: string, input: ProviderIssueListOptions, signal?: AbortSignal) {
    return loadIssues(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequest(origin: string, token: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return loadMergeRequest(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequestFiles(
    origin: string,
    token: string,
    input: ProviderMergeRequestFilesOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestFiles(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequestVersions(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestVersions(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequestVersionFiles(
    origin: string,
    token: string,
    input: ProviderMergeRequestVersionFilesOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestVersionFiles(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequestDiscussions(
    origin: string,
    token: string,
    input: ProviderMergeRequestDiscussionsOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestDiscussions(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      providerOriginSchema.parse(origin),
      input,
    );
  }
  mergeRequestPipelines(
    origin: string,
    token: string,
    input: ProviderMergePipelinesOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestPipelines(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  mergeRequestPipelineJobs(
    origin: string,
    token: string,
    input: ProviderMergePipelineJobsOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeRequestPipelineJobs(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  mergeRequestMergeState(
    origin: string,
    token: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return loadMergeRequestMergeState(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  previewMergeRequestMerge(
    origin: string,
    token: string,
    userId: string,
    input: ProviderMergeRequestMergeIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewMergeRequestMerge(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      userId,
      input,
    );
  }
  mergeMergeRequest(
    origin: string,
    token: string,
    userId: string,
    input: ProviderMergeMergeRequest,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return mergeMergeRequest(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      origin,
      userId,
      input,
    );
  }
  mergeTemplates(
    origin: string,
    token: string,
    input: ProviderPullTemplatesOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeTemplates(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  mergeTemplate(
    origin: string,
    token: string,
    input: ProviderMergeTemplateOptions,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return loadMergeTemplate(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  previewMergeCreation(
    origin: string,
    token: string,
    userId: string,
    input: ProviderMergeCreationIntent,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewMergeCreation(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      userId,
      input,
    );
  }
  createMergeRequest(
    origin: string,
    token: string,
    userId: string,
    input: ProviderCreateMergeRequest,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return createMergeRequest(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      origin,
      userId,
      input,
    );
  }
  mergeApprovals(
    origin: string,
    token: string,
    userId: string,
    input: ProviderPullOptions,
    signal?: AbortSignal,
  ) {
    return loadMergeApprovals(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      userId,
      input,
    );
  }
  previewMergeApproval(
    origin: string,
    token: string,
    userId: string,
    input: ProviderMergeApprovalOptions,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewMergeApproval(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      userId,
      input,
    );
  }
  writeMergeApproval(
    origin: string,
    token: string,
    userId: string,
    input: ProviderWriteMergeApproval,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeMergeApproval(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      origin,
      userId,
      input,
    );
  }
  previewMergeDiscussionAction(
    origin: string,
    token: string,
    input: ProviderMergeDiscussionAction,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return previewMergeDiscussionAction(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      origin,
      input,
    );
  }
  writeMergeDiscussion(
    origin: string,
    token: string,
    input: ProviderWriteMergeDiscussion,
    signal?: AbortSignal,
  ) {
    this.cache.clear();
    return writeMergeDiscussion(
      (endpoint, perform) => this.request(origin, token, signal, perform, endpoint),
      (endpoint, method, perform) => this.request(origin, token, signal, perform, endpoint, method),
      origin,
      input,
    );
  }
  private async request<T>(
    origin: string,
    token: string,
    signal: AbortSignal | undefined,
    perform: (options: BaseResourceOptions<false>) => Promise<T>,
    expectedEndpoint: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
  ) {
    const host = providerOriginSchema.parse(origin);
    this.policy.assertAllowed(host, token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let dispatched = false;
    try {
      combined.throwIfAborted();
      const result = await perform({
        host,
        oauthToken: token,
        requesterFn: createRequesterFn(
          (_, options) => Promise.resolve(options),
          async (endpoint, options) => {
            // Each public call owns one page. SDK pagination/retries cannot add hidden requests.
            const target =
              typeof options?.prefixUrl === 'string'
                ? `${options.prefixUrl.replace(/\/$/, '')}/${endpoint}`
                : '';
            if (
              dispatched ||
              target !== `${host}/api/v4/${expectedEndpoint}` ||
              options?.method !== method
            )
              throw new Error('endpoint');
            const url = new URL(target);
            url.search = typeof options.searchParams === 'string' ? options.searchParams : '';
            const requestHeaders = new Headers(options.headers as Record<string, string>);
            requestHeaders.set('User-Agent', 'OpenKraken/0.1.0');
            const key = this.cache.key(host, token, url.href, requestHeaders);
            const cached = method === 'GET' ? this.cache.get(key) : undefined;
            if (cached) requestHeaders.set('If-None-Match', cached.etag);
            combined.throwIfAborted();
            if (method !== 'GET') this.cache.clear();
            dispatched = true;
            const response = await this.fetcher(url.href, {
              method,
              ...(method === 'GET' ? {} : { body: options.body as BodyInit | undefined }),
              headers: requestHeaders,
              credentials: 'omit',
              redirect: 'error',
              signal: combined,
            });
            const headers = new Headers(response.headers);
            for (const name of ['remaining', 'reset']) {
              const value = headers.get(`ratelimit-${name}`);
              if (value !== null) headers.set(`x-ratelimit-${name}`, value);
            }
            this.policy.observe(host, token, url.href, response.status, headers);
            if ([401, 403, 404].includes(response.status)) this.cache.clear();
            const reader = response.body?.getReader();
            const chunks: Uint8Array[] = [];
            let length = 0;
            try {
              if (response.status === 304 && cached) {
                chunks.push(cached.body);
                if (!this.cache.storageAllowed(response.headers)) this.cache.discard(key);
              } else if (!response.ok) {
                if (method !== 'GET')
                  throw new ProviderError(
                    [400, 401, 403, 404, 405, 409, 410, 422, 429].includes(response.status)
                      ? 'PROVIDER_WRITE_REJECTED'
                      : 'PROVIDER_WRITE_UNCERTAIN',
                    'The GitLab action was not acknowledged. Check its current state before trying again.',
                  );
                this.policy.assertAllowed(host, token);
                throw new ProviderError(
                  response.status === 401 || response.status === 403
                    ? 'PROVIDER_AUTH'
                    : 'PROVIDER_REQUEST',
                  response.status === 401 || response.status === 403
                    ? 'The provider rejected this token. Check its validity and permissions.'
                    : 'The GitLab request failed. Check the connection and try again.',
                  undefined,
                  response.status,
                );
              }
              if (
                (method === 'POST' && response.status !== 201) ||
                (method === 'PUT' && response.status !== 200) ||
                (method === 'DELETE' && response.status !== 204 && response.status !== 200)
              )
                throw new ProviderError(
                  'PROVIDER_WRITE_UNCERTAIN',
                  'GitLab did not acknowledge completion of this action.',
                );
              if (reader && response.status !== 304 && response.status !== 204)
                for (;;) {
                  const chunk = await reader.read();
                  if (chunk.done) break;
                  length += chunk.value.length;
                  if (length > (endpoint === 'user' ? 32768 : 4 * 1024 * 1024))
                    throw new Error('size');
                  chunks.push(chunk.value);
                }
            } finally {
              await reader?.cancel().catch(() => {});
            }
            const body = Buffer.concat(chunks);
            if (method === 'GET' && response.status === 200)
              this.cache.set(key, response.headers, body);
            return {
              body:
                method === 'DELETE' && (response.status === 204 || body.length === 0)
                  ? {}
                  : z
                      .union([
                        z.record(z.string(), z.unknown()),
                        z.array(z.record(z.string(), z.unknown())).max(100),
                      ])
                      .parse(JSON.parse(body.toString('utf8'))),
              // Continuation is local and bounded; provider Link URLs never enter the SDK pager.
              headers: {},
              status: response.status === 304 ? 200 : response.status,
            };
          },
        ),
      });
      combined.throwIfAborted();
      return result;
    } catch (error) {
      if (method !== 'GET' && dispatched) {
        if (error instanceof ProviderError && error.code === 'PROVIDER_WRITE_REJECTED') throw error;
        throw new ProviderError(
          'PROVIDER_WRITE_UNCERTAIN',
          'This GitLab action may have completed. Check existing results before trying again.',
        );
      }
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'GitLab request cancelled.');
      if (error instanceof ProviderError) throw error;
      if (error instanceof z.ZodError)
        throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned invalid response metadata.');
      throw new ProviderError(
        'PROVIDER_REQUEST',
        'The GitLab request failed. Check the connection and try again.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
