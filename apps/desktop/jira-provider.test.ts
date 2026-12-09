import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';
import { protection } from '../../tests/provider-protection.js';
import { providerServer } from '../../tests/provider-server.js';
import { JiraCredentialError, JiraVault, electronSecretProtection } from './src/jira-vault.js';
import {
  JiraError,
  JiraService,
  adfToPlainText,
  buildSafeJql,
  plainTextToAdf,
} from './src/jira-provider.js';

const server = providerServer();

const cleanupDirs: string[] = [];
afterEach(async () => {
  while (cleanupDirs.length) {
    const dir = cleanupDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

test('JiraVault enforces OS keychain protection, refuses Linux basic_text, encrypts atomically, and re-encrypts when requested', async () => {
  const linuxBasic = electronSecretProtection(
    {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'basic_text',
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (buf) => ({ result: buf.toString(), shouldReEncrypt: false }),
    },
    'linux',
  );
  expect(await linuxBasic.available()).toBe(false);

  const profile = await makeTempDir('ok-jira-vault-');
  const blocked = new JiraVault(profile, linuxBasic);
  await expect(
    blocked.write('account-1', {
      deployment: 'cloud',
      email: 'dev@example.com',
      token: 'ATATT3x-secret-token',
    }),
  ).rejects.toMatchObject({ code: 'KEYCHAIN_UNAVAILABLE' });

  let reEncryptCalls = 0;
  const baseProtection = protection();
  const rotatingProtection = {
    ...baseProtection,
    encrypt: async (text: string) => {
      reEncryptCalls++;
      return baseProtection.encrypt(text);
    },
    decrypt: async (bytes: Buffer) => {
      const decrypted = await baseProtection.decrypt(bytes);
      return { ...decrypted, shouldReEncrypt: reEncryptCalls === 1 };
    },
  };

  const vault = new JiraVault(profile, rotatingProtection);
  expect(await vault.read('cloud-scope')).toBeUndefined();

  await vault.write('cloud-scope', {
    deployment: 'cloud',
    email: 'dev@example.com',
    token: 'ATATT3x-secret-token-999',
  });
  await vault.write('server-scope', {
    deployment: 'server',
    token: 'pat-server-secret-777',
  });

  // Reading triggers re-encryption once when shouldReEncrypt is true.
  expect(await vault.read('cloud-scope')).toEqual({
    deployment: 'cloud',
    email: 'dev@example.com',
    token: 'ATATT3x-secret-token-999',
  });
  expect(await vault.read('server-scope')).toEqual({
    deployment: 'server',
    token: 'pat-server-secret-777',
  });

  const secretDir = join(profile, 'jira-secrets');
  const files = await readdir(secretDir);
  expect(files).toHaveLength(2);
  for (const name of files) {
    const raw = await readFile(join(secretDir, name));
    expect(raw.includes(Buffer.from('ATATT3x-secret-token-999'))).toBe(false);
    expect(raw.includes(Buffer.from('pat-server-secret-777'))).toBe(false);
    if (process.platform !== 'win32') {
      expect((await stat(join(secretDir, name))).mode & 0o777).toBe(0o600);
    }
  }
  if (process.platform !== 'win32') {
    expect((await stat(secretDir)).mode & 0o777).toBe(0o700);
  }

  // Tampered file fails cleanly without echoing raw bytes.
  await writeFile(join(secretDir, files[0]!), Buffer.from('corrupt-ciphertext'));
  await expect(vault.read('cloud-scope')).rejects.toBeInstanceOf(JiraCredentialError);

  await vault.remove('cloud-scope');
  await vault.remove('server-scope');
  expect(await readdir(secretDir)).toHaveLength(0);
});

test('adfToPlainText, plainTextToAdf, and buildSafeJql convert safely and prevent JQL/HTML injection', () => {
  const adf = {
    version: 1,
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: 'Repro <script>alert(1)</script>' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Assigned to ' },
          { type: 'mention', attrs: { text: '@alex' } },
          { type: 'text', text: ' ' },
          { type: 'status', attrs: { text: 'BLOCKED' } },
          { type: 'hardBreak' },
          { type: 'inlineCard', attrs: { url: 'https://team.atlassian.net/browse/PROJ-1' } },
        ],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First step' }] }],
          },
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second step' }] }],
          },
        ],
      },
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Done' }] },
          { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'Next' }] },
        ],
      },
      {
        type: 'codeBlock',
        attrs: { language: 'ts' },
        content: [{ type: 'text', text: 'const x = 1;' }],
      },
    ],
  };

  const text = adfToPlainText(adf);
  expect(text).toContain('## Repro <script>alert(1)</script>');
  expect(text).toContain('Assigned to @alex [BLOCKED]\nhttps://team.atlassian.net/browse/PROJ-1');
  expect(text).toContain('- First step\n- Second step');
  expect(text).toContain('[x] Done\n[ ] Next');
  expect(text).toContain('```ts\nconst x = 1;\n```');

  // Deeply nested ADF terminates safely without overflowing the stack.
  let nested: Record<string, unknown> = { type: 'text', text: 'deep' };
  for (let i = 0; i < 60; i++) nested = { type: 'blockquote', content: [nested] };
  expect(() => adfToPlainText({ type: 'doc', version: 1, content: [nested] })).not.toThrow();

  // Plain-text round trip through Cloud ADF encoder avoids empty text nodes.
  const encoded = plainTextToAdf('Line one\nLine two\n\nSecond paragraph');
  expect(encoded.type).toBe('doc');
  expect(encoded.version).toBe(1);
  expect(encoded.content).toHaveLength(2);
  expect(adfToPlainText(encoded)).toBe('Line one\nLine two\n\nSecond paragraph');

  // Safe bounded JQL builder escapes quotes/backslashes and prevents raw JQL injection.
  expect(buildSafeJql({ preset: 'assigned_to_me' })).toBe(
    'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
  );
  expect(buildSafeJql({ preset: 'open_in_project', projectKey: 'PROJ' })).toBe(
    'project = "PROJ" AND statusCategory != Done ORDER BY updated DESC',
  );
  expect(
    buildSafeJql({
      preset: 'recently_updated',
      projectKey: 'PROJ',
      query: 'login " OR project != "SECRET\\',
    }),
  ).toBe(
    'project = "PROJ" AND updated >= -30d AND text ~ "login \\" OR project != \\"SECRET\\\\" ORDER BY updated DESC',
  );
  expect(buildSafeJql({ preset: 'recently_updated', query: 'proj-42' })).toBe(
    'updated >= -30d AND (key = "PROJ-42" OR text ~ "proj-42") ORDER BY updated DESC',
  );
});

test('Jira Cloud v3 supports Basic auth, offline accounts, projects, /search/jql pagination, ADF details/comments, and reviewed writes', async () => {
  const profile = await makeTempDir('ok-jira-cloud-');
  const origin = 'https://team.atlassian.net';
  const email = 'alex@example.com';
  const token = 'cloud-api-token-secret';
  const expectedAuth = `Basic ${Buffer.from(`${email}:${token}`, 'utf8').toString('base64')}`;

  let issueStatus = 'To Do';
  let issueUpdated = '2026-10-01T10:00:00.000+0000';
  let displayName = 'Alex Cloud';
  let capturedCommentBody: unknown;
  let capturedCreateBody: unknown;
  let capturedTransitionBody: unknown;

  server.use(
    http.get(`${origin}/rest/api/3/myself`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      return HttpResponse.json({
        accountId: 'acc-12345',
        displayName,
        emailAddress: email,
      });
    }),
    http.get(`${origin}/rest/api/3/project/search`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      const startAt = Number(new URL(request.url).searchParams.get('startAt') ?? '0');
      if (startAt === 0) {
        return HttpResponse.json({
          startAt: 0,
          maxResults: 50,
          total: 2,
          isLast: false,
          values: [{ id: '10000', key: 'PROJ', name: 'Core Platform', projectTypeKey: 'software' }],
        });
      }
      return HttpResponse.json({
        startAt: 1,
        maxResults: 50,
        total: 2,
        isLast: true,
        values: [{ id: '10001', key: 'INFRA', name: 'Infrastructure', projectTypeKey: 'software' }],
      });
    }),
    http.get(`${origin}/rest/api/3/project/PROJ`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      return HttpResponse.json({
        id: '10000',
        key: 'PROJ',
        name: 'Core Platform',
        projectTypeKey: 'software',
        issueTypes: [
          { id: '1', name: 'Task', subtask: false },
          { id: '2', name: 'Bug', subtask: false },
          { id: '3', name: 'Sub-task', subtask: true },
        ],
      });
    }),
    http.get(`${origin}/rest/api/3/search/jql`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      const url = new URL(request.url);
      expect(url.searchParams.get('jql')).toContain('project = "PROJ"');
      const tokenParam = url.searchParams.get('nextPageToken');
      if (!tokenParam) {
        return HttpResponse.json({
          issues: [
            {
              id: '101',
              key: 'PROJ-12',
              fields: {
                summary: 'Fix login timeout',
                status: { name: issueStatus, statusCategory: { key: 'new' } },
                issuetype: { name: 'Bug' },
                priority: { name: 'High' },
                assignee: { displayName: 'Alex Cloud' },
                reporter: { displayName: 'Sam PM' },
                labels: ['auth', 'urgent'],
                created: '2026-10-01T08:00:00.000+0000',
                updated: issueUpdated,
                project: { key: 'PROJ' },
              },
            },
          ],
          nextPageToken: 'page-2-token',
          isLast: false,
        });
      }
      expect(tokenParam).toBe('page-2-token');
      return HttpResponse.json({
        issues: [
          {
            id: '102',
            key: 'PROJ-13',
            fields: {
              summary: 'Add audit trail',
              status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              issuetype: { name: 'Task' },
              priority: null,
              assignee: null,
              reporter: { displayName: 'Sam PM' },
              labels: [],
              created: '2026-10-01T09:00:00.000+0000',
              updated: '2026-10-01T09:30:00.000+0000',
              project: { key: 'PROJ' },
            },
          },
        ],
        isLast: true,
      });
    }),
    http.get(`${origin}/rest/api/3/issue/PROJ-12`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      return HttpResponse.json({
        id: '101',
        key: 'PROJ-12',
        fields: {
          summary: 'Fix login timeout',
          description: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: '<img src=x onerror=alert(1)> ADF body' }],
              },
            ],
          },
          status: {
            name: issueStatus,
            statusCategory: { key: issueStatus === 'In Progress' ? 'indeterminate' : 'new' },
          },
          issuetype: { name: 'Bug' },
          priority: { name: 'High' },
          assignee: { displayName: 'Alex Cloud' },
          reporter: { displayName: 'Sam PM' },
          labels: ['auth'],
          created: '2026-10-01T08:00:00.000+0000',
          updated: issueUpdated,
          project: { key: 'PROJ' },
          comment: {
            total: 2,
            comments: [
              {
                id: '202',
                author: { displayName: 'Second Author' },
                body: {
                  type: 'doc',
                  version: 1,
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Later note' }] }],
                },
                created: '2026-10-01T11:00:00.000+0000',
                updated: '2026-10-01T11:00:00.000+0000',
              },
              {
                id: '201',
                author: { displayName: 'First Author' },
                body: {
                  type: 'doc',
                  version: 1,
                  content: [
                    { type: 'paragraph', content: [{ type: 'text', text: 'Earlier note' }] },
                  ],
                },
                created: '2026-10-01T09:00:00.000+0000',
                updated: '2026-10-01T09:00:00.000+0000',
              },
            ],
          },
        },
      });
    }),
    http.get(`${origin}/rest/api/3/issue/PROJ-12/transitions`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      return HttpResponse.json({
        transitions: [
          {
            id: '21',
            name: 'Start Progress',
            to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
          },
          { id: '31', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } },
        ],
      });
    }),
    http.post(`${origin}/rest/api/3/issue/PROJ-12/comment`, async ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      capturedCommentBody = await request.json();
      return HttpResponse.json(
        {
          id: '203',
          author: { displayName: 'Alex Cloud' },
          body: (capturedCommentBody as { body: unknown }).body,
          created: '2026-10-01T12:00:00.000+0000',
          updated: '2026-10-01T12:00:00.000+0000',
        },
        { status: 201 },
      );
    }),
    http.post(`${origin}/rest/api/3/issue/PROJ-12/transitions`, async ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      capturedTransitionBody = await request.json();
      issueStatus = 'In Progress';
      issueUpdated = '2026-10-01T12:05:00.000+0000';
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${origin}/rest/api/3/issue`, async ({ request }) => {
      expect(request.headers.get('authorization')).toBe(expectedAuth);
      capturedCreateBody = await request.json();
      return HttpResponse.json({ id: '999', key: 'PROJ-99' }, { status: 201 });
    }),
  );

  const vault = new JiraVault(profile, protection());
  const jira = new JiraService(profile, vault);

  // Offline list before connecting makes zero network calls.
  expect(await jira.accounts()).toEqual({ keychainAvailable: true, accounts: [] });

  const connected = await jira.connect({ deployment: 'cloud', origin: `${origin}/`, email, token });
  expect(connected.accounts).toHaveLength(1);
  const account = connected.accounts[0]!;
  expect(account).toMatchObject({
    deployment: 'cloud',
    origin,
    accountIdentity: 'acc-12345',
    displayName: 'Alex Cloud',
    email,
  });
  expect(JSON.stringify(connected)).not.toContain(token);
  const manifestPath = join(profile, 'jira-accounts.json');
  expect(await readFile(manifestPath, 'utf8')).not.toContain(token);
  if (process.platform !== 'win32') {
    expect((await stat(manifestPath)).mode & 0o777).toBe(0o600);
  }

  // Verify refreshes displayName cleanly.
  displayName = 'Alex Cloud (Verified)';
  const verified = await jira.verify(account.id);
  expect(verified.accounts[0]?.displayName).toBe('Alex Cloud (Verified)');

  // Paginated projects and non-subtask issue types.
  const firstProjects = await jira.projects(account.id, 0);
  expect(firstProjects.projects.map((p) => p.key)).toEqual(['PROJ']);
  expect(firstProjects.nextStartAt).toBe(1);
  const secondProjects = await jira.projects(account.id, firstProjects.nextStartAt!);
  expect(secondProjects.projects.map((p) => p.key)).toEqual(['INFRA']);
  expect(secondProjects.nextStartAt).toBeNull();

  const details = await jira.projectDetails(account.id, 'PROJ');
  expect(details.issueTypes).toEqual(['Task', 'Bug']);

  // Paginated Cloud /search/jql issues.
  const page1 = await jira.issues(account.id, { preset: 'open_in_project', projectKey: 'PROJ' });
  expect(page1.issues.map((item) => item.key)).toEqual(['PROJ-12']);
  expect(page1.nextPageToken).toBe('page-2-token');
  const page2 = await jira.issues(account.id, {
    preset: 'open_in_project',
    projectKey: 'PROJ',
    nextPageToken: page1.nextPageToken!,
  });
  expect(page2.issues.map((item) => item.key)).toEqual(['PROJ-13']);
  expect(page2.nextPageToken).toBeNull();

  // Issue details parse ADF safely and sort comments chronologically.
  const issue = await jira.issue(account.id, 'PROJ-12');
  expect(issue.description).toBe('<img src=x onerror=alert(1)> ADF body');
  expect(issue.url).toBe(`${origin}/browse/PROJ-12`);
  expect(issue.comments.map((c) => [c.id, c.body])).toEqual([
    ['201', 'Earlier note'],
    ['202', 'Later note'],
  ]);
  expect(issue.transitions.map((t) => t.name)).toEqual(['Start Progress', 'Done']);

  // Reviewed comment write sends Cloud ADF body.
  const commentPreview = await jira.previewWrite(account.id, {
    action: 'comment',
    issueKey: 'PROJ-12',
    body: 'First line\nSecond line',
  });
  const commentResult = await jira.writeIssue(account.id, {
    intent: commentPreview.intent,
    revision: commentPreview.revision,
  });
  expect(commentResult).toMatchObject({
    kind: 'commented',
    issueKey: 'PROJ-12',
    comment: { id: '203', body: 'First line\nSecond line' },
  });
  expect(capturedCommentBody).toEqual({
    body: plainTextToAdf('First line\nSecond line'),
  });

  // Reviewed transition write handles 204 No Content and refreshes issue.
  const transitionPreview = await jira.previewWrite(account.id, {
    action: 'transition',
    issueKey: 'PROJ-12',
    transitionId: '21',
  });
  const transitionResult = await jira.writeIssue(account.id, {
    intent: transitionPreview.intent,
    revision: transitionPreview.revision,
  });
  expect(capturedTransitionBody).toEqual({ transition: { id: '21' } });
  expect(transitionResult).toMatchObject({
    kind: 'transitioned',
    issue: { key: 'PROJ-12', status: 'In Progress' },
    transition: { id: '21', toStatus: 'In Progress' },
  });

  // Reviewed create write sends Cloud ADF description and returns deterministic browse URL.
  const createPreview = await jira.previewWrite(account.id, {
    action: 'create',
    projectKey: 'PROJ',
    issueType: 'Bug',
    summary: 'Handle empty stash',
    description: 'Repro details here',
  });
  const createResult = await jira.writeIssue(account.id, {
    intent: createPreview.intent,
    revision: createPreview.revision,
  });
  expect(createResult).toEqual({
    kind: 'created',
    issueKey: 'PROJ-99',
    issueId: '999',
    url: `${origin}/browse/PROJ-99`,
  });
  expect(capturedCreateBody).toEqual({
    fields: {
      project: { key: 'PROJ' },
      issuetype: { name: 'Bug' },
      summary: 'Handle empty stash',
      description: plainTextToAdf('Repro details here'),
    },
  });

  // Disconnect cleans up account metadata and keychain secret.
  const disconnected = await jira.disconnect(account.id);
  expect(disconnected.accounts).toEqual([]);
  expect(await readdir(join(profile, 'jira-secrets'))).toHaveLength(0);
});

test('Jira Server / Data Center v2 uses Bearer PAT, /project array, /search startAt pagination, and plain-text writes', async () => {
  const profile = await makeTempDir('ok-jira-server-');
  const origin = 'https://jira.internal.example';
  const pat = 'dc-pat-secret-value';
  let capturedCommentBody: unknown;
  let capturedCreateBody: unknown;

  server.use(
    http.get(`${origin}/rest/api/2/myself`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(`Bearer ${pat}`);
      return HttpResponse.json({
        key: 'jdoe',
        name: 'jdoe',
        displayName: 'Jane Server',
        emailAddress: 'jane@internal.example',
      });
    }),
    http.get(`${origin}/rest/api/2/project`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(`Bearer ${pat}`);
      return HttpResponse.json([
        { id: 2, key: 'OPS', name: 'Operations', projectTypeKey: 'service_desk' },
        { id: 1, key: 'APP', name: 'Application', projectTypeKey: 'software' },
      ]);
    }),
    http.get(`${origin}/rest/api/2/project/OPS`, () =>
      HttpResponse.json({
        id: 2,
        key: 'OPS',
        name: 'Operations',
        issueTypes: [{ id: 10, name: 'Incident', subtask: false }],
      }),
    ),
    http.get(`${origin}/rest/api/2/search`, ({ request }) => {
      expect(request.headers.get('authorization')).toBe(`Bearer ${pat}`);
      const startAt = Number(new URL(request.url).searchParams.get('startAt') ?? '0');
      if (startAt === 0) {
        return HttpResponse.json({
          startAt: 0,
          maxResults: 50,
          total: 2,
          issues: [
            {
              id: '501',
              key: 'OPS-7',
              fields: {
                summary: 'Rotate TLS cert',
                status: { name: 'Open', statusCategory: { key: 'new' } },
                issuetype: { name: 'Incident' },
                priority: { name: 'Critical' },
                assignee: { displayName: 'Jane Server' },
                reporter: { name: 'ops-bot' },
                labels: ['tls'],
                created: '2026-10-01T08:00:00.000+0000',
                updated: '2026-10-01T10:00:00.000+0000',
                project: { key: 'OPS' },
              },
            },
          ],
        });
      }
      return HttpResponse.json({
        startAt: 1,
        maxResults: 50,
        total: 2,
        issues: [
          {
            id: '502',
            key: 'OPS-8',
            fields: {
              summary: 'Check backup logs',
              status: { name: 'Open', statusCategory: { key: 'new' } },
              issuetype: { name: 'Incident' },
              priority: null,
              assignee: null,
              reporter: null,
              labels: [],
              created: '2026-10-01T07:00:00.000+0000',
              updated: '2026-10-01T09:00:00.000+0000',
              project: { key: 'OPS' },
            },
          },
        ],
      });
    }),
    http.get(`${origin}/rest/api/2/issue/OPS-7`, () =>
      HttpResponse.json({
        id: '501',
        key: 'OPS-7',
        fields: {
          summary: 'Rotate TLS cert',
          description: 'Plain text description on Server v2',
          status: { name: 'Open', statusCategory: { key: 'new' } },
          issuetype: { name: 'Incident' },
          priority: { name: 'Critical' },
          assignee: { displayName: 'Jane Server' },
          reporter: { name: 'ops-bot' },
          labels: ['tls'],
          created: '2026-10-01T08:00:00.000+0000',
          updated: '2026-10-01T10:00:00.000+0000',
          project: { key: 'OPS' },
          comment: {
            total: 1,
            comments: [
              {
                id: '88',
                author: { displayName: 'Jane Server' },
                body: 'Plain text Server comment',
                created: '2026-10-01T10:15:00.000+0000',
                updated: '2026-10-01T10:15:00.000+0000',
              },
            ],
          },
        },
      }),
    ),
    http.get(`${origin}/rest/api/2/issue/OPS-7/transitions`, () =>
      HttpResponse.json({
        transitions: [
          { id: '4', name: 'Resolve', to: { name: 'Resolved', statusCategory: { key: 'done' } } },
        ],
      }),
    ),
    http.post(`${origin}/rest/api/2/issue/OPS-7/comment`, async ({ request }) => {
      capturedCommentBody = await request.json();
      return HttpResponse.json(
        {
          id: '89',
          author: { displayName: 'Jane Server' },
          body: (capturedCommentBody as { body: string }).body,
          created: '2026-10-01T11:00:00.000+0000',
          updated: '2026-10-01T11:00:00.000+0000',
        },
        { status: 201 },
      );
    }),
    http.post(`${origin}/rest/api/2/issue`, async ({ request }) => {
      capturedCreateBody = await request.json();
      return HttpResponse.json({ id: '600', key: 'OPS-9' }, { status: 201 });
    }),
  );

  const jira = new JiraService(profile, new JiraVault(profile, protection()));
  const state = await jira.connect({ deployment: 'server', origin, token: pat });
  const account = state.accounts[0]!;
  expect(account).toMatchObject({
    deployment: 'server',
    origin,
    accountIdentity: 'jdoe',
    displayName: 'Jane Server',
    email: 'jane@internal.example',
  });

  // Flat array projects are sorted alphabetically by name.
  const projects = await jira.projects(account.id, 0);
  expect(projects.projects.map((p) => p.key)).toEqual(['APP', 'OPS']);

  // Offset pagination on Server /search.
  const page1 = await jira.issues(account.id, { preset: 'open_in_project', projectKey: 'OPS' });
  expect(page1.issues.map((i) => i.key)).toEqual(['OPS-7']);
  expect(page1.nextStartAt).toBe(1);
  const page2 = await jira.issues(account.id, {
    preset: 'open_in_project',
    projectKey: 'OPS',
    startAt: page1.nextStartAt!,
  });
  expect(page2.issues.map((i) => i.key)).toEqual(['OPS-8']);
  expect(page2.nextStartAt).toBeNull();

  // Issue details and plain-text Server v2 comment & create payloads.
  const issue = await jira.issue(account.id, 'OPS-7');
  expect(issue.description).toBe('Plain text description on Server v2');
  expect(issue.comments[0]?.body).toBe('Plain text Server comment');

  const commentPreview = await jira.previewWrite(account.id, {
    action: 'comment',
    issueKey: 'OPS-7',
    body: 'Cert rotated cleanly',
  });
  await jira.writeIssue(account.id, {
    intent: commentPreview.intent,
    revision: commentPreview.revision,
  });
  expect(capturedCommentBody).toEqual({ body: 'Cert rotated cleanly' });

  const createPreview = await jira.previewWrite(account.id, {
    action: 'create',
    projectKey: 'OPS',
    issueType: 'Incident',
    summary: 'Audit backup rotation',
    description: 'Plain text description',
  });
  await jira.writeIssue(account.id, {
    intent: createPreview.intent,
    revision: createPreview.revision,
  });
  expect(capturedCreateBody).toEqual({
    fields: {
      project: { key: 'OPS' },
      issuetype: { name: 'Incident' },
      summary: 'Audit backup rotation',
      description: 'Plain text description',
    },
  });
});

test('JiraService refuses HTTP/redirects, bounds size/timeout, sanitizes errors, detects stale preflight, and flags uncertain writes without retrying', async () => {
  const profile = await makeTempDir('ok-jira-security-');
  const origin = 'https://secure.atlassian.net';
  const email = 'sec@example.com';
  const token = 'super-secret-token-never-echo';

  const jira = new JiraService(profile, new JiraVault(profile, protection()), {
    timeoutMs: 150,
  });

  // HTTP origin refused by schema validation before any network request.
  await expect(
    jira.connect({
      deployment: 'server',
      origin: 'http://insecure.example.com',
      token,
    }),
  ).rejects.toThrow();

  // 302 redirect refused without following.
  let followedRedirect = false;
  server.use(
    http.get(
      `${origin}/rest/api/3/myself`,
      () =>
        new HttpResponse(null, {
          status: 302,
          headers: { location: 'https://evil.example/steal' },
        }),
    ),
    http.get('https://evil.example/steal', () => {
      followedRedirect = true;
      return HttpResponse.json({});
    }),
  );
  await expect(jira.connect({ deployment: 'cloud', origin, email, token })).rejects.toMatchObject({
    code: 'JIRA_REDIRECT_REFUSED',
  });
  expect(followedRedirect).toBe(false);

  // Sanitized error messages NEVER echo tokens or raw server error bodies.
  server.use(
    http.get(`${origin}/rest/api/3/myself`, () =>
      HttpResponse.json({ errorMessages: [`Invalid token ${token}`] }, { status: 401 }),
    ),
  );
  let authError: unknown;
  try {
    await jira.connect({ deployment: 'cloud', origin, email, token });
  } catch (error) {
    authError = error;
  }
  expect(authError).toBeInstanceOf(JiraError);
  expect((authError as JiraError).code).toBe('JIRA_AUTH');
  expect((authError as JiraError).message).not.toContain(token);

  // Oversized identity response rejected cleanly.
  server.use(
    http.get(
      `${origin}/rest/api/3/myself`,
      () =>
        new HttpResponse('x'.repeat(40_000), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
  await expect(jira.connect({ deployment: 'cloud', origin, email, token })).rejects.toMatchObject({
    code: 'JIRA_RESPONSE_TOO_LARGE',
  });

  // Timeout enforced cleanly.
  server.use(
    http.get(`${origin}/rest/api/3/myself`, async ({ request }) => {
      await new Promise<void>((resolve) => {
        request.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return HttpResponse.json({});
    }),
  );
  await expect(jira.connect({ deployment: 'cloud', origin, email, token })).rejects.toMatchObject({
    code: 'JIRA_TIMEOUT',
  });

  // Connect cleanly for stale/uncertain write tests.
  let updatedAt = '2026-10-01T10:00:00.000+0000';
  let postCalls = 0;
  let postMode: 'reject' | 'server-error' | 'network-error' = 'reject';
  const comments = [
    {
      id: '1',
      author: { displayName: 'Sec User' },
      body: {
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial' }] }],
      },
      created: '2026-10-01T09:00:00.000+0000',
      updated: '2026-10-01T09:00:00.000+0000',
    },
  ];
  server.use(
    http.get(`${origin}/rest/api/3/myself`, () =>
      HttpResponse.json({ accountId: 'sec-1', displayName: 'Sec User', emailAddress: email }),
    ),
    http.get(`${origin}/rest/api/3/issue/SEC-5`, () =>
      HttpResponse.json({
        id: '50',
        key: 'SEC-5',
        fields: {
          summary: 'Hardening review',
          description: null,
          status: { name: 'Open', statusCategory: { key: 'new' } },
          issuetype: { name: 'Task' },
          priority: null,
          assignee: null,
          reporter: null,
          labels: [],
          created: '2026-10-01T08:00:00.000+0000',
          updated: updatedAt,
          project: { key: 'SEC' },
          comment: { total: comments.length, comments },
        },
      }),
    ),
    http.get(`${origin}/rest/api/3/issue/SEC-5/transitions`, () =>
      HttpResponse.json({
        transitions: [
          { id: '11', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } },
        ],
      }),
    ),
    http.post(`${origin}/rest/api/3/issue/SEC-5/comment`, () => {
      postCalls++;
      if (postMode === 'reject') {
        return HttpResponse.json({ errorMessages: [`Denied ${token}`] }, { status: 403 });
      }
      if (postMode === 'server-error') {
        // Simulate server committing the comment then returning 502!
        comments.push({
          id: '2',
          author: { displayName: 'Sec User' },
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Uncertain note' }] }],
          },
          created: '2026-10-01T11:00:00.000+0000',
          updated: '2026-10-01T11:00:00.000+0000',
        });
        return new HttpResponse('Bad Gateway', { status: 502 });
      }
      return HttpResponse.error();
    }),
  );

  const connected = await jira.connect({ deployment: 'cloud', origin, email, token });
  const accountId = connected.accounts[0]!.id;

  // Stale preflight check: issue updates between review and submit -> zero POST calls!
  const stalePreview = await jira.previewWrite(accountId, {
    action: 'comment',
    issueKey: 'SEC-5',
    body: 'Stale note',
  });
  updatedAt = '2026-10-01T10:05:00.000+0000';
  await expect(
    jira.writeIssue(accountId, { intent: stalePreview.intent, revision: stalePreview.revision }),
  ).rejects.toMatchObject({ code: 'STALE_JIRA_ISSUE' });
  expect(postCalls).toBe(0);

  // Unavailable transition rejected at preflight.
  await expect(
    jira.previewWrite(accountId, {
      action: 'transition',
      issueKey: 'SEC-5',
      transitionId: '999',
    }),
  ).rejects.toMatchObject({ code: 'JIRA_TRANSITION_UNAVAILABLE' });

  // Deterministic 403 rejection -> JIRA_WRITE_REJECTED, single dispatch, no token leaked.
  const freshPreview = await jira.previewWrite(accountId, {
    action: 'comment',
    issueKey: 'SEC-5',
    body: 'Uncertain note',
  });
  postMode = 'reject';
  let rejectedError: unknown;
  try {
    await jira.writeIssue(accountId, {
      intent: freshPreview.intent,
      revision: freshPreview.revision,
    });
  } catch (error) {
    rejectedError = error;
  }
  expect(rejectedError).toMatchObject({ code: 'JIRA_WRITE_REJECTED' });
  expect((rejectedError as Error).message).not.toContain(token);
  expect(postCalls).toBe(1);

  // 502 after dispatch -> JIRA_WRITE_UNCERTAIN with one dispatch (no retry), and read-only inspection sees the comment!
  postMode = 'server-error';
  await expect(
    jira.writeIssue(accountId, {
      intent: freshPreview.intent,
      revision: freshPreview.revision,
    }),
  ).rejects.toMatchObject({ code: 'JIRA_WRITE_UNCERTAIN' });
  expect(postCalls).toBe(2);

  const inspected = await jira.issue(accountId, 'SEC-5');
  expect(inspected.comments.map((c) => c.body)).toEqual(['Initial', 'Uncertain note']);

  // Network error after dispatch -> JIRA_WRITE_UNCERTAIN with single dispatch.
  const networkPreview = await jira.previewWrite(accountId, {
    action: 'comment',
    issueKey: 'SEC-5',
    body: 'Network drop note',
  });
  postMode = 'network-error';
  await expect(
    jira.writeIssue(accountId, {
      intent: networkPreview.intent,
      revision: networkPreview.revision,
    }),
  ).rejects.toMatchObject({ code: 'JIRA_WRITE_UNCERTAIN' });
  expect(postCalls).toBe(3);

  // Corrupted jira-accounts.json is preserved untouched and fails safely.
  const manifestPath = join(profile, 'jira-accounts.json');
  await writeFile(manifestPath, '{broken json', 'utf8');
  await expect(jira.accounts()).rejects.toMatchObject({ code: 'JIRA_SETTINGS' });
  expect(await readFile(manifestPath, 'utf8')).toBe('{broken json');
});
