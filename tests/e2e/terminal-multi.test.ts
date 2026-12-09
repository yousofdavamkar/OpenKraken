import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

test('multiple terminal tabs keep independent scrollback and OSC 133 state across switches and hide/show', async () => {
  test.skip(process.platform === 'win32', 'Uses POSIX printf for deterministic OSC 133 markers');
  const root = mkdtempSync(join(tmpdir(), 'openkraken-terminal-multi-'));
  const repository = createFixture(join(root, 'repo'), 'linear', 3);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
    env: { ...process.env, SHELL: '/bin/sh' },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBoxSync = () => 1;
    }, repository);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Terminal', exact: true }).click();

    const panel = page.getByRole('region', { name: 'Terminal', exact: true });
    const tablist = panel.getByRole('tablist', { name: 'Terminal sessions', exact: true });
    const activeInput = () => panel.getByRole('textbox', { name: 'Terminal input', exact: true });
    const activeOutput = () => panel.getByRole('tabpanel').locator('.xterm-accessibility-tree');
    const integration = panel.getByLabel('Shell integration', { exact: true });

    await expect(panel.getByRole('status')).toContainText('Running');
    await expect(tablist.getByRole('tab')).toHaveCount(1);

    // Emit distinctive output and OSC 133 exit code 11 in Terminal 1.
    await activeInput().pressSequentially("echo alpha-session-one; printf '\\033]133;D;11\\007'");
    await activeInput().press('Enter');
    await expect(activeOutput()).toContainText('alpha-session-one');
    await expect(integration).toHaveText('Command finished · exit 11');

    // Open Terminal 2 via the '+' button.
    await tablist.getByRole('button', { name: 'New terminal', exact: true }).click();
    await expect(tablist.getByRole('tab')).toHaveCount(2);
    await expect(tablist.getByRole('tab', { name: /Terminal 2/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(panel.getByRole('status')).toContainText('Running');
    await expect(integration).toHaveText('Shell integration unavailable');

    // Emit distinctive output and OSC 133 exit code 29 in Terminal 2.
    await activeInput().pressSequentially("echo beta-session-two; printf '\\033]133;D;29\\007'");
    await activeInput().press('Enter');
    await expect(activeOutput()).toContainText('beta-session-two');
    await expect(integration).toHaveText('Command finished · exit 29');

    // Open Terminal 3 via the Command Palette (`repository.terminalNew`).
    await page.getByRole('button', { name: 'Commands', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Command palette', exact: true });
    await palette
      .getByRole('combobox', { name: 'Search commands', exact: true })
      .fill('New terminal');
    await palette.getByRole('option', { name: 'New terminal', exact: true }).click();
    await expect(tablist.getByRole('tab')).toHaveCount(3);
    await expect(tablist.getByRole('tab', { name: /Terminal 3/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(panel.getByRole('status')).toContainText('Running');
    await activeInput().pressSequentially('echo gamma-session-three');
    await activeInput().press('Enter');
    await expect(activeOutput()).toContainText('gamma-session-three');

    // Verify 3 terminal utility processes are alive concurrently.
    await expect
      .poll(() =>
        app.evaluate(
          ({ app }) =>
            app.getAppMetrics().filter((metric) => metric.name === 'OpenKraken Terminal').length,
        ),
      )
      .toBe(3);

    // Switch back to Terminal 1 -> scrollback and OSC 133 exit 11 preserved!
    await tablist.getByRole('tab', { name: /Terminal 1/ }).click();
    await expect(activeOutput()).toContainText('alpha-session-one');
    await expect(integration).toHaveText('Command finished · exit 11');

    // Switch to Terminal 2 -> scrollback and OSC 133 exit 29 preserved!
    await tablist.getByRole('tab', { name: /Terminal 2/ }).click();
    await expect(activeOutput()).toContainText('beta-session-two');
    await expect(integration).toHaveText('Command finished · exit 29');

    // Hide and reopen panel -> all 3 sessions remain intact!
    await panel.getByRole('button', { name: 'Hide terminal', exact: true }).click();
    await expect(panel).toBeHidden();
    await page.getByRole('button', { name: 'Terminal', exact: true }).click();
    await expect(panel).toBeVisible();
    await expect(tablist.getByRole('tab')).toHaveCount(3);
    await expect(activeOutput()).toContainText('beta-session-two');
    await expect(integration).toHaveText('Command finished · exit 29');

    // Close Terminal 2 individually (with live-shell confirmation) while Terminal 1 & 3 stay alive.
    await tablist.getByRole('button', { name: 'Close Terminal 2', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Close terminal?', exact: true });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'End session', exact: true }).click();
    await expect(tablist.getByRole('tab')).toHaveCount(2);
    await expect
      .poll(() =>
        app.evaluate(
          ({ app }) =>
            app.getAppMetrics().filter((metric) => metric.name === 'OpenKraken Terminal').length,
        ),
      )
      .toBe(2);

    // Remaining Terminal 1 still has its output and exit code intact.
    await tablist.getByRole('tab', { name: /Terminal 1/ }).click();
    await expect(activeOutput()).toContainText('alpha-session-one');
    await expect(integration).toHaveText('Command finished · exit 11');

    // Reloading the window reaps all remaining terminal processes cleanly.
    await page.reload();
    await expect
      .poll(() =>
        app.evaluate(({ app }) =>
          app.getAppMetrics().some((metric) => metric.name === 'OpenKraken Terminal'),
        ),
      )
      .toBe(false);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('enforces the 8-session cap via IPC and reaps all sessions on reload', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-terminal-cap-'));
  const repository = createFixture(join(root, 'repo'), 'linear', 2);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
    env: { ...process.env, ...(process.platform === 'win32' ? {} : { SHELL: '/bin/sh' }) },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBoxSync = () => 1;
    }, repository);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();

    const outcome = await page.evaluate(async () => {
      const snap = await window.openkraken.request({ id: crypto.randomUUID(), method: 'open' });
      if (snap.kind !== 'snapshot') throw new Error('Missing repo');
      const repoId = snap.snapshot.repository.id;
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) {
        const sessionId = crypto.randomUUID();
        const result = await window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'terminalOpen',
          sessionId,
          repoId,
          cols: 80,
          rows: 24,
        });
        if (result.kind !== 'terminalOpened') throw new Error(`Failed to open #${i}`);
        ids.push(sessionId);
      }
      const ninth = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'terminalOpen',
        sessionId: crypto.randomUUID(),
        repoId,
        cols: 80,
        rows: 24,
      });
      return { opened: ids.length, ninth };
    });

    expect(outcome.opened).toBe(8);
    expect(outcome.ninth).toMatchObject({ kind: 'error', code: 'TERMINAL_BUSY' });

    await page.reload();
    await expect
      .poll(() =>
        app.evaluate(({ app }) =>
          app.getAppMetrics().some((metric) => metric.name === 'OpenKraken Terminal'),
        ),
      )
      .toBe(false);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
