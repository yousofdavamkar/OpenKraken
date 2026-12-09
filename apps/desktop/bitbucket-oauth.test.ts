import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { http, HttpResponse, passthrough } from 'msw';
import { setupServer } from 'msw/node';
import { protection } from '../../tests/provider-protection.js';
import { bitbucketUserFixture } from '../../tests/bitbucket-fixtures.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';
import { GitHubProvider } from './src/github-provider.js';
import { GitHubOAuth } from './src/github-device.js';
import { GitLabProvider } from './src/gitlab-provider.js';
import { GitLabOAuth } from './src/gitlab-oauth.js';
import { BitbucketProvider } from './src/bitbucket-provider.js';
import { BitbucketOAuth } from './src/bitbucket-oauth.js';
import { BitbucketDcProvider } from './src/bitbucket-dc-provider.js';
import { requestSchema, serviceRequestSchema } from '@openkraken/ipc-contract';

const root = await mkdtemp(join(tmpdir(), 'openkraken-bitbucket-oauth-'));
const server = setupServer(http.all(/^http:\/\/127\.0\.0\.1:/, () => passthrough()));

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

async function freePort() {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const port = address.port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}

test('Bitbucket OAuth 2.0 PKCE completes loopback sign-in, enforces single-use state, rotates refresh tokens and supplies x-token-auth for Git', async () => {
  const directory = join(root, 'pkce');
  const vault = new ProviderVault(directory, protection());
  let clock = 1_700_000_000_000;
  const service = new ProviderService(
    directory,
    vault,
    new GitHubProvider(),
    new GitHubOAuth(),
    () => clock,
    new GitLabProvider(),
    new GitLabOAuth(),
    new BitbucketProvider(),
    new BitbucketOAuth(undefined, () => clock),
    new BitbucketDcProvider(),
  );
  const callbackPort = await freePort();
  const startRequest = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerBitbucketStart' as const,
    options: { clientId: 'bb-consumer-id', callbackPort },
  };
  expect(requestSchema.safeParse(startRequest).success).toBe(true);
  expect(serviceRequestSchema.safeParse(startRequest).success).toBe(false);

  let challengeParam = '';
  let tokenCount = 0;
  let userFailsOnce = false;
  server.use(
    http.post('https://bitbucket.org/site/oauth2/access_token', async ({ request }) => {
      const params = new URLSearchParams(await request.text());
      expect(params.has('client_secret')).toBe(false);
      tokenCount++;
      if (params.get('grant_type') === 'authorization_code') {
        const verifier = params.get('code_verifier') ?? '';
        expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challengeParam);
        expect(params.get('code')).toBe('bb-auth-code');
        return HttpResponse.json({
          access_token: 'bb-access-1',
          refresh_token: 'bb-refresh-1',
          token_type: 'bearer',
          expires_in: 3600,
        });
      }
      expect(params.get('grant_type')).toBe('refresh_token');
      expect(params.get('refresh_token')).toBe('bb-refresh-1');
      return HttpResponse.json({
        access_token: 'bb-access-2',
        refresh_token: 'bb-refresh-2',
        token_type: 'bearer',
        expires_in: 3600,
      });
    }),
    http.get('https://api.bitbucket.org/2.0/user', ({ request }) => {
      if (userFailsOnce) {
        userFailsOnce = false;
        return new HttpResponse(null, { status: 503 });
      }
      const auth = request.headers.get('authorization');
      if (auth !== 'Bearer bb-access-1' && auth !== 'Bearer bb-access-2')
        return new HttpResponse(null, { status: 401 });
      return HttpResponse.json(bitbucketUserFixture);
    }),
  );

  const challenge = await service.bitbucketStart({ clientId: 'bb-consumer-id', callbackPort });
  const authUrl = new URL(service.bitbucketAuthorizationUri(challenge.id));
  expect(authUrl.origin).toBe('https://bitbucket.org');
  expect(authUrl.pathname).toBe('/site/oauth2/authorize');
  expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
  challengeParam = authUrl.searchParams.get('code_challenge')!;
  const state = authUrl.searchParams.get('state')!;

  // Poll before callback returns pending challenge
  expect(await service.bitbucketPoll(challenge.id)).toMatchObject({
    kind: 'providerBitbucket',
    challenge: { id: challenge.id },
  });

  // Wrong state is rejected with 400
  const badCallback = new URL(challenge.redirectUri);
  badCallback.searchParams.set('code', 'bb-auth-code');
  badCallback.searchParams.set('state', 'wrong-state');
  expect((await fetch(badCallback)).status).toBe(400);

  // Valid single-use callback succeeds
  const callback = new URL(challenge.redirectUri);
  callback.searchParams.set('code', 'bb-auth-code');
  callback.searchParams.set('state', state);
  expect((await fetch(callback)).status).toBe(200);

  // Poll exchanges code and connects account
  const connected = await service.bitbucketPoll(challenge.id);
  expect(connected.kind).toBe('providerAccounts');
  if (connected.kind !== 'providerAccounts') throw new Error('Expected connected accounts');
  const account = connected.state.accounts[0]!;
  expect(account).toMatchObject({
    provider: 'bitbucket',
    origin: 'https://bitbucket.org',
    providerUserId: bitbucketUserFixture.uuid,
    authentication: 'pkce',
  });
  expect(await readFile(join(directory, 'provider-accounts.json'), 'utf8')).not.toContain(
    'bb-access',
  );
  expect(await readFile(join(directory, 'provider-accounts.json'), 'utf8')).not.toContain(
    'bb-refresh',
  );

  // Git credential uses x-token-auth for Bitbucket OAuth PKCE
  expect(await service.gitCredential(account.id, 'https://bitbucket.org/team/project.git')).toEqual(
    {
      url: 'https://bitbucket.org/team/project.git',
      username: 'x-token-auth',
      password: 'bb-access-1',
    },
  );

  // Rotating refresh token persists before identity check even if identity transiently fails
  clock += 3550 * 1000;
  userFailsOnce = true;
  await expect(service.verify(account.id)).rejects.toMatchObject({ code: 'PROVIDER_REQUEST' });
  expect(tokenCount).toBe(2);

  // Next verify uses persisted rotated access token without re-calling refresh
  const verified = await service.verify(account.id);
  expect(verified.accounts[0]!.id).toBe(account.id);
  expect(tokenCount).toBe(2);
  expect(await service.gitCredential(account.id, 'https://bitbucket.org/team/project.git')).toEqual(
    {
      url: 'https://bitbucket.org/team/project.git',
      username: 'x-token-auth',
      password: 'bb-access-2',
    },
  );
});

test('Bitbucket OAuth rejects denied authorization and closes loopback server on cancel', async () => {
  const directory = join(root, 'cancel');
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  const callbackPort = await freePort();

  // Denied authorization
  const deniedChallenge = await service.bitbucketStart({ clientId: 'bb-client', callbackPort });
  const authUrl = new URL(service.bitbucketAuthorizationUri(deniedChallenge.id));
  const denyUrl = new URL(deniedChallenge.redirectUri);
  denyUrl.searchParams.set('error', 'access_denied');
  denyUrl.searchParams.set('state', authUrl.searchParams.get('state')!);
  expect((await fetch(denyUrl)).status).toBe(200);
  await expect(service.bitbucketPoll(deniedChallenge.id)).rejects.toMatchObject({
    code: 'BITBUCKET_AUTH_DENIED',
  });

  // Cancel closes callback port immediately
  const cancelledChallenge = await service.bitbucketStart({ clientId: 'bb-client', callbackPort });
  service.bitbucketCancel(cancelledChallenge.id);
  await expect(service.bitbucketPoll(cancelledChallenge.id)).rejects.toMatchObject({
    code: 'BITBUCKET_AUTH_EXPIRED',
  });
  await expect(fetch(cancelledChallenge.redirectUri)).rejects.toThrow();
});
