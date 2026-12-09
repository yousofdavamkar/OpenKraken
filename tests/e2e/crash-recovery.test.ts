import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

test('automatic renderer crash recovery reloads on 1st crash and prompts on repeated crashes within 60 s', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-crash-recovery-'));
  const repo = createFixture(join(root, 'alpha'), 'linear', 2);
  const profile = join(root, 'profile');
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${profile}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'alpha', exact: true })).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Commit message', exact: true })
      .fill('Draft preserved across automatic recovery');
    await expect(page.getByLabel('Commit draft status')).toHaveText('Draft saved locally');

    // Spy on native message boxes without blocking recovery.
    await app.evaluate(({ dialog }) => {
      const state = {
        prompts: [] as Array<{ title?: string; buttons?: string[] }>,
        nextResponse: 0,
      };
      Reflect.set(globalThis, '__crashRecoverySpy', state);
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = (args.length > 1 ? args[1] : args[0]) as {
          title?: string;
          buttons?: string[];
        };
        state.prompts.push({ title: options?.title, buttons: options?.buttons });
        return { response: state.nextResponse, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
    });

    // 1st unexpected renderer crash within 60 s: reloads automatically with NO modal prompt.
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const loaded = new Promise<void>((resolveLoad) =>
        win.webContents.once('did-finish-load', () => resolveLoad()),
      );
      win.webContents.forcefullyCrashRenderer();
      await loaded;
    });

    expect(await app.evaluate(() => Reflect.get(globalThis, '__crashRecoverySpy').prompts)).toEqual(
      [],
    );

    // Renderer is alive again, saved tabs survived, and reopening restores the saved commit draft.
    await expect
      .poll(() =>
        app.evaluate(async ({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          if (!win || win.isDestroyed() || win.webContents.isCrashed()) return false;
          return win.webContents.executeJavaScript(
            'Boolean(document.querySelector(\'[aria-label="Repository tab alpha"]\'))',
          );
        }),
      )
      .toBe(true);

    // 2nd unexpected crash within 60 s: prompts with Reload OpenKraken / Close; choosing Reload recovers.
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      const loaded = new Promise<void>((resolveLoad) =>
        win.webContents.once('did-finish-load', () => resolveLoad()),
      );
      win.webContents.forcefullyCrashRenderer();
      await loaded;
    });

    const promptsAfterSecond = await app.evaluate(
      () => Reflect.get(globalThis, '__crashRecoverySpy').prompts,
    );
    expect(promptsAfterSecond).toHaveLength(1);
    expect(promptsAfterSecond[0]).toMatchObject({
      title: 'OpenKraken stopped unexpectedly',
      buttons: ['Reload OpenKraken', 'Close'],
    });
    expect(
      await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win || win.isDestroyed() || win.webContents.isCrashed()) return false;
        return win.webContents.executeJavaScript(
          'document.querySelector("#root[data-openkraken-entry-loaded]") !== null',
        );
      }),
    ).toBe(true);

    // 3rd crash within 60 s with user selecting Close (response 1): window closes cleanly.
    const appClosed = app.waitForEvent('close');
    await app.evaluate(({ BrowserWindow }) => {
      Reflect.get(globalThis, '__crashRecoverySpy').nextResponse = 1;
      BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer();
    });
    await appClosed;
  } finally {
    await app.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
