import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('diff dialog partially discards selected unstaged lines with confirmation and guarded undo/redo', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-hunk-discard-e2e-'));
  const repo = createFixture(join(root, 'repo'));
  const file = join(repo, 'tracked.txt');
  const headText =
    ['head-a', ...Array.from({ length: 10 }, (_, i) => `mid-${i}`), 'head-b'].join('\n') + '\n';
  writeFileSync(file, headText);
  fixtureGit(repo, ['add', 'tracked.txt']);
  fixtureGit(repo, ['commit', '-m', 'Base multi-hunk file']);

  // Stage an intermediate change so HEAD, staged index, and worktree all differ.
  const stagedText =
    ['staged-a', ...Array.from({ length: 10 }, (_, i) => `mid-${i}`), 'staged-b'].join('\n') + '\n';
  writeFileSync(file, stagedText);
  fixtureGit(repo, ['add', 'tracked.txt']);

  const worktreeText =
    ['work-a', ...Array.from({ length: 10 }, (_, i) => `mid-${i}`), 'work-b'].join('\n') + '\n';
  writeFileSync(file, worktreeText);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();

    // Staged diff must NOT offer Discard selected lines.
    await page.getByRole('button', { name: 'View staged tracked.txt', exact: true }).click();
    const diff = page.getByRole('dialog', { name: 'Working file changes' });
    await expect(diff).toBeVisible();
    await expect(diff.getByRole('button', { name: 'Discard selected lines' })).toHaveCount(0);
    await diff.getByRole('button', { name: 'Close diff', exact: true }).click();
    await expect(diff).toHaveCount(0);

    // Unstaged diff offers partial discard with explicit inline confirmation.
    await page.getByRole('button', { name: 'View unstaged tracked.txt', exact: true }).click();
    await expect(diff).toBeVisible();
    await diff.getByRole('button', { name: 'Select hunk 1', exact: true }).click();
    await diff.getByRole('button', { name: 'Discard selected lines', exact: true }).click();

    const confirm = diff.getByRole('region', { name: 'Confirm discard selected lines' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Discard 2 selected lines across 1 hunk in tracked.txt?');

    // Cancelling confirmation leaves the file untouched.
    await confirm.getByRole('button', { name: 'Keep changes', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect(readFileSync(file, 'utf8')).toBe(worktreeText);

    // Confirming discard reverts only hunk 1, keeping hunk 2 and staged index intact.
    await diff.getByRole('button', { name: 'Discard selected lines', exact: true }).click();
    await confirm.getByRole('button', { name: 'Confirm discard', exact: true }).click();
    await expect(diff).toHaveCount(0);

    const expectedAfterDiscard =
      ['staged-a', ...Array.from({ length: 10 }, (_, i) => `mid-${i}`), 'work-b'].join('\n') + '\n';
    expect(readFileSync(file, 'utf8')).toBe(expectedAfterDiscard);
    expect(fixtureGit(repo, ['show', ':tracked.txt']) + '\n').toBe(stagedText);

    // Undo restores exact pre-discard bytes; Redo reapplies the partial discard.
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeEnabled();
    await expect(undo).toHaveAttribute('title', 'Discard lines');
    await undo.click();
    await expect.poll(() => readFileSync(file, 'utf8')).toBe(worktreeText);
    expect(fixtureGit(repo, ['show', ':tracked.txt']) + '\n').toBe(stagedText);

    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect.poll(() => readFileSync(file, 'utf8')).toBe(expectedAfterDiscard);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
