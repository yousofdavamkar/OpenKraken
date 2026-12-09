import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';
import { pressShortcut } from '../electron-shortcut.js';

async function setupJiraKeychain(app: ElectronApplication) {
  await app.evaluate(async ({ safeStorage }) => {
    const key = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(32).fill(31),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );
    safeStorage.isAsyncEncryptionAvailable = async () => true;
    safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
    safeStorage.encryptStringAsync = async (text) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return Buffer.concat([
        iv,
        Buffer.from(
          await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)),
        ),
      ]);
    };
    safeStorage.decryptStringAsync = async (bytes) => ({
      result: new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(bytes.subarray(0, 12)) },
          key,
          new Uint8Array(bytes.subarray(12)),
        ),
      ),
      shouldReEncrypt: false,
    });
  });
}

test('Jira Cloud v3 connects securely, browses issues, reviews writes + uncertain inspection, copies/inserts key, and starts branch from issue', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-jira-cloud-e2e-'));
  const profile = join(root, 'profile');
  const repo = createFixture(join(root, 'repo'), 'linear', 3);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${profile}`],
  });

  try {
    await setupJiraKeychain(app);
    await app.evaluate(({ dialog, session }, repoPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [repoPath] });

      const expectedAuth = `Basic ${Buffer.from('dev@example.com:cloud-secret-token', 'utf8').toString('base64')}`;
      const state = {
        status: 'To Do',
        failCommentWith502: false,
        commentPostCount: 0,
        lastCommentPayload: null as unknown,
        comments: [
          {
            id: '201',
            author: { displayName: 'Alice Reviewer' },
            body: {
              type: 'doc',
              version: 1,
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Earlier note' }] }],
            },
            created: '2026-10-01T09:00:00.000+0000',
            updated: '2026-10-01T09:00:00.000+0000',
          },
        ],
        createdKeys: [] as string[],
      };
      Object.assign(globalThis, { jiraCloudFixture: state });

      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), {
          status,
          headers: { 'content-type': 'application/json' },
        });

      session.fromPartition('openkraken-jira').fetch = async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        if (
          url.origin !== 'https://team.atlassian.net' ||
          init?.credentials !== 'omit' ||
          init?.redirect !== 'error'
        ) {
          throw new Error('Unexpected Jira transport options');
        }
        const auth = new Headers(init?.headers).get('authorization');
        if (auth !== expectedAuth) {
          return json({ errorMessages: ['Invalid credentials cloud-secret-token'] }, 401);
        }

        if (method === 'GET' && url.pathname === '/rest/api/3/myself') {
          return json({
            accountId: 'cloud-user-1',
            displayName: 'Alex Cloud',
            emailAddress: 'dev@example.com',
          });
        }
        if (method === 'GET' && url.pathname === '/rest/api/3/project/search') {
          return json({
            startAt: 0,
            maxResults: 50,
            total: 1,
            isLast: true,
            values: [{ id: '100', key: 'PROJ', name: 'Core Platform', projectTypeKey: 'software' }],
          });
        }
        if (method === 'GET' && url.pathname === '/rest/api/3/project/PROJ') {
          return json({
            id: '100',
            key: 'PROJ',
            name: 'Core Platform',
            projectTypeKey: 'software',
            issueTypes: [
              { id: '1', name: 'Task', subtask: false },
              { id: '2', name: 'Bug', subtask: false },
            ],
          });
        }
        if (method === 'GET' && url.pathname === '/rest/api/3/search/jql') {
          const jql = url.searchParams.get('jql') ?? '';
          const issues = [
            {
              id: '101',
              key: 'PROJ-12',
              fields: {
                summary: 'Fix Login Timeout!',
                status: {
                  name: state.status,
                  statusCategory: { key: state.status === 'In Progress' ? 'indeterminate' : 'new' },
                },
                issuetype: { name: 'Bug' },
                priority: { name: 'High' },
                assignee: { displayName: 'Alex Cloud' },
                reporter: { displayName: 'Sam PM' },
                labels: ['auth'],
                created: '2026-10-01T08:00:00.000+0000',
                updated: '2026-10-01T10:00:00.000+0000',
                project: { key: 'PROJ' },
              },
            },
            ...state.createdKeys.map((key, index) => ({
              id: String(200 + index),
              key,
              fields: {
                summary: 'Newly created bug',
                status: { name: 'To Do', statusCategory: { key: 'new' } },
                issuetype: { name: 'Bug' },
                priority: null,
                assignee: null,
                reporter: { displayName: 'Alex Cloud' },
                labels: [],
                created: '2026-10-01T12:00:00.000+0000',
                updated: '2026-10-01T12:00:00.000+0000',
                project: { key: 'PROJ' },
              },
            })),
          ];
          const filtered = jql.includes('text ~ "unmatched"') ? [] : issues;
          return json({ issues: filtered, isLast: true });
        }
        if (method === 'GET' && url.pathname === '/rest/api/3/issue/PROJ-12') {
          return json({
            id: '101',
            key: 'PROJ-12',
            fields: {
              summary: 'Fix Login Timeout!',
              description: {
                type: 'doc',
                version: 1,
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: '<img src=x onerror=alert(1)> ADF detail' }],
                  },
                ],
              },
              status: {
                name: state.status,
                statusCategory: { key: state.status === 'In Progress' ? 'indeterminate' : 'new' },
              },
              issuetype: { name: 'Bug' },
              priority: { name: 'High' },
              assignee: { displayName: 'Alex Cloud' },
              reporter: { displayName: 'Sam PM' },
              labels: ['auth'],
              created: '2026-10-01T08:00:00.000+0000',
              updated: '2026-10-01T10:00:00.000+0000',
              project: { key: 'PROJ' },
              comment: { total: state.comments.length, comments: state.comments },
            },
          });
        }
        if (method === 'GET' && url.pathname === '/rest/api/3/issue/PROJ-12/transitions') {
          return json({
            transitions: [
              {
                id: '21',
                name: 'Start Progress',
                to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              },
            ],
          });
        }
        if (method === 'POST' && url.pathname === '/rest/api/3/issue/PROJ-12/comment') {
          state.commentPostCount++;
          const body = JSON.parse(String(init?.body ?? '{}')) as { body: unknown };
          state.lastCommentPayload = body;
          const nextId = String(201 + state.comments.length);
          const created = {
            id: nextId,
            author: { displayName: 'Alex Cloud' },
            body: body.body as (typeof state.comments)[number]['body'],
            created: '2026-10-01T11:00:00.000+0000',
            updated: '2026-10-01T11:00:00.000+0000',
          };
          state.comments.push(created);
          if (state.failCommentWith502) {
            return new Response('Bad Gateway', { status: 502 });
          }
          return json(created, 201);
        }
        if (method === 'POST' && url.pathname === '/rest/api/3/issue/PROJ-12/transitions') {
          state.status = 'In Progress';
          return new Response(null, { status: 204 });
        }
        if (method === 'POST' && url.pathname === '/rest/api/3/issue') {
          state.createdKeys.push('PROJ-99');
          return json({ id: '999', key: 'PROJ-99' }, 201);
        }
        throw new Error(`Unexpected Jira request: ${method} ${url.pathname}`);
      };
    }, repo);

    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();

    // Open Jira dialog via toolbar button.
    await page.getByRole('button', { name: 'Jira', exact: true }).click();
    const jiraDialog = page.getByRole('dialog', { name: 'Jira issues', exact: true });
    await expect(jiraDialog).toBeVisible();

    // Connect Jira Cloud account.
    await jiraDialog
      .getByLabel('Jira site origin', { exact: true })
      .fill('https://team.atlassian.net');
    await jiraDialog.getByLabel('Jira account email', { exact: true }).fill('dev@example.com');
    await jiraDialog.getByLabel('Jira API token', { exact: true }).fill('cloud-secret-token');
    await jiraDialog.getByRole('button', { name: 'Connect Jira account', exact: true }).click();

    // Verify secret never hits plaintext disk or DOM.
    await expect(jiraDialog).toContainText('Alex Cloud');
    await expect(jiraDialog).not.toContainText('cloud-secret-token');
    const manifestPath = join(profile, 'jira-accounts.json');
    expect(readFileSync(manifestPath, 'utf8')).not.toContain('cloud-secret-token');
    if (process.platform !== 'win32') {
      expect(statSync(manifestPath).mode & 0o777).toBe(0o600);
    }
    const secretFiles = readdirSync(join(profile, 'jira-secrets'));
    expect(secretFiles).toHaveLength(1);
    expect(
      readFileSync(join(profile, 'jira-secrets', secretFiles[0]!)).includes(
        Buffer.from('cloud-secret-token'),
      ),
    ).toBe(false);

    // Browse and open PROJ-12.
    const list = jiraDialog.getByRole('listbox', { name: 'Jira issues', exact: true });
    await expect(list.getByRole('option', { name: /PROJ-12/ })).toBeVisible();
    await list.getByRole('option', { name: /PROJ-12/ }).click();

    const detail = jiraDialog.getByRole('region', { name: 'Jira issue details', exact: true });
    await expect(detail.getByRole('heading', { name: 'PROJ-12 Fix Login Timeout!' })).toBeVisible();
    await expect(detail).toContainText('<img src=x onerror=alert(1)> ADF detail');
    await expect(detail.locator('img')).toHaveCount(0);

    // Copy issue key via main clipboard.
    await detail.getByRole('button', { name: 'Copy issue key', exact: true }).click();
    await expect(detail).toContainText('Copied PROJ-12 to clipboard.');
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('PROJ-12');

    // Reviewed comment write.
    await detail.getByRole('button', { name: 'Write comment', exact: true }).click();
    const actionDialog = page.getByRole('dialog', { name: 'Jira issue action', exact: true });
    await actionDialog.getByLabel('Comment', { exact: true }).fill('Investigated OAuth timeout.');
    await actionDialog.getByRole('button', { name: 'Review Jira action', exact: true }).click();
    await expect(actionDialog.getByRole('region', { name: 'Confirm Jira action' })).toContainText(
      'Reviewing PROJ-12: Fix Login Timeout!',
    );
    await actionDialog.getByRole('button', { name: 'Confirm Jira action', exact: true }).click();
    await expect(actionDialog.getByRole('status')).toContainText('Posted comment #202 on PROJ-12.');
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Verify comment appears in chronological comments tab and Cloud sent ADF.
    await detail.getByRole('button', { name: /Comments \(2\)/ }).click();
    await expect(detail.getByRole('region', { name: 'Jira comments' })).toContainText(
      'Investigated OAuth timeout.',
    );
    const payload = await app.evaluate(
      () =>
        (globalThis as typeof globalThis & { jiraCloudFixture: { lastCommentPayload: unknown } })
          .jiraCloudFixture.lastCommentPayload,
    );
    expect(payload).toMatchObject({ body: { type: 'doc', version: 1 } });

    // Uncertain write inspection flow on 502.
    await app.evaluate(() => {
      (
        globalThis as typeof globalThis & { jiraCloudFixture: { failCommentWith502: boolean } }
      ).jiraCloudFixture.failCommentWith502 = true;
    });
    await detail.getByRole('button', { name: 'Write comment', exact: true }).click();
    await actionDialog.getByLabel('Comment', { exact: true }).fill('Ambiguous network comment');
    await actionDialog.getByRole('button', { name: 'Review Jira action', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Confirm Jira action', exact: true }).click();
    const uncertainSection = actionDialog.getByRole('region', { name: 'Uncertain Jira action' });
    await expect(uncertainSection).toBeVisible();
    await uncertainSection
      .getByRole('button', { name: 'Check existing results', exact: true })
      .click();
    const existing = actionDialog.getByRole('region', { name: 'Existing Jira results' });
    await expect(existing).toContainText('3 comments');
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Reviewed status transition.
    await detail.getByRole('button', { name: 'Transition status', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Review Jira action', exact: true }).click();
    await expect(actionDialog.getByRole('region', { name: 'Confirm Jira action' })).toContainText(
      'Start Progress',
    );
    await actionDialog.getByRole('button', { name: 'Confirm Jira action', exact: true }).click();
    await expect(actionDialog.getByRole('status')).toContainText(
      'Transitioned PROJ-12 to In Progress.',
    );
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(detail).toContainText('In Progress');

    // Reviewed issue creation.
    await jiraDialog.getByRole('button', { name: 'New Jira issue', exact: true }).click();
    await actionDialog.getByLabel('Issue type', { exact: true }).selectOption('Bug');
    await actionDialog.getByLabel('Summary', { exact: true }).fill('Newly created bug');
    await actionDialog.getByLabel('Description', { exact: true }).fill('Steps to reproduce');
    await actionDialog.getByRole('button', { name: 'Review Jira action', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Confirm Jira action', exact: true }).click();
    await expect(actionDialog.getByRole('status')).toContainText('Created issue PROJ-99.');
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Insert issue key into working-tree commit message.
    await detail
      .getByRole('button', { name: 'Insert key into commit message', exact: true })
      .click();
    await expect(detail).toContainText('Inserted PROJ-12 into commit message.');

    // Start branch from issue -> opens ReferenceDialog pre-filled with sanitized slug!
    await detail.getByRole('button', { name: 'Start branch from issue', exact: true }).click();
    const branchDialog = page.getByRole('dialog', { name: 'Create branch', exact: true });
    await expect(branchDialog).toBeVisible();
    await expect(branchDialog.getByLabel('Branch name', { exact: true })).toHaveValue(
      'PROJ-12-fix-login-timeout',
    );
    await branchDialog.getByRole('button', { name: 'Create branch', exact: true }).click();
    await expect(branchDialog).toHaveCount(0);

    // Close Jira dialog and verify both commit draft and new Git branch!
    await jiraDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(jiraDialog).toHaveCount(0);

    await expect(page.getByRole('textbox', { name: 'Commit message', exact: true })).toHaveValue(
      'PROJ-12 ',
    );
    expect(fixtureGit(repo, ['branch', '--list', 'PROJ-12-fix-login-timeout'])).toContain(
      'PROJ-12-fix-login-timeout',
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Jira Server / Data Center v2 is reachable via Command Palette providers.jira and connects with Bearer PAT', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-jira-server-e2e-'));
  const profile = join(root, 'profile');
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${profile}`],
  });

  try {
    await setupJiraKeychain(app);
    await app.evaluate(({ session }) => {
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      session.fromPartition('openkraken-jira').fetch = async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        if (
          url.origin !== 'https://jira.internal.example' ||
          new Headers(init?.headers).get('authorization') !== 'Bearer dc-pat-secret' ||
          init?.credentials !== 'omit' ||
          init?.redirect !== 'error'
        ) {
          return json({ errorMessages: ['Unauthorized'] }, 401);
        }
        if (method === 'GET' && url.pathname === '/rest/api/2/myself') {
          return json({ key: 'jdoe', name: 'jdoe', displayName: 'Jane Server' });
        }
        if (method === 'GET' && url.pathname === '/rest/api/2/project') {
          return json([{ id: '1', key: 'OPS', name: 'Operations', projectTypeKey: 'software' }]);
        }
        if (method === 'GET' && url.pathname === '/rest/api/2/search') {
          return json({
            startAt: 0,
            maxResults: 50,
            total: 1,
            issues: [
              {
                id: '501',
                key: 'OPS-7',
                fields: {
                  summary: 'Rotate internal cert',
                  status: { name: 'Open', statusCategory: { key: 'new' } },
                  issuetype: { name: 'Task' },
                  priority: null,
                  assignee: { displayName: 'Jane Server' },
                  reporter: null,
                  labels: [],
                  created: '2026-10-01T08:00:00.000+0000',
                  updated: '2026-10-01T09:00:00.000+0000',
                  project: { key: 'OPS' },
                },
              },
            ],
          });
        }
        throw new Error(`Unexpected Server request: ${method} ${url.pathname}`);
      };
    });

    const page = await app.firstWindow();
    // Open via Command Palette (`Mod+P`) to verify `providers.jira` registration.
    await expect(page.getByRole('button', { name: 'Commands', exact: true })).toBeEnabled();
    await pressShortcut(app, process.platform === 'darwin' ? 'Meta+P' : 'Control+P');
    const palette = page.getByRole('dialog', { name: 'Command palette', exact: true });
    await expect(palette).toBeVisible();
    await palette
      .getByRole('combobox', { name: 'Search commands', exact: true })
      .fill('Jira issues');
    await palette.getByRole('option', { name: /Jira issues/ }).click();

    const jiraDialog = page.getByRole('dialog', { name: 'Jira issues', exact: true });
    await expect(jiraDialog).toBeVisible();

    await jiraDialog.getByLabel('Jira deployment', { exact: true }).selectOption('server');
    await jiraDialog
      .getByLabel('Jira site origin', { exact: true })
      .fill('https://jira.internal.example');
    await jiraDialog
      .getByLabel('Jira personal access token', { exact: true })
      .fill('dc-pat-secret');
    await jiraDialog.getByRole('button', { name: 'Connect Jira account', exact: true }).click();

    await expect(jiraDialog).toContainText('Jane Server');
    await expect(jiraDialog).toContainText('OPS-7 Rotate internal cert');

    // Verify and forget account lifecycle.
    await jiraDialog.getByRole('button', { name: 'Manage accounts', exact: true }).click();
    await jiraDialog.getByRole('button', { name: 'Verify Jane Server', exact: true }).click();
    await expect(jiraDialog.getByRole('status')).toContainText('Jira account verified.');
    await jiraDialog.getByRole('button', { name: 'Forget Jane Server', exact: true }).click();
    await expect(jiraDialog).toContainText('No Jira accounts connected.');
    await jiraDialog.getByRole('button', { name: 'Close', exact: true }).click();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
