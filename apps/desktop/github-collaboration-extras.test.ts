import { afterAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { http, HttpResponse } from 'msw';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import {
  githubCommentFixture,
  githubPullFixture,
} from '../../packages/test-fixtures/src/provider.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-github-extras-'));
const server = providerServer();
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const repository = { owner: 'team', name: 'project' };
const revision = { head: '1'.repeat(40), base: '2'.repeat(40) };

async function setup(name: string, origin = 'https://github.com') {
  const directory = join(root, name);
  const api = origin === 'https://github.com' ? 'https://api.github.com' : `${origin}/api/v3`;
  const graphql =
    origin === 'https://github.com' ? 'https://api.github.com/graphql' : `${origin}/api/graphql`;
  server.use(http.get(`${api}/user`, () => HttpResponse.json({ id: 321, login: 'reviewer' })));
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  const account = (
    await service.connect({ provider: 'github', origin, token: 'github-extra-secret' })
  ).accounts[0]!;
  return { service, account, api, graphql, origin };
}

test('PR review threads load pagination and resolve/unresolve validate ownership and state on GitHub and GHES', async () => {
  const { service, account, graphql } = await setup('threads', 'https://code.example.test');
  let resolvedState = false;
  let threadOwner = 'team';
  let mutationMode: 'ok' | 'forbidden' | 'uncertain' = 'ok';
  const mutations: { query: string; variables: Record<string, unknown> }[] = [];

  server.use(
    http.post(graphql, async ({ request }) => {
      expect(request.headers.get('authorization')).toBe('token github-extra-secret');
      const body = (await request.json()) as {
        query: string;
        variables: Record<string, unknown>;
      };
      if (body.query.includes('OpenKrakenPullThreads')) {
        return HttpResponse.json({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: 'PRRT_kwDOThread10',
                      isResolved: resolvedState,
                      isOutdated: false,
                      resolvedBy: resolvedState ? { login: 'reviewer' } : null,
                      comments: { nodes: [{ databaseId: 10 }] },
                    },
                  ],
                },
              },
            },
          },
        });
      }
      if (body.query.includes('OpenKrakenPullThread(')) {
        return HttpResponse.json({
          data: {
            node: {
              id: 'PRRT_kwDOThread10',
              isResolved: resolvedState,
              isOutdated: false,
              resolvedBy: resolvedState ? { login: 'reviewer' } : null,
              comments: { nodes: [{ databaseId: 10 }] },
              pullRequest: {
                number: 1,
                repository: { owner: { login: threadOwner }, name: 'project' },
              },
            },
          },
        });
      }
      mutations.push(body);
      if (mutationMode === 'forbidden') {
        return HttpResponse.json({
          errors: [{ type: 'FORBIDDEN', message: 'github-extra-secret' }],
        });
      }
      if (mutationMode === 'uncertain') {
        return HttpResponse.json({ errors: [{ message: 'Transient error' }] });
      }
      const isResolve = body.query.includes('OpenKrakenResolveReviewThread');
      resolvedState = isResolve;
      return HttpResponse.json({
        data: isResolve
          ? {
              resolveReviewThread: {
                thread: {
                  id: 'PRRT_kwDOThread10',
                  isResolved: true,
                  isOutdated: false,
                  resolvedBy: { login: 'reviewer' },
                  comments: { nodes: [{ databaseId: 10 }] },
                },
              },
            }
          : {
              unresolveReviewThread: {
                thread: {
                  id: 'PRRT_kwDOThread10',
                  isResolved: false,
                  isOutdated: false,
                  resolvedBy: null,
                  comments: { nodes: [{ databaseId: 10 }] },
                },
              },
            },
      });
    }),
  );

  const page = await service.pullThreads(account.id, { repository, number: 1, after: null });
  expect(page).toEqual({
    threads: [
      {
        id: 'PRRT_kwDOThread10',
        rootCommentId: 10,
        resolved: false,
        outdated: false,
        resolvedBy: null,
      },
    ],
    nextCursor: null,
  });

  // Resolve thread
  const resolved = await service.resolvePullThread(account.id, {
    repository,
    number: 1,
    threadId: 'PRRT_kwDOThread10',
    resolved: true,
  });
  expect(resolved).toMatchObject({
    id: 'PRRT_kwDOThread10',
    resolved: true,
    resolvedBy: 'reviewer',
  });

  // Already resolved refuses without mutating
  await expect(
    service.resolvePullThread(account.id, {
      repository,
      number: 1,
      threadId: 'PRRT_kwDOThread10',
      resolved: true,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_THREAD_STATE' });

  // Unresolve thread
  const unresolved = await service.resolvePullThread(account.id, {
    repository,
    number: 1,
    threadId: 'PRRT_kwDOThread10',
    resolved: false,
  });
  expect(unresolved).toMatchObject({
    id: 'PRRT_kwDOThread10',
    resolved: false,
    resolvedBy: null,
  });

  // Wrong repository ownership refuses before mutation
  threadOwner = 'other-org';
  await expect(
    service.resolvePullThread(account.id, {
      repository,
      number: 1,
      threadId: 'PRRT_kwDOThread10',
      resolved: true,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_THREAD_TARGET' });
  threadOwner = 'team';

  // GraphQL forbidden vs uncertain write
  mutationMode = 'forbidden';
  await expect(
    service.resolvePullThread(account.id, {
      repository,
      number: 1,
      threadId: 'PRRT_kwDOThread10',
      resolved: true,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_THREAD_REJECTED' });
  mutationMode = 'uncertain';
  await expect(
    service.resolvePullThread(account.id, {
      repository,
      number: 1,
      threadId: 'PRRT_kwDOThread10',
      resolved: true,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
  expect(mutations).toHaveLength(4);
});

test('multi-line and file-level PR review comments send exact GitHub payloads and verify acks', async () => {
  const { service, account, api } = await setup('multiline-file');
  const posts: unknown[] = [];

  server.use(
    http.get(`${api}/repos/team/project/pulls/1`, () => HttpResponse.json(githubPullFixture())),
    http.post(`${api}/repos/team/project/pulls/1/comments`, async ({ request }) => {
      const payload = (await request.json()) as Record<string, unknown>;
      posts.push(payload);
      if (payload.subject_type === 'file') {
        return HttpResponse.json(
          {
            ...githubCommentFixture(31),
            body: payload.body,
            path: payload.path,
            subject_type: 'file',
            diff_hunk: null,
            line: null,
            original_line: null,
            start_line: null,
            original_start_line: null,
            side: undefined,
            start_side: null,
          },
          { status: 201 },
        );
      }
      return HttpResponse.json(
        {
          ...githubCommentFixture(30),
          body: payload.body,
          path: payload.path,
          line: payload.line,
          start_line: payload.start_line,
          side: payload.side,
          start_side: payload.start_side,
        },
        { status: 201 },
      );
    }),
  );

  const ranged = await service.createComment(account.id, {
    repository,
    number: 1,
    revision,
    body: 'Multi-line note',
    target: {
      kind: 'line',
      path: 'src/main.ts',
      startLine: 2,
      startSide: 'RIGHT',
      line: 5,
      side: 'RIGHT',
    },
  });
  expect(ranged).toMatchObject({
    id: 30,
    startLine: 2,
    startSide: 'RIGHT',
    line: 5,
    side: 'RIGHT',
  });
  expect(posts[0]).toEqual({
    body: 'Multi-line note',
    commit_id: revision.head,
    path: 'src/main.ts',
    line: 5,
    side: 'RIGHT',
    start_line: 2,
    start_side: 'RIGHT',
  });

  const fileLevel = await service.createComment(account.id, {
    repository,
    number: 1,
    revision,
    body: 'Whole file note',
    target: { kind: 'file', path: 'src/main.ts' },
  });
  expect(fileLevel).toMatchObject({
    id: 31,
    path: 'src/main.ts',
    line: null,
    hunk: '',
  });
  expect(posts[1]).toEqual({
    body: 'Whole file note',
    commit_id: revision.head,
    path: 'src/main.ts',
    subject_type: 'file',
  });
});

test('PR review comment and issue comment edit/delete enforce stale updated_at checks and error classes', async () => {
  const { service, account, api } = await setup('comment-edit-delete');
  let prComment = {
    ...githubCommentFixture(10),
    pull_request_url: `${api}/repos/team/project/pulls/1`,
    updated_at: '2026-01-01T00:00:00Z',
  };
  let issueComment = {
    id: 88,
    issue_url: `${api}/repos/team/project/issues/4`,
    user: { login: 'reviewer' },
    body: 'Initial issue comment',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  let patchStatus = 200;
  let deleteStatus = 204;
  const actions: string[] = [];

  server.use(
    http.get(`${api}/repos/team/project/pulls/comments/10`, () => HttpResponse.json(prComment)),
    http.patch(`${api}/repos/team/project/pulls/comments/10`, async ({ request }) => {
      actions.push('patch-pr');
      if (patchStatus !== 200)
        return HttpResponse.json({ message: 'github-extra-secret' }, { status: patchStatus });
      const { body } = (await request.json()) as { body: string };
      prComment = { ...prComment, body, updated_at: '2026-01-02T00:00:00Z' };
      return HttpResponse.json(prComment);
    }),
    http.delete(`${api}/repos/team/project/pulls/comments/10`, () => {
      actions.push('delete-pr');
      if (deleteStatus !== 204)
        return HttpResponse.json({ message: 'denied' }, { status: deleteStatus });
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${api}/repos/team/project/issues/comments/88`, () => HttpResponse.json(issueComment)),
    http.patch(`${api}/repos/team/project/issues/comments/88`, async ({ request }) => {
      actions.push('patch-issue');
      if (patchStatus !== 200)
        return HttpResponse.json({ message: 'denied' }, { status: patchStatus });
      const { body } = (await request.json()) as { body: string };
      issueComment = { ...issueComment, body, updated_at: '2026-01-02T00:00:00Z' };
      return HttpResponse.json(issueComment);
    }),
    http.delete(`${api}/repos/team/project/issues/comments/88`, () => {
      actions.push('delete-issue');
      if (deleteStatus !== 204)
        return HttpResponse.json({ message: 'err' }, { status: deleteStatus });
      return new HttpResponse(null, { status: 204 });
    }),
  );

  // Stale updated_at refuses without writing
  await expect(
    service.editPullComment(account.id, {
      repository,
      number: 1,
      commentId: 10,
      expectedUpdatedAt: '2025-12-31T00:00:00Z',
      body: 'Edited PR comment',
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_COMMENT' });
  expect(actions).toEqual([]);

  // Fresh edit succeeds
  const editedPr = await service.editPullComment(account.id, {
    repository,
    number: 1,
    commentId: 10,
    expectedUpdatedAt: '2026-01-01T00:00:00Z',
    body: 'Edited PR comment',
  });
  expect(editedPr).toMatchObject({ id: 10, body: 'Edited PR comment' });

  // Permission refusal vs uncertain
  patchStatus = 403;
  await expect(
    service.editPullComment(account.id, {
      repository,
      number: 1,
      commentId: 10,
      expectedUpdatedAt: '2026-01-02T00:00:00Z',
      body: 'Denied edit',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_COMMENT_REJECTED' });
  patchStatus = 200;

  // Delete PR comment succeeds
  expect(
    await service.deletePullComment(account.id, {
      repository,
      number: 1,
      commentId: 10,
      expectedUpdatedAt: '2026-01-02T00:00:00Z',
    }),
  ).toBe(10);

  // Issue comment stale check + edit + delete
  await expect(
    service.editIssueComment(account.id, {
      repository,
      number: 4,
      commentId: '88',
      expectedUpdatedAt: '2025-01-01T00:00:00Z',
      body: 'Edited issue comment',
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_ISSUE' });

  const editedIssue = await service.editIssueComment(account.id, {
    repository,
    number: 4,
    commentId: '88',
    expectedUpdatedAt: '2026-01-01T00:00:00Z',
    body: 'Edited issue comment',
  });
  expect(editedIssue).toMatchObject({ id: '88', body: 'Edited issue comment' });

  deleteStatus = 500;
  await expect(
    service.deleteIssueComment(account.id, {
      repository,
      number: 4,
      commentId: '88',
      expectedUpdatedAt: '2026-01-02T00:00:00Z',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
  deleteStatus = 204;

  expect(
    await service.deleteIssueComment(account.id, {
      repository,
      number: 4,
      commentId: '88',
      expectedUpdatedAt: '2026-01-02T00:00:00Z',
    }),
  ).toBe('88');
});

test('merge queue state reads auto-merge and queue eligibility, and reviewed enqueue validates head/state', async () => {
  const { service, account, graphql } = await setup('merge-queue');
  let queueEnabled = true;
  let headRefOid = revision.head;
  let existingEntry: Record<string, unknown> | null = null;
  let enqueueMode: 'ok' | 'rejected' | 'uncertain' = 'ok';
  const enqueues: Record<string, unknown>[] = [];

  server.use(
    http.post(graphql, async ({ request }) => {
      const body = (await request.json()) as {
        query: string;
        variables: Record<string, unknown>;
      };
      if (body.query.includes('OpenKrakenPullMergeQueue')) {
        return HttpResponse.json({
          data: {
            repository: {
              mergeQueue: queueEnabled ? { id: 'MQ_1', entries: { totalCount: 2 } } : null,
              pullRequest: {
                id: 'PR_kwDO1',
                headRefOid,
                baseRefName: 'main',
                state: 'OPEN',
                isDraft: false,
                mergeable: 'MERGEABLE',
                mergeStateStatus: 'CLEAN',
                autoMergeRequest: {
                  enabledAt: '2026-01-01T00:00:00Z',
                  mergeMethod: 'SQUASH',
                },
                mergeQueueEntry: existingEntry,
              },
            },
          },
        });
      }
      enqueues.push(body.variables);
      if (enqueueMode === 'rejected') {
        return HttpResponse.json({
          errors: [{ type: 'UNPROCESSABLE', message: 'Checks required' }],
        });
      }
      if (enqueueMode === 'uncertain') {
        return HttpResponse.json({}, { status: 500 });
      }
      existingEntry = {
        id: 'MQE_1',
        position: 3,
        state: 'QUEUED',
        estimatedTimeToMerge: 180,
        enqueuedAt: '2026-01-01T01:00:00Z',
      };
      return HttpResponse.json({
        data: { enqueuePullRequest: { mergeQueueEntry: existingEntry } },
      });
    }),
  );

  const state = await service.pullMergeQueue(account.id, {
    repository,
    number: 1,
    head: revision.head,
    baseRef: 'main',
  });
  expect(state).toMatchObject({
    pullRequestId: 'PR_kwDO1',
    queueAvailable: true,
    queueEntriesCount: 2,
    autoMerge: { mergeMethod: 'SQUASH' },
    entry: null,
    eligible: true,
  });

  // Stale head rejects before enqueue
  headRefOid = '9'.repeat(40);
  await expect(
    service.enqueuePullRequest(account.id, {
      repository,
      number: 1,
      head: revision.head,
      baseRef: 'main',
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_PULL' });
  headRefOid = revision.head;

  // Disabled merge queue refuses without mutating
  queueEnabled = false;
  await expect(
    service.enqueuePullRequest(account.id, {
      repository,
      number: 1,
      head: revision.head,
      baseRef: 'main',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_MERGE_QUEUE_UNAVAILABLE' });
  queueEnabled = true;

  // Rejected & uncertain error classification
  enqueueMode = 'rejected';
  await expect(
    service.enqueuePullRequest(account.id, {
      repository,
      number: 1,
      head: revision.head,
      baseRef: 'main',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_MERGE_QUEUE_REJECTED' });
  enqueueMode = 'uncertain';
  await expect(
    service.enqueuePullRequest(account.id, {
      repository,
      number: 1,
      head: revision.head,
      baseRef: 'main',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });

  // Successful enqueue
  enqueueMode = 'ok';
  const entry = await service.enqueuePullRequest(account.id, {
    repository,
    number: 1,
    head: revision.head,
    baseRef: 'main',
    jump: false,
  });
  expect(entry).toMatchObject({ id: 'MQE_1', position: 3, state: 'QUEUED' });
  expect(enqueues.at(-1)).toEqual({
    pullRequestId: 'PR_kwDO1',
    expectedHeadOid: revision.head,
    jump: false,
  });

  // Already enqueued refuses further enqueue
  await expect(
    service.enqueuePullRequest(account.id, {
      repository,
      number: 1,
      head: revision.head,
      baseRef: 'main',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_MERGE_QUEUE_ALREADY_ENQUEUED' });
});

test('organization repo creation and repository forking hit org/fork endpoints and verify identity', async () => {
  const { service, account, api, origin } = await setup('orgs-and-forks');
  const orgPosts: unknown[] = [];
  const forkPosts: unknown[] = [];
  let forkStatus = 202;

  server.use(
    http.get(`${api}/user/orgs`, () =>
      HttpResponse.json([
        { id: 501, login: 'acme-org', description: 'Acme Corp' },
        { id: 502, login: 'open-team', description: '' },
      ]),
    ),
    http.post(`${api}/orgs/acme-org/repos`, async ({ request }) => {
      orgPosts.push(await request.json());
      return HttpResponse.json(
        {
          id: 901,
          owner: { login: 'acme-org', id: 501 },
          name: 'platform-sdk',
          description: 'Org SDK',
          private: true,
          visibility: 'private',
          archived: false,
        },
        { status: 201 },
      );
    }),
    http.get(`${api}/repos/acme-org/platform-sdk`, () =>
      HttpResponse.json({
        id: 901,
        owner: { login: 'acme-org', id: 501 },
        name: 'platform-sdk',
        description: 'Org SDK',
        private: true,
        visibility: 'private',
        archived: false,
      }),
    ),
    http.get(`${api}/repos/upstream/toolkit`, () =>
      HttpResponse.json({
        id: 700,
        owner: { login: 'upstream', id: 70 },
        name: 'toolkit',
        description: 'Upstream',
        private: false,
        archived: false,
      }),
    ),
    http.post(`${api}/repos/upstream/toolkit/forks`, async ({ request }) => {
      const text = await request.text();
      const payload = (text ? JSON.parse(text) : {}) as { organization?: string; name?: string };
      forkPosts.push(payload);
      if (forkStatus !== 202)
        return HttpResponse.json({ message: 'denied' }, { status: forkStatus });
      const targetOwner = payload.organization ?? 'reviewer';
      const targetName = payload.name ?? 'toolkit';
      return HttpResponse.json(
        {
          id: 701,
          owner: { login: targetOwner, id: 501 },
          name: targetName,
          description: 'Upstream',
          private: false,
          archived: false,
        },
        { status: 202 },
      );
    }),
  );

  const orgs = await service.namespaces(account.id, 1);
  expect(orgs).toEqual({
    namespaces: [
      { id: '501', kind: 'organization', path: 'acme-org', name: 'acme-org' },
      { id: '502', kind: 'organization', path: 'open-team', name: 'open-team' },
    ],
    nextPage: null,
    limited: false,
  });

  const created = await service.createRepository(account.id, {
    owner: 'acme-org',
    namespaceKind: 'organization',
    name: 'platform-sdk',
    description: 'Org SDK',
    visibility: 'private',
    readme: true,
  });
  expect(created).toMatchObject({
    id: '901',
    owner: 'acme-org',
    name: 'platform-sdk',
    cloneUrl: `${origin}/acme-org/platform-sdk.git`,
  });
  expect(orgPosts).toEqual([
    { name: 'platform-sdk', description: 'Org SDK', private: true, auto_init: true },
  ]);

  expect(
    await service.inspectRepository(account.id, {
      owner: 'acme-org',
      namespaceKind: 'organization',
      name: 'platform-sdk',
    }),
  ).toMatchObject({ id: '901', owner: 'acme-org', name: 'platform-sdk' });

  // Fork to personal account
  const personalFork = await service.forkRepository(account.id, {
    repository: { owner: 'upstream', name: 'toolkit' },
  });
  expect(personalFork).toMatchObject({
    owner: 'reviewer',
    name: 'toolkit',
    cloneUrl: `${origin}/reviewer/toolkit.git`,
  });

  // Fork to organization with custom name
  const orgFork = await service.forkRepository(account.id, {
    repository: { owner: 'upstream', name: 'toolkit' },
    targetNamespace: 'acme-org',
    name: 'toolkit-fork',
  });
  expect(orgFork).toMatchObject({
    owner: 'acme-org',
    name: 'toolkit-fork',
    cloneUrl: `${origin}/acme-org/toolkit-fork.git`,
  });
  expect(forkPosts).toEqual([{}, { organization: 'acme-org', name: 'toolkit-fork' }]);

  // Fork rejection vs uncertain
  forkStatus = 403;
  await expect(
    service.forkRepository(account.id, {
      repository: { owner: 'upstream', name: 'toolkit' },
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_FORK_REJECTED' });
  forkStatus = 500;
  await expect(
    service.forkRepository(account.id, {
      repository: { owner: 'upstream', name: 'toolkit' },
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
});
