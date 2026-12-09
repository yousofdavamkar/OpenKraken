import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fixtureProtection } from './provider-fixtures.js';

test('SSH keys dialog lists ~/.ssh/*.pub, generates Ed25519 keys, refuses overwrite, and uploads public keys to GitHub, GitLab, and Bitbucket', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-ssh-keys-ui-'));
  const fakeHome = join(root, 'home');
  mkdirSync(fakeHome, { recursive: true });
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
    env: { ...process.env, HOME: fakeHome },
  });
  try {
    await fixtureProtection(app);
    await app.evaluate(({ session }) => {
      const uploads: { url: string; body: unknown }[] = [];
      Object.assign(globalThis, { sshUploads: uploads });
      session.fromPartition('openkraken-providers').fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === 'https://api.github.com') {
          if (url.pathname === '/user') return Response.json({ id: 11, login: 'gh-dev' });
          if (url.pathname === '/user/keys' && init?.method === 'POST') {
            const body = JSON.parse(String(init.body)) as { title: string; key: string };
            uploads.push({ url: url.href, body });
            return Response.json({ id: 501, title: body.title, key: body.key }, { status: 201 });
          }
        }
        if (url.origin === 'https://gitlab.com') {
          if (url.pathname === '/api/v4/user') return Response.json({ id: 22, username: 'gl-dev' });
          if (url.pathname === '/api/v4/user/keys' && init?.method === 'POST') {
            const body = JSON.parse(String(init.body)) as { title: string; key: string };
            uploads.push({ url: url.href, body });
            return Response.json({ id: 502, title: body.title, key: body.key }, { status: 201 });
          }
        }
        if (url.origin === 'https://api.bitbucket.org') {
          if (url.pathname === '/2.0/user')
            return Response.json({
              uuid: '{10000000-0000-4000-8000-000000000099}',
              display_name: 'Bitbucket Dev',
            });
          if (
            url.pathname === '/2.0/users/%7B10000000-0000-4000-8000-000000000099%7D/ssh-keys' &&
            init?.method === 'POST'
          ) {
            const body = JSON.parse(String(init.body)) as { label: string; key: string };
            uploads.push({ url: url.href, body });
            return Response.json(
              { uuid: '{key-503}', label: body.label, key: body.key },
              { status: 201 },
            );
          }
        }
        throw new Error(`Unexpected endpoint: ${url.href}`);
      };
    });

    const page = await app.firstWindow();
    // Connect GitHub, GitLab, and Bitbucket accounts
    for (const options of [
      { provider: 'github' as const, origin: 'https://github.com', token: 'gh-pat' },
      { provider: 'gitlab' as const, origin: 'https://gitlab.com', token: 'gl-pat' },
      { provider: 'bitbucket' as const, origin: 'https://bitbucket.org', token: 'bb-pat' },
    ]) {
      expect(
        (
          await page.evaluate(
            (opts) =>
              window.openkraken.request({
                id: crypto.randomUUID(),
                method: 'providerConnect',
                options: opts,
              }),
            options,
          )
        ).kind,
      ).toBe('providerAccounts');
    }

    // 1. Open SSH keys via Command Palette (providers.sshKeys)
    await page.getByRole('button', { name: 'Commands', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByLabel('Search commands').fill('SSH keys');
    await expect(palette.getByRole('option', { name: 'SSH keys', exact: true })).toBeVisible();
    await palette.getByLabel('Search commands').press('Enter');

    const sshDialog = page.getByRole('dialog', { name: 'SSH keys', exact: true });
    await expect(sshDialog).toBeVisible();
    await expect(sshDialog).toContainText('No OpenSSH public keys found in ~/.ssh.');

    // 2. Generate an Ed25519 SSH key with passphrase
    await sshDialog.getByLabel('Key file name', { exact: true }).fill('id_ed25519_work');
    await sshDialog.getByLabel('Comment (optional)', { exact: true }).fill('work@openkraken.test');
    await sshDialog.getByLabel('Passphrase (optional)', { exact: true }).fill('test-passphrase-42');
    await sshDialog.getByLabel('Confirm passphrase', { exact: true }).fill('test-passphrase-42');
    await sshDialog.getByRole('button', { name: 'Generate Ed25519 key', exact: true }).click();

    await expect(
      sshDialog.getByRole('status').filter({ hasText: 'Generated id_ed25519_work.pub' }),
    ).toBeVisible();
    await expect(sshDialog.getByRole('list', { name: 'Public key list' })).toContainText(
      'id_ed25519_work.pub',
    );
    await expect(sshDialog.getByRole('list', { name: 'Public key list' })).toContainText('SHA256:');
    // Passphrase inputs must be cleared immediately
    await expect(sshDialog.getByLabel('Passphrase (optional)', { exact: true })).toHaveValue('');
    await expect(sshDialog.getByLabel('Confirm passphrase', { exact: true })).toHaveValue('');

    // Verify private key on disk has 0600 permissions
    const privPath = join(fakeHome, '.ssh', 'id_ed25519_work');
    const pubText = readFileSync(`${privPath}.pub`, 'utf8').trim();
    if (process.platform !== 'win32') {
      expect(statSync(privPath).mode & 0o777).toBe(0o600);
    }

    // 3. Refuses overwrite when generating with the same file name
    await sshDialog.getByRole('button', { name: 'Generate Ed25519 key', exact: true }).click();
    await expect(sshDialog.getByRole('alert')).toContainText('already exists');

    // 4. Reviewed upload to GitHub, GitLab, and Bitbucket
    const accountSelect = sshDialog.getByLabel('Target provider account', { exact: true });
    const options = await accountSelect
      .locator('option')
      .evaluateAll((els) =>
        els.map((el) => ({ value: (el as HTMLOptionElement).value, text: el.textContent ?? '' })),
      );
    expect(options).toHaveLength(3);

    for (const [providerLabel, title] of [
      ['github', 'Work GitHub Key'],
      ['gitlab', 'Work GitLab Key'],
      ['bitbucket', 'Work Bitbucket Key'],
    ] as const) {
      const opt = options.find((item) => item.text.includes(providerLabel))!;
      await accountSelect.selectOption(opt.value);
      await sshDialog.getByLabel('Key title', { exact: true }).fill(title);
      await sshDialog.getByRole('button', { name: 'Review SSH key upload', exact: true }).click();
      await expect(
        sshDialog.getByRole('region', { name: 'Confirm SSH key upload', exact: true }),
      ).toContainText('Only the validated public key text is sent');
      await sshDialog.getByRole('button', { name: 'Confirm upload', exact: true }).click();
      await expect(
        sshDialog.getByRole('status').filter({ hasText: `Uploaded SSH key ${title}` }),
      ).toBeVisible();
    }

    const uploads = await app.evaluate(
      () =>
        (globalThis as typeof globalThis & { sshUploads: { url: string; body: unknown }[] })
          .sshUploads,
    );
    expect(uploads).toHaveLength(3);
    const serialized = JSON.stringify(uploads);
    expect(serialized).toContain(pubText.split(' ')[1]!);
    expect(serialized).not.toContain('BEGIN OPENSSH PRIVATE KEY');
    expect(serialized).not.toContain('test-passphrase-42');

    await sshDialog.getByRole('button', { name: 'Close SSH keys', exact: true }).click();
    await expect(sshDialog).toHaveCount(0);

    // 5. Also accessible from Provider accounts dialog
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    const accountsDialog = page.getByRole('dialog', { name: 'Provider accounts', exact: true });
    await accountsDialog.getByRole('button', { name: 'SSH keys', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'SSH keys', exact: true })).toBeVisible();
    await page
      .getByRole('dialog', { name: 'SSH keys', exact: true })
      .getByRole('button', { name: 'Close SSH keys', exact: true })
      .click();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
