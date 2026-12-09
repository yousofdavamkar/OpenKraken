import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';

interface RecordedAiRequest {
  url: string;
  method: string;
  auth: string | undefined;
  cookie: string | undefined;
  body: {
    model: string;
    messages: Array<{ role: string; content: string }>;
  };
}

async function startLocalAiHttpsServer(): Promise<{
  server: HttpsServer;
  baseUrl: string;
  port: number;
  requests: RecordedAiRequest[];
  close: () => Promise<void>;
}> {
  const requests: RecordedAiRequest[] = [];
  const key = readFileSync(resolve('packages/test-fixtures/tls/localhost-test.key'));
  const cert = readFileSync(resolve('packages/test-fixtures/tls/localhost-test.crt'));

  const server = createHttpsServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const parsed = JSON.parse(raw) as RecordedAiRequest['body'];
      requests.push({
        url: req.url ?? '',
        method: req.method ?? '',
        auth: req.headers.authorization,
        cookie: req.headers.cookie,
        body: parsed,
      });

      const systemPrompt = parsed.messages[0]?.content ?? '';
      let content: string;
      if (systemPrompt.includes('commit messages')) {
        content = JSON.stringify({
          subject: 'Add config helper for local AI tests',
          body: '- Export sanitized config helper\n- Keep fixture token redacted',
        });
      } else if (systemPrompt.includes('explain Git commits')) {
        content = 'This commit adds the initial repository fixture files.';
      } else if (systemPrompt.includes('three-way merge conflicts')) {
        content = JSON.stringify({
          resolvedText: 'export const merged = "combined";\n',
          explanation: 'Combined both branch changes cleanly.',
        });
      } else {
        content = JSON.stringify({
          title: 'Add fixture feature changes',
          description: '## Summary\n- Summarizes branch changes for review.',
        });
      }

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    baseUrl: `https://127.0.0.1:${port}/v1`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

async function setupAiKeychainAndLocalCert(app: ElectronApplication) {
  await app.evaluate(async ({ safeStorage, session }) => {
    const key = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(32).fill(23),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    );
    safeStorage.isAsyncEncryptionAvailable = async () => true;
    safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
    safeStorage.encryptStringAsync = async (text) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return Buffer.concat([
        iv,
        Buffer.from(
          await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)),
        ),
      ]);
    };
    safeStorage.decryptStringAsync = async (bytes) => ({
      result: new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(bytes.subarray(0, 12)) },
          key,
          new Uint8Array(bytes.subarray(12)),
        ),
      ),
      shouldReEncrypt: false,
    });
    // Allow our self-signed localhost fixture cert ONLY for 127.0.0.1 on the isolated AI session.
    session.fromPartition('openkraken-ai').setCertificateVerifyProc((request, callback) => {
      callback(request.hostname === '127.0.0.1' ? 0 : -3);
    });
  });
}

test('AI assistant is disabled by default, protects keys, enforces consent preview, and inserts without auto-committing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-ai-e2e-'));
  const profile = join(root, 'profile');
  const repo = createFixture(join(root, 'repo'), 'linear', 3);
  writeFileSync(
    join(repo, 'config.ts'),
    'export const endpoint = "https://example.test";\nconst sample = "ghp_1234567890abcdefghij1234567890";\n',
  );
  fixtureGit(repo, ['add', 'config.ts']);

  const aiServer = await startLocalAiHttpsServer();
  const args = [resolve('apps/desktop'), `--user-data-dir=${profile}`];
  let app = await electron.launch({ args });
  try {
    await setupAiKeychainAndLocalCert(app);
    let page = await app.firstWindow();
    await app.evaluate(({ dialog }, repoPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [repoPath] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await expect(page.getByTestId('commit-graph')).toBeVisible();

    // Disabled by default: no AI buttons rendered and no outbound requests made.
    await expect(
      page.getByRole('button', { name: 'Generate commit message', exact: true }),
    ).toHaveCount(0);
    expect(aiServer.requests).toHaveLength(0);

    // Executing without a preview is rejected in main process.
    const unconsented = await page.evaluate(() =>
      window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'aiExecute',
        consentToken: 'f'.repeat(64),
      }),
    );
    expect(unconsented).toMatchObject({ kind: 'error', code: 'AI_CONSENT_REQUIRED' });
    expect(aiServer.requests).toHaveLength(0);

    // Configure BYO-key HTTPS provider in AI assistant settings.
    await page.getByRole('button', { name: 'AI assistant', exact: true }).click();
    let settingsDialog = page.getByRole('dialog', { name: 'AI assistant', exact: true });
    await settingsDialog.getByLabel('Enable AI assistant').check();
    await settingsDialog.getByLabel('HTTPS endpoint URL', { exact: true }).fill(aiServer.baseUrl);
    await settingsDialog.getByLabel('AI model', { exact: true }).fill('gpt-4o-mini');
    await settingsDialog.getByLabel('API key', { exact: true }).fill('sk-e2e-fixture-secret-key');
    await settingsDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(settingsDialog.getByRole('status')).toHaveText('AI assistant settings saved.');
    await expect(settingsDialog.getByLabel('API key', { exact: true })).toHaveValue('');

    // Verify API key is never exposed to renderer, settings.json, or plaintext secret files.
    const aiState = await page.evaluate(() =>
      window.openkraken.request({ id: crypto.randomUUID(), method: 'aiRead' }),
    );
    expect(JSON.stringify(aiState)).not.toContain('sk-e2e-fixture-secret-key');
    expect(readFileSync(join(profile, 'settings.json'), 'utf8')).not.toContain(
      'sk-e2e-fixture-secret-key',
    );
    if (process.platform !== 'win32') {
      expect(statSync(join(profile, 'settings.json')).mode & 0o777).toBe(0o600);
    }
    const secretFiles = readdirSync(join(profile, 'ai-secrets'));
    expect(secretFiles).toHaveLength(1);
    expect(
      readFileSync(join(profile, 'ai-secrets', secretFiles[0]!)).includes(
        Buffer.from('sk-e2e-fixture-secret-key'),
      ),
    ).toBe(false);

    // Draft PR/MR description from AI assistant dialog.
    await settingsDialog
      .getByRole('button', { name: 'Draft PR/MR description', exact: true })
      .click();
    const prDialog = page.getByRole('dialog', { name: 'Draft PR/MR description', exact: true });
    await expect(prDialog.getByLabel('Exact payload to send')).toBeVisible();
    expect(aiServer.requests).toHaveLength(0);
    await prDialog.getByRole('button', { name: 'Send to AI', exact: true }).click();
    await expect(prDialog.getByLabel('Suggested PR/MR title')).toHaveValue(
      'Add fixture feature changes',
    );
    expect(aiServer.requests).toHaveLength(1);
    await prDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Generate commit message with explicit per-request consent preview and secret redaction.
    const headBefore = fixtureGit(repo, ['rev-parse', 'HEAD']);
    await page.getByRole('button', { name: 'Generate commit message', exact: true }).click();
    const commitDialog = page.getByRole('dialog', { name: 'Generate commit message', exact: true });
    await expect(commitDialog).toContainText(`127.0.0.1:${aiServer.port}`);
    await expect(commitDialog).toContainText('gpt-4o-mini');
    await expect(commitDialog).toContainText('Redacted 1 potential secret');
    const previewValue = await commitDialog.getByLabel('Exact payload to send').inputValue();
    expect(previewValue).toContain('config.ts');
    expect(previewValue).not.toContain('ghp_1234567890');
    expect(aiServer.requests).toHaveLength(1);

    await commitDialog.getByRole('button', { name: 'Send to AI', exact: true }).click();
    await expect(commitDialog.getByLabel('Generated commit message')).toHaveValue(
      /Add config helper for local AI tests/,
    );
    expect(aiServer.requests).toHaveLength(2);
    expect(aiServer.requests[1]?.auth).toBe('Bearer sk-e2e-fixture-secret-key');
    expect(aiServer.requests[1]?.cookie).toBeUndefined();

    // Explicit insert puts message into commit draft without auto-committing.
    await commitDialog
      .getByRole('button', { name: 'Insert into commit message', exact: true })
      .click();
    await expect(commitDialog).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Commit message', exact: true })).toHaveValue(
      /Add config helper for local AI tests/,
    );
    expect(fixtureGit(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);

    // Explain commit from Commit details panel.
    const grid = page.getByRole('grid', { name: 'Commit history' });
    await grid.locator(`[data-oid="${headBefore}"]`).click();
    await grid.press('Enter');
    const details = page.getByRole('region', { name: 'Commit details' });
    await details.getByRole('button', { name: 'Explain commit with AI', exact: true }).click();
    const explainDialog = page.getByRole('dialog', { name: 'Explain commit', exact: true });
    await expect(explainDialog.getByLabel('Exact payload to send')).toBeVisible();
    expect(aiServer.requests).toHaveLength(2);
    await explainDialog.getByRole('button', { name: 'Send to AI', exact: true }).click();
    await expect(explainDialog.getByLabel('Commit explanation')).toContainText(
      'This commit adds the initial repository fixture files.',
    );
    expect(aiServer.requests).toHaveLength(3);
    await explainDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Restart app, verify saved key persists, then forget key.
    await app.close();
    app = await electron.launch({ args });
    await setupAiKeychainAndLocalCert(app);
    page = await app.firstWindow();
    await page.getByRole('button', { name: 'AI assistant', exact: true }).click();
    settingsDialog = page.getByRole('dialog', { name: 'AI assistant', exact: true });
    await expect(settingsDialog).toContainText(
      'API key is stored securely in your operating-system keychain.',
    );
    await settingsDialog.getByRole('button', { name: 'Forget API key', exact: true }).click();
    await expect(settingsDialog.getByRole('status')).toContainText('Saved API key removed');
    expect(readdirSync(join(profile, 'ai-secrets'))).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    await aiServer.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('AI assistant refuses key storage when OS keychain is unavailable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-ai-locked-'));
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    await app.evaluate(({ safeStorage }) => {
      safeStorage.isAsyncEncryptionAvailable = async () => false;
    });
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'AI assistant', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'AI assistant', exact: true });
    await expect(dialog.getByRole('alert')).toContainText(
      'Unlock or enable your operating-system keychain to store an AI API key.',
    );
    await expect(dialog.getByLabel('API key', { exact: true })).toBeDisabled();
  } finally {
    await app.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});

test('AI conflict resolution previews three-way stages and applies to output without auto-staging', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-ai-conflict-'));
  const profile = join(root, 'profile');
  const repo = createFixture(join(root, 'repo'), 'linear', 2);
  writeFileSync(join(repo, 'shared.ts'), 'export const merged = "base";\n');
  fixtureGit(repo, ['add', 'shared.ts']);
  fixtureGit(repo, ['commit', '-m', 'Add shared.ts']);
  fixtureGit(repo, ['checkout', '-b', 'topic']);
  writeFileSync(join(repo, 'shared.ts'), 'export const merged = "topic";\n');
  fixtureGit(repo, ['add', 'shared.ts']);
  fixtureGit(repo, ['commit', '-m', 'Update shared on topic']);
  fixtureGit(repo, ['checkout', 'main']);
  writeFileSync(join(repo, 'shared.ts'), 'export const merged = "main";\n');
  fixtureGit(repo, ['add', 'shared.ts']);
  fixtureGit(repo, ['commit', '-m', 'Update shared on main']);
  try {
    fixtureGit(repo, ['merge', 'topic']);
  } catch {
    /* Expected conflict. */
  }

  const aiServer = await startLocalAiHttpsServer();
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${profile}`],
  });
  try {
    await setupAiKeychainAndLocalCert(app);
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, repoPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [repoPath] });
    }, repo);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();

    // Configure AI assistant.
    await page.getByRole('button', { name: 'AI assistant', exact: true }).click();
    const settingsDialog = page.getByRole('dialog', { name: 'AI assistant', exact: true });
    await settingsDialog.getByLabel('Enable AI assistant').check();
    await settingsDialog.getByLabel('HTTPS endpoint URL', { exact: true }).fill(aiServer.baseUrl);
    await settingsDialog.getByLabel('API key', { exact: true }).fill('sk-conflict-key');
    await settingsDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // Open Conflict editor for shared.ts.
    await page.getByRole('button', { name: 'Resolve shared.ts', exact: true }).click();
    const conflictDialog = page.getByRole('dialog', { name: 'Resolve shared.ts', exact: true });
    await conflictDialog
      .getByRole('button', { name: 'Suggest resolution with AI', exact: true })
      .click();

    const aiDialog = page.getByRole('dialog', { name: 'Suggest conflict resolution', exact: true });
    const preview = await aiDialog.getByLabel('Exact payload to send').inputValue();
    expect(preview).toContain('<<< BASE >>>');
    expect(preview).toContain('<<< OURS >>>');
    expect(preview).toContain('<<< THEIRS >>>');
    expect(aiServer.requests).toHaveLength(0);

    await aiDialog.getByRole('button', { name: 'Send to AI', exact: true }).click();
    await expect(aiDialog.getByLabel('Suggested merged output')).toHaveValue(
      'export const merged = "combined";\n',
    );
    await aiDialog.getByRole('button', { name: 'Apply to output', exact: true }).click();
    await expect(aiDialog).toHaveCount(0);

    // Output editor is updated, and file remains unmerged until explicit "Save and stage output".
    await expect(conflictDialog.getByLabel('Output', { exact: true })).toHaveValue(
      'export const merged = "combined";\n',
    );
    expect(fixtureGit(repo, ['ls-files', '-u'])).toContain('shared.ts');
    await conflictDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(conflictDialog).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
    await aiServer.close();
    rmSync(root, { recursive: true, force: true });
  }
});
