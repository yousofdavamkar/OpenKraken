import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

test('graph minimap toggles via button and command, paints overview, and scrolls by pointer and keyboard', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-minimap-e2e-'));
  const repo = createFixture(join(root, 'repo'), 'linear', 300);
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();

    // Off by default so the default graph layout stays unchanged.
    const toggle = page.getByRole('button', { name: 'Minimap', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('graph-minimap')).toHaveCount(0);

    // Enable via button.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const minimap = page.getByRole('slider', { name: 'Graph minimap', exact: true });
    await expect(minimap).toBeVisible();
    await expect(page.getByTestId('graph-minimap-thumb')).toBeVisible();

    // Verify minimap canvas painted non-empty pixels.
    const pixels = await minimap.locator('canvas').evaluate((element: HTMLCanvasElement) => {
      const ctx = element.getContext('2d')!;
      return [...ctx.getImageData(0, 0, element.width, element.height).data]
        .filter((_, index) => index % 4 === 3)
        .filter((alpha) => alpha > 0).length;
    });
    expect(pixels).toBeGreaterThan(40);

    const grid = page.getByRole('grid', { name: 'Commit history' });
    const scrollTop = () => grid.evaluate((element) => element.scrollTop);
    expect(await scrollTop()).toBe(0);

    // Pointer click near bottom scrolls the virtualized commit graph down.
    const box = (await minimap.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.8);
    await expect.poll(scrollTop).toBeGreaterThan(2000);
    const afterClick = await scrollTop();

    // Pointer drag upward scrolls the graph smoothly back up.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.25, { steps: 5 });
    await page.mouse.up();
    await expect.poll(scrollTop).toBeLessThan(afterClick - 1000);

    // Keyboard accessibility: Home, PageDown, ArrowDown, End, PageUp.
    await minimap.focus();
    await minimap.press('Home');
    await expect.poll(scrollTop).toBe(0);
    await minimap.press('PageDown');
    const afterPageDown = await scrollTop();
    expect(afterPageDown).toBeGreaterThan(200);
    await minimap.press('ArrowDown');
    expect(await scrollTop()).toBeGreaterThan(afterPageDown);
    await minimap.press('End');
    const atEnd = await scrollTop();
    expect(atEnd).toBeGreaterThan(5000);
    await minimap.press('PageUp');
    expect(await scrollTop()).toBeLessThan(atEnd);

    // Toggle off via Command Palette (`history.minimap` command).
    await page.getByRole('button', { name: 'Commands', exact: true }).click();
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox', { name: 'Search commands' }).fill('Toggle graph minimap');
    await palette.getByRole('option', { name: /Toggle graph minimap/ }).click();
    await expect(page.getByTestId('graph-minimap')).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
