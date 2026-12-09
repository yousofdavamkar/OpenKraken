import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { protection } from '../../tests/provider-protection.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-azure-work-items-'));
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

const origin = 'https://dev.azure.com/contoso';
const userId = '11111111-2222-4333-8444-555555555555';
const project = 'Contoso App';

async function setupAccount(name: string) {
  const dir = join(root, name);
  const service = new ProviderService(dir, new ProviderVault(dir, protection()));
  server.use(
    http.get(`${origin}/_apis/connectionData`, () =>
      HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Jane Doe' } }),
    ),
  );
  const account = (await service.connect({ provider: 'azure', origin, token: 'azure-wit-pat' }))
    .accounts[0]!;
  return { service, account };
}

test('queries project work items via WIQL + batch fetch, sanitizes HTML descriptions & comments, and handles paging', async () => {
  const { service, account } = await setupAccount('browse');
  const wiqlQueries: string[] = [];
  let batchCalls = 0;

  server.use(
    http.post(`${origin}/Contoso%20App/_apis/wit/wiql`, async ({ request }) => {
      const body = (await request.json()) as { query: string };
      wiqlQueries.push(body.query);
      if (!body.query.includes('NOT IN') && body.query.includes("IN ('Closed'"))
        return HttpResponse.json({ workItems: [] });
      return HttpResponse.json({
        workItems: Array.from({ length: 52 }, (_, i) => ({
          id: 1000 + i,
          url: 'https://attacker.test/ignored',
        })),
      });
    }),
    http.get(`${origin}/Contoso%20App/_apis/wit/workitems`, ({ request }) => {
      batchCalls++;
      const ids = new URL(request.url).searchParams
        .get('ids')!
        .split(',')
        .map((id) => Number(id));
      return HttpResponse.json({
        count: ids.length,
        value: ids.map((id) => ({
          id,
          rev: 3,
          fields: {
            'System.Title': `Work item ${id}`,
            'System.WorkItemType': id % 2 === 0 ? 'Bug' : 'User Story',
            'System.State': 'Active',
            'System.AssignedTo': { displayName: 'Jane Doe' },
            'System.CreatedBy': { displayName: 'Bob Smith' },
            'System.CreatedDate': '2026-10-01T08:00:00Z',
            'System.ChangedDate': '2026-10-02T09:00:00Z',
            'System.Description':
              '<div><script>alert(1)</script><p>Fix &amp; verify <b>auth</b></p></div>',
            'System.Tags': 'backend; security',
          },
        })),
      });
    }),
    http.get(`${origin}/Contoso%20App/_apis/wit/workitems/1000`, () =>
      HttpResponse.json({
        id: 1000,
        rev: 3,
        fields: {
          'System.Title': 'Work item 1000',
          'System.WorkItemType': 'Bug',
          'System.State': 'Active',
          'System.AssignedTo': { displayName: 'Jane Doe' },
          'System.CreatedBy': { displayName: 'Bob Smith' },
          'System.CreatedDate': '2026-10-01T08:00:00Z',
          'System.ChangedDate': '2026-10-02T09:00:00Z',
          'System.Description':
            '<div><script>evil()</script><p>Step 1 &lt;ok&gt;</p><p>Step 2 &amp; done</p></div>',
          'System.Tags': 'backend; security',
        },
      }),
    ),
    http.get(`${origin}/Contoso%20App/_apis/wit/workItems/1000/comments`, () =>
      HttpResponse.json({
        totalCount: 1,
        count: 1,
        comments: [
          {
            id: 501,
            workItemId: 1000,
            text: '<p>Investigating &amp; reproducing.<style>body{display:none}</style></p>',
            createdBy: { displayName: 'Jane Doe' },
            createdDate: '2026-10-02T10:00:00Z',
            modifiedDate: '2026-10-02T10:00:00Z',
          },
        ],
      }),
    ),
  );

  const page1 = await service.azureWorkItems(account.id, { project, state: 'open', page: 1 });
  expect(page1.workItems).toHaveLength(50);
  expect(page1.nextPage).toBe(2);
  expect(page1.workItems[0]).toMatchObject({
    id: 1000,
    title: 'Work item 1000',
    workItemType: 'Bug',
    state: 'Active',
    assignedTo: 'Jane Doe',
    tags: ['backend', 'security'],
    url: 'https://dev.azure.com/contoso/Contoso%20App/_workitems/edit/1000',
  });

  const page2 = await service.azureWorkItems(account.id, { project, state: 'open', page: 2 });
  expect(page2.workItems).toHaveLength(2);
  expect(page2.nextPage).toBeNull();

  // Empty WIQL skips batch fetch completely.
  const emptyClosed = await service.azureWorkItems(account.id, {
    project,
    state: 'closed',
    page: 1,
  });
  expect(emptyClosed).toEqual({ workItems: [], nextPage: null, limited: false });
  expect(batchCalls).toBe(2);
  expect(wiqlQueries.every((query) => query.includes('[System.TeamProject] = @project'))).toBe(
    true,
  );

  const detail = await service.azureWorkItem(account.id, { project, id: 1000 });
  expect(detail.description).toBe('Step 1 <ok>\nStep 2 & done');
  expect(detail.description).not.toContain('<script>');
  expect(detail.description).not.toContain('evil()');

  const comments = await service.azureWorkItemComments(account.id, {
    project,
    id: 1000,
    page: 1,
  });
  expect(comments.comments).toEqual([
    {
      id: 501,
      workItemId: 1000,
      author: 'Jane Doe',
      text: 'Investigating & reproducing.',
      createdAt: '2026-10-02T10:00:00.000Z',
      modifiedAt: '2026-10-02T10:00:00.000Z',
    },
  ]);
});

test('reviewed work-item comment posting guards stale changes and surfaces uncertain writes without retries', async () => {
  const { service, account } = await setupAccount('comment-write');
  let rev = 3;
  let postMode: 'ok' | 'fail500' = 'ok';
  let postCalls = 0;

  server.use(
    http.get(`${origin}/Contoso%20App/_apis/wit/workitems/1000`, () =>
      HttpResponse.json({
        id: 1000,
        rev,
        fields: {
          'System.Title': 'Fix login bug',
          'System.WorkItemType': 'Bug',
          'System.State': 'Active',
        },
      }),
    ),
    http.post(`${origin}/Contoso%20App/_apis/wit/workItems/1000/comments`, async ({ request }) => {
      postCalls++;
      expect(new URL(request.url).searchParams.get('api-version')).toBe('7.1-preview.4');
      if (postMode === 'fail500')
        return HttpResponse.json({ message: 'Transient error' }, { status: 503 });
      const body = (await request.json()) as { text: string };
      return HttpResponse.json(
        {
          id: 777,
          workItemId: 1000,
          text: body.text,
          createdBy: { displayName: 'Jane Doe' },
          createdDate: '2026-10-02T11:00:00Z',
          modifiedDate: '2026-10-02T11:00:00Z',
        },
        { status: 200 },
      );
    }),
  );

  const intent = { project, id: 1000, body: 'Reproduced locally and adding a fix.' };
  const preview = await service.previewAzureWorkItemComment(account.id, intent);
  const posted = await service.createAzureWorkItemComment(account.id, {
    intent,
    revision: preview.revision,
  });
  expect(posted).toMatchObject({
    id: 777,
    workItemId: 1000,
    text: 'Reproduced locally and adding a fix.',
  });
  expect(postCalls).toBe(1);

  // Stale revision blocks dispatch completely
  const stalePreview = await service.previewAzureWorkItemComment(account.id, intent);
  rev = 4;
  await expect(
    service.createAzureWorkItemComment(account.id, { intent, revision: stalePreview.revision }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_ISSUE' });
  expect(postCalls).toBe(1);

  // 503 after dispatch returns PROVIDER_WRITE_UNCERTAIN with single dispatch
  const freshPreview = await service.previewAzureWorkItemComment(account.id, intent);
  postMode = 'fail500';
  await expect(
    service.createAzureWorkItemComment(account.id, { intent, revision: freshPreview.revision }),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
  expect(postCalls).toBe(2);
});
