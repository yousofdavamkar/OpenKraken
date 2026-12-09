import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

interface RecordedMenuItem {
  id: string;
  label: string;
  enabled: boolean;
  type: string;
  checked: boolean;
}

interface RecordedPopup {
  x?: number;
  y?: number;
  items: RecordedMenuItem[];
}

async function installNativeMenuHarness(app: ElectronApplication) {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const state = {
      nextAction: null as string | null,
      popups: [] as RecordedPopup[],
    };
    (globalThis as Record<string, unknown>).__openkrakenMenuHarness = state;
    const flatten = (items: Electron.MenuItem[]): Electron.MenuItem[] => {
      const out: Electron.MenuItem[] = [];
      for (const item of items) {
        out.push(item);
        if (item.submenu) out.push(...flatten(item.submenu.items));
      }
      return out;
    };
    Menu.prototype.popup = function (options?: Electron.PopupOptions) {
      const all = flatten(this.items);
      state.popups.push({
        x: options?.x,
        y: options?.y,
        items: all
          .filter((item) => item.type !== 'separator')
          .map((item) => ({
            id: item.id,
            label: item.label,
            enabled: item.enabled,
            type: item.type,
            checked: item.checked,
          })),
      });
      const chosen = state.nextAction;
      state.nextAction = null;
      const win = BrowserWindow.getAllWindows()[0];
      if (chosen) {
        const target = all.find((item) => item.id === chosen);
        if (target && target.enabled) target.click(target, win, {} as Electron.KeyboardEvent);
      }
      options?.callback?.();
    };
  });

  return {
    setNextAction: (action: string | null) =>
      app.evaluate((_electron, value) => {
        const harness = (globalThis as Record<string, unknown>).__openkrakenMenuHarness as {
          nextAction: string | null;
        };
        harness.nextAction = value;
      }, action),
    lastPopup: () =>
      app.evaluate(() => {
        const harness = (globalThis as Record<string, unknown>).__openkrakenMenuHarness as {
          popups: RecordedPopup[];
        };
        return harness.popups.at(-1) ?? null;
      }),
    popupCount: () =>
      app.evaluate(() => {
        const harness = (globalThis as Record<string, unknown>).__openkrakenMenuHarness as {
          popups: RecordedPopup[];
        };
        return harness.popups.length;
      }),
    readClipboard: () => app.evaluate(({ clipboard }) => clipboard.readText()),
  };
}

test('native context menus work for commits, references, commit badges, working files, and commit files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-context-menu-e2e-'));
  const repo = createFixture(join(root, 'repo'), 'merge');
  fixtureGit(repo, ['branch', 'side', 'HEAD~1']);
  writeFileSync(join(repo, 'notes.txt'), 'line one\nline two\n');
  fixtureGit(repo, ['add', 'notes.txt']);
  fixtureGit(repo, ['commit', '-m', 'Add notes']);
  writeFileSync(join(repo, 'tracked.txt'), 'context menu edit\n');
  const headOid = fixtureGit(repo, ['rev-parse', 'HEAD']);
  const parentOid = fixtureGit(repo, ['rev-parse', 'HEAD~1']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    const menu = await installNativeMenuHarness(app);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();
    await expect(page.getByText('Watching for changes', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Stage tracked.txt', exact: true }),
    ).toBeEnabled();

    const grid = page.getByRole('grid', { name: 'Commit history' });
    const headRow = grid.locator(`[data-oid="${headOid}"]`);
    const parentRow = grid.locator(`[data-oid="${parentOid}"]`);

    // 1. Commit row: dismissal via right-click does nothing.
    await menu.setNextAction(null);
    await headRow.click({ button: 'right' });
    await expect.poll(() => menu.popupCount()).toBe(1);
    const commitMenu = (await menu.lastPopup())!;
    expect(commitMenu.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        'commit.viewDetails',
        'commit.copySha',
        'commit.createBranch',
        'commit.createTag',
        'commit.cherryPick',
        'commit.revert',
        'commit.resetSoft',
        'commit.resetMixed',
        'commit.resetHard',
        'commit.interactiveRebase',
      ]),
    );
    await expect(page.getByRole('region', { name: 'Commit details' })).toHaveCount(0);

    // Commit row: Copy SHA via Shift+F10 keyboard trigger writes validated OID to clipboard.
    await headRow.click();
    await menu.setNextAction('commit.copySha');
    await grid.press('Shift+F10');
    await expect.poll(() => menu.readClipboard()).toBe(headOid);

    // Commit row: Create branch opens existing review dialog and creates a real Git branch.
    await menu.setNextAction('commit.createBranch');
    await parentRow.click({ button: 'right' });
    const createBranch = page.getByRole('dialog', { name: 'Create branch', exact: true });
    await expect(createBranch).toBeVisible();
    await createBranch.getByRole('textbox', { name: 'Branch name', exact: true }).fill('ctx-topic');
    await createBranch.getByRole('button', { name: 'Create branch', exact: true }).click();
    await expect(createBranch).toHaveCount(0);
    expect(fixtureGit(repo, ['rev-parse', 'ctx-topic'])).toBe(parentOid);

    // Commit row: Reset hard opens ResetDialog with hard preselected and STILL requires review.
    await menu.setNextAction('commit.resetHard');
    await parentRow.click({ button: 'right' });
    const resetDialog = page.getByRole('dialog', { name: 'Reset current branch', exact: true });
    await expect(resetDialog).toBeVisible();
    await expect(resetDialog.getByRole('combobox', { name: 'Reset mode' })).toHaveValue('hard');
    await expect(
      resetDialog.getByRole('button', { name: 'Review reset', exact: true }),
    ).toBeVisible();
    await resetDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Commit row: Revert opens IntegrationDialog with revert preselected.
    await menu.setNextAction('commit.revert');
    await headRow.click({ button: 'right' });
    const integrateDialog = page.getByRole('dialog', { name: 'Integrate commits', exact: true });
    await expect(integrateDialog).toBeVisible();
    await expect(integrateDialog.getByRole('combobox', { name: 'Operation' })).toHaveValue(
      'revert',
    );
    await integrateDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Commit row: Interactive rebase opens RebaseDialog.
    await menu.setNextAction('commit.interactiveRebase');
    await parentRow.click({ button: 'right' });
    const rebaseDialog = page.getByRole('dialog', { name: 'Plan interactive rebase', exact: true });
    await expect(rebaseDialog).toBeVisible();
    await rebaseDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // 2. Reference sidebar: right-click and Shift+F10 on local branch.
    const sideRef = page.locator('.refs [data-reference-name="refs/heads/side"]');
    await menu.setNextAction('reference.mergeIntoHead');
    await sideRef.click({ button: 'right' });
    await expect(integrateDialog).toBeVisible();
    await expect(integrateDialog.getByRole('combobox', { name: 'Operation' })).toHaveValue('merge');
    await integrateDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Sidebar Shift+F10 on branch triggers Pin in graph view.
    await menu.setNextAction('reference.togglePin');
    await sideRef.getByRole('button', { name: 'Pin refs/heads/side', exact: true }).focus();
    await page.keyboard.press('Shift+F10');
    await expect(
      page.getByRole('button', { name: 'Pin refs/heads/side', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Reset graph view', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Reset graph view', exact: true })).toHaveCount(
      0,
    );

    // Commit badge right-click opens reference menu (not commit menu) and opens Rename dialog.
    const ctxBadge = grid.locator('b.badge[data-badge-reference="refs/heads/ctx-topic"]').first();
    await expect(ctxBadge).toBeVisible();
    await menu.setNextAction('reference.rename');
    await ctxBadge.click({ button: 'right' });
    const badgePopup = (await menu.lastPopup())!;
    expect(badgePopup.items.some((item) => item.id === 'reference.rename' && item.enabled)).toBe(
      true,
    );
    const renameDialog = page.getByRole('dialog', { name: 'Rename branch', exact: true });
    await expect(renameDialog).toBeVisible();
    await renameDialog.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Reference sidebar Checkout switches branch via existing checkout handler.
    await menu.setNextAction('reference.checkout');
    await sideRef.click({ button: 'right' });
    await expect(page.getByTestId('head')).toHaveText('side');
    const mainRef = page.locator('.refs [data-reference-name="refs/heads/main"]');
    await menu.setNextAction('reference.checkout');
    await mainRef.click({ button: 'right' });
    await expect(page.getByTestId('head')).toHaveText('main');
    await expect(
      page.getByRole('button', { name: 'Stage tracked.txt', exact: true }),
    ).toBeEnabled();

    // 3. Working tree files: Copy path, Discard review dialog, Stage, and Staged Unstage.
    const unstagedFile = page.locator(
      'section[aria-label="Unstaged"] .working-file[data-working-file="tracked.txt"]',
    );
    await menu.setNextAction('workingFile.copyPath');
    await unstagedFile.click({ button: 'right' });
    await expect.poll(() => menu.readClipboard()).toBe('tracked.txt');

    // Discard via context menu MUST open DiscardDialog (never bypass review!).
    await menu.setNextAction('workingFile.discard');
    await unstagedFile.getByRole('button', { name: 'Stage tracked.txt', exact: true }).focus();
    await page.keyboard.press('Shift+F10');
    const discardDialog = page.getByRole('dialog', { name: 'Discard working changes' });
    await expect(discardDialog).toBeVisible();
    await discardDialog.getByRole('button', { name: 'Keep changes', exact: true }).click();

    // Stage via context menu, then verify Staged menu omits Discard and unstages cleanly.
    await menu.setNextAction('workingFile.stage');
    await unstagedFile.click({ button: 'right' });
    const stagedFile = page.locator(
      'section[aria-label="Staged"] .working-file[data-working-file="tracked.txt"]',
    );
    await expect(
      stagedFile.getByRole('button', { name: 'Unstage tracked.txt', exact: true }),
    ).toBeEnabled();
    await menu.setNextAction('workingFile.unstage');
    await stagedFile.click({ button: 'right' });
    const stagedPopup = (await menu.lastPopup())!;
    expect(stagedPopup.items.some((item) => item.id === 'workingFile.discard')).toBe(false);
    expect(
      stagedPopup.items.some((item) => item.id === 'workingFile.unstage' && item.enabled),
    ).toBe(true);
    await expect(
      unstagedFile.getByRole('button', { name: 'Stage tracked.txt', exact: true }),
    ).toBeEnabled();

    // 4. Commit files: open details via commit context menu, then test Copy path, File history, Blame.
    await menu.setNextAction('commit.viewDetails');
    await headRow.click({ button: 'right' });
    const details = page.getByRole('region', { name: 'Commit details' });
    await expect(details).toBeVisible();
    const commitFile = details.locator('.commit-file-row').first();
    await expect(commitFile).toBeVisible();
    const commitFilePath = (await commitFile.getAttribute('data-commit-file'))!;

    await menu.setNextAction('commitFile.copyPath');
    await commitFile.click({ button: 'right' });
    await expect.poll(() => menu.readClipboard()).toBe(commitFilePath);

    await menu.setNextAction('commitFile.fileHistory');
    await commitFile.click({ button: 'right' });
    const comparison = page.getByRole('dialog', { name: 'File comparison', exact: true });
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole('region', { name: 'File history' })).toBeVisible();
    await comparison.getByRole('button', { name: 'Close comparison', exact: true }).click();

    await menu.setNextAction('commitFile.blame');
    await commitFile.getByRole('button').focus();
    await page.keyboard.press('Shift+F10');
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole('region', { name: 'File blame' })).toBeVisible();
    await comparison.getByRole('button', { name: 'Close comparison', exact: true }).click();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
