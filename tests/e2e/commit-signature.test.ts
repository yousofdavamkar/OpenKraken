import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('commit details display signature verification badges for SSH-signed and unsigned commits', async () => {
  test.skip(
    !!spawnSync('ssh-keygen', ['-V']).error,
    'ssh-keygen is required for SSH commit signing',
  );
  const root = mkdtempSync(join(tmpdir(), 'openkraken-signature-e2e-'));
  const repo = createFixture(join(root, 'repo'));
  const key = join(root, 'signing-key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
  const publicKey = readFileSync(`${key}.pub`, 'utf8').trim();
  const allowed = join(root, 'allowed-signers');
  writeFileSync(allowed, `test@example.test ${publicKey}\n`);

  fixtureGit(repo, ['config', 'user.name', 'Test Author']);
  fixtureGit(repo, ['config', 'user.email', 'test@example.test']);
  fixtureGit(repo, ['config', 'commit.gpgSign', 'false']);
  writeFileSync(join(repo, 'tracked.txt'), 'unsigned commit content\n');
  fixtureGit(repo, ['add', 'tracked.txt']);
  fixtureGit(repo, ['commit', '-m', 'Unsigned test commit']);

  for (const [name, value] of [
    ['gpg.format', 'ssh'],
    ['user.signingKey', key],
    ['gpg.ssh.allowedSignersFile', allowed],
  ])
    fixtureGit(repo, ['config', name!, value!]);

  writeFileSync(join(repo, 'tracked.txt'), 'signed commit content\n');
  fixtureGit(repo, ['add', 'tracked.txt']);
  fixtureGit(repo, ['commit', '-S', '-m', 'Verified SSH commit']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();

    const grid = page.getByRole('grid', { name: 'Commit history' });
    await grid.getByRole('row', { name: /Verified SSH commit/ }).click();
    await grid.press('Enter');

    const details = page.getByRole('region', { name: 'Commit details' });
    await expect(details).toBeVisible();
    const badge = details.getByTestId('commit-signature');
    await expect(badge).toHaveAttribute('data-signature-status', 'valid');
    await expect(badge).toContainText('Verified');
    await expect(badge).toContainText('test@example.test');
    await expect(badge).toContainText('SHA256:');

    await grid.getByRole('row', { name: /Unsigned test commit/ }).click();
    await grid.press('Enter');
    await expect(badge).toHaveAttribute('data-signature-status', 'unsigned');
    await expect(badge).toContainText('Unsigned');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
