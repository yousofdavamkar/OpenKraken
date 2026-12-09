import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import {
  providerAzureCloneUrlSchema,
  providerAzureOriginSchema,
  requestSchema,
  resultSchema,
} from '@openkraken/ipc-contract';
import { protection } from '../../tests/provider-protection.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault, electronSecretProtection } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-azure-provider-'));
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

const userId = '11111111-2222-4333-8444-555555555555';
const projectId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const repoId = '99999999-8888-4777-8666-555555555555';
const pat = 'azure-fixture-pat-secret';
const expectedBasic = `Basic ${Buffer.from(`:${pat}`, 'utf8').toString('base64')}`;

test('Azure DevOps Services validates PAT via connectionData, protects vault secrets, verifies and disconnects', async () => {
  const directory = join(root, 'services-auth');
  const vault = new ProviderVault(directory, protection());
  const service = new ProviderService(directory, vault);
  let displayName = 'Jane Doe';
  let currentUserId = userId.toUpperCase();
  let calls = 0;

  server.use(
    http.get('https://dev.azure.com/contoso/_apis/connectionData', ({ request }) => {
      calls++;
      expect(new URL(request.url).searchParams.get('api-version')).toBe('7.1-preview');
      expect(request.headers.get('authorization')).toBe(expectedBasic);
      expect(request.headers.get('user-agent')).toContain('OpenKraken');
      return HttpResponse.json({
        authenticatedUser: { id: currentUserId, providerDisplayName: displayName },
        authorizedUser: { id: currentUserId },
      });
    }),
  );

  const connected = await service.connect({
    provider: 'azure',
    origin: 'https://dev.azure.com/contoso/',
    token: pat,
  });
  expect(connected.accounts).toEqual([
    {
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      provider: 'azure',
      origin: 'https://dev.azure.com/contoso',
      providerUserId: userId,
      login: 'Jane Doe',
    },
  ]);
  expect(JSON.stringify(connected)).not.toContain(pat);
  const manifest = await readFile(join(directory, 'provider-accounts.json'), 'utf8');
  expect(manifest).not.toContain(pat);
  const secretFiles = await readdir(join(directory, 'provider-secrets'));
  expect(secretFiles).toHaveLength(1);
  expect((await readFile(join(directory, 'provider-secrets', secretFiles[0]!))).includes(pat)).toBe(
    false,
  );

  const account = connected.accounts[0]!;
  // Offline listing across restart does not hit network.
  const reopened = new ProviderService(directory, vault);
  expect(await reopened.accounts()).toEqual(connected);
  expect(calls).toBe(1);

  // Verify refreshes display name and checks user UUID stability.
  displayName = 'Jane Updated';
  const verified = await reopened.verify(account.id);
  expect(verified.accounts[0]).toMatchObject({ id: account.id, login: 'Jane Updated' });
  expect(calls).toBe(2);

  // Changed authenticated user UUID is rejected.
  currentUserId = '22222222-2222-4333-8444-555555555555';
  await expect(reopened.verify(account.id)).rejects.toMatchObject({ code: 'PROVIDER_ACCOUNT' });

  await reopened.disconnect(account.id);
  expect((await reopened.accounts()).accounts).toEqual([]);
  expect(await readdir(join(directory, 'provider-secrets'))).toEqual([]);
});

test('self-hosted Azure DevOps Server collection URLs, multiple orgs, and OS keychain refusal work properly', async () => {
  const directory = join(root, 'self-hosted');
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  server.use(
    http.get('https://dev.azure.com/org-a/_apis/connectionData', () =>
      HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Alice' } }),
    ),
    http.get('https://devops.corp.test/tfs/DefaultCollection/_apis/connectionData', () =>
      HttpResponse.json({
        authenticatedUser: { id: userId, customDisplayName: 'Alice OnPrem' },
      }),
    ),
  );

  const first = await service.connect({
    provider: 'azure',
    origin: 'https://dev.azure.com/org-a',
    token: 'pat-org-a',
  });
  const second = await service.connect({
    provider: 'azure',
    origin: 'https://devops.corp.test/tfs/DefaultCollection/',
    token: 'pat-onprem',
  });
  expect(second.accounts).toHaveLength(2);
  expect(first.accounts[0]!.id).not.toBe(second.accounts[1]!.id);
  expect(second.accounts[1]).toMatchObject({
    provider: 'azure',
    origin: 'https://devops.corp.test/tfs/DefaultCollection',
    login: 'Alice OnPrem',
  });

  // Plaintext Linux backend is refused by ProviderVault.
  const lockedDir = join(root, 'locked-vault');
  const plaintextLinux = electronSecretProtection(
    {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'basic_text',
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (bytes) => ({ result: bytes.toString(), shouldReEncrypt: false }),
    },
    'linux',
  );
  const lockedService = new ProviderService(
    lockedDir,
    new ProviderVault(lockedDir, plaintextLinux),
  );
  expect((await lockedService.accounts()).keychainAvailable).toBe(false);
  await expect(
    lockedService.connect({
      provider: 'azure',
      origin: 'https://dev.azure.com/org-a',
      token: 'pat-org-a',
    }),
  ).rejects.toMatchObject({ code: 'KEYCHAIN_UNAVAILABLE' });
});

test('Azure transport refuses HTTP, invalid origins, redirects, 203 HTML fallback, oversized bodies, and honors cancellation & rate limits', async () => {
  const directory = join(root, 'transport');
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  let mode: 'auth401' | 'auth203' | 'html200' | 'redirect' | 'large' | 'cancel' | 'rate' =
    'auth401';
  let calls = 0;
  let escaped = false;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });

  const transportOrigin = 'https://devops.corp.test/DefaultCollection';
  server.use(
    http.get(`${transportOrigin}/_apis/connectionData`, async ({ request }) => {
      calls++;
      if (mode === 'redirect')
        return HttpResponse.redirect('https://attacker.test/_apis/connectionData');
      if (mode === 'auth203')
        return new HttpResponse(`<html>Sign in ${pat}</html>`, {
          status: 203,
          headers: { 'content-type': 'text/html' },
        });
      if (mode === 'html200')
        return new HttpResponse(`<html>Sign in ${pat}</html>`, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      if (mode === 'large')
        return new HttpResponse('x'.repeat(65537), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if (mode === 'cancel') {
        entered();
        await new Promise<void>((resolve) => {
          request.signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return HttpResponse.json({
          authenticatedUser: { id: userId, providerDisplayName: 'Late' },
        });
      }
      if (mode === 'rate')
        return HttpResponse.json(
          { message: pat },
          { status: 429, headers: { 'Retry-After': '60' } },
        );
      return HttpResponse.json({ message: `Rejected ${pat}` }, { status: 401 });
    }),
    http.get('https://attacker.test/_apis/connectionData', () => {
      escaped = true;
      return HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Evil' } });
    }),
  );

  for (const invalidOrigin of [
    'http://dev.azure.com/contoso',
    'https://dev.azure.com',
    'https://dev.azure.com/',
    'https://dev.azure.com/org/extra',
    'https://user:pass@dev.azure.com/contoso',
    'https://dev.azure.com/contoso?token=abc',
    'https://dev.azure.com/..',
    'https://dev.azure.com/_apis',
    'https://devops.corp.test/',
  ]) {
    await expect(
      service.connect({ provider: 'azure', origin: invalidOrigin, token: pat }),
    ).rejects.toThrow();
  }
  expect(calls).toBe(0);

  for (const [nextMode, code] of [
    ['auth401', 'PROVIDER_AUTH'],
    ['auth203', 'PROVIDER_AUTH'],
    ['html200', 'PROVIDER_AUTH'],
    ['redirect', 'PROVIDER_REQUEST'],
    ['large', 'PROVIDER_REQUEST'],
  ] as const) {
    mode = nextMode;
    await expect(
      service.connect({ provider: 'azure', origin: transportOrigin, token: pat }),
    ).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining(pat),
    });
  }
  expect(escaped).toBe(false);

  mode = 'cancel';
  const controller = new AbortController();
  const pending = expect(
    service.connect({ provider: 'azure', origin: transportOrigin, token: pat }, controller.signal),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  await started;
  controller.abort();
  await pending;

  mode = 'rate';
  for (let i = 0; i < 2; i++) {
    await expect(
      service.connect({ provider: 'azure', origin: transportOrigin, token: pat }),
    ).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMIT',
      retryAt: expect.any(Number),
    });
  }
  // Second call was blocked locally by rate-limit policy without another network request.
  expect(calls).toBe(7);
  expect((await service.accounts()).accounts).toEqual([]);
});

test('Azure browses projects and repositories (project-scoped and org-wide), caches ETags, and supplies org-scoped Git credentials', async () => {
  const directory = join(root, 'repos');
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  let projectStatus = 200;
  let lastIfNoneMatch: string | null = null;
  let foreignProject = false;

  server.use(
    http.get('https://dev.azure.com/contoso/_apis/connectionData', () =>
      HttpResponse.json({ authenticatedUser: { id: userId, providerDisplayName: 'Jane Doe' } }),
    ),
    http.get('https://dev.azure.com/contoso/_apis/projects', ({ request }) => {
      lastIfNoneMatch = request.headers.get('if-none-match');
      if (projectStatus !== 200) return new HttpResponse(null, { status: projectStatus });
      const url = new URL(request.url);
      const skip = Number(url.searchParams.get('$skip'));
      expect(url.searchParams.get('$top')).toBe('100');
      if (skip === 0)
        return HttpResponse.json(
          {
            value: [
              {
                id: projectId,
                name: 'Contoso App',
                description: 'Main platform',
                visibility: 'private',
              },
            ],
          },
          {
            headers: {
              ETag: '"proj-v1"',
              'x-ms-continuationtoken': 'token-page-2',
            },
          },
        );
      return HttpResponse.json({
        value: [
          {
            id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            name: 'Docs',
            description: null,
            visibility: 'public',
          },
        ],
      });
    }),
    http.get('https://dev.azure.com/contoso/Contoso%20App/_apis/git/repositories', () =>
      HttpResponse.json({
        value: [
          {
            id: repoId,
            name: 'web-client',
            isDisabled: false,
            remoteUrl: 'https://attacker.test/evil/_git/repo',
            project: {
              id: foreignProject ? 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee' : projectId,
              name: foreignProject ? 'Other' : 'Contoso App',
              description: 'Main platform',
              visibility: 'private',
            },
          },
        ],
      }),
    ),
    http.get('https://dev.azure.com/contoso/_apis/git/repositories', () =>
      HttpResponse.json({
        value: [
          {
            id: repoId,
            name: 'web-client',
            isDisabled: false,
            project: { id: projectId, name: 'Contoso App', visibility: 'private' },
          },
          {
            id: '88888888-8888-4777-8666-555555555555',
            name: 'handbook',
            isDisabled: true,
            project: {
              id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
              name: 'Docs',
              visibility: 'public',
            },
          },
        ],
      }),
    ),
  );

  const account = (
    await service.connect({
      provider: 'azure',
      origin: 'https://dev.azure.com/contoso',
      token: pat,
    })
  ).accounts[0]!;

  const page1 = await service.azureProjects(account.id, 1);
  expect(page1).toEqual({
    projects: [
      { id: projectId, name: 'Contoso App', description: 'Main platform', visibility: 'private' },
    ],
    nextPage: 2,
    limited: false,
  });
  // ETag conditional 304 revalidation
  projectStatus = 304;
  expect(await service.azureProjects(account.id, 1)).toEqual(page1);
  expect(lastIfNoneMatch).toBe('"proj-v1"');

  projectStatus = 200;
  const page2 = await service.azureProjects(account.id, 2);
  expect(page2).toEqual({
    projects: [
      {
        id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        name: 'Docs',
        description: '',
        visibility: 'public',
      },
    ],
    nextPage: null,
    limited: false,
  });

  // Project-scoped repositories build canonical clone URL ignoring server remoteUrl
  const projectRepos = await service.azureRepositories(account.id, {
    project: page1.projects[0]!,
    page: 1,
  });
  expect(projectRepos).toEqual({
    repositories: [
      {
        id: repoId,
        owner: 'Contoso App',
        name: 'web-client',
        description: 'Main platform',
        private: true,
        visibility: 'private',
        archived: false,
        cloneUrl: 'https://dev.azure.com/contoso/Contoso%20App/_git/web-client',
      },
    ],
    nextPage: null,
    limited: false,
  });

  // Reject repository outside selected project
  foreignProject = true;
  await expect(
    service.azureRepositories(account.id, { project: page1.projects[0]!, page: 1 }),
  ).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE' });
  foreignProject = false;

  // Org-wide repositories via both azureRepositories (no project) and repositories()
  const orgRepos = await service.repositories(account.id, 1);
  expect(orgRepos.repositories.map((r) => r.cloneUrl)).toEqual([
    'https://dev.azure.com/contoso/Contoso%20App/_git/web-client',
    'https://dev.azure.com/contoso/Docs/_git/handbook',
  ]);
  expect(orgRepos.repositories[1]).toMatchObject({
    private: false,
    visibility: 'public',
    archived: true,
  });

  // Saved-account Git credentials accept canonical org URLs and reject foreign orgs/hosts
  expect(
    await service.gitCredential(
      account.id,
      'https://dev.azure.com/contoso/Contoso%20App/_git/web-client',
    ),
  ).toEqual({
    url: 'https://dev.azure.com/contoso/Contoso%20App/_git/web-client',
    username: 'pat',
    password: pat,
  });
  for (const badUrl of [
    'https://dev.azure.com/other-org/Contoso%20App/_git/web-client',
    'https://dev.azure.com/contoso/Contoso%20App/web-client.git',
    'http://dev.azure.com/contoso/Contoso%20App/_git/web-client',
    'https://user@dev.azure.com/contoso/Contoso%20App/_git/web-client',
    'https://dev.azure.com/contoso/Contoso%20App/_git/web-client?foo=1',
    'https://github.com/contoso/web-client.git',
  ]) {
    await expect(service.gitCredential(account.id, badUrl)).rejects.toMatchObject({
      code: 'PROVIDER_CLONE_URL',
    });
  }
});

test('strict Azure IPC schemas enforce bounds, enums, and reject unknown extra properties', () => {
  expect(providerAzureOriginSchema.safeParse('https://dev.azure.com/contoso/').data).toBe(
    'https://dev.azure.com/contoso',
  );
  expect(
    providerAzureCloneUrlSchema.safeParse('https://dev.azure.com/contoso/My%20Proj/_git/api')
      .success,
  ).toBe(true);
  expect(
    providerAzureCloneUrlSchema.safeParse('https://dev.azure.com/contoso/My%20Proj/api').success,
  ).toBe(false);

  const validRequest = {
    id: '11111111-1111-4111-8111-111111111111',
    method: 'providerAzurePullVotePreview',
    accountId: 'a'.repeat(64),
    options: {
      repository: { project: 'Contoso', repositoryId: repoId, repositoryName: 'web' },
      number: 42,
      vote: 10,
    },
  };
  expect(requestSchema.safeParse(validRequest).success).toBe(true);
  // Extra unknown field rejected by .strict()
  expect(requestSchema.safeParse({ ...validRequest, extra: true }).success).toBe(false);
  // Invalid vote code rejected
  expect(
    requestSchema.safeParse({
      ...validRequest,
      options: { ...validRequest.options, vote: 7 },
    }).success,
  ).toBe(false);

  const validResult = {
    kind: 'providerAzureProjects',
    page: {
      projects: [{ id: projectId, name: 'Contoso', description: '', visibility: 'private' }],
      nextPage: null,
      limited: false,
    },
  };
  expect(resultSchema.safeParse(validResult).success).toBe(true);
  expect(resultSchema.safeParse({ ...validResult, extra: 1 }).success).toBe(false);
});
