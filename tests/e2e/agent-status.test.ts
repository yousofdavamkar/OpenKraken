import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture } from '../../packages/test-fixtures/src/index.js';

function sendHook(options: {
  port: number;
  method: 'POST' | 'DELETE';
  path: string;
  token: string;
  body?: Record<string, unknown>;
}): Promise<{ status: number; body: string }> {
  const payload = options.body ? JSON.stringify(options.body) : undefined;
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: {
          host: `127.0.0.1:${options.port}`,
          authorization: `Bearer ${options.token}`,
          ...(payload !== undefined
            ? {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(payload, 'utf8'),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolveReq({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', rejectReq);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test('coding-agent status is disabled by default, authenticates loopback hooks, updates footer live, and cleans up on quit/disable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-agent-status-e2e-'));
  const profile = join(root, 'profile');
  const repo = createFixture(join(root, 'repo'), 'linear', 2);
  const unrelatedRepo = join(root, 'unrelated-secret-repo');
  mkdirSync(unrelatedRepo, { recursive: true });
  const hookPath = join(profile, 'agent-hook.json');
  const args = [resolve('apps/desktop'), `--user-data-dir=${profile}`];

  let app = await electron.launch({ args });
  try {
    let page = await app.firstWindow();
    await app.evaluate(({ dialog }, repoPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [repoPath] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();

    // Disabled by default: no hook file, no footer badge.
    expect(existsSync(hookPath)).toBe(false);
    await expect(page.getByTestId('agent-status-indicator')).toHaveCount(0);

    // Enable Coding-agent status in dialog.
    await page.getByRole('button', { name: 'Agent status', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Coding-agent status', exact: true });
    await dialog.getByLabel('Enable coding-agent status').check();
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog.getByRole('status').first()).toContainText('Coding-agent status is on.');

    // Hook metadata file exists with 0600 permissions and valid JSON.
    expect(existsSync(hookPath)).toBe(true);
    if (process.platform !== 'win32') {
      expect(statSync(hookPath).mode & 0o777).toBe(0o600);
    }
    const hook = JSON.parse(readFileSync(hookPath, 'utf8')) as {
      version: number;
      port: number;
      token: string;
      pid: number;
    };
    expect(hook.version).toBe(1);
    expect(hook.port).toBeGreaterThan(0);
    expect(hook.token).toMatch(/^[0-9a-f]{64}$/);

    // Token is never revealed in dialog DOM or renderer IPC responses.
    await expect(dialog).not.toContainText(hook.token);
    const ipcState = await page.evaluate(() =>
      window.openkraken.request({ id: crypto.randomUUID(), method: 'agentStatusRead' }),
    );
    expect(JSON.stringify(ipcState)).not.toContain(hook.token);
    await expect(
      dialog.getByRole('button', { name: 'Copy hook setup', exact: true }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();

    const indicator = page.getByTestId('agent-status-indicator');
    await expect(indicator).toHaveText('No active agents');

    // Wrong token is rejected with 401.
    const unauthorized = await sendHook({
      port: hook.port,
      method: 'POST',
      path: '/v1/status',
      token: '0'.repeat(64),
      body: {
        agentName: 'Unauthorized Agent',
        sessionId: 'bad-auth',
        repoPath: repo,
        state: 'working',
      },
    });
    expect(unauthorized.status).toBe(401);

    // Unrelated repo update never shows in this repository's UI.
    const unrelated = await sendHook({
      port: hook.port,
      method: 'POST',
      path: '/v1/status',
      token: hook.token,
      body: {
        agentName: 'Secret Repo Agent',
        sessionId: 'other-1',
        repoPath: unrelatedRepo,
        state: 'working',
        summary: 'Working elsewhere',
      },
    });
    expect(unrelated.status).toBe(200);
    await expect(indicator).toHaveText('No active agents');

    // Current repo update updates compact footer indicator in real time.
    const working = await sendHook({
      port: hook.port,
      method: 'POST',
      path: '/v1/status',
      token: hook.token,
      body: {
        agentName: 'Claude Code',
        sessionId: 'session-e2e',
        repoPath: repo,
        state: 'working',
        summary: 'Running Playwright suite',
      },
    });
    expect(working.status).toBe(200);
    await expect(indicator).toHaveText('1 agent working');

    // Clicking footer indicator opens dialog showing active session without leaking unrelated repo.
    await indicator.click();
    dialog = page.getByRole('dialog', { name: 'Coding-agent status', exact: true });
    await expect(dialog).toContainText('Claude Code');
    await expect(dialog).toContainText('Running Playwright suite');
    await expect(dialog).not.toContainText('Secret Repo Agent');
    await expect(dialog).not.toContainText('unrelated-secret-repo');

    // DELETE clears session cleanly.
    const cleared = await sendHook({
      port: hook.port,
      method: 'DELETE',
      path: '/v1/status/session-e2e',
      token: hook.token,
    });
    expect(cleared.status).toBe(200);
    await expect(dialog).toContainText(
      'No coding agents have reported status for this repository.',
    );
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(indicator).toHaveText('No active agents');

    // Quitting cleanly removes agent-hook.json.
    await app.close();
    expect(existsSync(hookPath)).toBe(false);

    // Relaunching restores enabled receiver with a fresh hook file, then disabling cleans it up.
    app = await electron.launch({ args });
    page = await app.firstWindow();
    await expect.poll(() => existsSync(hookPath)).toBe(true);
    await page.getByRole('button', { name: 'Agent status', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Coding-agent status', exact: true });
    await dialog.getByLabel('Enable coding-agent status').uncheck();
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog.getByRole('status').first()).toContainText('Coding-agent status is off.');
    expect(existsSync(hookPath)).toBe(false);
  } finally {
    await app.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
