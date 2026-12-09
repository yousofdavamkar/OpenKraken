import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('Git-Flow initializes, runs feature/release/hotfix workflows, and handles merge conflicts safely', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-gitflow-e2e-'));
  const path = createFixture(join(root, 'repo'), 'linear', 2);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, repoPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [repoPath] });
    }, path);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('head')).toHaveText('main');

    // Open Git-Flow dialog from the toolbar.
    await page.getByRole('button', { name: 'Git-Flow', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Git-Flow', exact: true });
    await expect(dialog).toBeVisible();

    // Configure version tag prefix 'v' and confirm initialization review.
    await dialog.getByRole('textbox', { name: 'Version tag prefix', exact: true }).fill('v');
    await dialog.getByRole('button', { name: 'Review initialization', exact: true }).click();
    await expect(
      dialog.getByRole('list', { name: 'Initialization plan', exact: true }),
    ).toContainText('develop');
    await dialog.getByRole('button', { name: 'Confirm initialize Git-Flow', exact: true }).click();
    await expect(dialog.getByText(/Git-Flow initialized/)).toBeVisible();
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.branch.develop'])).toBe(
      'develop',
    );
    expect(fixtureGit(path, ['rev-parse', 'develop'])).toBe(
      fixtureGit(path, ['rev-parse', 'main']),
    );

    // Start feature/search from develop.
    await dialog
      .getByRole('combobox', { name: 'Branch type', exact: true })
      .selectOption('feature');
    await dialog.getByRole('textbox', { name: 'Branch name', exact: true }).fill('search');
    await dialog.getByRole('button', { name: 'Start feature', exact: true }).click();
    await expect(dialog.getByText(/Started and switched to 'feature\/search'/)).toBeVisible();
    expect(fixtureGit(path, ['symbolic-ref', 'HEAD'])).toBe('refs/heads/feature/search');

    // Commit on feature/search and finish it.
    writeFileSync(join(path, 'search.txt'), 'search module\n');
    fixtureGit(path, ['add', 'search.txt']);
    fixtureGit(path, ['commit', '-m', 'Implement search']);

    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
    await dialog.getByRole('button', { name: 'Finish feature/search', exact: true }).click();
    await expect(
      dialog.getByRole('list', { name: 'Planned Git-Flow steps', exact: true }),
    ).toContainText("Merge 'feature/search' into 'develop'");
    await dialog.getByRole('button', { name: 'Confirm finish feature', exact: true }).click();
    await expect(dialog.getByText(/Finished feature 'search'/)).toBeVisible();
    expect(fixtureGit(path, ['show', 'develop:search.txt'])).toBe('search module');
    expect(
      fixtureGit(path, ['for-each-ref', '--format=%(refname)', 'refs/heads/feature/search']),
    ).toBe('');

    // Start and finish release/1.0.0 with annotated tag v1.0.0.
    await dialog
      .getByRole('combobox', { name: 'Branch type', exact: true })
      .selectOption('release');
    await dialog.getByRole('textbox', { name: 'Branch name', exact: true }).fill('1.0.0');
    await dialog.getByRole('button', { name: 'Start release', exact: true }).click();
    await expect(dialog.getByText(/Started and switched to 'release\/1\.0\.0'/)).toBeVisible();
    writeFileSync(join(path, 'VERSION'), '1.0.0\n');
    fixtureGit(path, ['add', 'VERSION']);
    fixtureGit(path, ['commit', '-m', 'Release 1.0.0']);

    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
    await dialog.getByRole('button', { name: 'Finish release/1.0.0', exact: true }).click();
    const steps = dialog.getByRole('list', { name: 'Planned Git-Flow steps', exact: true });
    await expect(steps).toContainText("Merge 'release/1.0.0' into 'main'");
    await expect(steps).toContainText("Create annotated tag 'v1.0.0'");
    await expect(steps).toContainText("Merge 'release/1.0.0' back into 'develop'");
    await dialog.getByRole('button', { name: 'Confirm finish release', exact: true }).click();
    await expect(dialog.getByText(/Finished release '1\.0\.0'/)).toBeVisible();
    expect(fixtureGit(path, ['show', 'main:VERSION'])).toBe('1.0.0');
    expect(fixtureGit(path, ['show', 'develop:VERSION'])).toBe('1.0.0');
    expect(fixtureGit(path, ['cat-file', '-t', 'refs/tags/v1.0.0'])).toBe('tag');

    // Start hotfix/1.0.1 and finish it cleanly.
    await dialog.getByRole('combobox', { name: 'Branch type', exact: true }).selectOption('hotfix');
    await dialog.getByRole('textbox', { name: 'Branch name', exact: true }).fill('1.0.1');
    await dialog.getByRole('button', { name: 'Start hotfix', exact: true }).click();
    await expect(dialog.getByText(/Started and switched to 'hotfix\/1\.0\.1'/)).toBeVisible();
    writeFileSync(join(path, 'hotfix.txt'), 'patch\n');
    fixtureGit(path, ['add', 'hotfix.txt']);
    fixtureGit(path, ['commit', '-m', 'Hotfix 1.0.1']);

    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
    await dialog.getByRole('button', { name: 'Finish hotfix/1.0.1', exact: true }).click();
    await dialog.getByRole('button', { name: 'Confirm finish hotfix', exact: true }).click();
    await expect(dialog.getByText(/Finished hotfix '1\.0\.1'/)).toBeVisible();
    expect(fixtureGit(path, ['show', 'main:hotfix.txt'])).toBe('patch');
    expect(fixtureGit(path, ['show', 'develop:hotfix.txt'])).toBe('patch');
    expect(fixtureGit(path, ['rev-parse', '--verify', 'refs/tags/v1.0.1'])).toMatch(
      /^[0-9a-f]{40}$/,
    );

    // Verify conflict handling: create conflicting feature and finish -> pauses with OperationPanel.
    await dialog
      .getByRole('combobox', { name: 'Branch type', exact: true })
      .selectOption('feature');
    await dialog.getByRole('textbox', { name: 'Branch name', exact: true }).fill('conflict-case');
    await dialog.getByRole('button', { name: 'Start feature', exact: true }).click();
    await expect(
      dialog.getByText(/Started and switched to 'feature\/conflict-case'/),
    ).toBeVisible();
    writeFileSync(join(path, 'tracked.txt'), 'feature conflict content\n');
    fixtureGit(path, ['commit', '-am', 'Feature modifies tracked.txt']);
    fixtureGit(path, ['switch', 'develop']);
    writeFileSync(join(path, 'tracked.txt'), 'develop conflict content\n');
    fixtureGit(path, ['commit', '-am', 'Develop modifies tracked.txt']);

    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click();
    await dialog.getByRole('button', { name: 'Finish feature/conflict-case', exact: true }).click();
    await expect(dialog.getByText(/Conflict predicted: tracked\.txt/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm finish feature', exact: true }).click();
    await expect(dialog.getByRole('alert').first()).toContainText(/Merge conflict/);

    // Branch is retained and native OpenKraken operation panel appears after closing dialog.
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const opPanel = page.getByRole('region', { name: 'Git operation', exact: true });
    await expect(opPanel.getByRole('heading', { name: 'Merge in progress' })).toBeVisible();
    expect(
      fixtureGit(path, ['for-each-ref', '--format=%(refname)', 'refs/heads/feature/conflict-case']),
    ).toBe('refs/heads/feature/conflict-case');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
