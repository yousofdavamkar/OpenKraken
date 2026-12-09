import { randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { protection } from '../../tests/provider-protection.js';
import { ProviderVault } from './src/provider-vault.js';
import { ProviderService } from './src/providers.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-vault-recovery-'));
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

function setupMockProviders() {
  server.use(
    http.get('https://api.github.com/user', ({ request }) => {
      const auth = request.headers.get('authorization');
      if (auth === 'token gh-token-a' || auth === 'token gh-token-a-reconnected') {
        return HttpResponse.json({ id: 101, login: 'alice' });
      }
      if (auth === 'token gh-token-b') {
        return HttpResponse.json({ id: 202, login: 'bob' });
      }
      return HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }),
    http.get('https://git.example.test/api/v3/user', ({ request }) => {
      if (request.headers.get('authorization') === 'token ghe-token-b') {
        return HttpResponse.json({ id: 202, login: 'bob-enterprise' });
      }
      return HttpResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }),
  );
}

describe('Cross-file provider credential & metadata crash recovery', () => {
  test('mid-write crash leaving an orphaned vault secret is detected and cleaned atomically on reconnect or forget', async () => {
    setupMockProviders();
    const dir = join(root, 'orphaned-secret');
    const prot = protection();
    const vault = new ProviderVault(dir, prot);
    const providers = new ProviderService(dir, vault);

    const initial = await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    expect(initial.accounts).toHaveLength(1);
    const accountA = initial.accounts[0]!;

    // Simulate crash after writing a second account's secret to ProviderVault before manifest update.
    const orphanScope = JSON.stringify(['github', 'https://git.example.test', '999']);
    const orphanHash = vault.hashOf(orphanScope);
    await vault.write(orphanScope, 'orphaned-secret-token');

    const restarted = new ProviderService(dir, new ProviderVault(dir, prot));
    const state = await restarted.accounts();
    expect(state.keychainAvailable).toBe(true);
    expect(state.warning).toBe('orphaned-credentials');
    expect(state.orphanedSecrets).toBe(1);
    expect(state.accounts).toHaveLength(1);
    expect(state.accounts[0]!.id).toBe(accountA.id);
    expect(state.accounts[0]!.credentialStatus).toBeUndefined();

    // Existing sibling account stays completely usable.
    await expect(restarted.verify(accountA.id)).resolves.toMatchObject({
      keychainAvailable: true,
    });

    // Forgetting the orphaned hash directly removes it cleanly without touching account A.
    const afterForget = await restarted.disconnect(orphanHash);
    expect(afterForget.warning).toBeUndefined();
    expect(afterForget.orphanedSecrets).toBeUndefined();
    expect(afterForget.accounts).toHaveLength(1);
    expect(await readdir(join(dir, 'provider-secrets'))).toEqual([accountA.id]);

    // Write another orphan and verify reconnecting also cleans up orphans atomically.
    const secondOrphanScope = JSON.stringify(['github', 'https://git.example.test', '888']);
    await vault.write(secondOrphanScope, 'second-orphan-token');
    expect((await restarted.accounts()).orphanedSecrets).toBe(1);

    const reconnected = await restarted.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a-reconnected',
    });
    expect(reconnected.warning).toBeUndefined();
    expect(reconnected.orphanedSecrets).toBeUndefined();
    expect(await readdir(join(dir, 'provider-secrets'))).toEqual([accountA.id]);
  });

  test('missing vault secret reports non-destructive reconnect state without deleting accounts or breaking siblings', async () => {
    setupMockProviders();
    const dir = join(root, 'missing-secret');
    const prot = protection();
    const vault = new ProviderVault(dir, prot);
    const providers = new ProviderService(dir, vault);

    await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    const both = await providers.connect({
      provider: 'github',
      origin: 'https://git.example.test',
      token: 'ghe-token-b',
    });
    expect(both.accounts).toHaveLength(2);
    const accountA = both.accounts.find((a) => a.origin === 'https://github.com')!;
    const accountB = both.accounts.find((a) => a.origin === 'https://git.example.test')!;

    // Simulate crash/removal leaving metadata for A while its encrypted secret is absent.
    await rm(join(dir, 'provider-secrets', accountA.id));

    const restarted = new ProviderService(dir, new ProviderVault(dir, prot));
    const state = await restarted.accounts();
    expect(state.warning).toBe('missing-credentials');
    expect(state.accounts).toHaveLength(2);
    expect(state.accounts.find((a) => a.id === accountA.id)?.credentialStatus).toBe('missing');
    expect(state.accounts.find((a) => a.id === accountB.id)?.credentialStatus).toBeUndefined();

    // Sibling account B remains usable.
    await expect(restarted.verify(accountB.id)).resolves.toMatchObject({
      keychainAvailable: true,
    });

    // Reconnecting account A restores it cleanly.
    const restored = await restarted.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a-reconnected',
    });
    expect(restored.warning).toBeUndefined();
    expect(restored.accounts).toHaveLength(2);
    expect(restored.accounts.every((a) => a.credentialStatus === undefined)).toBe(true);

    // Also verify disconnecting an account whose secret is missing succeeds cleanly.
    await rm(join(dir, 'provider-secrets', accountA.id));
    const afterDisconnect = await restarted.disconnect(accountA.id);
    expect(afterDisconnect.warning).toBeUndefined();
    expect(afterDisconnect.accounts).toEqual([accountB]);
  });

  test('leftover owned temporary files are cleaned safely on startup while preserving valid backups and unrelated files', async () => {
    setupMockProviders();
    const dir = join(root, 'temp-cleanup');
    const prot = protection();
    const vault = new ProviderVault(dir, prot);
    const providers = new ProviderService(dir, vault);

    const connected = await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    const accountA = connected.accounts[0]!;

    const manifestTmp = `provider-accounts.json.${randomUUID()}.tmp`;
    const manifestCorruptBackup = `provider-accounts.corrupt-1700000000000-${randomUUID()}.json`;
    const unrelatedFile = 'custom-user-note.tmp';
    const vaultTmp = `${accountA.id}.${randomUUID()}.tmp`;
    const vaultCorruptBackup = `${accountA.id}.corrupt-1700000000000-${randomUUID()}`;
    const symlinkTmp = `${'b'.repeat(64)}.${randomUUID()}.tmp`;
    const symlinkTarget = join(root, 'should-not-be-deleted.txt');

    await writeFile(join(dir, manifestTmp), '{"partial":', { mode: 0o600 });
    await writeFile(join(dir, manifestCorruptBackup), 'corrupt-backup', { mode: 0o600 });
    await writeFile(join(dir, unrelatedFile), 'keep-me', { mode: 0o600 });
    await writeFile(join(dir, 'provider-secrets', vaultTmp), Buffer.from('partial-secret'), {
      mode: 0o600,
    });
    await writeFile(
      join(dir, 'provider-secrets', vaultCorruptBackup),
      Buffer.from('corrupt-vault'),
      {
        mode: 0o600,
      },
    );
    await writeFile(symlinkTarget, 'preserve-target', { mode: 0o600 });
    if (process.platform !== 'win32') {
      await symlink(symlinkTarget, join(dir, 'provider-secrets', symlinkTmp));
    }

    const restarted = new ProviderService(dir, new ProviderVault(dir, prot));
    const state = await restarted.accounts();
    expect(state).toEqual({
      keychainAvailable: true,
      accounts: [accountA],
    });

    const topEntries = await readdir(dir);
    expect(topEntries).not.toContain(manifestTmp);
    expect(topEntries).toContain(manifestCorruptBackup);
    expect(topEntries).toContain(unrelatedFile);

    const vaultEntries = await readdir(join(dir, 'provider-secrets'));
    expect(vaultEntries).not.toContain(vaultTmp);
    expect(vaultEntries).toContain(accountA.id);
    expect(vaultEntries).toContain(vaultCorruptBackup);
    // Symlinked .tmp file is never followed or unlinked unsafely, and target remains intact.
    expect(await readFile(symlinkTarget, 'utf8')).toBe('preserve-target');
  });

  test('corrupt account metadata with intact vault preserves .corrupt-* backup with 0600 and recovers cleanly on reconnect', async () => {
    setupMockProviders();
    const dir = join(root, 'corrupt-metadata');
    const prot = protection();
    const vault = new ProviderVault(dir, prot);
    const providers = new ProviderService(dir, vault);

    await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    await providers.connect({
      provider: 'github',
      origin: 'https://git.example.test',
      token: 'ghe-token-b',
    });

    // Simulate torn/corrupt metadata file after crash while vault secrets remain intact.
    const damagedPayload = '[{"id":"truncated-corrupt-json';
    await writeFile(join(dir, 'provider-accounts.json'), damagedPayload, { mode: 0o600 });

    const restarted = new ProviderService(dir, new ProviderVault(dir, prot));
    const recovered = await restarted.accounts();
    expect(recovered.keychainAvailable).toBe(true);
    expect(recovered.accounts).toEqual([]);
    expect(recovered.warning).toBe('corrupt-metadata');
    expect(recovered.orphanedSecrets).toBe(2);

    // Damaged manifest must be preserved as a timestamped/UUID .corrupt-* backup with 0600.
    const dirEntries = await readdir(dir);
    expect(dirEntries).not.toContain('provider-accounts.json');
    const corruptBackups = dirEntries.filter((name) =>
      /^provider-accounts\.corrupt-\d+-[0-9a-f-]+\.json$/.test(name),
    );
    expect(corruptBackups).toHaveLength(1);
    const backupPath = join(dir, corruptBackups[0]!);
    expect(await readFile(backupPath, 'utf8')).toBe(damagedPayload);
    if (process.platform !== 'win32') {
      expect((await lstat(backupPath)).mode & 0o777).toBe(0o600);
    }

    // Reconnecting writes a healthy manifest, prunes orphaned vault entries, and keeps the backup.
    const afterReconnect = await restarted.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a-reconnected',
    });
    expect(afterReconnect.warning).toBeUndefined();
    expect(afterReconnect.orphanedSecrets).toBeUndefined();
    expect(afterReconnect.accounts).toHaveLength(1);
    expect(await readdir(join(dir, 'provider-secrets'))).toEqual([afterReconnect.accounts[0]!.id]);
    expect(await readFile(backupPath, 'utf8')).toBe(damagedPayload);
  });

  test('intact metadata with corrupt vault secret keeps sibling usable and quarantines corrupt secret before recovery', async () => {
    setupMockProviders();
    const dir = join(root, 'corrupt-vault');
    const prot = protection();
    const vault = new ProviderVault(dir, prot);
    const providers = new ProviderService(dir, vault);

    await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    const both = await providers.connect({
      provider: 'github',
      origin: 'https://git.example.test',
      token: 'ghe-token-b',
    });
    const accountA = both.accounts.find((a) => a.origin === 'https://github.com')!;
    const accountB = both.accounts.find((a) => a.origin === 'https://git.example.test')!;

    // Corrupt account A's encrypted vault file while leaving account B and manifest intact.
    const damagedSecretBytes = Buffer.from('damaged-encrypted-payload-bytes');
    await writeFile(join(dir, 'provider-secrets', accountA.id), damagedSecretBytes, {
      mode: 0o600,
    });

    const restarted = new ProviderService(dir, new ProviderVault(dir, prot));
    const state = await restarted.accounts();
    expect(state.warning).toBe('corrupt-credentials');
    expect(state.accounts).toHaveLength(2);
    expect(state.accounts.find((a) => a.id === accountA.id)?.credentialStatus).toBe('corrupt');
    expect(state.accounts.find((a) => a.id === accountB.id)?.credentialStatus).toBeUndefined();

    // Sibling account B remains healthy and verifiable.
    await expect(restarted.verify(accountB.id)).resolves.toMatchObject({
      keychainAvailable: true,
    });

    // Reconnecting account A quarantines the corrupt vault file as <hash>.corrupt-* (0600) before saving new secret.
    const recovered = await restarted.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a-reconnected',
    });
    expect(recovered.warning).toBeUndefined();
    expect(recovered.accounts.every((a) => a.credentialStatus === undefined)).toBe(true);

    const secretEntries = await readdir(join(dir, 'provider-secrets'));
    const corruptVaultBackups = secretEntries.filter((name) =>
      name.startsWith(`${accountA.id}.corrupt-`),
    );
    expect(corruptVaultBackups).toHaveLength(1);
    const quarantinePath = join(dir, 'provider-secrets', corruptVaultBackups[0]!);
    expect(await readFile(quarantinePath)).toEqual(damagedSecretBytes);
    if (process.platform !== 'win32') {
      expect((await lstat(quarantinePath)).mode & 0o777).toBe(0o600);
    }

    // Corrupting account B and disconnecting also preserves its corrupt vault file before forgetting B.
    const damagedB = Buffer.from('corrupt-b-bytes');
    await writeFile(join(dir, 'provider-secrets', accountB.id), damagedB, { mode: 0o600 });
    const afterDisconnect = await restarted.disconnect(accountB.id);
    expect(afterDisconnect.warning).toBeUndefined();
    expect(afterDisconnect.accounts.map((a) => a.id)).toEqual([accountA.id]);
    const finalEntries = await readdir(join(dir, 'provider-secrets'));
    const bBackups = finalEntries.filter((name) => name.startsWith(`${accountB.id}.corrupt-`));
    expect(bBackups).toHaveLength(1);
    expect(await readFile(join(dir, 'provider-secrets', bBackups[0]!))).toEqual(damagedB);
  });

  test('locked keychain is never misclassified as corrupt credentials during startup inspection', async () => {
    setupMockProviders();
    const dir = join(root, 'locked-keychain');
    const prot = protection();
    const providers = new ProviderService(dir, new ProviderVault(dir, prot));
    const connected = await providers.connect({
      provider: 'github',
      origin: 'https://github.com',
      token: 'gh-token-a',
    });
    const accountA = connected.accounts[0]!;

    const lockedVault = new ProviderVault(dir, {
      available: async () => false,
      encrypt: async () => {
        throw new Error('locked');
      },
      decrypt: async () => {
        throw new Error('locked');
      },
    });
    const lockedService = new ProviderService(dir, lockedVault);
    const state = await lockedService.accounts();
    expect(state.keychainAvailable).toBe(false);
    expect(state.warning).toBeUndefined();
    expect(state.accounts).toEqual([accountA]);
    // Secret file must remain completely untouched while keychain is locked.
    expect(await readdir(join(dir, 'provider-secrets'))).toEqual([accountA.id]);
    if (process.platform !== 'win32') {
      await chmod(join(dir, 'provider-secrets', accountA.id), 0o600);
    }
    expect(await lockedVault.inspect(JSON.stringify(['github', 'https://github.com', '101']))).toBe(
      'locked',
    );
  });
});
