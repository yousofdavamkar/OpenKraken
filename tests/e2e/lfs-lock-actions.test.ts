import { _electron as electron, expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';
import { smartHttpsLfsRemote } from '../../packages/test-fixtures/src/lfs-remote.js';
import { fixtureProtection } from './provider-fixtures.js';

const hasLfs = spawnSync('git', ['lfs', 'version']).status === 0;
if (process.env.OPENKRAKEN_LFS_TEST === '1' && !hasLfs)
  throw new Error('LFS acceptance requires git-lfs on PATH');

test('reviewed LFS lock and unlock authenticate, refresh UI ownership immediately and guard --force unlock', async () => {
  test.skip(!hasLfs, 'Install git-lfs to run native LFS acceptance');
  const expectedAuth = `Basic ${Buffer.from('fixture-lock:lock-secret').toString('base64')}`;
  let nextId = 1;
  const locks = new Map<
    string,
    { id: string; path: string; owner: { name: string }; locked_at: string }
  >();
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== expectedAuth) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LFS lock UI"' });
      response.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url!, 'http://fixture.test');
    const send = (status: number, payload: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/vnd.git-lfs+json' });
      response.end(JSON.stringify(payload));
    };
    if (url.pathname === '/lfs/locks' && request.method === 'GET') {
      const id = url.searchParams.get('id');
      const path = url.searchParams.get('path');
      send(200, {
        locks: [...locks.values()].filter(
          (item) => (!id || item.id === id) && (!path || item.path === path),
        ),
      });
      return;
    }
    if (url.pathname === '/lfs/locks' && request.method === 'POST') {
      const payload = JSON.parse(body) as { path: string };
      const lock = {
        id: `lock-${nextId++}`,
        path: payload.path,
        owner: { name: 'fixture-lock' },
        locked_at: '2026-12-09T12:00:00Z',
      };
      locks.set(lock.id, lock);
      send(201, { lock });
      return;
    }
    const unlockMatch = /^\/lfs\/locks\/([^/]+)\/unlock$/.exec(url.pathname);
    if (unlockMatch && request.method === 'POST') {
      const payload = JSON.parse(body) as { force?: boolean };
      const lock = locks.get(unlockMatch[1]!);
      if (!lock) {
        send(404, { message: 'lock not found' });
        return;
      }
      if (lock.owner.name !== 'fixture-lock' && !payload.force) {
        send(403, { message: `lock is owned by ${lock.owner.name}; use --force` });
        return;
      }
      locks.delete(lock.id);
      send(200, { lock });
      return;
    }
    send(404, { message: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  const endpoint = `http://127.0.0.1:${address.port}/lfs`;

  const root = mkdtempSync(join(tmpdir(), 'openkraken-lfs-lock-ui-'));
  const repoPath = createFixture(join(root, 'repo'));
  fixtureGit(repoPath, ['config', 'user.name', 'fixture-lock']);
  fixtureGit(repoPath, ['config', 'lfs.url', endpoint]);
  fixtureGit(repoPath, ['config', 'credential.helper', '']);
  writeFileSync(join(repoPath, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  writeFileSync(
    join(repoPath, 'asset.bin'),
    `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 42\n`,
  );
  fixtureGit(repoPath, ['add', '.']);
  fixtureGit(repoPath, ['commit', '-m', 'Add tracked LFS file']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, repoPath);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Git LFS', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Git LFS', exact: true });
    const files = dialog.getByRole('list', { name: 'LFS tracked files', exact: true });
    const fileRow = files
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: 'asset.bin', exact: true }) });
    const lockBtn = fileRow.getByRole('button', { name: 'Lock file', exact: true });

    // Review lock, cancel and verify focus restores.
    await lockBtn.click();
    const lockReview = dialog.getByRole('group', { name: 'Review LFS lock', exact: true });
    await expect(lockReview).toContainText('asset.bin');
    await expect(lockReview).toContainText('Transport: HTTP');
    await expect(
      lockReview.getByRole('button', { name: 'Cancel lock review', exact: true }),
    ).toBeFocused();
    await lockReview.getByRole('button', { name: 'Cancel lock review', exact: true }).click();
    await expect(lockBtn).toBeFocused();

    // Acquire lock with native askpass authentication and verify immediate ownership refresh.
    await lockBtn.click();
    await lockReview.getByRole('button', { name: 'Acquire lock', exact: true }).click();
    const auth = page.getByRole('dialog', { name: 'Git authentication', exact: true });
    const status = dialog.getByRole('status').filter({ hasText: 'Locked asset.bin' });
    for (let attempt = 0; attempt < 4; attempt++) {
      const username = auth.getByLabel('Username', { exact: true });
      await expect(username.or(status)).toBeVisible();
      if (await status.isVisible()) break;
      await username.fill('fixture-lock');
      await auth.getByRole('button', { name: 'Continue', exact: true }).click();
      await auth.getByLabel('Password or passphrase', { exact: true }).fill('lock-secret');
      await auth.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(status).toBeVisible();
    await expect(fileRow).toContainText('Lock reported at last check: fixture-lock');
    const serverSection = dialog.getByRole('region', { name: 'Server LFS locks', exact: true });
    await expect(serverSection).toContainText('fixture-lock');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('lock-secret');

    // Modify file locally and verify unlock warning + --force opt-in flow.
    writeFileSync(join(repoPath, 'asset.bin'), 'modified locally before unlock\n');
    const unlockBtn = fileRow.getByRole('button', { name: 'Unlock file', exact: true });
    await unlockBtn.click();
    const unlockReview = dialog.getByRole('group', { name: 'Review LFS unlock', exact: true });
    await expect(unlockReview).toContainText('uncommitted local modifications');
    await expect(
      unlockReview.getByRole('checkbox', { name: 'Force unlock (--force)' }),
    ).not.toBeChecked();
    await expect(
      unlockReview.getByRole('button', { name: 'Cancel unlock review', exact: true }),
    ).toBeFocused();
    await unlockReview.getByRole('checkbox', { name: 'Force unlock (--force)' }).check();
    await unlockReview.getByRole('button', { name: 'Release lock', exact: true }).click();
    const unlockedStatus = dialog.getByRole('status').filter({ hasText: 'Unlocked asset.bin' });
    for (let attempt = 0; attempt < 4; attempt++) {
      const username = auth.getByLabel('Username', { exact: true });
      await expect(username.or(unlockedStatus)).toBeVisible();
      if (await unlockedStatus.isVisible()) break;
      await username.fill('fixture-lock');
      await auth.getByRole('button', { name: 'Continue', exact: true }).click();
      await auth.getByLabel('Password or passphrase', { exact: true }).fill('lock-secret');
      await auth.getByRole('button', { name: 'Continue', exact: true }).click();
    }
    await expect(unlockedStatus).toBeVisible();
    await expect(fileRow).toContainText('No lock reported at last check');
    await expect(serverSection).toContainText('No locks were reported by this server');
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('LFS review dialog surfaces SSH, custom transfer and local file:// transports with explicit local opt-in', async () => {
  test.skip(!hasLfs, 'Install git-lfs to run native LFS acceptance');
  const root = mkdtempSync(join(tmpdir(), 'openkraken-lfs-transports-ui-'));
  const bare = join(root, 'bare.git');
  fixtureGit(root, ['init', '--bare', '-b', 'main', bare]);
  const producer = join(root, 'producer');
  fixtureGit(root, ['clone', `file://${bare}`, producer]);
  fixtureGit(producer, ['config', 'user.name', 'Test']);
  fixtureGit(producer, ['config', 'user.email', 'test@example.test']);
  fixtureGit(producer, ['lfs', 'install', '--local']);
  fixtureGit(producer, ['lfs', 'track', '*.bin']);
  const payload = Buffer.from('local file transport downloaded in electron\n');
  writeFileSync(join(producer, 'asset.bin'), payload);
  fixtureGit(producer, ['add', '.']);
  fixtureGit(producer, ['commit', '-m', 'Add LFS asset']);
  fixtureGit(producer, ['push', 'origin', 'HEAD:main']);

  const consumer = join(root, 'consumer');
  fixtureGit(root, ['clone', `file://${bare}`, consumer]);
  fixtureGit(consumer, [
    '-c',
    'filter.lfs.smudge=git-lfs smudge --skip -- %f',
    '-c',
    'filter.lfs.process=git-lfs filter-process --skip',
    'checkout',
    '-f',
    'main',
  ]);
  rmSync(join(consumer, '.git/lfs/objects'), { recursive: true, force: true });
  fixtureGit(consumer, ['remote', 'add', 'ssh-remote', 'git@example.test:team/repo.git']);
  fixtureGit(consumer, ['remote', 'add', 'custom-remote', 'https://example.test/team/repo.git']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, consumer);
    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Git LFS', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Git LFS', exact: true });
    const remoteSelect = dialog.getByRole('combobox', { name: 'LFS remote', exact: true });
    const reviewDownload = dialog.getByRole('button', { name: 'Review download', exact: true });
    const review = dialog.getByRole('group', { name: 'Review LFS download', exact: true });

    // 1. SSH transport label.
    await remoteSelect.selectOption('ssh-remote');
    await reviewDownload.click();
    await expect(review).toContainText('Transport: SSH');
    await expect(review).toContainText('git@example.test:team/repo.git');
    await review.getByRole('button', { name: 'Cancel review', exact: true }).click();

    // 2. Custom transfer agent label.
    fixtureGit(consumer, ['config', 'lfs.customtransfer.fixture-agent.path', '/bin/true']);
    await remoteSelect.selectOption('custom-remote');
    await reviewDownload.click();
    await expect(review).toContainText('Transport: Custom transfer agent (fixture-agent)');
    await review.getByRole('button', { name: 'Cancel review', exact: true }).click();
    fixtureGit(consumer, ['config', '--remove-section', 'lfs.customtransfer.fixture-agent']);

    // 3. file:// transport label + explicit opt-in checkbox + real download.
    await remoteSelect.selectOption('origin');
    await reviewDownload.click();
    await expect(review).toContainText('Transport: Local file (file://)');
    const optIn = review.getByRole('checkbox', { name: 'Allow local-file LFS transfer' });
    await expect(optIn).not.toBeChecked();
    await optIn.check();
    await review.getByRole('button', { name: 'Download and check out', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('LFS pull finished');
    expect(readFileSync(join(consumer, 'asset.bin'))).toEqual(payload);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('saved-account reviewed Push uploads LFS objects over HTTPS without prompting or leaking tokens', async () => {
  test.skip(!hasLfs, 'Install git-lfs to run native LFS acceptance');
  const root = mkdtempSync(join(tmpdir(), 'openkraken-provider-lfs-push-ui-'));
  const seed = createFixture(join(root, 'seed'));
  const remote = await smartHttpsLfsRemote(join(root, 'srv'), { initialSource: seed });

  // Separate HTTPS host to verify saved provider credentials never leak.
  const otherHostAuths: (string | undefined)[] = [];
  const otherHost = createHttpsServer(
    {
      key: readFileSync(resolve('packages/test-fixtures/tls/localhost-test.key')),
      cert: readFileSync(resolve('packages/test-fixtures/tls/localhost-test.crt')),
    },
    (request, response) => {
      otherHostAuths.push(request.headers.authorization);
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Other host"' });
      response.end();
    },
  );
  await new Promise<void>((resolve) => otherHost.listen(0, '127.0.0.1', resolve));
  const otherAddr = otherHost.address();
  if (!otherAddr || typeof otherAddr === 'string') throw new Error('Expected TCP listener');
  const otherLfsUrl = `https://127.0.0.1:${otherAddr.port}/foreign-lfs`;

  const local = createFixture(join(root, 'local'));
  fixtureGit(local, ['remote', 'set-url', 'origin', remote.url]);
  fixtureGit(local, ['lfs', 'install', '--local']);
  fixtureGit(local, ['lfs', 'track', '*.bin']);
  const payload = Buffer.from('saved-account desktop LFS push payload\n');
  const oid = createHash('sha256').update(payload).digest('hex');
  writeFileSync(join(local, 'provider-upload.bin'), payload);
  fixtureGit(local, ['add', '.']);
  fixtureGit(local, ['commit', '-m', 'Add LFS asset for saved-account push']);
  const tip = fixtureGit(local, ['rev-parse', 'HEAD']);

  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
    env: remote.environment,
  });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session, dialog }, { origin, local, credentials }) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [local] });
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          if (
            String(input) !== `${origin}/api/v3/user` ||
            new Headers(init?.headers).get('authorization') !== `token ${credentials.password}`
          )
            throw new Error('Unexpected provider request');
          return new Response(JSON.stringify({ id: 321, login: credentials.username }), {
            headers: { 'content-type': 'application/json' },
          });
        };
      },
      { origin: remote.origin, local, credentials: remote.credentials },
    );
    const page = await app.firstWindow();
    const connected = await page.evaluate(
      ({ origin, token }) =>
        window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'providerConnect',
          options: { provider: 'github', origin, token },
        }),
      { origin: remote.origin, token: remote.credentials.password },
    );
    expect(connected.kind).toBe('providerAccounts');
    await page.evaluate(() => {
      const events: unknown[] = [];
      Object.assign(window, { providerLfsPushEvents: events });
      window.openkraken.subscribe((event) => events.push(event));
    });

    await page.getByRole('button', { name: 'Open a repository', exact: true }).click();
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    const push = page.getByRole('dialog', { name: 'Push to remote', exact: true });
    await push
      .getByLabel('Push authentication', { exact: true })
      .selectOption({ label: `${remote.credentials.username} · ${remote.origin}` });
    await push.getByRole('button', { name: 'Review push', exact: true }).click();
    await expect(push.getByRole('region', { name: 'Reviewed push' })).toContainText(remote.url);
    expect(remote.uploads.size).toBe(0);
    await push.getByRole('button', { name: 'Push reviewed tip', exact: true }).click();
    await expect(push.getByRole('status')).toHaveText('Push completed');

    expect(remote.uploads.get(oid)).toEqual(payload);
    expect(fixtureGit(remote.bareRepo, ['rev-parse', 'refs/heads/main'])).toBe(tip);
    expect(fixtureGit(remote.bareRepo, ['show', 'refs/heads/main:provider-upload.bin'])).toContain(
      `oid sha256:${oid}`,
    );
    const events = await page.evaluate(() =>
      JSON.stringify(
        (window as typeof window & { providerLfsPushEvents: unknown[] }).providerLfsPushEvents,
      ),
    );
    expect(events).not.toContain('authenticationPrompt');
    expect(events).not.toContain(remote.credentials.password);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
      remote.credentials.password,
    );
    expect(readFileSync(join(local, '.git/config'), 'utf8')).not.toContain(
      remote.credentials.password,
    );

    // Point LFS to another host and verify the saved account token is never leaked there.
    fixtureGit(local, ['config', 'lfs.url', otherLfsUrl]);
    writeFileSync(join(local, 'other-host.bin'), 'must not send provider token\n');
    fixtureGit(local, ['add', 'other-host.bin']);
    fixtureGit(local, ['commit', '-m', 'Separate LFS host test']);
    await push.getByRole('button', { name: 'Review again', exact: true }).click();
    await push.getByRole('button', { name: 'Review push', exact: true }).click();
    await push.getByRole('button', { name: 'Push reviewed tip', exact: true }).click();
    await expect(push.getByRole('alert')).toBeVisible();
    expect(otherHostAuths.length).toBeGreaterThan(0);
    expect(otherHostAuths.every((header) => header === undefined)).toBe(true);
    expect(fixtureGit(remote.bareRepo, ['rev-parse', 'refs/heads/main'])).toBe(tip);
  } finally {
    await app.close();
    await remote.close();
    otherHost.closeAllConnections();
    await new Promise<void>((resolve) => otherHost.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
