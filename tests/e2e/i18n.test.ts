import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

test('launching in Spanish localizes title bar, toolbar, panels, command palette, and status bar', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-i18n-es-'));
  const repo = createFixture(join(root, 'repo'), 'linear', 3);
  fixtureGit(repo, ['branch', '--unset-upstream', 'main']);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), '--lang=es-MX', `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('button', { name: 'Preferencias', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apariencia', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Comandos', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abrir un repositorio' })).toBeVisible();

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Abrir un repositorio', exact: true }).click();
    await expect(page.getByTestId('head')).toHaveText('main');

    await expect(page.getByRole('heading', { name: 'Historial', level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Referencias/i, level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Árbol de trabajo/i, level: 2 })).toBeVisible();
    await expect(page.getByRole('contentinfo')).toContainText('Listo');
    await expect(page.getByRole('contentinfo')).toContainText('Repositorio local');

    await page.getByRole('button', { name: 'Comandos', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Paleta de comandos' });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('tab', { name: 'Ramas', exact: true })).toBeVisible();
    await expect(
      palette.getByRole('tab', { name: 'Archivos modificados', exact: true }),
    ).toBeVisible();
    await expect(
      palette.getByRole('tab', { name: 'Archivos rastreados', exact: true }),
    ).toBeVisible();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('switching language live in Preferences updates UI immediately and persists across restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-i18n-switch-'));
  const profile = join(root, 'profile');
  const enArgs = [resolve('apps/desktop'), '--lang=en-US', `--user-data-dir=${profile}`];
  let app = await electron.launch({ args: enArgs });
  try {
    let page = await app.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(
      page.getByRole('button', { name: 'Open a repository', exact: true }),
    ).toBeVisible();

    // Switch live from System -> Spanish in Preferences.
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    let prefs = page.getByRole('dialog', { name: 'Preferences' });
    await expect(prefs).toBeVisible();
    await expect(prefs.getByLabel('Language', { exact: true })).toHaveValue('system');
    await prefs.getByLabel('Language', { exact: true }).selectOption('es');
    await prefs.getByRole('button', { name: 'Apply', exact: true }).click();

    // UI updates live immediately without restart.
    prefs = page.getByRole('dialog', { name: 'Preferencias' });
    await expect(prefs).toBeVisible();
    await expect(prefs.getByRole('status')).toHaveText('Preferencias guardadas.');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await prefs.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Abrir un repositorio', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Comandos', exact: true })).toBeVisible();

    const savedSettings = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));
    expect(savedSettings.preferences.language).toBe('es');

    // Restart with --lang=en-US and verify explicit Spanish preference persists.
    await app.close();
    app = await electron.launch({ args: enArgs });
    page = await app.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(
      page.getByRole('button', { name: 'Abrir un repositorio', exact: true }),
    ).toBeVisible();

    // Switch back to System and verify --lang=en-US takes over live.
    await page.getByRole('button', { name: 'Preferencias', exact: true }).click();
    prefs = page.getByRole('dialog', { name: 'Preferencias' });
    await expect(prefs.getByLabel('Idioma', { exact: true })).toHaveValue('es');
    await prefs.getByLabel('Idioma', { exact: true }).selectOption('system');
    await prefs.getByRole('button', { name: 'Aplicar', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page
      .getByRole('dialog', { name: 'Preferences' })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Open a repository', exact: true }),
    ).toBeVisible();

    // Relaunch with --lang=es-MX while set to System and confirm it follows OS locale.
    await app.close();
    app = await electron.launch({
      args: [resolve('apps/desktop'), '--lang=es-MX', `--user-data-dir=${profile}`],
    });
    page = await app.firstWindow();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(
      page.getByRole('button', { name: 'Abrir un repositorio', exact: true }),
    ).toBeVisible();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
