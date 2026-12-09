import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('periodic conflict prediction is off by default, runs read-only checks, pauses for dialogs, and displays conflicting files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-conflict-prediction-e2e-'));
  const repo = createFixture(join(root, 'repo'), 'linear', 2);
  const remote = join(root, 'remote.git');
  fixtureGit(repo, ['clone', '--bare', '.', remote]);
  fixtureGit(repo, ['remote', 'set-url', 'origin', remote]);
  fixtureGit(repo, ['fetch', 'origin']);
  fixtureGit(repo, ['branch', '--set-upstream-to=origin/main', 'main']);

  // Create a local branch that conflicts with main on tracked.txt.
  fixtureGit(repo, ['branch', 'conflicting-target', 'main']);
  fixtureGit(repo, ['switch', 'conflicting-target']);
  writeFileSync(join(repo, 'tracked.txt'), 'target side change\n');
  fixtureGit(repo, ['commit', '-am', 'Conflicting target change']);
  fixtureGit(repo, ['switch', 'main']);
  writeFileSync(join(repo, 'tracked.txt'), 'local main change\n');
  fixtureGit(repo, ['commit', '-am', 'Local main change']);

  const headBefore = fixtureGit(repo, ['rev-parse', 'HEAD']);
  const statusBefore = fixtureGit(repo, ['status', '--porcelain']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await page.clock.install();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByLabel('Refresh on focus', { exact: true }).uncheck();

    // Off by default: no conflict prediction badge rendered.
    const interval = page.getByRole('combobox', { name: 'Conflict prediction', exact: true });
    await expect(interval).toHaveValue('0');
    await expect(
      page.getByRole('button', { name: /Clean merge with|Predicted conflicts/ }),
    ).toHaveCount(0);

    // Enable periodic conflict prediction (60s) -> checks upstream origin/main cleanly.
    await interval.selectOption('60');
    const cleanBadge = page.getByRole('button', {
      name: 'Clean merge with origin/main',
      exact: true,
    });
    await expect(cleanBadge).toBeVisible();

    // Switch explicit target branch to conflicting-target -> detects conflict immediately.
    const targetSelect = page.getByRole('combobox', {
      name: 'Conflict prediction target',
      exact: true,
    });
    await targetSelect.selectOption('refs/heads/conflicting-target');
    const conflictBadge = page.getByRole('button', {
      name: 'Predicted conflicts (1 file) with conflicting-target',
      exact: true,
    });
    await expect(conflictBadge).toBeVisible();

    // Clicking badge opens the predicted conflicts dialog listing tracked.txt.
    await conflictBadge.click();
    const details = page.getByRole('dialog', { name: 'Predicted merge conflicts', exact: true });
    await expect(details).toBeVisible();
    await expect(
      details.getByRole('list', { name: 'Predicted conflicting files', exact: true }),
    ).toContainText('tracked.txt');
    await details.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(details).toHaveCount(0);

    // Switch back to upstream origin/main -> clean again.
    await targetSelect.selectOption('');
    await expect(cleanBadge).toBeVisible();

    // Push conflicting commit to origin/main while a modal dialog is open -> background check stays paused!
    await expect(page.getByText('Watching for changes', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Manage remotes', exact: true }).click();
    const remotesDialog = page.getByRole('dialog', { name: 'Manage remotes' });
    await expect(remotesDialog).toBeVisible();
    fixtureGit(repo, ['update-ref', 'refs/remotes/origin/main', 'refs/heads/conflicting-target']);
    // Advance past the 50ms watcher debounce so snapshot already holds the conflicting origin/main ref.
    await page.clock.fastForward(200);
    await expect(page.getByText('origin/main · ↑1 ↓1', { exact: true })).toBeVisible();
    // Advance full 60s interval while dialog is open -> conflict prediction must remain paused!
    await page.clock.fastForward(60_001);
    await expect(cleanBadge).toBeVisible();

    // Close dialog and advance periodic interval -> detects new conflict with origin/main!
    await remotesDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(remotesDialog).toHaveCount(0);
    await page.clock.fastForward(60_001);
    await expect(
      page.getByRole('button', {
        name: 'Predicted conflicts (1 file) with origin/main',
        exact: true,
      }),
    ).toBeVisible();

    // Read-only invariant: HEAD and working tree were never mutated.
    expect(fixtureGit(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
    expect(fixtureGit(repo, ['status', '--porcelain'])).toBe(statusBefore);

    // Setting persists across reload.
    await page.reload();
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(interval).toHaveValue('60');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
