import { afterAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import {
  bitbucketIssueCommentFixture,
  bitbucketIssueFixture,
  bitbucketRepositoryFixture,
  bitbucketUserFixture,
} from '../../tests/bitbucket-fixtures.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';
import { requestSchema, resultSchema, serviceRequestSchema } from '@openkraken/ipc-contract';

const root = await mkdtemp(join(tmpdir(), 'openkraken-bitbucket-issues-'));
const server = providerServer();
const api = 'https://api.bitbucket.org/2.0';
const repository = { owner: 'team', name: 'project' };

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function setup(name: string, hasIssues = true) {
  const directory = join(root, name);
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  server.use(
    http.get(`${api}/user`, () => HttpResponse.json(bitbucketUserFixture)),
    http.get(`${api}/repositories/team/project`, () =>
      HttpResponse.json({ ...bitbucketRepositoryFixture, has_issues: hasIssues }),
    ),
  );
  const account = (
    await service.connect({
      provider: 'bitbucket',
      origin: 'https://bitbucket.org',
      token: 'bb-issue-secret',
    })
  ).accounts[0]!;
  return { service, account };
}

test('Bitbucket Cloud issues list with state filters, paging, details and chronological comments', async () => {
  const { service, account } = await setup('read');
  const seenQueries: (string | null)[] = [];
  server.use(
    http.get(`${api}/repositories/team/project/issues`, ({ request }) => {
      const url = new URL(request.url);
      seenQueries.push(url.searchParams.get('q'));
      const page = Number(url.searchParams.get('page'));
      const closedFilter = url.searchParams.get('q')?.includes('"resolved"');
      return HttpResponse.json({
        page,
        values: [
          {
            ...bitbucketIssueFixture(page),
            state: closedFilter ? 'resolved' : 'on hold',
          },
        ],
        ...(page === 1 ? { next: `${api}/repositories/team/project/issues?page=2` } : {}),
      });
    }),
    http.get(`${api}/repositories/team/project/issues/1`, () =>
      HttpResponse.json({ ...bitbucketIssueFixture(1), state: 'on hold' }),
    ),
    http.get(`${api}/repositories/team/project/issues/1/comments`, ({ request }) => {
      const url = new URL(request.url);
      expect(url.searchParams.get('sort')).toBe('created_on');
      return HttpResponse.json({
        page: 1,
        values: [bitbucketIssueCommentFixture(10, 1), bitbucketIssueCommentFixture(11, 1)],
      });
    }),
  );

  const openPage = await service.issues(account.id, { repository, state: 'open', page: 1 });
  expect(openPage.nextPage).toBe(2);
  expect(openPage.issues[0]).toMatchObject({
    provider: 'bitbucket',
    number: 1,
    state: 'open',
    nativeState: 'on hold',
    kind: 'bug',
    priority: 'major',
    url: 'https://bitbucket.org/team/project/issues/1',
  });
  expect(resultSchema.safeParse({ kind: 'providerIssues', page: openPage }).success).toBe(true);

  const closedPage = await service.issues(account.id, { repository, state: 'closed', page: 1 });
  expect(closedPage.issues[0]).toMatchObject({ state: 'closed', nativeState: 'resolved' });

  const allPage = await service.issues(account.id, { repository, state: 'all', page: 2 });
  expect(allPage.nextPage).toBeNull();
  expect(seenQueries[0]).toContain('state="open"');
  expect(seenQueries[1]).toContain('state="resolved"');
  expect(seenQueries[2]).toBeNull();

  const details = await service.issue(account.id, { repository, number: 1 });
  expect(details).toMatchObject({
    provider: 'bitbucket',
    number: 1,
    body: 'Issue body 1',
    nativeState: 'on hold',
  });
  const comments = await service.issueComments(account.id, { repository, number: 1, page: 1 });
  expect(comments.comments.map((c) => c.id)).toEqual(['10', '11']);
});

test('Bitbucket Cloud surfaces Issue tracker not enabled on 404 or has_issues=false', async () => {
  const { service, account } = await setup('disabled-404');
  server.use(
    http.get(`${api}/repositories/team/project/issues`, () =>
      HttpResponse.json({ error: { message: 'bb-issue-secret' } }, { status: 404 }),
    ),
  );
  await expect(
    service.issues(account.id, { repository, state: 'open', page: 1 }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_ISSUES_DISABLED',
    message: expect.stringContaining('Issue tracker is not enabled'),
  });

  const disabledRepo = await setup('disabled-flag', false);
  await expect(
    disabledRepo.service.issues(disabledRepo.account.id, { repository, state: 'open', page: 1 }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ISSUES_DISABLED' });
});

test('Bitbucket Cloud issue writes support reviewed create, comment, state transitions and uncertain-write safety', async () => {
  const { service, account } = await setup('writes');
  let currentState = 'open';
  let writeMode: 'ok' | 'fail500' = 'ok';
  let writeCount = 0;
  server.use(
    http.get(`${api}/repositories/team/project/issues/1`, () =>
      HttpResponse.json({ ...bitbucketIssueFixture(1), state: currentState }),
    ),
    http.post(`${api}/repositories/team/project/issues`, async ({ request }) => {
      writeCount++;
      if (writeMode === 'fail500')
        return HttpResponse.json({ error: { message: 'bb-issue-secret' } }, { status: 500 });
      const body = (await request.json()) as {
        title: string;
        content: { raw: string };
        kind?: string;
        priority?: string;
      };
      return HttpResponse.json(
        {
          ...bitbucketIssueFixture(7),
          title: body.title,
          content: body.content,
          kind: body.kind ?? 'bug',
          priority: body.priority ?? 'major',
          state: 'new',
        },
        { status: 201 },
      );
    }),
    http.post(`${api}/repositories/team/project/issues/1/comments`, async ({ request }) => {
      const body = (await request.json()) as { content: { raw: string } };
      return HttpResponse.json(
        { ...bitbucketIssueCommentFixture(99, 1), content: body.content },
        { status: 201 },
      );
    }),
    http.put(`${api}/repositories/team/project/issues/1`, async ({ request }) => {
      const body = (await request.json()) as { state: string };
      currentState = body.state;
      return HttpResponse.json({ ...bitbucketIssueFixture(1), state: currentState });
    }),
  );

  // Strict IPC check
  const createIntent = {
    action: 'create' as const,
    repository,
    title: 'Crash on refresh',
    body: 'Steps to reproduce',
    kind: 'bug' as const,
    priority: 'critical' as const,
  };
  const previewReq = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerBitbucketIssueActionPreview' as const,
    accountId: account.id,
    options: createIntent,
  };
  expect(requestSchema.safeParse(previewReq).success).toBe(true);
  expect(serviceRequestSchema.safeParse(previewReq).success).toBe(false);

  // Create issue
  const createPreview = await service.previewBitbucketIssueAction(account.id, createIntent);
  const created = await service.writeBitbucketIssue(account.id, {
    intent: createIntent,
    revision: createPreview.revision,
  });
  expect(created).toMatchObject({
    kind: 'created',
    issue: { number: 7, title: 'Crash on refresh', priority: 'critical' },
  });

  // Comment on issue
  const commentIntent = {
    action: 'comment' as const,
    repository,
    number: 1,
    body: 'Investigating this now',
  };
  const commentPreview = await service.previewBitbucketIssueAction(account.id, commentIntent);
  const commented = await service.writeBitbucketIssue(account.id, {
    intent: commentIntent,
    revision: commentPreview.revision,
  });
  expect(commented).toMatchObject({
    kind: 'commented',
    comment: { id: '99', body: 'Investigating this now' },
  });

  // Change state to on hold then resolved
  for (const nextState of ['on hold', 'resolved'] as const) {
    const stateIntent = {
      action: 'state' as const,
      repository,
      number: 1,
      state: nextState,
    };
    const statePreview = await service.previewBitbucketIssueAction(account.id, stateIntent);
    const updated = await service.writeBitbucketIssue(account.id, {
      intent: stateIntent,
      revision: statePreview.revision,
    });
    expect(updated).toMatchObject({ kind: 'updated', issue: { nativeState: nextState } });
  }

  // Same-state transition rejected
  await expect(
    service.previewBitbucketIssueAction(account.id, {
      action: 'state',
      repository,
      number: 1,
      state: 'resolved',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ISSUE_STATE' });

  // Uncertain 500 error dispatches strictly once without leaking secret
  writeMode = 'fail500';
  writeCount = 0;
  await expect(
    service.writeBitbucketIssue(account.id, {
      intent: createIntent,
      revision: createPreview.revision,
    }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_WRITE_UNCERTAIN',
    message: expect.not.stringContaining('bb-issue-secret'),
  });
  expect(writeCount).toBe(1);
});
