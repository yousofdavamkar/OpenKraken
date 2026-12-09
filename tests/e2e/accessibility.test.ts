import { _electron as electron, expect, test, type Locator } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

async function findUnlabeledControls(scope: Locator) {
  return scope.evaluate((container) => {
    const issues: string[] = [];
    const controls = container.querySelectorAll<HTMLElement>(
      'button, input:not([type="hidden"]), select, textarea',
    );
    for (const el of controls) {
      if (el.closest('[hidden], [aria-hidden="true"]')) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const ariaLabel = el.getAttribute('aria-label')?.trim() ?? '';
      const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => (id ? (document.getElementById(id)?.textContent?.trim() ?? '') : ''))
        .join(' ')
        .trim();
      let labelText = '';
      if ('labels' in el && (el as HTMLInputElement).labels) {
        labelText = Array.from((el as HTMLInputElement).labels!)
          .map((label) => label.textContent?.trim() ?? '')
          .join(' ')
          .trim();
      }
      const text = el.tagName === 'BUTTON' ? (el.textContent?.trim() ?? '') : '';
      const name = ariaLabel || labelledBy || labelText || text;
      if (!name) {
        issues.push(`${el.tagName.toLowerCase()}${el.className ? `.${el.className}` : ''}`);
      }
    }
    return issues;
  });
}

test('skip link, distinct landmarks, zero unlabeled controls, and dialog Escape focus restoration across workflows', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-a11y-'));
  const repo = createFixture(join(root, 'repo'), 'merge');
  const app = await electron.launch({
    args: [resolve('apps/desktop'), '--lang=en-US', `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Commands', exact: true })).toBeEnabled();

    // 1. Skip-to-main-content link is visually clipped at rest and reveals on first Tab stop.
    const skip = page.getByRole('link', { name: 'Skip to main content', exact: true });
    const restBox = await skip.boundingBox();
    expect(restBox?.width ?? 0).toBeLessThanOrEqual(2);
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    const focusedBox = await skip.boundingBox();
    expect(focusedBox?.width ?? 0).toBeGreaterThan(60);
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // 2. Open a repository and verify all landmarks have distinct accessible names.
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('head')).toHaveText('main');

    const landmarks = await page.evaluate(() => {
      const elements = Array.from(
        document.querySelectorAll('header, nav, main, aside, footer'),
      ).filter((el) => !el.closest('dialog'));
      return elements.map((el) => ({
        tag: el.tagName.toLowerCase(),
        label: el.getAttribute('aria-label')?.trim() ?? '',
      }));
    });
    expect(landmarks.length).toBeGreaterThanOrEqual(6);
    for (const landmark of landmarks) {
      expect(landmark.label, `<${landmark.tag}> must have aria-label`).not.toBe('');
    }
    const labels = landmarks.map((l) => l.label);
    expect(new Set(labels).size).toBe(labels.length);

    // 3. Zero unlabeled visible interactive controls in the repository workspace.
    expect(await findUnlabeledControls(page.locator('body'))).toEqual([]);

    // 4. Audit dialogs across repository, provider, AI/agent, and release workflows:
    //    every dialog has an accessible name, zero unlabeled controls, Escape cancels, and focus returns to trigger.
    const dialogChecks: readonly [string, string][] = [
      // Release, settings, AI & coding-agent workflows
      ['Commands', 'Command palette'],
      ['Keybindings', 'Keyboard shortcuts'],
      ['Appearance', 'Appearance'],
      ['External tools', 'External tools'],
      ['Preferences', 'Preferences'],
      ['AI assistant', 'AI assistant'],
      ['Agent status', 'Coding-agent status'],
      ['Crash reporting', 'Crash reporting'],
      ['Activity', 'Activity'],
      ['Diagnostics', 'Local diagnostics'],
      ['Updates', 'App updates'],
      // Provider workflows
      ['Provider accounts', 'Provider accounts'],
      ['Pull requests', 'Pull requests'],
      ['Issues', 'Issues'],
      ['Jira', 'Jira issues'],
      // Repository workflows
      ['Clone', 'Clone repository'],
      ['Manage remotes', 'Manage remotes'],
      ['Worktrees', 'Worktrees'],
      ['Submodules', 'Submodules'],
      ['Git LFS', 'Git LFS'],
      ['Git-Flow', 'Git-Flow'],
      ['Stashes', 'Stashes'],
      ['Integrate commits', 'Integrate commits'],
      ['Interactive rebase', 'Interactive rebase'],
      ['Reset', 'Reset current branch'],
    ];

    for (const [buttonName, dialogName] of dialogChecks) {
      const trigger = page.getByRole('button', { name: buttonName, exact: true });
      await expect(async () => {
        await expect(trigger).toBeEnabled();
        await trigger.focus();
        await expect(trigger).toBeFocused();
      }).toPass();
      await page.keyboard.press('Enter');

      const dialog = page.getByRole('dialog', { name: dialogName });
      await expect(dialog).toBeVisible();
      const closeButton = dialog.getByRole('button', { name: /^Close/ }).last();
      if ((await closeButton.count()) > 0) await expect(closeButton).toBeEnabled();
      expect(
        await findUnlabeledControls(dialog),
        `Unlabeled controls inside "${dialogName}"`,
      ).toEqual([]);

      await expect(async () => {
        if ((await dialog.count()) === 0) return;
        if ((await closeButton.count()) > 0) await expect(closeButton).toBeEnabled();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }).toPass();
      await expect(trigger, `Focus should return to "${buttonName}" after Escape`).toBeFocused();
    }

    // 5. Terminal workflow accessibility: panel landmarks, tablist, close confirmation Escape focus restore.
    const terminalButton = page.getByRole('button', { name: 'Terminal', exact: true });
    await terminalButton.click();
    const terminalRegion = page.getByRole('region', { name: 'Terminal', exact: true });
    await expect(terminalRegion).toBeVisible();
    expect(await findUnlabeledControls(terminalRegion)).toEqual([]);

    const closeTerminal = terminalRegion.getByRole('button', {
      name: 'Close terminal',
      exact: true,
    });
    await closeTerminal.focus();
    await closeTerminal.click();
    const confirmClose = page.getByRole('dialog', { name: 'Close terminal?' });
    if ((await confirmClose.count()) > 0) {
      await expect(confirmClose).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(confirmClose).toHaveCount(0);
      await expect(closeTerminal).toBeFocused();
      // Now close the terminal session cleanly and verify focus returns to the Terminal button.
      await closeTerminal.click();
      await confirmClose.getByRole('button', { name: 'End session', exact: true }).click();
    }
    await expect(terminalRegion).toHaveCount(0);
    await expect(terminalButton).toBeFocused();

    // 6. Keyboard :focus-visible outline renders cleanly in both Dark and Light themes.
    const keybindingsBtn = page.getByRole('button', { name: 'Keybindings', exact: true });
    const appearanceBtn = page.getByRole('button', { name: 'Appearance', exact: true });
    await keybindingsBtn.focus();
    await page.keyboard.press('Tab');
    await expect(appearanceBtn).toBeFocused();
    const darkOutline = await appearanceBtn.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return {
        focusVisible: el.matches(':focus-visible'),
        style: style.outlineStyle,
        width: style.outlineWidth,
      };
    });
    expect(darkOutline.focusVisible).toBe(true);
    expect(darkOutline.style).not.toBe('none');

    await page.keyboard.press('Enter');
    const appearanceDialog = page.getByRole('dialog', { name: 'Appearance' });
    await appearanceDialog.getByLabel('Color theme').selectOption('light');
    await appearanceDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
    await page.keyboard.press('Escape');
    await expect(appearanceBtn).toBeFocused();
    const lightOutline = await appearanceBtn.evaluate((el) => {
      const style = window.getComputedStyle(el);
      return {
        focusVisible: el.matches(':focus-visible'),
        style: style.outlineStyle,
        width: style.outlineWidth,
      };
    });
    expect(lightOutline.focusVisible).toBe(true);
    expect(lightOutline.style).not.toBe('none');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
