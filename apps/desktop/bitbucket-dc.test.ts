import { afterAll, expect, test } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import {
  bitbucketDcCommentFixture,
  bitbucketDcProjectFixture,
  bitbucketDcPullFixture,
  bitbucketDcRepoFixture,
  bitbucketDcUserFixture,
} from '../../tests/bitbucket-fixtures.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';
import { requestSchema, resultSchema, serviceRequestSchema } from '@openkraken/ipc-contract';

const root = await mkdtemp(join(tmpdir(), 'openkraken-bitbucket-dc-'));
const server = providerServer();
const origin = 'https://bitbucket.corp.example';
const api = `${origin}/rest/api/latest`;
const repository = { owner: 'PROJ', name: 'app' };

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function setup(name: string) {
  const directory = join(root, name);
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  server.use(
    http.get(`${api}/application-properties`, ({ request }) => {
      if (request.headers.get('authorization') !== 'Bearer dc-pat-secret')
        return new HttpResponse(null, { status: 401 });
      return HttpResponse.json(
        { version: '9.4.0', displayName: 'Bitbucket' },
        { headers: { 'X-AUSERNAME': bitbucketDcUserFixture.name } },
      );
    }),
    http.get(`${api}/users/dcuser`, () => HttpResponse.json(bitbucketDcUserFixture)),
    http.get(`${api}/projects/PROJ/repos/app`, () => HttpResponse.json(bitbucketDcRepoFixture)),
  );
  const account = (
    await service.connect({
      provider: 'bitbucket-dc',
      origin,
      token: 'dc-pat-secret',
    })
  ).accounts[0]!;
  return { service, account, directory };
}

test('Bitbucket Data Center validates PAT via application-properties + X-AUSERNAME, lists projects/repos and builds /scm Git credentials', async () => {
  const { service, account, directory } = await setup('connect');
  expect(account).toMatchObject({
    provider: 'bitbucket-dc',
    origin,
    providerUserId: '42',
    login: 'dcuser',
  });
  expect(await readFile(join(directory, 'provider-accounts.json'), 'utf8')).not.toContain(
    'dc-pat-secret',
  );

  // Missing X-AUSERNAME header is rejected as unauthenticated
  server.use(
    http.get(`${api}/application-properties`, () =>
      HttpResponse.json({ version: '9.4.0', displayName: 'Bitbucket' }),
    ),
  );
  await expect(service.verify(account.id)).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });

  // Restore auth & test projects/repositories + Git credential
  server.use(
    http.get(`${api}/application-properties`, () =>
      HttpResponse.json(
        { version: '9.4.0', displayName: 'Bitbucket' },
        { headers: { 'X-AUSERNAME': bitbucketDcUserFixture.name } },
      ),
    ),
    http.get(`${api}/projects`, () =>
      HttpResponse.json({ isLastPage: true, values: [bitbucketDcProjectFixture] }),
    ),
    http.get(`${api}/repos`, () =>
      HttpResponse.json({ isLastPage: true, values: [bitbucketDcRepoFixture] }),
    ),
    http.get(`${api}/projects/PROJ/repos`, () =>
      HttpResponse.json({ isLastPage: true, values: [bitbucketDcRepoFixture] }),
    ),
  );

  const projects = await service.bitbucketDcProjects(account.id, 1);
  expect(projects.projects).toEqual([
    { id: '100', key: 'PROJ', name: 'Core Project', description: 'Data Center project' },
  ]);
  const allRepos = await service.repositories(account.id, 1);
  expect(allRepos.repositories[0]).toMatchObject({
    id: '200',
    owner: 'PROJ',
    name: 'app',
    cloneUrl: `${origin}/scm/PROJ/app.git`,
  });
  const projRepos = await service.bitbucketDcRepositories(account.id, {
    projectKey: 'PROJ',
    page: 1,
  });
  expect(projRepos.repositories[0]!.cloneUrl).toBe(`${origin}/scm/PROJ/app.git`);

  // Git credential accepts canonical /scm/KEY/slug.git and rejects non-/scm URLs
  expect(await service.gitCredential(account.id, `${origin}/scm/PROJ/app.git`)).toEqual({
    url: `${origin}/scm/PROJ/app.git`,
    username: 'dcuser',
    password: 'dc-pat-secret',
  });
  await expect(service.gitCredential(account.id, `${origin}/PROJ/app.git`)).rejects.toMatchObject({
    code: 'PROVIDER_CLONE_URL',
  });
  await expect(
    service.gitCredential(account.id, 'https://other.example/scm/PROJ/app.git'),
  ).rejects.toMatchObject({ code: 'PROVIDER_CLONE_URL' });
});

test('Bitbucket Data Center browses PRs, details, changes, JSON/text diffs, comments and mergeability', async () => {
  const { service, account } = await setup('reads');
  const pull = bitbucketDcPullFixture(5);
  server.use(
    http.get(`${api}/projects/PROJ/repos/app/pull-requests`, ({ request }) => {
      const url = new URL(request.url);
      expect(url.searchParams.get('state')).toBe('OPEN');
      return HttpResponse.json({ isLastPage: true, values: [pull] });
    }),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5`, () => HttpResponse.json(pull)),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/changes`, () =>
      HttpResponse.json({
        isLastPage: true,
        values: [
          {
            path: { toString: 'src/index.ts' },
            srcPath: { toString: 'src/old.ts' },
            type: 'MOVE',
          },
        ],
      }),
    ),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/diff/src/index.ts`, () =>
      HttpResponse.json({
        diffs: [
          {
            source: { toString: 'src/old.ts' },
            destination: { toString: 'src/index.ts' },
            hunks: [
              {
                sourceLine: 1,
                sourceSpan: 1,
                destinationLine: 1,
                destinationSpan: 2,
                segments: [
                  { type: 'REMOVED', lines: [{ line: 'oldLine();' }] },
                  { type: 'ADDED', lines: [{ line: 'newLine();' }, { line: 'extraLine();' }] },
                ],
              },
            ],
          },
        ],
      }),
    ),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/activities`, () =>
      HttpResponse.json({
        isLastPage: true,
        values: [
          {
            id: 500,
            action: 'COMMENTED',
            commentAnchor: {
              path: 'src/index.ts',
              line: 2,
              lineType: 'ADDED',
              fileType: 'TO',
            },
            comment: {
              ...bitbucketDcCommentFixture(10),
              comments: [bitbucketDcCommentFixture(11)],
            },
          },
        ],
      }),
    ),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/merge`, () =>
      HttpResponse.json({ canMerge: true, conflicted: false, outcome: 'CLEAN', vetoes: [] }),
    ),
  );

  const list = await service.pullRequests(account.id, { repository, state: 'open', page: 1 });
  expect(list.pullRequests[0]).toMatchObject({
    number: 5,
    state: 'open',
    url: `${origin}/projects/PROJ/repos/app/pull-requests/5`,
  });
  await expect(
    service.pullRequests(account.id, { repository, state: 'superseded', page: 1 }),
  ).rejects.toMatchObject({ code: 'PROVIDER_UNSUPPORTED' });

  const detail = await service.bitbucketDcPullRequest(account.id, { repository, number: 5 });
  expect(detail).toMatchObject({
    provider: 'bitbucket-dc',
    version: 3,
    repositoryId: '200',
    source: { branch: 'feature', commit: 'a'.repeat(40) },
    destination: { branch: 'main', commit: 'b'.repeat(40) },
  });
  expect(
    resultSchema.safeParse({ kind: 'providerBitbucketDcPullRequest', pullRequest: detail }).success,
  ).toBe(true);

  const revision = {
    repositoryId: '200',
    sourceCommit: 'a'.repeat(40),
    destinationCommit: 'b'.repeat(40),
  };
  const files = await service.bitbucketDcPullFiles(account.id, {
    repository,
    number: 5,
    revision,
    page: 1,
  });
  expect(files.files[0]).toMatchObject({
    path: 'src/index.ts',
    previousPath: 'src/old.ts',
    status: 'renamed',
  });

  const diff = await service.bitbucketDcPullDiff(account.id, {
    repository,
    number: 5,
    revision,
    page: 1,
    path: 'src/index.ts',
  });
  expect(diff.text).toContain('+newLine();');
  expect(diff.text).toContain('-oldLine();');

  const comments = await service.bitbucketDcPullComments(account.id, {
    repository,
    number: 5,
    repositoryId: '200',
    page: 1,
  });
  expect(comments.comments.map((c) => [c.id, c.parentId])).toEqual([
    [10, null],
    [11, 10],
  ]);
  expect(comments.comments[0]!.inline).toMatchObject({ path: 'src/index.ts', newLine: 2 });

  const mergeability = await service.bitbucketDcPullMergeability(account.id, {
    repository,
    number: 5,
  });
  expect(mergeability).toEqual({
    canMerge: true,
    conflicted: false,
    outcome: 'CLEAN',
    vetoes: [],
  });
});

test('Bitbucket Data Center supports reviewed comment, review, create PR and merge PR with optimistic version checks', async () => {
  const { service, account } = await setup('writes');
  let pull = bitbucketDcPullFixture(5);
  let mergeStatus = 200;
  let mergeCalls = 0;
  server.use(
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5`, () => HttpResponse.json(pull)),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/comments/10`, () =>
      HttpResponse.json(bitbucketDcCommentFixture(10)),
    ),
    http.post(`${api}/projects/PROJ/repos/app/pull-requests/5/comments`, async ({ request }) => {
      const body = (await request.json()) as { text: string; parent?: { id: number } };
      return HttpResponse.json(
        { ...bitbucketDcCommentFixture(22), text: body.text },
        { status: 201 },
      );
    }),
    http.put(`${api}/projects/PROJ/repos/app/pull-requests/5/comments/10`, async ({ request }) => {
      const body = (await request.json()) as { version: number; text: string };
      expect(body.version).toBe(1);
      return HttpResponse.json({ ...bitbucketDcCommentFixture(10), version: 2, text: body.text });
    }),
    http.delete(`${api}/projects/PROJ/repos/app/pull-requests/5/comments/10`, ({ request }) => {
      expect(new URL(request.url).searchParams.get('version')).toBe('1');
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(
      `${api}/projects/PROJ/repos/app/pull-requests/5/participants/dcuser`,
      async ({ request }) => {
        const body = (await request.json()) as { status: 'APPROVED' | 'UNAPPROVED' | 'NEEDS_WORK' };
        pull = {
          ...pull,
          reviewers: [
            {
              user: bitbucketDcUserFixture,
              role: 'REVIEWER',
              approved: body.status === 'APPROVED',
              status: body.status,
            },
          ],
        };
        return HttpResponse.json(pull.reviewers[0]);
      },
    ),
    http.get(`${api}/projects/PROJ/repos/app/branches`, ({ request }) => {
      const filter = new URL(request.url).searchParams.get('filterText');
      return HttpResponse.json({
        isLastPage: true,
        values: [
          {
            id: `refs/heads/${filter}`,
            displayId: filter,
            latestCommit: filter === 'feature' ? 'a'.repeat(40) : 'b'.repeat(40),
          },
        ],
      });
    }),
    http.post(`${api}/projects/PROJ/repos/app/pull-requests`, async ({ request }) => {
      const body = (await request.json()) as { title: string; description: string; draft: boolean };
      return HttpResponse.json(
        {
          ...bitbucketDcPullFixture(12),
          title: body.title,
          description: body.description,
          draft: body.draft,
        },
        { status: 201 },
      );
    }),
    http.get(`${api}/projects/PROJ/repos/app/pull-requests/5/merge`, () =>
      HttpResponse.json({ canMerge: true, conflicted: false, outcome: 'CLEAN', vetoes: [] }),
    ),
    http.post(`${api}/projects/PROJ/repos/app/pull-requests/5/merge`, async ({ request }) => {
      mergeCalls++;
      expect(new URL(request.url).searchParams.get('version')).toBe('3');
      if (mergeStatus === 502) return new HttpResponse('dc-pat-secret', { status: 502 });
      const body = (await request.json()) as { strategyId: string; version: number };
      expect(body.strategyId).toBe('squash');
      return HttpResponse.json({ ...pull, state: 'MERGED', version: 4 });
    }),
  );

  // Strict IPC schema check
  const mergeReq = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerBitbucketDcMergePreview' as const,
    accountId: account.id,
    options: {
      repository,
      number: 5,
      repositoryId: '200',
      version: 3,
      sourceCommit: 'a'.repeat(40),
      destinationCommit: 'b'.repeat(40),
      strategy: 'squash' as const,
      closeSourceBranch: false,
    },
  };
  expect(requestSchema.safeParse(mergeReq).success).toBe(true);
  expect(serviceRequestSchema.safeParse(mergeReq).success).toBe(false);

  // Comment, edit, delete
  const cIntent = {
    action: 'comment' as const,
    repository,
    number: 5,
    repositoryId: '200',
    body: 'Ship it!',
  };
  const cPrev = await service.previewBitbucketDcComment(account.id, cIntent);
  expect(
    await service.writeBitbucketDcComment(account.id, {
      intent: cIntent,
      revision: cPrev.revision,
    }),
  ).toMatchObject({ kind: 'created', comment: { body: 'Ship it!' } });

  const eIntent = {
    action: 'edit' as const,
    repository,
    number: 5,
    repositoryId: '200',
    commentId: 10,
    body: 'Edited DC comment',
  };
  const ePrev = await service.previewBitbucketDcComment(account.id, eIntent);
  expect(
    await service.writeBitbucketDcComment(account.id, {
      intent: eIntent,
      revision: ePrev.revision,
    }),
  ).toMatchObject({ kind: 'updated', comment: { id: 10, body: 'Edited DC comment' } });

  const dIntent = {
    action: 'delete' as const,
    repository,
    number: 5,
    repositoryId: '200',
    commentId: 10,
  };
  const dPrev = await service.previewBitbucketDcComment(account.id, dIntent);
  expect(
    await service.writeBitbucketDcComment(account.id, {
      intent: dIntent,
      revision: dPrev.revision,
    }),
  ).toEqual({ kind: 'deleted', commentId: 10 });

  // Review approve + unapprove
  const approveIntent = {
    repository,
    number: 5,
    repositoryId: '200',
    sourceCommit: 'a'.repeat(40),
    action: 'approve' as const,
  };
  const rPrev = await service.previewBitbucketDcReview(account.id, approveIntent);
  expect(
    await service.writeBitbucketDcReview(account.id, {
      intent: approveIntent,
      revision: rPrev.revision,
    }),
  ).toMatchObject({ action: 'approve', approved: true, status: 'APPROVED' });

  // Create PR
  const createIntent = {
    repository,
    source: repository,
    head: 'feature',
    base: 'main',
    title: 'New DC PR',
    body: 'Body text',
    closeSourceBranch: false,
    draft: false,
  };
  const createPrev = await service.previewBitbucketDcPull(account.id, createIntent);
  expect(
    await service.createBitbucketDcPull(account.id, {
      intent: createIntent,
      revision: createPrev.revision,
    }),
  ).toMatchObject({ number: 12, title: 'New DC PR', state: 'open' });

  // Merge PR + uncertain failure check
  const mPrev = await service.previewBitbucketDcMerge(account.id, mergeReq.options);
  expect(
    await service.mergeBitbucketDcPull(account.id, {
      intent: mergeReq.options,
      revision: mPrev.revision,
    }),
  ).toMatchObject({ pullRequest: { number: 5, state: 'merged' } });

  mergeStatus = 502;
  mergeCalls = 0;
  await expect(
    service.mergeBitbucketDcPull(account.id, {
      intent: mergeReq.options,
      revision: mPrev.revision,
    }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_WRITE_UNCERTAIN',
    message: expect.not.stringContaining('dc-pat-secret'),
  });
  expect(mergeCalls).toBe(1);

  // Optimistic version mismatch blocks merge
  pull = { ...pull, version: 4 };
  await expect(
    service.mergeBitbucketDcPull(account.id, {
      intent: mergeReq.options,
      revision: mPrev.revision,
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_MERGE' });
});
