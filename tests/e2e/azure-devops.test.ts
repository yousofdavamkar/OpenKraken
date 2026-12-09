import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtureProtection } from './provider-fixtures.js';

const USER_ID = '11111111-2222-4333-8444-555555555555';
const REVIEWER_ID = '22222222-2222-4333-8444-555555555555';
const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PROJECT2_ID = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const REPO_ID = '99999999-8888-4777-8666-555555555555';
const REPO2_ID = '88888888-8888-4777-8666-555555555555';
const EVAL_ID = '77777777-6666-4555-8444-333333333333';
const SOURCE_SHA = 'a'.repeat(40);
const TARGET_SHA = 'b'.repeat(40);
const MERGE_SHA = 'c'.repeat(40);

test('Azure DevOps account setup, self-hosted server, and project/repo clone picker feed saved-account clone form', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-azure-accounts-'));
  const app = await electron.launch({ args: [resolve('apps/desktop'), `--user-data-dir=${root}`] });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session }, ids) => {
        const cloudAuth = `Basic ${Buffer.from(':azure-e2e-pat', 'utf8').toString('base64')}`;
        const onpremAuth = `Basic ${Buffer.from(':azure-onprem-pat', 'utf8').toString('base64')}`;
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          if (init?.redirect !== 'error' || init.credentials !== 'omit')
            throw new Error('Unsafe Azure fetch options');
          const auth = new Headers(init.headers).get('authorization');

          if (url.origin === 'https://ado.corp.test') {
            if (auth !== onpremAuth)
              return Response.json({ message: 'Unauthorized' }, { status: 401 });
            if (url.pathname === '/tfs/DefaultCollection/_apis/connectionData')
              return Response.json({
                authenticatedUser: { id: ids.userId, customDisplayName: 'Jane OnPrem' },
              });
            throw new Error(`Unexpected on-prem endpoint: ${url.pathname}`);
          }

          if (url.origin !== 'https://dev.azure.com' || auth !== cloudAuth)
            throw new Error(`Unexpected Azure request: ${url.href}`);

          if (url.pathname === '/contoso/_apis/connectionData')
            return Response.json({
              authenticatedUser: { id: ids.userId, providerDisplayName: 'Jane Doe' },
            });

          if (url.pathname === '/contoso/_apis/projects')
            return Response.json({
              value: [
                {
                  id: ids.projectId,
                  name: 'Contoso App',
                  description: 'Core web platform',
                  visibility: 'private',
                },
                {
                  id: ids.project2Id,
                  name: 'Docs',
                  description: 'Public documentation',
                  visibility: 'public',
                },
              ],
            });

          if (url.pathname === '/contoso/_apis/git/repositories')
            return Response.json({
              value: [
                {
                  id: ids.repoId,
                  name: 'web-client',
                  isDisabled: false,
                  remoteUrl: 'https://attacker.test/ignored',
                  project: {
                    id: ids.projectId,
                    name: 'Contoso App',
                    description: 'Core web platform',
                    visibility: 'private',
                  },
                },
                {
                  id: ids.repo2Id,
                  name: 'docs-site',
                  isDisabled: false,
                  project: {
                    id: ids.project2Id,
                    name: 'Docs',
                    description: 'Public documentation',
                    visibility: 'public',
                  },
                },
              ],
            });

          if (url.pathname === '/contoso/Contoso%20App/_apis/git/repositories')
            return Response.json({
              value: [
                {
                  id: ids.repoId,
                  name: 'web-client',
                  isDisabled: false,
                  remoteUrl: 'https://attacker.test/ignored',
                  project: {
                    id: ids.projectId,
                    name: 'Contoso App',
                    description: 'Core web platform',
                    visibility: 'private',
                  },
                },
              ],
            });

          throw new Error(`Unexpected Azure endpoint: ${url.pathname}`);
        };
      },
      {
        userId: USER_ID,
        projectId: PROJECT_ID,
        project2Id: PROJECT2_ID,
        repoId: REPO_ID,
        repo2Id: REPO2_ID,
      },
    );

    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    const accounts = page.getByRole('dialog', { name: 'Provider accounts' });

    // Connect Azure DevOps Services account
    await accounts.getByLabel('Provider type', { exact: true }).selectOption('azure');
    await accounts
      .getByLabel('Provider host', { exact: true })
      .fill('https://dev.azure.com/contoso');
    await accounts.getByLabel('Personal access token', { exact: true }).fill('azure-e2e-pat');
    await accounts.getByRole('button', { name: 'Connect account', exact: true }).click();
    await expect(accounts.getByRole('button', { name: 'Forget Jane Doe' })).toBeVisible();
    await expect(accounts.getByLabel('Personal access token', { exact: true })).toHaveValue('');
    await expect(accounts).toContainText('Azure DevOps');

    // Verify connected account
    await accounts.getByRole('button', { name: 'Verify Jane Doe', exact: true }).click();
    await expect(
      accounts.getByRole('button', { name: 'Verify Jane Doe', exact: true }),
    ).toBeEnabled();
    await expect(accounts.getByRole('alert')).toHaveCount(0);

    // Connect self-hosted Azure DevOps Server collection and then forget it
    await accounts
      .getByLabel('Provider host', { exact: true })
      .fill('https://ado.corp.test/tfs/DefaultCollection');
    await accounts.getByLabel('Personal access token', { exact: true }).fill('azure-onprem-pat');
    await accounts.getByRole('button', { name: 'Connect account', exact: true }).click();
    await expect(accounts.getByRole('button', { name: 'Forget Jane OnPrem' })).toBeVisible();
    await accounts.getByRole('button', { name: 'Forget Jane OnPrem', exact: true }).click();
    await expect(accounts.getByRole('button', { name: 'Forget Jane OnPrem' })).toHaveCount(0);
    await accounts.getByRole('button', { name: 'Close accounts' }).click();

    // Browse projects & org-wide repos from Clone picker
    await page.getByRole('button', { name: 'Clone', exact: true }).click();
    const clone = page.getByRole('dialog', { name: 'Clone repository' });
    await clone.getByRole('button', { name: 'Browse provider repositories' }).click();
    await expect(clone.getByRole('status')).toContainText('2 projects loaded');

    // Test org-wide repository browsing then return to project picker
    await clone.getByRole('button', { name: 'Browse all organization repositories' }).click();
    await expect(clone.getByRole('status')).toContainText('2 repositories loaded');
    await expect(
      clone.getByRole('option', { name: 'Select Docs/docs-site', exact: true }),
    ).toBeVisible();
    await clone.getByRole('button', { name: 'Change project', exact: true }).click();

    // Select Contoso App project and choose web-client repository
    await clone.getByRole('option', { name: 'Select project Contoso App', exact: true }).click();
    await expect(clone.getByRole('status')).toContainText('1 repositories loaded');
    await clone.getByRole('option', { name: 'Select Contoso App/web-client', exact: true }).click();

    await expect(clone.getByLabel('Repository URL or absolute path')).toHaveValue(
      'https://dev.azure.com/contoso/Contoso%20App/_git/web-client',
    );
    await expect(
      clone.getByLabel('Use saved provider account for HTTPS authentication'),
    ).toBeChecked();
    await clone.getByRole('button', { name: 'Close', exact: true }).click();

    const manifest = readFileSync(join(root, 'provider-accounts.json'), 'utf8');
    expect(manifest).not.toContain('azure-e2e-pat');
    expect(manifest).not.toContain('azure-onprem-pat');
    await expect(page.locator('body')).not.toContainText('azure-e2e-pat');
    await expect(page.locator('body')).not.toContainText('azure-onprem-pat');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Azure DevOps pull requests (diff, threads, checks, vote, create, complete) and work items work end-to-end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-azure-collab-'));
  const app = await electron.launch({ args: [resolve('apps/desktop'), `--user-data-dir=${root}`] });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session }, cfg) => {
        const expectedAuth = `Basic ${Buffer.from(':azure-collab-pat', 'utf8').toString('base64')}`;
        let myVote = 0;
        let prStatus: 'active' | 'completed' = 'active';
        let lastCompletionBody: unknown = null;
        let nextThreadId = 8;
        let nextCommentId = 2;
        let nextWorkItemCommentId = 2;
        const pulls = [
          {
            pullRequestId: 42,
            title: 'Add Azure DevOps adapter',
            description: 'Implements PR review, threads, votes & merge.',
            status: 'active',
            isDraft: false,
            createdBy: { id: cfg.userId, displayName: 'Jane Doe' },
            creationDate: '2026-10-01T10:00:00Z',
            closedDate: null as string | null,
            sourceRefName: 'refs/heads/feature/azure',
            targetRefName: 'refs/heads/main',
            mergeStatus: 'succeeded',
            lastMergeSourceCommit: { commitId: cfg.sourceSha },
            lastMergeTargetCommit: { commitId: cfg.targetSha },
            lastMergeCommit: { commitId: cfg.mergeSha },
            repository: {
              id: cfg.repoId,
              name: 'web-client',
              project: { id: cfg.projectId, name: 'Contoso App' },
            },
          },
        ];
        const threads: Array<{
          id: number;
          status: string;
          publishedDate: string;
          lastUpdatedDate: string;
          isDeleted: boolean;
          threadContext: Record<string, unknown> | null;
          comments: Array<{
            id: number;
            parentCommentId: number;
            author: { id: string; displayName: string };
            content: string;
            publishedDate: string;
            lastUpdatedDate: string;
            commentType: string;
            isDeleted: boolean;
          }>;
        }> = [
          {
            id: 7,
            status: 'active',
            publishedDate: '2026-10-01T11:00:00Z',
            lastUpdatedDate: '2026-10-01T11:00:00Z',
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
                author: { id: cfg.reviewerId, displayName: 'Bob Smith' },
                content: 'Rename variable b.',
                publishedDate: '2026-10-01T11:00:00Z',
                lastUpdatedDate: '2026-10-01T11:00:00Z',
                commentType: 'text',
                isDeleted: false,
              },
            ],
          },
        ];
        const workItemComments = [
          {
            id: 1,
            text: '<p>Initial <strong>triage</strong> note</p>',
            createdBy: { displayName: 'Bob Smith' },
            createdDate: '2026-10-01T09:00:00Z',
            modifiedDate: '2026-10-01T09:00:00Z',
          },
        ];

        const makePrPayload = (pr: (typeof pulls)[number]) => ({
          ...pr,
          status: pr.pullRequestId === 42 ? prStatus : pr.status,
          reviewers: [
            { id: cfg.userId, displayName: 'Jane Doe', vote: myVote, isRequired: false },
            { id: cfg.reviewerId, displayName: 'Bob Smith', vote: 5, isRequired: true },
          ],
        });

        Reflect.set(globalThis, 'getLastAzureCompletion', () => lastCompletionBody);

        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = (init?.method ?? 'GET').toUpperCase();
          if (
            url.origin !== 'https://dev.azure.com' ||
            init?.redirect !== 'error' ||
            init.credentials !== 'omit' ||
            new Headers(init.headers).get('authorization') !== expectedAuth
          )
            throw new Error(`Unexpected Azure request: ${method} ${url.href}`);

          const repoPrefix = `/contoso/Contoso%20App/_apis/git/repositories/${cfg.repoId}`;

          if (url.pathname === '/contoso/_apis/connectionData')
            return Response.json({
              authenticatedUser: { id: cfg.userId, providerDisplayName: 'Jane Doe' },
            });

          if (url.pathname === '/contoso/_apis/projects')
            return Response.json({
              value: [
                {
                  id: cfg.projectId,
                  name: 'Contoso App',
                  description: 'Core platform',
                  visibility: 'private',
                },
              ],
            });

          if (url.pathname === '/contoso/Contoso%20App/_apis/git/repositories')
            return Response.json({
              value: [
                {
                  id: cfg.repoId,
                  name: 'web-client',
                  isDisabled: false,
                  project: {
                    id: cfg.projectId,
                    name: 'Contoso App',
                    description: 'Core platform',
                    visibility: 'private',
                  },
                },
              ],
            });

          // Pull requests list & create
          if (url.pathname === `${repoPrefix}/pullrequests`) {
            if (method === 'GET') {
              const statusFilter = url.searchParams.get('searchCriteria.status') ?? 'active';
              const matching = pulls
                .map(makePrPayload)
                .filter((pr) => statusFilter === 'all' || pr.status === statusFilter);
              return Response.json({ value: matching });
            }
            if (method === 'POST') {
              const body = JSON.parse(String(init?.body ?? '{}')) as {
                sourceRefName: string;
                targetRefName: string;
                title: string;
                description?: string;
                isDraft?: boolean;
              };
              const created = {
                pullRequestId: 43,
                title: body.title,
                description: body.description ?? '',
                status: 'active',
                isDraft: body.isDraft === true,
                createdBy: { id: cfg.userId, displayName: 'Jane Doe' },
                creationDate: '2026-10-02T10:00:00Z',
                closedDate: null,
                sourceRefName: body.sourceRefName,
                targetRefName: body.targetRefName,
                mergeStatus: 'succeeded',
                lastMergeSourceCommit: { commitId: cfg.sourceSha },
                lastMergeTargetCommit: { commitId: cfg.targetSha },
                lastMergeCommit: { commitId: cfg.mergeSha },
                repository: {
                  id: cfg.repoId,
                  name: 'web-client',
                  project: { id: cfg.projectId, name: 'Contoso App' },
                },
              };
              pulls.unshift(created);
              return Response.json(makePrPayload(created), { status: 201 });
            }
          }

          // Refs for Create PR preflight
          if (url.pathname === `${repoPrefix}/refs`) {
            const filter = url.searchParams.get('filter');
            if (filter === 'heads/feature/next')
              return Response.json({
                value: [{ name: 'refs/heads/feature/next', objectId: cfg.sourceSha }],
              });
            if (filter === 'heads/main')
              return Response.json({
                value: [{ name: 'refs/heads/main', objectId: cfg.targetSha }],
              });
            return Response.json({ value: [] });
          }

          // PR #42 detail & completion
          if (url.pathname === `${repoPrefix}/pullrequests/42`) {
            if (method === 'GET')
              return Response.json(makePrPayload(pulls.find((p) => p.pullRequestId === 42)!));
            if (method === 'PATCH') {
              lastCompletionBody = JSON.parse(String(init?.body ?? '{}'));
              prStatus = 'completed';
              return Response.json(
                makePrPayload({
                  ...pulls.find((p) => p.pullRequestId === 42)!,
                  closedDate: '2026-10-02T12:00:00Z',
                }),
              );
            }
          }

          if (url.pathname === `${repoPrefix}/pullrequests/42/commits`)
            return Response.json({
              value: [{ commitId: cfg.sourceSha }, { commitId: cfg.mergeSha }],
            });

          if (url.pathname === `${repoPrefix}/pullrequests/42/workitems`)
            return Response.json({ value: [{ id: '1001' }] });

          if (url.pathname === `${repoPrefix}/pullrequests/42/iterations`)
            return Response.json({
              value: [
                {
                  id: 1,
                  description: 'Initial push',
                  createdDate: '2026-10-01T10:00:00Z',
                  sourceRefCommit: { commitId: cfg.sourceSha },
                  targetRefCommit: { commitId: cfg.targetSha },
                  commonRefCommit: { commitId: cfg.targetSha },
                },
              ],
            });

          if (url.pathname === `${repoPrefix}/pullrequests/42/iterations/1/changes`)
            return Response.json({
              changeEntries: [
                {
                  changeId: 1,
                  changeTrackingId: 10,
                  changeType: 'edit',
                  item: {
                    path: '/src/app.ts',
                    objectId: cfg.sourceSha,
                    originalObjectId: cfg.targetSha,
                  },
                },
              ],
            });

          if (url.pathname === `${repoPrefix}/items`) {
            const version = url.searchParams.get('versionDescriptor.version');
            const text =
              version === cfg.targetSha
                ? 'const a = 1;\nconst b = 2;\n'
                : 'const a = 1;\nconst b = 3;\nconst c = 4;\n';
            return new Response(text, {
              status: 200,
              headers: {
                'content-type': 'text/plain',
                'content-length': String(Buffer.byteLength(text)),
              },
            });
          }

          if (url.pathname === `${repoPrefix}/pullrequests/42/threads`) {
            if (method === 'GET') return Response.json({ value: threads });
            if (method === 'POST') {
              const body = JSON.parse(String(init?.body ?? '{}')) as {
                comments: Array<{ content: string }>;
                status?: string;
                threadContext?: Record<string, unknown>;
              };
              const created = {
                id: nextThreadId++,
                status: body.status ?? 'active',
                publishedDate: '2026-10-02T09:00:00Z',
                lastUpdatedDate: '2026-10-02T09:00:00Z',
                isDeleted: false,
                threadContext: body.threadContext ?? null,
                comments: [
                  {
                    id: 1,
                    parentCommentId: 0,
                    author: { id: cfg.userId, displayName: 'Jane Doe' },
                    content: body.comments[0]!.content,
                    publishedDate: '2026-10-02T09:00:00Z',
                    lastUpdatedDate: '2026-10-02T09:00:00Z',
                    commentType: 'text',
                    isDeleted: false,
                  },
                ],
              };
              threads.push(created);
              return Response.json(created, { status: 201 });
            }
          }

          if (
            url.pathname === `${repoPrefix}/pullrequests/42/threads/7/comments` &&
            method === 'POST'
          ) {
            const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
            const reply = {
              id: nextCommentId++,
              parentCommentId: 1,
              author: { id: cfg.userId, displayName: 'Jane Doe' },
              content: body.content,
              publishedDate: '2026-10-02T09:30:00Z',
              lastUpdatedDate: '2026-10-02T09:30:00Z',
              commentType: 'text',
              isDeleted: false,
            };
            threads[0]!.comments.push(reply);
            return Response.json(reply, { status: 201 });
          }

          if (url.pathname === `${repoPrefix}/pullrequests/42/threads/7`) {
            if (method === 'GET') return Response.json(threads[0]!);
            if (method === 'PATCH') {
              const body = JSON.parse(String(init?.body ?? '{}')) as { status: string };
              threads[0]!.status = body.status;
              return Response.json(threads[0]!);
            }
          }

          if (
            url.pathname === `${repoPrefix}/pullrequests/42/reviewers/${cfg.userId}` &&
            method === 'PUT'
          ) {
            const body = JSON.parse(String(init?.body ?? '{}')) as { vote: number };
            myVote = body.vote;
            return Response.json({
              id: cfg.userId,
              displayName: 'Jane Doe',
              vote: myVote,
              isRequired: false,
            });
          }

          if (url.pathname === `${repoPrefix}/pullrequests/42/statuses`)
            return Response.json({
              value: [
                {
                  id: 90,
                  state: 'succeeded',
                  description: 'CI green',
                  iterationId: 1,
                  updatedDate: '2026-10-01T12:00:00Z',
                  context: { name: 'build', genre: 'azure-pipelines' },
                },
              ],
            });

          if (url.pathname === '/contoso/Contoso%20App/_apis/policy/evaluations')
            return Response.json({
              value: [
                {
                  evaluationId: cfg.evalId,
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

          // Work Items (WIQL + batch + single + comments)
          if (url.pathname === '/contoso/Contoso%20App/_apis/wit/wiql' && method === 'POST')
            return Response.json({ workItems: [{ id: 1001 }] });

          const workItemPayload = {
            id: 1001,
            rev: 3,
            fields: {
              'System.Title': 'Fix sign-in flow',
              'System.WorkItemType': 'Bug',
              'System.State': 'Active',
              'System.AssignedTo': { displayName: 'Jane Doe' },
              'System.CreatedBy': { displayName: 'Bob Smith' },
              'System.CreatedDate': '2026-10-01T08:00:00Z',
              'System.ChangedDate': '2026-10-01T09:00:00Z',
              'System.Description': '<div>Check login<script>alert(1)</script></div>',
              'System.Tags': 'auth; desktop',
            },
          };

          if (url.pathname === '/contoso/Contoso%20App/_apis/wit/workitems' && method === 'GET')
            return Response.json({ value: [workItemPayload] });

          if (
            url.pathname === '/contoso/Contoso%20App/_apis/wit/workitems/1001' &&
            method === 'GET'
          )
            return Response.json(workItemPayload);

          if (url.pathname === '/contoso/Contoso%20App/_apis/wit/workItems/1001/comments') {
            if (method === 'GET')
              return Response.json({
                totalCount: workItemComments.length,
                comments: workItemComments,
              });
            if (method === 'POST') {
              const body = JSON.parse(String(init?.body ?? '{}')) as { text: string };
              const created = {
                id: nextWorkItemCommentId++,
                text: body.text,
                createdBy: { displayName: 'Jane Doe' },
                createdDate: '2026-10-02T11:00:00Z',
                modifiedDate: '2026-10-02T11:00:00Z',
              };
              workItemComments.push(created);
              return Response.json(created, { status: 201 });
            }
          }

          throw new Error(`Unexpected Azure endpoint: ${method} ${url.pathname}`);
        };
      },
      {
        userId: USER_ID,
        reviewerId: REVIEWER_ID,
        projectId: PROJECT_ID,
        repoId: REPO_ID,
        evalId: EVAL_ID,
        sourceSha: SOURCE_SHA,
        targetSha: TARGET_SHA,
        mergeSha: MERGE_SHA,
      },
    );

    const page = await app.firstWindow();
    const connected = await page.evaluate(() =>
      window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerConnect',
        options: {
          provider: 'azure',
          origin: 'https://dev.azure.com/contoso',
          token: 'azure-collab-pat',
        },
      }),
    );
    expect(connected.kind).toBe('providerAccounts');

    // === 1. Pull Requests workflow ===
    await page.getByRole('button', { name: 'Pull requests', exact: true }).click();
    const prDialog = page.getByRole('dialog', { name: 'Browse pull requests' });
    await prDialog.getByRole('option', { name: 'Select project Contoso App', exact: true }).click();
    await prDialog
      .getByRole('option', { name: 'Select Contoso App/web-client', exact: true })
      .click();

    await expect(prDialog.getByRole('status').first()).toContainText('1 pull request loaded');
    await prDialog
      .getByRole('option', { name: 'Open pull request #42: Add Azure DevOps adapter', exact: true })
      .click();

    const details = prDialog.getByRole('region', { name: 'Azure DevOps pull-request details' });
    await expect(details.getByRole('heading', { level: 3 })).toHaveText(
      '#42 Add Azure DevOps adapter',
    );
    await expect(details).toContainText('feature/azure → main · Merge status: succeeded');
    await expect(details).toContainText('Commits: 2 · Work items: 1 · Reviewers: 2');

    // Files tab: view bounded diff + post reviewed inline comment
    await details.getByRole('button', { name: 'Files', exact: true }).click();
    await details.getByRole('option', { name: 'Inspect /src/app.ts', exact: true }).click();
    const diffSection = details.getByRole('region', { name: 'Azure DevOps file diff' });
    await expect(diffSection).toContainText('const b = 2;');
    await expect(diffSection).toContainText('const b = 3;');
    await diffSection.getByLabel('Inline comment line', { exact: true }).fill('2');
    await diffSection.getByRole('button', { name: 'Add inline comment', exact: true }).click();

    const threadDialog = page.getByRole('dialog', { name: 'Azure DevOps thread action' });
    await threadDialog.getByLabel('Comment', { exact: true }).fill('Inline feedback on line 2');
    await threadDialog.getByRole('button', { name: 'Review thread action', exact: true }).click();
    await expect(
      threadDialog.getByRole('region', { name: 'Confirm Azure thread action' }),
    ).toContainText('/src/app.ts');
    await threadDialog.getByRole('button', { name: 'Confirm thread action', exact: true }).click();
    await expect(threadDialog.getByRole('status')).toContainText('Created thread #8');
    await threadDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Threads tab: verify threads, reply, resolve
    await details.getByRole('button', { name: 'Threads', exact: true }).click();
    const threadsRegion = details.getByRole('region', {
      name: 'Azure DevOps pull-request threads',
    });
    await expect(threadsRegion).toContainText('Rename variable b.');
    await expect(threadsRegion).toContainText('Inline feedback on line 2');

    await threadsRegion.getByRole('button', { name: 'Reply to thread #7', exact: true }).click();
    await threadDialog.getByLabel('Comment', { exact: true }).fill('Renamed in latest commit.');
    await threadDialog.getByRole('button', { name: 'Review thread action', exact: true }).click();
    await threadDialog.getByRole('button', { name: 'Confirm thread action', exact: true }).click();
    await expect(threadDialog.getByRole('status')).toContainText('Posted reply #2');
    await threadDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(threadsRegion).toContainText('Renamed in latest commit.');

    await threadsRegion.getByRole('button', { name: 'Resolve thread #7', exact: true }).click();
    await threadDialog.getByRole('button', { name: 'Review thread action', exact: true }).click();
    await threadDialog.getByRole('button', { name: 'Confirm thread action', exact: true }).click();
    await expect(threadDialog.getByRole('status')).toContainText(
      'Updated thread #7 to Resolved (Fixed)',
    );
    await threadDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(
      threadsRegion.getByRole('button', { name: 'Reactivate thread #7', exact: true }),
    ).toBeVisible();

    // Checks tab: statuses + policy evaluations
    await details.getByRole('button', { name: 'Checks', exact: true }).click();
    const checksRegion = details.getByRole('region', {
      name: 'Azure DevOps statuses and policies',
    });
    await expect(checksRegion).toContainText('azure-pipelines/build: succeeded · CI green');
    await expect(checksRegion).toContainText('Minimum number of reviewers: approved · Blocking');

    // Reviewers & Vote workflow
    await details.getByRole('button', { name: 'Reviewers', exact: true }).click();
    await expect(details.getByRole('region', { name: 'Azure DevOps reviewers' })).toContainText(
      'Jane Doe · No vote / Reset (0)',
    );
    await details.getByRole('button', { name: 'Submit vote', exact: true }).click();
    const voteDialog = page.getByRole('dialog', { name: 'Submit Azure DevOps reviewer vote' });
    await voteDialog.getByLabel('Reviewer vote', { exact: true }).selectOption('10');
    await voteDialog.getByRole('button', { name: 'Review vote', exact: true }).click();
    await expect(voteDialog.getByRole('region', { name: 'Confirm reviewer vote' })).toContainText(
      'Approved (10)',
    );
    await voteDialog.getByRole('button', { name: 'Confirm vote', exact: true }).click();
    await expect(voteDialog.getByRole('status')).toContainText(
      'Recorded vote for Jane Doe: Approved (10).',
    );
    await voteDialog.getByRole('button', { name: 'Close vote', exact: true }).click();
    await expect(details.getByRole('region', { name: 'Azure DevOps reviewers' })).toContainText(
      'Jane Doe · Approved (10)',
    );

    // Complete / Merge PR workflow
    await details.getByRole('button', { name: 'Complete pull request', exact: true }).click();
    const completeDialog = page.getByRole('dialog', { name: 'Complete Azure DevOps pull request' });
    await completeDialog.getByLabel('Merge strategy', { exact: true }).selectOption('squash');
    await completeDialog.getByLabel('Delete source branch after merging').check();
    await completeDialog
      .getByLabel('Completion commit message (optional)')
      .fill('Squash PR #42 cleanly');
    await completeDialog.getByRole('button', { name: 'Review completion', exact: true }).click();
    await expect(
      completeDialog.getByRole('region', { name: 'Confirm Azure completion' }),
    ).toContainText('Minimum number of reviewers: approved');
    await completeDialog.getByRole('button', { name: 'Confirm completion', exact: true }).click();
    await expect(completeDialog.getByRole('status')).toContainText(
      'Completed PR #42: Add Azure DevOps adapter (completed).',
    );
    await completeDialog.getByRole('button', { name: 'Close completion', exact: true }).click();

    const completionSent = await app.evaluate(() =>
      (Reflect.get(globalThis, 'getLastAzureCompletion') as () => unknown)(),
    );
    expect(completionSent).toEqual({
      status: 'completed',
      lastMergeSourceCommit: { commitId: SOURCE_SHA },
      completionOptions: {
        mergeStrategy: 'squash',
        deleteSourceBranch: true,
        mergeCommitMessage: 'Squash PR #42 cleanly',
      },
    });

    // Create new Draft PR workflow
    await prDialog.getByRole('button', { name: 'New pull request', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'Create Azure DevOps pull request' });
    await createDialog.getByLabel('Source branch', { exact: true }).fill('feature/next');
    await createDialog.getByLabel('Target branch', { exact: true }).fill('main');
    await createDialog.getByLabel('Title', { exact: true }).fill('Next Azure PR');
    await createDialog.getByLabel('Description', { exact: true }).fill('Draft work in progress');
    await createDialog.getByLabel('Create as draft pull request').check();
    await createDialog.getByRole('button', { name: 'Review pull request', exact: true }).click();
    await expect(
      createDialog.getByRole('region', { name: 'Confirm Azure pull request creation' }),
    ).toContainText('feature/next');
    await createDialog.getByRole('button', { name: 'Confirm pull request', exact: true }).click();
    await expect(createDialog.getByRole('status')).toContainText(
      'Created pull request #43: Next Azure PR (Draft).',
    );
    await createDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(
      prDialog.getByRole('option', { name: 'Open pull request #43: Next Azure PR', exact: true }),
    ).toBeVisible();
    await prDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // === 2. Work Items (Issues panel) workflow ===
    await page.getByRole('button', { name: 'Issues', exact: true }).click();
    const issuesDialog = page.getByRole('dialog', { name: 'Browse issues', exact: true });
    await issuesDialog
      .getByRole('option', { name: 'Select project Contoso App', exact: true })
      .click();
    await issuesDialog
      .getByRole('option', { name: 'Open work item #1001: Fix sign-in flow', exact: true })
      .click();

    const wiDetails = issuesDialog.getByRole('region', { name: 'Work item details' });
    await expect(wiDetails.getByRole('heading', { level: 3 })).toHaveText('#1001 Fix sign-in flow');
    await expect(wiDetails).toContainText('Bug · Active · Assigned to: Jane Doe');
    await expect(wiDetails).toContainText('Check login');
    await expect(wiDetails).not.toContainText('alert(1)');
    await expect(wiDetails.locator('script')).toHaveCount(0);

    // Post reviewed work-item comment
    await wiDetails.getByRole('button', { name: 'Post comment', exact: true }).click();
    const wiCommentDialog = page.getByRole('dialog', { name: 'Post work item comment' });
    await wiCommentDialog.getByLabel('Comment', { exact: true }).fill('Investigated root cause.');
    await wiCommentDialog.getByRole('button', { name: 'Review comment', exact: true }).click();
    await expect(
      wiCommentDialog.getByRole('region', { name: 'Confirm work item comment' }),
    ).toContainText('#1001: Fix sign-in flow');
    await wiCommentDialog.getByRole('button', { name: 'Confirm comment', exact: true }).click();
    await expect(wiCommentDialog.getByRole('status')).toContainText('Posted comment #2.');
    await wiCommentDialog.getByRole('button', { name: 'Close comment', exact: true }).click();

    const wiComments = wiDetails.getByRole('region', { name: 'Work item comments' });
    await expect(wiComments).toContainText('Initial triage note');
    await expect(wiComments).toContainText('Investigated root cause.');
    await issuesDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Secret never leaked into DOM or account manifest
    expect(readFileSync(join(root, 'provider-accounts.json'), 'utf8')).not.toContain(
      'azure-collab-pat',
    );
    await expect(page.locator('body')).not.toContainText('azure-collab-pat');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
