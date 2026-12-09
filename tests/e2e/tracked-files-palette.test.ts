import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('tracked-files palette fuzzy-searches tracked files and opens history, blame, and built-in editor', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-tracked-palette-'));
  const repo = createFixture(join(root, 'repo'), 'linear', 3);
  mkdirSync(join(repo, 'legacy'), { recursive: true });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'legacy/readme.txt'), 'first revision\n');
  fixtureGit(repo, ['add', 'legacy/readme.txt']);
  fixtureGit(repo, ['commit', '-m', 'Add legacy readme']);

  writeFileSync(join(repo, 'docs/Ångström-notes.md'), '# Notes\nline two\n');
  writeFileSync(join(repo, 'src/alpha.ts'), 'export const value = 1;\n');
  fixtureGit(repo, ['add', 'docs/Ångström-notes.md', 'src/alpha.ts']);
  fixtureGit(repo, ['commit', '-m', 'Add docs and alpha']);

  // Leave an untracked file to ensure Tracked files excludes untracked paths.
  writeFileSync(join(repo, 'untracked-only.txt'), 'not tracked\n');

  const app = await electron.launch({
    args: [resolve('apps/desktop'), '--lang=en-US', `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    const commands = page.getByRole('button', { name: 'Commands', exact: true });
    const palette = page.getByRole('dialog', { name: 'Command palette' });

    // Before opening a repository, Tracked files is not offered.
    await commands.click();
    await expect(
      palette.getByLabel('Command category').locator('option', { hasText: 'Tracked files' }),
    ).toHaveCount(0);
    await palette.getByLabel('Search commands').press('Escape');
    await expect(palette).toHaveCount(0);

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('head')).toHaveText('main');

    // 1. Open Tracked files domain via category tab and verify untracked file is excluded.
    await commands.click();
    await palette.getByRole('tab', { name: 'Tracked files', exact: true }).click();
    const search = palette.getByLabel('Search commands');
    await expect(
      palette.getByRole('option', { name: 'docs/Ångström-notes.md', exact: true }),
    ).toBeVisible();
    await search.fill('untracked-only');
    await expect(palette.getByText('No commands match.')).toBeVisible();

    // 2. Fuzzy-find an older tracked file untouched in HEAD and open its File history.
    await search.fill('lgcyrdm');
    const legacyOption = palette.getByRole('option', { name: 'legacy/readme.txt', exact: true });
    await expect(legacyOption).toBeVisible();
    await search.press('Enter');

    await expect(palette.getByText('Actions for legacy/readme.txt')).toBeVisible();
    await palette.getByRole('option', { name: 'File history', exact: true }).click();
    await expect(palette).toHaveCount(0);

    const comparison = page.getByRole('dialog', { name: 'File comparison' });
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole('region', { name: 'File history' })).toContainText(
      'Add legacy readme',
    );
    await comparison.getByRole('button', { name: 'Close comparison' }).click();
    await expect(comparison).toHaveCount(0);
    await expect(commands).toBeFocused();

    // 3. Fuzzy-find a Unicode tracked file, verify Back navigation, then open Blame on src/alpha.ts.
    await commands.click();
    await palette.getByLabel('Command category').selectOption('Tracked files');
    await search.fill('ngstr');
    await expect(
      palette.getByRole('option', { name: 'docs/Ångström-notes.md', exact: true }),
    ).toBeVisible();
    await search.press('Enter');
    await expect(palette.getByText('Actions for docs/Ångström-notes.md')).toBeVisible();
    await palette.getByRole('button', { name: 'Back to tracked files' }).click();
    await expect(palette.getByText('Actions for docs/Ångström-notes.md')).toHaveCount(0);

    await search.fill('alpha');
    await expect(palette.getByRole('option', { name: 'src/alpha.ts', exact: true })).toBeVisible();
    await search.press('Enter');
    await palette.getByRole('option', { name: 'Blame', exact: true }).click();
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole('region', { name: 'File blame' })).toContainText(
      'export const value = 1;',
    );
    await comparison.getByRole('button', { name: 'Close comparison' }).click();
    await expect(comparison).toHaveCount(0);

    // 4. Edit a clean tracked file via the built-in Working file editor and save it.
    await commands.click();
    await palette.getByRole('tab', { name: 'Tracked files', exact: true }).click();
    await search.fill('alpha');
    await expect(palette.getByRole('option', { name: 'src/alpha.ts', exact: true })).toBeVisible();
    await search.press('Enter');
    await palette.getByRole('option', { name: 'Edit file', exact: true }).click();

    const editor = page.getByRole('dialog', { name: 'Working file editor' });
    await expect(editor).toBeVisible();
    const textbox = editor.getByRole('textbox', { name: 'Working file text' });
    await textbox.click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nexport const edited = true;');
    await editor.getByRole('button', { name: 'Save file', exact: true }).click();
    await expect(editor).toHaveCount(0);
    expect(readFileSync(join(repo, 'src/alpha.ts'), 'utf8')).toContain(
      'export const edited = true;',
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('tracked-files palette cancels in-flight ls-files when closed or when switching repositories', async () => {
  test.skip(process.platform === 'win32', 'The controlled Git executable uses a POSIX shell.');
  const root = mkdtempSync(join(tmpdir(), 'openkraken-tracked-cancel-'));
  const repoA = createFixture(join(root, 'repo-a'), 'linear', 2);
  const repoB = createFixture(join(root, 'repo-b'), 'linear', 2);
  writeFileSync(join(repoA, 'only-in-a.txt'), 'a\n');
  fixtureGit(repoA, ['add', 'only-in-a.txt']);
  fixtureGit(repoA, ['commit', '-m', 'Add A']);
  writeFileSync(join(repoB, 'only-in-b.txt'), 'b\n');
  fixtureGit(repoB, ['add', 'only-in-b.txt']);
  fixtureGit(repoB, ['commit', '-m', 'Add B']);

  const git = join(root, 'git-wrapper');
  const gate = `${git}.hold`;
  const pidFile = `${git}.pid`;
  writeFileSync(gate, '');
  writeFileSync(
    git,
    [
      '#!/bin/sh',
      'prev=""',
      'matched=0',
      'for arg do',
      '  if [ "$prev" = "ls-files" ] && [ "$arg" = "-z" ]; then',
      '    matched=1',
      '  elif [ "$matched" = "1" ]; then',
      '    matched=0',
      '  fi',
      '  prev="$arg"',
      'done',
      'if [ "$matched" = "1" ]; then',
      '  echo $$ > "$0.pid.tmp" && mv "$0.pid.tmp" "$0.pid"',
      '  while test -f "$0.hold"; do sleep 0.05; done',
      'fi',
      'exec git "$@"',
    ].join('\n'),
    { mode: 0o755 },
  );

  const app = await electron.launch({
    env: { ...process.env, OPENKRAKEN_GIT: git },
    args: [resolve('apps/desktop'), '--lang=en-US', `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    const openRepo = async (repoPath: string) => {
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      }, repoPath);
      const button =
        (await page.getByRole('button', { name: 'Open a repository', exact: true }).count()) > 0
          ? page.getByRole('button', { name: 'Open a repository', exact: true })
          : page.getByRole('button', { name: 'Open repository', exact: true });
      await button.click();
    };

    await openRepo(repoA);
    await expect(page.getByRole('heading', { name: 'repo-a', level: 1 })).toBeVisible();

    const commands = page.getByRole('button', { name: 'Commands', exact: true });
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await commands.click();
    await palette.getByRole('tab', { name: 'Tracked files', exact: true }).click();
    await expect(palette.getByText('Loading tracked files…')).toBeVisible();
    await expect
      .poll(() => existsSync(pidFile) && /^\d+$/.test(readFileSync(pidFile, 'utf8').trim()))
      .toBe(true);
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(pid).toBeGreaterThan(0);

    // Closing the palette cancels the native git ls-files process cleanly.
    await palette.getByLabel('Search commands').press('Escape');
    await expect(palette).toHaveCount(0);
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch (error) {
          return (error as NodeJS.ErrnoException).code === 'ESRCH';
        }
      })
      .toBe(true);

    // Switching away from the Tracked files domain also cancels the in-flight ls-files process.
    rmSync(pidFile, { force: true });
    await commands.click();
    await palette.getByRole('tab', { name: 'Tracked files', exact: true }).click();
    await expect(palette.getByText('Loading tracked files…')).toBeVisible();
    await expect
      .poll(() => existsSync(pidFile) && /^\d+$/.test(readFileSync(pidFile, 'utf8').trim()))
      .toBe(true);
    const secondPid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(secondPid).toBeGreaterThan(0);
    await palette.getByRole('tab', { name: 'Branches', exact: true }).click();
    await expect
      .poll(() => {
        try {
          process.kill(secondPid, 0);
          return false;
        } catch (error) {
          return (error as NodeJS.ErrnoException).code === 'ESRCH';
        }
      })
      .toBe(true);
    await palette.getByLabel('Search commands').press('Escape');
    await expect(palette).toHaveCount(0);

    // Release gate, open repo B, and confirm Tracked files shows only repo B's files.
    rmSync(gate, { force: true });
    await openRepo(repoB);
    await expect(page.getByRole('heading', { name: 'repo-b', level: 1 })).toBeVisible();
    await commands.click();
    await palette.getByRole('tab', { name: 'Tracked files', exact: true }).click();
    await expect(palette.getByRole('option', { name: 'only-in-b.txt', exact: true })).toBeVisible();
    await expect(palette.getByRole('option', { name: 'only-in-a.txt', exact: true })).toHaveCount(
      0,
    );
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
