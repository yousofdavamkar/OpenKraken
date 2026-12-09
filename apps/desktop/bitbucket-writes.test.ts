import { afterAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import {
  bitbucketCommentFixture,
  bitbucketPullFixture,
  bitbucketRepositoryFixture,
  bitbucketUserFixture,
} from '../../tests/bitbucket-fixtures.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';
import { requestSchema, resultSchema, serviceRequestSchema } from '@openkraken/ipc-contract';

const root = await mkdtemp(join(tmpdir(), 'openkraken-bitbucket-writes-'));
const server = providerServer();
const api = 'https://api.bitbucket.org/2.0';
const repository = { owner: 'team', name: 'project' };

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function setup(name: string) {
  const directory = join(root, name);
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  server.use(
    http.get(`${api}/user`, () => HttpResponse.json(bitbucketUserFixture)),
    http.get(`${api}/repositories/team/project`, () =>
      HttpResponse.json(bitbucketRepositoryFixture),
    ),
  );
  const account = (
    await service.connect({
      provider: 'bitbucket',
      origin: 'https://bitbucket.org',
      token: 'bb-write-secret',
    })
  ).accounts[0]!;
  return { service, account };
}

test('Bitbucket Cloud PR comments support general, reply, single/multi-line inline, edit and delete with preflight checks and strict IPC', async () => {
  const { service, account } = await setup('comments');
  const pull = bitbucketPullFixture(1);
  const spec = `contributor/fork:${pull.source.commit.hash}..${pull.destination.commit.hash}`;
  const diffText = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1,3 +1,4 @@',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 20;',
    '+const c = 30;',
    ' export { a, b };',
  ].join('\n');
  const receivedBodies: unknown[] = [];
  const otherUser = {
    uuid: '{10000000-0000-4000-8000-000000000099}',
    display_name: 'Other Person',
  };
  server.use(
    http.get(`${api}/repositories/team/project/pullrequests/1`, () => HttpResponse.json(pull)),
    http.get(`${api}/repositories/team/project/pullrequests/1/comments/10`, () =>
      HttpResponse.json({ ...bitbucketCommentFixture(10), user: bitbucketUserFixture }),
    ),
    http.get(`${api}/repositories/team/project/pullrequests/1/comments/11`, () =>
      HttpResponse.json({ ...bitbucketCommentFixture(11), user: otherUser }),
    ),
    http.get(
      `${api}/repositories/team/project/pullrequests/1/diffstat`,
      () =>
        new HttpResponse(null, {
          status: 302,
          headers: {
            Location: `${api}/repositories/team/project/diffstat/${spec}?topic=true&from_pullrequest_id=1`,
          },
        }),
    ),
    http.get(`${api}/repositories/team/project/diffstat/${spec}`, () =>
      HttpResponse.json({
        page: 1,
        values: [
          {
            status: 'modified',
            old: { path: 'src/app.ts' },
            new: { path: 'src/app.ts' },
            lines_added: 2,
            lines_removed: 1,
          },
        ],
      }),
    ),
    http.get(
      `${api}/repositories/team/project/pullrequests/1/diff`,
      () =>
        new HttpResponse(null, {
          status: 302,
          headers: {
            Location: `${api}/repositories/team/project/diff/${spec}?topic=true&from_pullrequest_id=1`,
          },
        }),
    ),
    http.get(
      `${api}/repositories/team/project/diff/${spec}`,
      () => new HttpResponse(diffText, { headers: { 'Content-Type': 'text/plain' } }),
    ),
    http.post(`${api}/repositories/team/project/pullrequests/1/comments`, async ({ request }) => {
      const body = (await request.json()) as {
        content: { raw: string };
        parent?: { id: number };
        inline?: {
          path: string;
          from?: number;
          to?: number;
          start_from?: number;
          start_to?: number;
        };
      };
      receivedBodies.push(body);
      return HttpResponse.json(
        {
          ...bitbucketCommentFixture(50 + receivedBodies.length),
          content: body.content,
          parent: body.parent ?? null,
          inline: body.inline ?? null,
        },
        { status: 201 },
      );
    }),
    http.put(`${api}/repositories/team/project/pullrequests/1/comments/10`, async ({ request }) => {
      const body = (await request.json()) as { content: { raw: string } };
      receivedBodies.push(body);
      return HttpResponse.json({ ...bitbucketCommentFixture(10), content: body.content });
    }),
    http.delete(
      `${api}/repositories/team/project/pullrequests/1/comments/10`,
      () => new HttpResponse(null, { status: 204 }),
    ),
  );

  // General comment
  const generalIntent = {
    action: 'comment' as const,
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    body: 'Looks good!',
  };
  const req = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerBitbucketCommentPreview' as const,
    accountId: account.id,
    options: generalIntent,
  };
  expect(requestSchema.safeParse(req).success).toBe(true);
  expect(serviceRequestSchema.safeParse(req).success).toBe(false);

  const generalPreview = await service.previewBitbucketComment(account.id, generalIntent);
  const generalWritten = await service.writeBitbucketComment(account.id, {
    intent: generalIntent,
    revision: generalPreview.revision,
  });
  expect(generalWritten).toMatchObject({ kind: 'created', comment: { body: 'Looks good!' } });
  expect(
    resultSchema.safeParse({ kind: 'providerBitbucketCommentWritten', result: generalWritten })
      .success,
  ).toBe(true);

  // Reply to existing comment
  const replyIntent = {
    action: 'reply' as const,
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    parentId: 10,
    body: 'Replying here',
  };
  const replyPreview = await service.previewBitbucketComment(account.id, replyIntent);
  const replyWritten = await service.writeBitbucketComment(account.id, {
    intent: replyIntent,
    revision: replyPreview.revision,
  });
  expect(replyWritten).toMatchObject({
    kind: 'created',
    comment: { parentId: 10, body: 'Replying here' },
  });

  // Multi-line inline comment
  const inlineIntent = {
    action: 'inline' as const,
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    revision: {
      repositoryId: bitbucketRepositoryFixture.uuid,
      sourceRepositoryId: pull.source.repository.uuid,
      sourceCommit: pull.source.commit.hash,
      destinationCommit: pull.destination.commit.hash,
    },
    page: 1,
    inline: { path: 'src/app.ts', oldLine: null, newLine: 3, newStart: 2 },
    body: 'Multi-line suggestion',
  };
  const inlinePreview = await service.previewBitbucketComment(account.id, inlineIntent);
  expect(inlinePreview.inline?.text).toContain('+const b = 20;');
  expect(inlinePreview.inline?.text).toContain('+const c = 30;');
  const inlineWritten = await service.writeBitbucketComment(account.id, {
    intent: inlineIntent,
    revision: inlinePreview.revision,
  });
  expect(inlineWritten).toMatchObject({
    kind: 'created',
    comment: { inline: { path: 'src/app.ts', newLine: 3, newStart: 2 } },
  });

  // Edit own comment
  const editIntent = {
    action: 'edit' as const,
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    commentId: 10,
    body: 'Updated comment',
  };
  const editPreview = await service.previewBitbucketComment(account.id, editIntent);
  const editWritten = await service.writeBitbucketComment(account.id, {
    intent: editIntent,
    revision: editPreview.revision,
  });
  expect(editWritten).toMatchObject({
    kind: 'updated',
    comment: { id: 10, body: 'Updated comment' },
  });

  // Delete own comment
  const deleteIntent = {
    action: 'delete' as const,
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    commentId: 10,
  };
  const deletePreview = await service.previewBitbucketComment(account.id, deleteIntent);
  const deleteWritten = await service.writeBitbucketComment(account.id, {
    intent: deleteIntent,
    revision: deletePreview.revision,
  });
  expect(deleteWritten).toEqual({ kind: 'deleted', commentId: 10 });

  // Refuse editing or deleting another user's comment
  await expect(
    service.previewBitbucketComment(account.id, { ...editIntent, commentId: 11 }),
  ).rejects.toMatchObject({ code: 'PROVIDER_COMMENT_PERMISSION' });
  await expect(
    service.previewBitbucketComment(account.id, { ...deleteIntent, commentId: 11 }),
  ).rejects.toMatchObject({ code: 'PROVIDER_COMMENT_PERMISSION' });

  // Refuse stale revision
  await expect(
    service.writeBitbucketComment(account.id, {
      intent: generalIntent,
      revision: '0'.repeat(64),
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_COMMENT' });
});

test('Bitbucket Cloud PR reviews support approve, unapprove, request changes and remove change request with stale-commit guard', async () => {
  const { service, account } = await setup('reviews');
  let state: 'approved' | 'changes_requested' | null = null;
  let commit = '1'.repeat(40);
  const makePull = () => ({
    ...bitbucketPullFixture(1),
    source: { ...bitbucketPullFixture(1).source, commit: { hash: commit } },
    participants: state
      ? [
          {
            user: bitbucketUserFixture,
            role: 'REVIEWER',
            approved: state === 'approved',
            state,
            participated_on: '2026-10-02T12:00:00+00:00',
          },
        ]
      : [],
  });
  server.use(
    http.get(`${api}/repositories/team/project/pullrequests/1`, () =>
      HttpResponse.json(makePull()),
    ),
    http.post(`${api}/repositories/team/project/pullrequests/1/approve`, () => {
      state = 'approved';
      return HttpResponse.json({
        user: bitbucketUserFixture,
        approved: true,
        state: 'approved',
      });
    }),
    http.delete(`${api}/repositories/team/project/pullrequests/1/approve`, () => {
      state = null;
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${api}/repositories/team/project/pullrequests/1/request-changes`, () => {
      state = 'changes_requested';
      return HttpResponse.json({
        user: bitbucketUserFixture,
        approved: false,
        state: 'changes_requested',
      });
    }),
    http.delete(`${api}/repositories/team/project/pullrequests/1/request-changes`, () => {
      state = null;
      return new HttpResponse(null, { status: 204 });
    }),
  );

  // Approve -> Unapprove -> Request changes -> Remove change request
  for (const action of [
    'approve',
    'unapprove',
    'request_changes',
    'remove_change_request',
  ] as const) {
    const intent = {
      repository,
      number: 1,
      repositoryId: bitbucketRepositoryFixture.uuid,
      sourceCommit: commit,
      action,
    };
    const preview = await service.previewBitbucketReview(account.id, intent);
    const written = await service.writeBitbucketReview(account.id, {
      intent,
      revision: preview.revision,
    });
    expect(written.action).toBe(action);
    expect(written.pullRequest?.number).toBe(1);
  }

  // Stale commit blocks review write
  const intent = {
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    sourceCommit: commit,
    action: 'approve' as const,
  };
  const preview = await service.previewBitbucketReview(account.id, intent);
  commit = '9'.repeat(40);
  await expect(
    service.writeBitbucketReview(account.id, { intent, revision: preview.revision }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_APPROVAL' });
});

test('Bitbucket Cloud PR creation supports same-repo and fork branches, draft and close_source_branch with stale-branch checks', async () => {
  const { service, account } = await setup('create');
  const forkRepo = {
    uuid: '{20000000-0000-4000-8000-000000000002}',
    full_name: 'contributor/fork',
  };
  let headHash = '1'.repeat(40);
  let lastPayload: Record<string, unknown> | undefined;
  server.use(
    http.get(`${api}/repositories/contributor/fork`, () => HttpResponse.json(forkRepo)),
    http.get(`${api}/repositories/contributor/fork/refs/branches/feature`, () =>
      HttpResponse.json({ name: 'feature', target: { hash: headHash } }),
    ),
    http.get(`${api}/repositories/team/project/refs/branches/main`, () =>
      HttpResponse.json({ name: 'main', target: { hash: '2'.repeat(40) } }),
    ),
    http.post(`${api}/repositories/team/project/pullrequests`, async ({ request }) => {
      lastPayload = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(
        {
          ...bitbucketPullFixture(9),
          title: lastPayload.title,
          description: lastPayload.description,
          draft: lastPayload.draft,
          close_source_branch: lastPayload.close_source_branch,
        },
        { status: 201 },
      );
    }),
  );

  const intent = {
    repository,
    source: { owner: 'contributor', name: 'fork' },
    head: 'feature',
    base: 'main',
    title: 'Add feature from fork',
    body: 'Detailed description',
    closeSourceBranch: true,
    draft: true,
  };
  const preview = await service.previewBitbucketPull(account.id, intent);
  expect(preview).toMatchObject({
    head: '1'.repeat(40),
    base: '2'.repeat(40),
    sourceRepositoryId: forkRepo.uuid,
    targetRepositoryId: bitbucketRepositoryFixture.uuid,
  });

  const created = await service.createBitbucketPull(account.id, {
    intent,
    revision: preview.revision,
  });
  expect(created).toMatchObject({ number: 9, title: 'Add feature from fork', draft: true });
  expect(lastPayload).toMatchObject({
    close_source_branch: true,
    draft: true,
    source: { branch: { name: 'feature' }, repository: { full_name: 'contributor/fork' } },
    destination: { branch: { name: 'main' } },
  });

  // Stale branch commit rejects create
  headHash = '3'.repeat(40);
  await expect(
    service.createBitbucketPull(account.id, { intent, revision: preview.revision }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_CREATION' });
});

test('Bitbucket Cloud PR merge verifies mergeability, supports strategies and maps ambiguous outcomes to PROVIDER_WRITE_UNCERTAIN without retrying', async () => {
  const { service, account } = await setup('merge');
  const pull = bitbucketPullFixture(1);
  let blocking = false;
  let mergeStatus = 200;
  let mergeDispatches = 0;
  let lastPayload: Record<string, unknown> | undefined;
  server.use(
    http.get(`${api}/repositories/team/project/pullrequests/1`, () => HttpResponse.json(pull)),
    http.get(`${api}/repositories/team/project/pullrequests/1/mergeability/checks`, () =>
      HttpResponse.json({
        size: 1,
        values: [
          {
            type: 'git_mergeability_check',
            status: blocking ? 'FAILED' : 'PASSED',
            required: true,
            blocking,
            reason: blocking ? 'conflicts' : 'clean',
          },
        ],
      }),
    ),
    http.post(`${api}/repositories/team/project/pullrequests/1/merge`, async ({ request }) => {
      mergeDispatches++;
      lastPayload = (await request.json()) as Record<string, unknown>;
      if (mergeStatus === 202)
        return HttpResponse.json({ task_status: 'PENDING' }, { status: 202 });
      if (mergeStatus === 409)
        return HttpResponse.json({ error: { message: 'bb-write-secret' } }, { status: 409 });
      if (mergeStatus === 502)
        return HttpResponse.json({ error: { message: 'bb-write-secret' } }, { status: 502 });
      return HttpResponse.json({
        ...pull,
        state: 'MERGED',
        merge_commit: { hash: 'f'.repeat(40) },
      });
    }),
  );

  // Blocked check refuses preview
  blocking = true;
  const intent = {
    repository,
    number: 1,
    repositoryId: bitbucketRepositoryFixture.uuid,
    sourceCommit: pull.source.commit.hash,
    destinationCommit: pull.destination.commit.hash,
    strategy: 'squash' as const,
    closeSourceBranch: true,
    message: 'Squash merge commit',
  };
  await expect(service.previewBitbucketMerge(account.id, intent)).rejects.toMatchObject({
    code: 'PROVIDER_MERGE_STATE',
  });

  // Successful squash merge
  blocking = false;
  const preview = await service.previewBitbucketMerge(account.id, intent);
  const merged = await service.mergeBitbucketPull(account.id, {
    intent,
    revision: preview.revision,
  });
  expect(merged).toMatchObject({
    pullRequest: { number: 1, state: 'merged' },
    mergeCommit: 'f'.repeat(40),
  });
  expect(lastPayload).toEqual({
    type: 'pullrequest',
    merge_strategy: 'squash',
    close_source_branch: true,
    message: 'Squash merge commit',
  });

  // 202 async merge task -> PROVIDER_WRITE_UNCERTAIN, single dispatch
  mergeStatus = 202;
  mergeDispatches = 0;
  await expect(
    service.mergeBitbucketPull(account.id, { intent, revision: preview.revision }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
  expect(mergeDispatches).toBe(1);

  // 409 conflict -> PROVIDER_WRITE_REJECTED without echoing secret
  mergeStatus = 409;
  mergeDispatches = 0;
  await expect(
    service.mergeBitbucketPull(account.id, { intent, revision: preview.revision }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_WRITE_REJECTED',
    message: expect.not.stringContaining('bb-write-secret'),
  });
  expect(mergeDispatches).toBe(1);

  // 502 gateway error -> PROVIDER_WRITE_UNCERTAIN without echoing secret
  mergeStatus = 502;
  mergeDispatches = 0;
  await expect(
    service.mergeBitbucketPull(account.id, { intent, revision: preview.revision }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_WRITE_UNCERTAIN',
    message: expect.not.stringContaining('bb-write-secret'),
  });
  expect(mergeDispatches).toBe(1);
});
