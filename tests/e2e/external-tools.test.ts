import { _electron as electron, expect, test } from '@playwright/test';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('external editor and external diff tools configure via native picker, persist, and launch safely', async () => {
  test.skip(process.platform === 'win32', 'POSIX executable script fixture');
  const root = mkdtempSync(join(tmpdir(), 'openkraken-external-tools-'));
  const repo = createFixture(join(root, 'repo'));
  const profile = join(root, 'profile');
  const editorOut = join(root, 'editor-args.txt');
  const diffOut = join(root, 'diff-args.txt');
  const editorScript = join(root, 'fake-editor.sh');
  const diffScript = join(root, 'fake-diff.sh');
  writeFileSync(editorScript, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(editorOut)}\n`);
  writeFileSync(diffScript, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(diffOut)}\n`);
  chmodSync(editorScript, 0o755);
  chmodSync(diffScript, 0o755);

  writeFileSync(join(repo, 'tracked.txt'), 'staged content\n');
  fixtureGit(repo, ['add', 'tracked.txt']);
  writeFileSync(join(repo, 'tracked.txt'), 'working tree content\n');

  const args = [resolve('apps/desktop'), `--user-data-dir=${profile}`];
  let app = await electron.launch({ args });
  try {
    let page = await app.firstWindow();

    // Renderer cannot save an arbitrary unpicked custom path directly over IPC.
    const rejected = await page.evaluate(
      (path) =>
        window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'externalToolsSave',
          revision: 0,
          editor: { kind: 'custom', path },
          diff: { kind: 'auto' },
        }),
      editorScript,
    );
    expect(rejected).toMatchObject({ kind: 'error', code: 'EXTERNAL_TOOLS_SETTINGS' });

    // Open External tools dialog and pick custom editor & custom diff executables.
    await page.getByRole('button', { name: 'External tools', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'External tools', exact: true });
    await dialog
      .getByRole('combobox', { name: 'External editor', exact: true })
      .selectOption('custom');
    await app.evaluate(({ dialog: nativeDialog }, selected) => {
      nativeDialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, editorScript);
    await dialog.getByRole('button', { name: 'Choose editor executable', exact: true }).click();
    await expect(dialog.getByLabel('Custom editor executable')).toHaveValue(editorScript);

    await dialog
      .getByRole('combobox', { name: 'External diff tool', exact: true })
      .selectOption('custom');
    await app.evaluate(({ dialog: nativeDialog }, selected) => {
      nativeDialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, diffScript);
    await dialog.getByRole('button', { name: 'Choose diff tool executable', exact: true }).click();
    await expect(dialog.getByLabel('Custom diff tool executable')).toHaveValue(diffScript);

    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('External tools saved.');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await app.close();

    // Settings survive restart with 0600 permissions.
    expect(statSync(join(profile, 'settings.json')).mode & 0o777).toBe(0o600);
    app = await electron.launch({ args });
    page = await app.firstWindow();
    await app.evaluate(({ dialog: nativeDialog }, selected) => {
      nativeDialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'repo', exact: true })).toBeVisible();

    // Launch external editor for the repository root from the toolbar command.
    await page.getByRole('button', { name: 'Open in editor', exact: true }).click();
    await expect
      .poll(() => (existsSync(editorOut) ? readFileSync(editorOut, 'utf8').trim() : ''))
      .toBe(repo);

    // Launch external editor for a working-tree file.
    rmSync(editorOut, { force: true });
    await page
      .getByRole('button', { name: 'Open tracked.txt in external editor', exact: true })
      .first()
      .click();
    await expect
      .poll(() => (existsSync(editorOut) ? readFileSync(editorOut, 'utf8').trim() : ''))
      .toBe(join(repo, 'tracked.txt'));

    // Launch external diff tool for the unstaged file (staged index vs working file).
    await page
      .getByRole('button', {
        name: 'Open unstaged diff for tracked.txt in external diff tool',
        exact: true,
      })
      .click();
    await expect
      .poll(() => (existsSync(diffOut) ? readFileSync(diffOut, 'utf8').trim() : ''))
      .toMatch(/\n/);
    const [unstagedLeft, unstagedRight] = readFileSync(diffOut, 'utf8').trim().split('\n');
    expect(readFileSync(unstagedLeft!, 'utf8')).toBe('staged content\n');
    expect(unstagedRight).toBe(join(repo, 'tracked.txt'));

    // Launch external diff tool for the staged file (HEAD vs staged index).
    rmSync(diffOut, { force: true });
    await page
      .getByRole('button', {
        name: 'Open staged diff for tracked.txt in external diff tool',
        exact: true,
      })
      .click();
    await expect
      .poll(() => (existsSync(diffOut) ? readFileSync(diffOut, 'utf8').trim() : ''))
      .toMatch(/\n/);
    const [, stagedRight] = readFileSync(diffOut, 'utf8').trim().split('\n');
    expect(readFileSync(stagedRight!, 'utf8')).toBe('staged content\n');
  } finally {
    await app.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
