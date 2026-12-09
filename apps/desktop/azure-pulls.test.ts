import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { protection } from '../../tests/provider-protection.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-azure-pulls-'));
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

const origin = 'https://dev.azure.com/contoso';
const userId = '11111111-2222-4333-8444-555555555555';
const reviewer2Id = '22222222-2222-4333-8444-555555555555';
const projectId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const repoId = '99999999-8888-4777-8666-555555555555';
const evalId = '77777777-6666-4555-8444-333333333333';
const sourceSha = 'a'.repeat(40);
const targetSha = 'b'.repeat(40);
const mergeSha = 'c'.repeat(40);
const repository = { project: 'Contoso App', repositoryId: repoId, repositoryName: 'web-client' };
const repoApi = `${origin}/Contoso%20App/_apis/git/repositories/${repoId}`;

function pullFixture(overrides: Record<string, unknown> = {}) {
  return {
    pullRequestId: 42,
    title: 'Add Azure DevOps adapter',
    description: 'Implements PR review & completion.',
    status: 'active',
    isDraft: false,
    createdBy: { id: userId, displayName: 'Jane Doe' },
    creationDate: '2026-10-01T10:00:00.1234567Z',
    closedDate: null,
    sourceRefName: 'refs/heads/feature/azure',
    targetRefName: 'refs/heads/main',
    mergeStatus: 'succeeded',
    lastMergeSourceCommit: { commitId: sourceSha },
    lastMergeTargetCommit: { commitId: targetSha },
    lastMergeCommit: { commitId: mergeSha },
    url: 'https://attacker.test/untrusted',
    reviewers: [
      { id: userId, displayName: 'Jane Doe', vote: 0, isRequired: false },
      { id: reviewer2Id, displayName: 'Bob Smith', vote: 5, isRequired: true },
    ],
    repository: { id: repoId, name: 'web-client', project: { id: projectId, name: 'Contoso App' } },
    ...overrides,
  };
}

async function setupAccount(name: string) {
  const dir = join(root, name);
  const service = new ProviderService(dir, new ProviderVault(dir, protection()));
  server.use(
    http.get(`${origin}/_apis/connectionData`, () =>
      HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Jane Doe' } }),
    ),
  );
  const account = (await service.connect({ provider: 'azure', origin, token: 'azure-pr-pat' }))
    .accounts[0]!;
  return { service, account };
}

test('lists PRs with status filters & pagination, loads details, iterations, files, bounded diffs, threads, statuses & policies', async () => {
  const { service, account } = await setupAccount('browse');
  let policiesForbidden = false;
  let workItemsForbidden = false;

  server.use(
    http.get(`${repoApi}/pullrequests`, ({ request }) => {
      const url = new URL(request.url);
      expect(url.searchParams.get('api-version')).toBe('7.1');
      expect(url.searchParams.get('searchCriteria.status')).toBe('active');
      const skip = Number(url.searchParams.get('$skip'));
      return HttpResponse.json({
        value:
          skip === 0
            ? Array.from({ length: 100 }, (_, i) => pullFixture({ pullRequestId: i + 1 }))
            : [pullFixture({ pullRequestId: 101, isDraft: true })],
      });
    }),
    http.get(`${repoApi}/pullrequests/42`, () => HttpResponse.json(pullFixture())),
    http.get(`${repoApi}/pullrequests/42/commits`, () =>
      HttpResponse.json({ value: [{ commitId: sourceSha }, { commitId: 'd'.repeat(40) }] }),
    ),
    http.get(`${repoApi}/pullrequests/42/workitems`, () =>
      workItemsForbidden
        ? HttpResponse.json({ message: 'No workitems scope' }, { status: 403 })
        : HttpResponse.json({ value: [{ id: '1001' }, { id: '1002' }] }),
    ),
    http.get(`${repoApi}/pullrequests/42/iterations`, () =>
      HttpResponse.json({
        value: [
          {
            id: 1,
            description: 'Initial push',
            createdDate: '2026-10-01T10:00:00Z',
            sourceRefCommit: { commitId: sourceSha },
            targetRefCommit: { commitId: targetSha },
            commonRefCommit: { commitId: targetSha },
          },
        ],
      }),
    ),
    http.get(`${repoApi}/pullrequests/42/iterations/1/changes`, () =>
      HttpResponse.json({
        changeEntries: [
          {
            changeId: 1,
            changeTrackingId: 10,
            changeType: 'edit',
            item: { path: '/src/app.ts', objectId: sourceSha, originalObjectId: targetSha },
          },
          {
            changeId: 2,
            changeTrackingId: 11,
            changeType: 'add',
            item: { path: '/assets/logo.bin', objectId: sourceSha },
          },
          {
            changeId: 3,
            changeTrackingId: 12,
            changeType: 'edit',
            item: { path: '/src/huge.txt', objectId: sourceSha, originalObjectId: targetSha },
          },
        ],
      }),
    ),
    http.get(`${repoApi}/items`, ({ request }) => {
      const url = new URL(request.url);
      const path = url.searchParams.get('path');
      const version = url.searchParams.get('versionDescriptor.version');
      if (path === '/src/app.ts') {
        return HttpResponse.text(
          version === targetSha
            ? 'const a = 1;\nconst b = 2;\n'
            : 'const a = 1;\nconst b = 3;\nconst c = 4;\n',
        );
      }
      if (path === '/assets/logo.bin') {
        return HttpResponse.arrayBuffer(new Uint8Array([0x89, 0x50, 0x00, 0x4e]).buffer, {
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      if (path === '/src/huge.txt') {
        return HttpResponse.text('x'.repeat(512 * 1024 + 10));
      }
      return new HttpResponse(null, { status: 404 });
    }),
    http.get(`${repoApi}/pullrequests/42/threads`, () =>
      HttpResponse.json({
        value: [
          {
            id: 7,
            status: 1,
            publishedDate: '2026-10-01T11:00:00Z',
            lastUpdatedDate: '2026-10-01T11:05:00Z',
            isDeleted: false,
            threadContext: {
              filePath: '/src/app.ts',
              rightFileStart: { line: 2, offset: 1 },
              rightFileEnd: { line: 2, offset: 12 },
            },
            comments: [
              {
                id: 1,
                parentCommentId: 0,
                author: { id: reviewer2Id, displayName: 'Bob Smith' },
                content: 'Rename variable b.',
                publishedDate: '2026-10-01T11:00:00Z',
                lastUpdatedDate: '2026-10-01T11:00:00Z',
                commentType: 1,
                isDeleted: false,
              },
            ],
          },
          {
            id: 8,
            status: 'fixed',
            isDeleted: false,
            comments: [
              { id: 1, parentCommentId: 0, content: 'Done', commentType: 'text', isDeleted: false },
            ],
          },
        ],
      }),
    ),
    http.get(`${repoApi}/pullrequests/42/statuses`, () =>
      HttpResponse.json({
        value: [
          {
            id: 90,
            state: 'succeeded',
            description: 'CI passed',
            iterationId: 1,
            updatedDate: '2026-10-01T12:00:00Z',
            context: { name: 'build', genre: 'azure-pipelines' },
          },
        ],
      }),
    ),
    http.get(`${origin}/Contoso%20App/_apis/policy/evaluations`, ({ request }) => {
      const artifactId = new URL(request.url).searchParams.get('artifactId');
      expect(artifactId).toBe(`vstfs:///CodeReview/CodeReviewId/${projectId}/42`);
      if (policiesForbidden) return HttpResponse.json({ message: 'Forbidden' }, { status: 403 });
      return HttpResponse.json({
        value: [
          {
            evaluationId: evalId,
            status: 'approved',
            startedDate: '2026-10-01T10:01:00Z',
            completedDate: '2026-10-01T10:02:00Z',
            configuration: {
              isEnabled: true,
              isBlocking: true,
              type: { displayName: 'Minimum number of reviewers' },
            },
          },
        ],
      });
    }),
  );

  const list1 = await service.azurePullRequests(account.id, {
    repository,
    status: 'active',
    page: 1,
  });
  expect(list1.pullRequests).toHaveLength(100);
  expect(list1.nextPage).toBe(2);
  expect(list1.pullRequests[0]!.url).toBe(
    'https://dev.azure.com/contoso/Contoso%20App/_git/web-client/pullrequest/1',
  );
  const list2 = await service.azurePullRequests(account.id, {
    repository,
    status: 'active',
    page: 2,
  });
  expect(list2.pullRequests).toHaveLength(1);
  expect(list2.pullRequests[0]!.isDraft).toBe(true);
  expect(list2.nextPage).toBeNull();

  const detail = await service.azurePullRequest(account.id, { repository, number: 42 });
  expect(detail).toMatchObject({
    id: 42,
    projectId,
    commitsCount: 2,
    commitsLimited: false,
    workItemsCount: 2,
    currentUserId: userId,
    reviewers: [
      { id: userId, vote: 0 },
      { id: reviewer2Id, vote: 5, isRequired: true },
    ],
  });

  // Work items 403 degrades gracefully to null without breaking PR details.
  workItemsForbidden = true;
  const degradedDetail = await service.azurePullRequest(account.id, { repository, number: 42 });
  expect(degradedDetail.workItemsCount).toBeNull();

  const iterations = await service.azurePullIterations(account.id, { repository, number: 42 });
  expect(iterations.iterations).toHaveLength(1);

  const files = await service.azurePullFiles(account.id, {
    repository,
    number: 42,
    iterationId: 1,
    page: 1,
  });
  expect(files.files.map((f) => [f.path, f.changeType])).toEqual([
    ['/src/app.ts', 'modified'],
    ['/assets/logo.bin', 'added'],
    ['/src/huge.txt', 'modified'],
  ]);

  const textDiff = await service.azurePullFileDiff(account.id, {
    repository,
    number: 42,
    iterationId: 1,
    path: '/src/app.ts',
    previousPath: null,
    changeType: 'modified',
    sourceCommit: sourceSha,
    baseCommit: targetSha,
  });
  expect(textDiff.binary).toBe(false);
  expect(textDiff.tooLarge).toBe(false);
  expect(textDiff.text).toContain('-const b = 2;');
  expect(textDiff.text).toContain('+const b = 3;');
  expect(textDiff.text).toContain('+const c = 4;');

  const binDiff = await service.azurePullFileDiff(account.id, {
    repository,
    number: 42,
    iterationId: 1,
    path: '/assets/logo.bin',
    previousPath: null,
    changeType: 'added',
    sourceCommit: sourceSha,
    baseCommit: targetSha,
  });
  expect(binDiff.binary).toBe(true);

  // Stale commit mismatch rejects diff read.
  await expect(
    service.azurePullFileDiff(account.id, {
      repository,
      number: 42,
      iterationId: 1,
      path: '/src/app.ts',
      previousPath: null,
      changeType: 'modified',
      sourceCommit: 'f'.repeat(40),
      baseCommit: targetSha,
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_MERGE' });

  const threads = await service.azurePullThreads(account.id, { repository, number: 42, page: 1 });
  expect(threads.threads).toHaveLength(2);
  expect(threads.threads[0]).toMatchObject({
    id: 7,
    status: 'active',
    context: { filePath: '/src/app.ts', rightLine: 2 },
  });
  expect(threads.threads[1]).toMatchObject({ id: 8, status: 'fixed', context: null });

  const checks = await service.azurePullStatuses(account.id, {
    repository,
    number: 42,
    projectId,
  });
  expect(checks.statuses[0]).toMatchObject({
    name: 'build',
    genre: 'azure-pipelines',
    state: 'succeeded',
  });
  expect(checks.policies[0]).toMatchObject({
    displayName: 'Minimum number of reviewers',
    status: 'approved',
    isBlocking: true,
  });
  expect(checks.policiesUnavailable).toBe(false);

  policiesForbidden = true;
  const degradedChecks = await service.azurePullStatuses(account.id, {
    repository,
    number: 42,
    projectId,
  });
  expect(degradedChecks.policiesUnavailable).toBe(true);
  expect(degradedChecks.policies).toEqual([]);
});

test('reviewed PR thread actions (general, inline, reply, resolve/reactivate) guard stale revisions and distinguish rejected vs uncertain writes', async () => {
  const { service, account } = await setupAccount('threads-write');
  let prTitle = 'Add Azure DevOps adapter';
  let threadStatus: 'active' | 'fixed' = 'active';
  let postBehavior: 'ok' | 'reject400' | 'fail500' = 'ok';
  let postDispatches = 0;

  server.use(
    http.get(`${repoApi}/pullrequests/42`, () =>
      HttpResponse.json(pullFixture({ title: prTitle })),
    ),
    http.get(`${repoApi}/pullrequests/42/iterations`, () =>
      HttpResponse.json({
        value: [
          {
            id: 1,
            sourceRefCommit: { commitId: sourceSha },
            targetRefCommit: { commitId: targetSha },
          },
        ],
      }),
    ),
    http.get(`${repoApi}/pullrequests/42/iterations/1/changes`, () =>
      HttpResponse.json({
        changeEntries: [{ changeId: 1, changeType: 'edit', item: { path: '/src/app.ts' } }],
      }),
    ),
    http.get(`${repoApi}/pullrequests/42/threads/7`, () =>
      HttpResponse.json({
        id: 7,
        status: threadStatus,
        isDeleted: false,
        comments: [{ id: 1, parentCommentId: 0, content: 'Original', commentType: 'text' }],
      }),
    ),
    http.post(`${repoApi}/pullrequests/42/threads`, async ({ request }) => {
      postDispatches++;
      if (postBehavior === 'reject400')
        return HttpResponse.json({ message: 'Bad request' }, { status: 400 });
      if (postBehavior === 'fail500')
        return HttpResponse.json({ message: 'Server error' }, { status: 500 });
      const body = (await request.json()) as {
        comments: { content: string }[];
        threadContext?: { filePath: string; rightFileStart?: { line: number } };
      };
      return HttpResponse.json(
        {
          id: 99,
          status: 'active',
          isDeleted: false,
          ...(body.threadContext ? { threadContext: body.threadContext } : {}),
          comments: [
            {
              id: 1,
              parentCommentId: 0,
              author: { id: userId, displayName: 'Jane Doe' },
              content: body.comments[0]!.content,
              publishedDate: '2026-10-01T12:00:00Z',
              lastUpdatedDate: '2026-10-01T12:00:00Z',
              commentType: 1,
              isDeleted: false,
            },
          ],
        },
        { status: 200 },
      );
    }),
    http.post(`${repoApi}/pullrequests/42/threads/7/comments`, async ({ request }) => {
      const body = (await request.json()) as { content: string; parentCommentId: number };
      return HttpResponse.json({
        id: 2,
        parentCommentId: body.parentCommentId,
        author: { id: userId, displayName: 'Jane Doe' },
        content: body.content,
        publishedDate: '2026-10-01T12:10:00Z',
        lastUpdatedDate: '2026-10-01T12:10:00Z',
        commentType: 1,
        isDeleted: false,
      });
    }),
    http.patch(`${repoApi}/pullrequests/42/threads/7`, async ({ request }) => {
      const body = (await request.json()) as { status: 'active' | 'fixed' };
      threadStatus = body.status;
      return HttpResponse.json({
        id: 7,
        status: threadStatus,
        isDeleted: false,
        comments: [{ id: 1, parentCommentId: 0, content: 'Original', commentType: 'text' }],
      });
    }),
  );

  // 1. General thread comment
  const generalIntent = {
    repository,
    number: 42,
    action: 'comment' as const,
    body: 'Looks great overall!',
  };
  const generalPreview = await service.previewAzureThreadAction(account.id, generalIntent);
  const created = await service.writeAzureThreadAction(account.id, {
    intent: generalIntent,
    revision: generalPreview.revision,
  });
  expect(created).toMatchObject({ kind: 'created', thread: { id: 99, status: 'active' } });

  // 2. Inline thread comment
  const inlineIntent = {
    repository,
    number: 42,
    action: 'inline' as const,
    iterationId: 1,
    filePath: '/src/app.ts',
    side: 'right' as const,
    line: 2,
    body: 'Nit: rename variable.',
  };
  const inlinePreview = await service.previewAzureThreadAction(account.id, inlineIntent);
  expect(inlinePreview.inline).toMatchObject({ filePath: '/src/app.ts', side: 'right', line: 2 });
  const inlineCreated = await service.writeAzureThreadAction(account.id, {
    intent: inlineIntent,
    revision: inlinePreview.revision,
  });
  expect(inlineCreated).toMatchObject({
    kind: 'created',
    thread: { context: { filePath: '/src/app.ts', rightLine: 2 } },
  });

  // 3. Reply to thread
  const replyIntent = {
    repository,
    number: 42,
    action: 'reply' as const,
    threadId: 7,
    body: 'Fixed in latest push.',
  };
  const replyPreview = await service.previewAzureThreadAction(account.id, replyIntent);
  const replied = await service.writeAzureThreadAction(account.id, {
    intent: replyIntent,
    revision: replyPreview.revision,
  });
  expect(replied).toMatchObject({
    kind: 'replied',
    comment: { id: 2, content: 'Fixed in latest push.' },
  });

  // 4. Resolve & reactivate thread
  const resolveIntent = {
    repository,
    number: 42,
    action: 'status' as const,
    threadId: 7,
    status: 'fixed' as const,
  };
  const resolvePreview = await service.previewAzureThreadAction(account.id, resolveIntent);
  const resolved = await service.writeAzureThreadAction(account.id, {
    intent: resolveIntent,
    revision: resolvePreview.revision,
  });
  expect(resolved).toMatchObject({ kind: 'updated', thread: { id: 7, status: 'fixed' } });

  const reactivateIntent = { ...resolveIntent, status: 'active' as const };
  const reactivatePreview = await service.previewAzureThreadAction(account.id, reactivateIntent);
  const reactivated = await service.writeAzureThreadAction(account.id, {
    intent: reactivateIntent,
    revision: reactivatePreview.revision,
  });
  expect(reactivated).toMatchObject({ kind: 'updated', thread: { id: 7, status: 'active' } });

  // 5. Stale revision aborts BEFORE dispatch!
  const beforeDispatches = postDispatches;
  const stalePreview = await service.previewAzureThreadAction(account.id, generalIntent);
  prTitle = 'Title changed remotely';
  await expect(
    service.writeAzureThreadAction(account.id, {
      intent: generalIntent,
      revision: stalePreview.revision,
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_DISCUSSION' });
  expect(postDispatches).toBe(beforeDispatches);

  // 6. 400 -> PROVIDER_WRITE_REJECTED; 500 -> PROVIDER_WRITE_UNCERTAIN (single dispatch each!)
  const freshPreview = await service.previewAzureThreadAction(account.id, generalIntent);
  postBehavior = 'reject400';
  await expect(
    service.writeAzureThreadAction(account.id, {
      intent: generalIntent,
      revision: freshPreview.revision,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_REJECTED' });
  expect(postDispatches).toBe(beforeDispatches + 1);

  postBehavior = 'fail500';
  await expect(
    service.writeAzureThreadAction(account.id, {
      intent: generalIntent,
      revision: freshPreview.revision,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
  expect(postDispatches).toBe(beforeDispatches + 2);
});

test('reviewed reviewer vote, PR creation, and PR completion enforce preflight checks, stale guards, and policies', async () => {
  const { service, account } = await setupAccount('vote-create-complete');
  let prState = pullFixture();
  let policyStatus: 'approved' | 'rejected' = 'approved';
  let completeBody: Record<string, unknown> | undefined;

  server.use(
    http.get(`${repoApi}/pullrequests/42`, () => HttpResponse.json(prState)),
    http.put(`${repoApi}/pullrequests/42/reviewers/${userId}`, async ({ request }) => {
      const body = (await request.json()) as { vote: number };
      return HttpResponse.json({
        id: userId,
        displayName: 'Jane Doe',
        vote: body.vote,
        isRequired: false,
      });
    }),
    http.get(`${repoApi}/refs`, ({ request }) => {
      const filter = new URL(request.url).searchParams.get('filter');
      if (filter === 'heads/feature/new-pr')
        return HttpResponse.json({
          value: [{ name: 'refs/heads/feature/new-pr', objectId: sourceSha }],
        });
      if (filter === 'heads/main')
        return HttpResponse.json({ value: [{ name: 'refs/heads/main', objectId: targetSha }] });
      return HttpResponse.json({ value: [] });
    }),
    http.post(`${repoApi}/pullrequests`, async ({ request }) => {
      const body = (await request.json()) as {
        sourceRefName: string;
        targetRefName: string;
        title: string;
        description: string;
        isDraft: boolean;
      };
      return HttpResponse.json(
        pullFixture({
          pullRequestId: 55,
          title: body.title,
          description: body.description,
          sourceRefName: body.sourceRefName,
          targetRefName: body.targetRefName,
          isDraft: body.isDraft,
        }),
        { status: 201 },
      );
    }),
    http.get(`${repoApi}/pullrequests/42/statuses`, () => HttpResponse.json({ value: [] })),
    http.get(`${origin}/Contoso%20App/_apis/policy/evaluations`, () =>
      HttpResponse.json({
        value: [
          {
            evaluationId: evalId,
            status: policyStatus,
            configuration: {
              isEnabled: true,
              isBlocking: true,
              type: { displayName: 'Build validation' },
            },
          },
        ],
      }),
    ),
    http.patch(`${repoApi}/pullrequests/42`, async ({ request }) => {
      completeBody = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(
        pullFixture({ status: 'completed', closedDate: '2026-10-02T10:00:00Z' }),
      );
    }),
  );

  // Vote codes: Approve (10), Wait for author (-5), Reject (-10), Reset (0)
  for (const vote of [10, 5, -5, -10, 0] as const) {
    const intent = { repository, number: 42, vote };
    const preview = await service.previewAzurePullVote(account.id, intent);
    const result = await service.submitAzurePullVote(account.id, {
      intent,
      revision: preview.revision,
    });
    expect(result).toMatchObject({ id: userId, vote });
  }

  // Create PR (draft = true)
  const createIntent = {
    repository,
    sourceBranch: 'feature/new-pr',
    targetBranch: 'main',
    title: 'Draft feature PR',
    description: 'Testing draft creation',
    isDraft: true,
  };
  const createPreview = await service.previewAzureCreatePull(account.id, createIntent);
  expect(createPreview).toMatchObject({ sourceCommit: sourceSha, targetCommit: targetSha });
  const createdPr = await service.createAzurePull(account.id, {
    intent: createIntent,
    revision: createPreview.revision,
  });
  expect(createdPr).toMatchObject({ id: 55, title: 'Draft feature PR', isDraft: true });

  // Missing remote branch rejected in preflight
  await expect(
    service.previewAzureCreatePull(account.id, {
      ...createIntent,
      sourceBranch: 'feature/unpushed',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_PULL_BRANCH' });

  // Blocking rejected policy refuses PR completion
  const completeIntent = {
    repository,
    number: 42,
    lastMergeSourceCommit: sourceSha,
    mergeStrategy: 'squash' as const,
    deleteSourceBranch: true,
    mergeCommitMessage: 'Squash Azure PR #42',
  };
  policyStatus = 'rejected';
  await expect(service.previewAzureCompletePull(account.id, completeIntent)).rejects.toMatchObject({
    code: 'PROVIDER_MERGE_STATE',
  });

  // Draft PR cannot be completed
  policyStatus = 'approved';
  prState = pullFixture({ isDraft: true });
  await expect(service.previewAzureCompletePull(account.id, completeIntent)).rejects.toMatchObject({
    code: 'PROVIDER_MERGE_STATE',
  });

  // Valid completion sends exact Azure DevOps completionOptions & lastMergeSourceCommit
  prState = pullFixture({ isDraft: false });
  const completePreview = await service.previewAzureCompletePull(account.id, completeIntent);
  const completed = await service.completeAzurePull(account.id, {
    intent: completeIntent,
    revision: completePreview.revision,
  });
  expect(completed).toMatchObject({ id: 42, status: 'completed' });
  expect(completeBody).toEqual({
    status: 'completed',
    lastMergeSourceCommit: { commitId: sourceSha },
    completionOptions: {
      mergeStrategy: 'squash',
      deleteSourceBranch: true,
      mergeCommitMessage: 'Squash Azure PR #42',
    },
  });
});

test('self-hosted Azure DevOps Server PR diffs enforce 512 KiB size bounds on both Content-Length and chunked streams', async () => {
  const dir = join(root, 'self-hosted-diffs');
  const service = new ProviderService(dir, new ProviderVault(dir, protection()));
  const serverOrigin = 'https://ado.example.test/tfs/DefaultCollection';
  const serverRepoApi = `${serverOrigin}/Contoso%20App/_apis/git/repositories/${repoId}`;

  server.use(
    http.get(`${serverOrigin}/_apis/connectionData`, () =>
      HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Jane OnPrem' } }),
    ),
    http.get(`${serverRepoApi}/pullrequests/42/iterations`, () =>
      HttpResponse.json({
        value: [
          {
            id: 1,
            sourceRefCommit: { commitId: sourceSha },
            targetRefCommit: { commitId: targetSha },
            commonRefCommit: { commitId: targetSha },
          },
        ],
      }),
    ),
    http.get(`${serverRepoApi}/items`, ({ request }) => {
      const path = new URL(request.url).searchParams.get('path');
      if (path === '/src/huge-cl.txt') return HttpResponse.text('x'.repeat(512 * 1024 + 10));
      if (path === '/src/huge-stream.txt') {
        const chunk = new Uint8Array(64 * 1024).fill(0x78);
        let sent = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent < 9) {
              sent++;
              controller.enqueue(chunk);
            } else controller.close();
          },
        });
        return new HttpResponse(stream, {
          headers: { 'content-type': 'text/plain', 'transfer-encoding': 'chunked' },
        });
      }
      return HttpResponse.text('ok\n');
    }),
  );

  const account = (
    await service.connect({ provider: 'azure', origin: serverOrigin, token: 'onprem-pat' })
  ).accounts[0]!;

  const hugeByHeader = await service.azurePullFileDiff(account.id, {
    repository,
    number: 42,
    iterationId: 1,
    path: '/src/huge-cl.txt',
    previousPath: null,
    changeType: 'modified',
    sourceCommit: sourceSha,
    baseCommit: targetSha,
  });
  expect(hugeByHeader.tooLarge).toBe(true);
  expect(hugeByHeader.text).toBe('');

  const hugeByStream = await service.azurePullFileDiff(account.id, {
    repository,
    number: 42,
    iterationId: 1,
    path: '/src/huge-stream.txt',
    previousPath: null,
    changeType: 'modified',
    sourceCommit: sourceSha,
    baseCommit: targetSha,
  });
  expect(hugeByStream.tooLarge).toBe(true);
  expect(hugeByStream.text).toBe('');
});
