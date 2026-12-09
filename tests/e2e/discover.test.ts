import { _electron as electron, expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

test('folder scanner discovers repositories from welcome and command palette and opens via main-validated IDs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-discover-e2e-'));
  const workspace = join(root, 'workspace');
  const emptyDir = join(root, 'empty-dir');
  mkdirSync(workspace);
  mkdirSync(emptyDir);
  mkdirSync(join(workspace, 'nested'));
  createFixture(join(workspace, 'alpha'), 'linear', 3);
  createFixture(join(workspace, 'nested', 'beta'), 'linear', 5);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    const setPicker = (directory: string) =>
      app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({
          canceled: !path,
          filePaths: path ? [path] : [],
        });
      }, directory);

    // 1. Cancel picker from Welcome screen -> shows cancelled state cleanly.
    await setPicker('');
    await page.getByRole('main').getByRole('button', { name: 'Scan folder', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Discover repositories' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Folder scan cancelled.', { exact: true })).toBeVisible();

    // 2. Empty folder -> shows 0 repositories empty state.
    await setPicker(emptyDir);
    await dialog.getByRole('button', { name: 'Choose folder to scan', exact: true }).click();
    await expect(dialog).toContainText('0 repositories found');
    await expect(dialog).toContainText('No Git repositories were found');

    // 3. Workspace folder -> discovers alpha and nested/beta.
    await setPicker(workspace);
    await dialog.getByRole('button', { name: 'Scan another folder', exact: true }).click();
    await expect(dialog).toContainText('2 repositories found');
    const list = dialog.getByRole('list', { name: 'Discovered repositories' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).toContainText('alpha');
    await expect(list).toContainText('nested/beta');

    // 4. Security check: forged discovery ID is rejected by main process.
    const forged = await page.evaluate(() =>
      window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'openDiscoveredRepository',
        discoveryId: crypto.randomUUID(),
      }),
    );
    expect(forged).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('no longer available'),
    });

    // 5. Open nested/beta in one click.
    await dialog.getByRole('button', { name: 'Open nested/beta', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'beta', level: 1 })).toBeVisible();
    await expect(page.getByTestId('commit-count')).toHaveText('5 commits');

    // 6. Trigger Scan folder directly from the Toolbar and filter discovered repositories.
    await page
      .getByRole('toolbar', { name: 'Repository actions' })
      .getByRole('button', {
        name: 'Scan folder',
        exact: true,
      })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('2 repositories found');
    await dialog.getByLabel('Filter discovered repositories').fill('alpha');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // 7. Trigger repository.discover from the Command Palette and open alpha.
    await page.getByRole('button', { name: 'Commands', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByLabel('Search commands').fill('Scan folder for repositories');
    await palette
      .getByRole('option', { name: 'Scan folder for repositories', exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('2 repositories found');
    await dialog.getByRole('button', { name: 'Open alpha', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'alpha', level: 1 })).toBeVisible();
    await expect(page.getByTestId('commit-count')).toHaveText('3 commits');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
