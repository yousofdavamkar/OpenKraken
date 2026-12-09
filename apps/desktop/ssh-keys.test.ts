import { afterAll, expect, test } from 'vitest';
import { chmod, lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { requestSchema } from '@openkraken/ipc-contract';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import { SshKeyService, parseOpenSshPublicKey } from './src/ssh-keys.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-ssh-keys-'));
const server = providerServer();

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

test('SshKeyService generates Ed25519 keys with real ssh-keygen, computes SHA-256 fingerprint, refuses overwrites, and never reads private keys', async () => {
  const sshDir = join(root, 'ssh-real');
  const service = new SshKeyService(sshDir);

  // Missing ~/.ssh lists cleanly as empty
  expect(await service.list()).toEqual({ directory: sshDir, keys: [], skipped: 0 });

  // Generate an Ed25519 key with a passphrase via real ssh-keygen
  const generated = await service.generate({
    fileName: 'id_ed25519_work',
    comment: 'work@example.test',
    passphrase: 'super-secret-passphrase',
    chooseLocation: false,
  });
  expect(generated).toMatchObject({
    fileName: 'id_ed25519_work.pub',
    keyType: 'ssh-ed25519',
    comment: 'work@example.test',
  });
  expect(generated.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]+$/);

  // Verify permissions on private key are 0600 on POSIX
  if (process.platform !== 'win32') {
    const privStat = await lstat(join(sshDir, 'id_ed25519_work'));
    expect(privStat.mode & 0o777).toBe(0o600);
  }

  // Refuses to overwrite existing key (both base and .pub checks)
  await expect(
    service.generate({
      fileName: 'id_ed25519_work',
      comment: 'other@example.test',
      passphrase: '',
      chooseLocation: false,
    }),
  ).rejects.toMatchObject({ code: 'SSH_KEY_EXISTS' });

  // Make the private key completely unreadable (0o000) to prove list() NEVER reads private keys!
  if (process.platform !== 'win32') {
    await chmod(join(sshDir, 'id_ed25519_work'), 0o000);
  }
  // Place invalid/oversized/private-like .pub files and a symlinked .pub file
  await writeFile(join(sshDir, 'broken.pub'), '-----BEGIN OPENSSH PRIVATE KEY-----\nsecret\n');
  await writeFile(join(sshDir, 'oversized.pub'), `ssh-ed25519 ${'A'.repeat(20000)}\n`);
  await symlink(join(sshDir, 'id_ed25519_work.pub'), join(sshDir, 'linked.pub'));

  try {
    const listed = await service.list();
    expect(listed.keys).toEqual([generated]);
    // broken.pub and oversized.pub skipped; linked.pub filtered as symlink; private key untouched
    expect(listed.skipped).toBe(2);
  } finally {
    if (process.platform !== 'win32') {
      await chmod(join(sshDir, 'id_ed25519_work'), 0o600);
    }
  }
});

test('SshKeyService never leaks passphrase when ssh-keygen fails and detects stale public key on disk', async () => {
  const sshDir = join(root, 'ssh-failure');
  await mkdir(sshDir, { recursive: true });
  const passphrase = 'never-leak-this-passphrase-999';
  const failingService = new SshKeyService(sshDir, async (args) => {
    throw new Error(`Command failed: ssh-keygen ${args.join(' ')}`);
  });
  let caught: unknown;
  try {
    await failingService.generate({
      fileName: 'id_ed25519_fail',
      comment: 'test@example.test',
      passphrase,
      chooseLocation: false,
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject({ code: 'SSH_KEYGEN_FAILED' });
  expect(String((caught as Error).message)).not.toContain(passphrase);

  // Stale fingerprint detection before upload
  const realService = new SshKeyService(sshDir);
  const key = await realService.generate({
    fileName: 'id_ed25519_stale',
    comment: 'a@example.test',
    passphrase: '',
    chooseLocation: false,
  });
  const validated = await realService.readValidatedPublicKey(key.id, key.fingerprint);
  expect(validated.publicKey).toContain('ssh-ed25519 ');
  expect(parseOpenSshPublicKey(validated.publicKey)?.fingerprint).toBe(key.fingerprint);

  await expect(
    realService.readValidatedPublicKey(
      key.id,
      'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ),
  ).rejects.toMatchObject({ code: 'STALE_SSH_KEY' });
});

test('SSH key IPC schemas strictly reject arbitrary paths, .pub generate filenames, and extra fields', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  expect(
    requestSchema.safeParse({
      id,
      method: 'sshKeyGenerate',
      options: {
        fileName: '../escape',
        comment: 'me@host',
        passphrase: '',
        chooseLocation: false,
      },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id,
      method: 'sshKeyGenerate',
      options: {
        fileName: 'id_ed25519.pub',
        comment: 'me@host',
        passphrase: '',
        chooseLocation: false,
      },
    }).success,
  ).toBe(false);
  const validAccountId = 'b'.repeat(64);
  const validFingerprint = `SHA256:${'A'.repeat(43)}`;
  expect(
    requestSchema.safeParse({
      id,
      method: 'sshKeyUpload',
      options: {
        accountId: validAccountId,
        keyId: 'a'.repeat(64),
        fingerprint: validFingerprint,
        title: 'Work laptop',
        extraField: true,
      },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id,
      method: 'sshKeyUpload',
      options: {
        accountId: validAccountId,
        keyId: 'a'.repeat(64),
        fingerprint: validFingerprint,
        title: 'Work laptop',
      },
    }).success,
  ).toBe(true);
});

test('uploading a validated public key succeeds on GitHub, GHES, GitLab, and Bitbucket Cloud and classifies errors', async () => {
  const sshDir = join(root, 'ssh-upload');
  const sshKeys = new SshKeyService(sshDir);
  const key = await sshKeys.generate({
    fileName: 'id_ed25519_upload',
    comment: 'laptop@example.test',
    passphrase: '',
    chooseLocation: false,
  });
  const parsed = await sshKeys.readValidatedPublicKey(key.id, key.fingerprint);
  const directory = join(root, 'provider-upload');
  const providers = new ProviderService(directory, new ProviderVault(directory, protection()));

  const uploadedPayloads: { provider: string; body: unknown }[] = [];
  let githubStatus = 201;

  server.use(
    // GitHub.com
    http.get('https://api.github.com/user', () => HttpResponse.json({ id: 101, login: 'gh-user' })),
    http.post('https://api.github.com/user/keys', async ({ request }) => {
      const body = (await request.json()) as { title: string; key: string };
      uploadedPayloads.push({ provider: 'github', body });
      if (githubStatus !== 201)
        return HttpResponse.json({ message: 'err' }, { status: githubStatus });
      return HttpResponse.json({ id: 801, title: body.title, key: body.key }, { status: 201 });
    }),
    // GHES
    http.get('https://ghes.example.test/api/v3/user', () =>
      HttpResponse.json({ id: 102, login: 'ghes-user' }),
    ),
    http.post('https://ghes.example.test/api/v3/user/keys', async ({ request }) => {
      const body = (await request.json()) as { title: string; key: string };
      uploadedPayloads.push({ provider: 'ghes', body });
      return HttpResponse.json({ id: 802, title: body.title, key: body.key }, { status: 201 });
    }),
    // GitLab
    http.get('https://gitlab.example.test/api/v4/user', () =>
      HttpResponse.json({ id: 201, username: 'gl-user' }),
    ),
    http.post('https://gitlab.example.test/api/v4/user/keys', async ({ request }) => {
      const body = (await request.json()) as { title: string; key: string };
      uploadedPayloads.push({ provider: 'gitlab', body });
      return HttpResponse.json({ id: 803, title: body.title, key: body.key }, { status: 201 });
    }),
    // Bitbucket Cloud
    http.get('https://api.bitbucket.org/2.0/user', () =>
      HttpResponse.json({
        uuid: '{10000000-0000-4000-8000-000000000001}',
        display_name: 'Bitbucket User',
      }),
    ),
    http.post(
      'https://api.bitbucket.org/2.0/users/%7B10000000-0000-4000-8000-000000000001%7D/ssh-keys',
      async ({ request }) => {
        const body = (await request.json()) as { label: string; key: string };
        uploadedPayloads.push({ provider: 'bitbucket', body });
        return HttpResponse.json(
          { uuid: '{key-uuid-1}', label: body.label, key: body.key },
          { status: 201 },
        );
      },
    ),
  );

  const ghAccount = (
    await providers.connect({ provider: 'github', origin: 'https://github.com', token: 'gh-tok' })
  ).accounts[0]!;
  const ghesAccount = (
    await providers.connect({
      provider: 'github',
      origin: 'https://ghes.example.test',
      token: 'ghes-tok',
    })
  ).accounts.find((a) => a.origin === 'https://ghes.example.test')!;
  const glAccount = (
    await providers.connect({
      provider: 'gitlab',
      origin: 'https://gitlab.example.test',
      token: 'gl-tok',
    })
  ).accounts.find((a) => a.provider === 'gitlab')!;
  const bbAccount = (
    await providers.connect({
      provider: 'bitbucket',
      origin: 'https://bitbucket.org',
      token: 'bb-tok',
    })
  ).accounts.find((a) => a.provider === 'bitbucket')!;

  expect(
    await providers.uploadSshKey(ghAccount.id, 'Work Laptop', parsed.publicKey, key.fingerprint),
  ).toEqual({
    id: '801',
    title: 'Work Laptop',
    provider: 'github',
    fingerprint: key.fingerprint,
  });

  expect(
    await providers.uploadSshKey(ghesAccount.id, 'GHES Key', parsed.publicKey, key.fingerprint),
  ).toEqual({
    id: '802',
    title: 'GHES Key',
    provider: 'github',
    fingerprint: key.fingerprint,
  });

  expect(
    await providers.uploadSshKey(glAccount.id, 'GitLab Key', parsed.publicKey, key.fingerprint),
  ).toEqual({
    id: '803',
    title: 'GitLab Key',
    provider: 'gitlab',
    fingerprint: key.fingerprint,
  });

  expect(
    await providers.uploadSshKey(bbAccount.id, 'Bitbucket Key', parsed.publicKey, key.fingerprint),
  ).toEqual({
    id: '{key-uuid-1}',
    title: 'Bitbucket Key',
    provider: 'bitbucket',
    fingerprint: key.fingerprint,
  });

  expect(uploadedPayloads).toEqual([
    { provider: 'github', body: { title: 'Work Laptop', key: parsed.publicKey } },
    { provider: 'ghes', body: { title: 'GHES Key', key: parsed.publicKey } },
    { provider: 'gitlab', body: { title: 'GitLab Key', key: parsed.publicKey } },
    { provider: 'bitbucket', body: { label: 'Bitbucket Key', key: parsed.publicKey } },
  ]);

  // Error classification: 422 rejected vs 500 uncertain
  githubStatus = 422;
  await expect(
    providers.uploadSshKey(ghAccount.id, 'Duplicate', parsed.publicKey, key.fingerprint),
  ).rejects.toMatchObject({ code: 'PROVIDER_SSH_KEY_REJECTED' });
  githubStatus = 500;
  await expect(
    providers.uploadSshKey(ghAccount.id, 'Uncertain', parsed.publicKey, key.fingerprint),
  ).rejects.toMatchObject({ code: 'PROVIDER_WRITE_UNCERTAIN' });
});
