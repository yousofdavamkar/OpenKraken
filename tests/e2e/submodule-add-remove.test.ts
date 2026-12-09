import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('reviewed submodule add and remove enforce opt-in, focus restoration, preflight guards and clean .git/modules', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-submodule-add-remove-ui-'));
  const childSource = createFixture(join(root, 'child-source'), 'linear', 2);
  fixtureGit(childSource, ['checkout', '-b', 'release']);
  fixtureGit(childSource, ['commit', '--allow-empty', '-m', 'Release tip']);
  const releaseTip = fixtureGit(childSource, ['rev-parse', 'HEAD']);
  const parent = createFixture(join(root, 'parent'), 'linear', 2);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, parent);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Submodules', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Submodules', exact: true });
    const addButton = dialog.getByRole('button', { name: 'Add submodule', exact: true });
    await expect(addButton).toBeEnabled();

    // Open add form, fill fields, review, dismiss and check focus restoration.
    await addButton.click();
    const addForm = dialog.getByRole('group', { name: 'Add submodule', exact: true });
    await addForm.getByLabel('Repository URL', { exact: true }).fill(childSource);
    await addForm.getByLabel('Destination path', { exact: true }).fill('libs/child');
    await addForm.getByLabel('Branch (optional)', { exact: true }).fill('release');
    await addForm.getByRole('button', { name: 'Review add', exact: true }).click();

    const addReview = dialog.getByRole('group', { name: 'Review add submodule', exact: true });
    await expect(addReview).toContainText(childSource);
    await expect(addReview).toContainText('libs/child');
    await expect(addReview).toContainText('Branch: release');
    await expect(addReview).toContainText('Transport: Local file (file://)');
    await expect(
      addReview.getByRole('button', { name: 'Cancel add review', exact: true }),
    ).toBeFocused();
    await expect(
      addReview.getByRole('checkbox', { name: 'Allow local-file source' }),
    ).not.toBeChecked();

    await addReview.getByRole('button', { name: 'Cancel add review', exact: true }).click();
    await expect(addButton).toBeFocused();
    expect(existsSync(join(parent, 'libs/child'))).toBe(false);

    // Refuses local-file add when opt-in checkbox stays unchecked.
    await addButton.click();
    await addForm.getByRole('button', { name: 'Review add', exact: true }).click();
    await expect(addReview).toBeVisible();
    await addReview.getByRole('button', { name: 'Add reviewed submodule', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('local-file transport opt-in');
    await expect(addReview).toHaveCount(0);

    // Review again, opt in, and complete adding the submodule.
    await addButton.click();
    await addForm.getByRole('button', { name: 'Review add', exact: true }).click();
    await addReview.getByRole('checkbox', { name: 'Allow local-file source' }).check();
    await addReview.getByRole('button', { name: 'Add reviewed submodule', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Submodule added and staged');
    const entries = dialog.getByRole('list', { name: 'Registered submodules' });
    const addedItem = entries
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'libs/child', exact: true }) });
    await expect(addedItem).toContainText('Clean');
    expect(fixtureGit(join(parent, 'libs/child'), ['rev-parse', 'HEAD'])).toBe(releaseTip);
    expect(existsSync(join(parent, '.git/modules/libs/child'))).toBe(true);

    // Commit the added submodule so parent index has no staged changes to libs/child.
    fixtureGit(parent, ['commit', '-m', 'Add libs/child submodule']);
    await dialog.getByRole('button', { name: 'Refresh submodules', exact: true }).click();

    // Dirty file inside submodule blocks removal at preflight.
    writeFileSync(join(parent, 'libs/child/uncommitted.txt'), 'preserve me\n');
    await dialog.getByRole('button', { name: 'Refresh submodules', exact: true }).click();
    await expect(addedItem).toContainText('1 changed file');
    await addedItem.getByRole('button', { name: 'Remove submodule', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Commit, stash or move');
    expect(existsSync(join(parent, 'libs/child/uncommitted.txt'))).toBe(true);
    rmSync(join(parent, 'libs/child/uncommitted.txt'));

    // Clean submodule can be reviewed and removed; dismissal restores focus.
    await dialog.getByRole('button', { name: 'Refresh submodules', exact: true }).click();
    const removeBtn = addedItem.getByRole('button', { name: 'Remove submodule', exact: true });
    await removeBtn.click();
    const removeReview = dialog.getByRole('group', {
      name: 'Review remove submodule',
      exact: true,
    });
    await expect(removeReview).toContainText('libs/child');
    await expect(removeReview).toContainText(join(parent, '.git/modules/libs/child'));
    await expect(
      removeReview.getByRole('button', { name: 'Cancel removal review', exact: true }),
    ).toBeFocused();
    await removeReview.getByRole('button', { name: 'Cancel removal review', exact: true }).click();
    await expect(removeBtn).toBeFocused();

    await removeBtn.click();
    await expect(removeReview).toBeVisible();
    await removeReview
      .getByRole('button', { name: 'Remove reviewed submodule', exact: true })
      .click();
    await expect(dialog.getByRole('status')).toContainText('Submodule removed and staged');
    await expect(entries.getByRole('listitem')).toHaveCount(0);
    expect(existsSync(join(parent, 'libs/child'))).toBe(false);
    expect(existsSync(join(parent, '.git/modules/libs/child'))).toBe(false);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('cancelling a stalled HTTP submodule add releases the dialog with partial-change messaging', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-submodule-add-cancel-ui-'));
  let requests = 0;
  const server = createServer(() => {
    requests++;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP listener');
  const parent = createFixture(join(root, 'parent'), 'linear', 2);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, parent);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Submodules', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Submodules', exact: true });
    await dialog.getByRole('button', { name: 'Add submodule', exact: true }).click();
    const addForm = dialog.getByRole('group', { name: 'Add submodule', exact: true });
    await addForm
      .getByLabel('Repository URL', { exact: true })
      .fill(`http://127.0.0.1:${addr.port}/stalled.git`);
    await addForm.getByLabel('Destination path', { exact: true }).fill('libs/stalled');
    await addForm.getByRole('button', { name: 'Review add', exact: true }).click();
    const addReview = dialog.getByRole('group', { name: 'Review add submodule', exact: true });
    await expect(addReview).toContainText('Transport: HTTP');
    await addReview.getByRole('button', { name: 'Add reviewed submodule', exact: true }).click();
    await expect.poll(() => requests).toBeGreaterThan(0);
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel add', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Adding submodule cancelled');
    await expect(dialog.getByRole('alert')).toContainText('Partial files');
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeEnabled();
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
