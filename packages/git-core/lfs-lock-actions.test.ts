import { afterAll, expect, test } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';
import { smartHttpsLfsRemote } from '../test-fixtures/src/lfs-remote.js';
import { AskpassBroker } from './src/askpass.js';
import { RepositoryService } from './src/repository.js';

const hasLfs = spawnSync('git', ['lfs', 'version']).status === 0;
if (process.env.OPENKRAKEN_LFS_TEST === '1' && !hasLfs)
  throw new Error('LFS acceptance requires git-lfs on PATH');
const root = await mkdtemp(join(tmpdir(), 'openkraken-lfs-lock-actions-'));
afterAll(() => rm(root, { recursive: true, force: true }));

const askpassHelper = resolve(
  'apps/desktop/dist/helpers',
  process.platform === 'win32' ? 'openkraken-askpass.exe' : 'openkraken-askpass',
);

async function startStatefulLockServer(options: { authenticated?: boolean } = {}) {
  const credentials = { username: 'lock-user', password: 'lock-secret-password' };
  const expectedAuth =
    'Basic ' + Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  let nextId = 1;
  let stall = false;
  let onStall: (() => void) | undefined;
  const locks = new Map<
    string,
    { id: string; path: string; owner: { name: string }; locked_at: string }
  >();
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (stall) {
      onStall?.();
      return;
    }
    if (options.authenticated && request.headers.authorization !== expectedAuth) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LFS lock actions"' });
      response.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url!, 'http://fixture.test');
    const send = (status: number, payload: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/vnd.git-lfs+json' });
      response.end(JSON.stringify(payload));
    };
    if (url.pathname === '/lfs/locks' && request.method === 'GET') {
      const idFilter = url.searchParams.get('id');
      const pathFilter = url.searchParams.get('path');
      const filtered = [...locks.values()].filter(
        (lock) => (!idFilter || lock.id === idFilter) && (!pathFilter || lock.path === pathFilter),
      );
      send(200, { locks: filtered });
      return;
    }
    if (url.pathname === '/lfs/locks' && request.method === 'POST') {
      const payload = JSON.parse(bodyText) as { path: string };
      const existing = [...locks.values()].find((lock) => lock.path === payload.path);
      if (existing) {
        send(409, { lock: existing, message: 'already created lock' });
        return;
      }
      const lock = {
        id: `lock-${nextId++}`,
        path: payload.path,
        owner: { name: credentials.username },
        locked_at: '2026-12-09T12:00:00Z',
      };
      locks.set(lock.id, lock);
      send(201, { lock });
      return;
    }
    const unlockMatch = /^\/lfs\/locks\/([^/]+)\/unlock$/.exec(url.pathname);
    if (unlockMatch && request.method === 'POST') {
      const payload = JSON.parse(bodyText) as { force?: boolean };
      const lock = locks.get(unlockMatch[1]!);
      if (!lock) {
        send(404, { message: 'lock not found' });
        return;
      }
      if (lock.owner.name !== credentials.username && !payload.force) {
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
  return {
    url: `http://127.0.0.1:${address.port}/lfs`,
    credentials,
    locks,
    requests,
    setStall(value: boolean, callback?: () => void) {
      stall = value;
      onStall = callback;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

test.skipIf(!hasLfs)(
  'reviewed LFS lock and unlock authenticate via askpass, refresh snapshots, enforce --force warnings and consume tokens',
  async () => {
    const server = await startStatefulLockServer({ authenticated: true });
    const repoPath = createFixture(join(root, 'lock-repo'));
    fixtureGit(repoPath, ['config', 'user.name', server.credentials.username]);
    fixtureGit(repoPath, ['config', 'lfs.url', server.url]);
    fixtureGit(repoPath, ['config', 'credential.helper', '']);
    await writeFile(
      join(repoPath, '.gitattributes'),
      '*.bin filter=lfs diff=lfs merge=lfs -text\n',
    );
    await writeFile(
      join(repoPath, 'asset.bin'),
      `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 10\n`,
    );
    await writeFile(join(repoPath, 'notes.txt'), 'tracked plain text\n');
    fixtureGit(repoPath, ['add', '.']);
    fixtureGit(repoPath, ['commit', '-m', 'Add tracked files']);

    const id = randomUUID();
    const prompts: string[] = [];
    const broker = new AskpassBroker(askpassHelper, (event) => {
      if (event.type === 'authenticationPrompt') {
        prompts.push(event.kind);
        broker.answer(
          id,
          event.promptId,
          event.kind === 'username' ? server.credentials.username : server.credentials.password,
        );
      }
    });
    const service = new RepositoryService('git');
    try {
      const repo = await service.open(repoPath);
      const scope = await broker.open(id, 'LFS lock actions');

      // 1. Acquire lock with review token and native askpass.
      const lockPreview = await service.lfsLockPreview(repo.id, 'origin', 'asset.bin');
      expect(lockPreview).toMatchObject({
        remote: 'origin',
        endpoint: server.url,
        transport: 'http',
        path: 'asset.bin',
        trackedByLfs: true,
      });
      const locked = await service.lfsLock(
        repo.id,
        lockPreview.token,
        undefined,
        scope.environment,
      );
      expect(locked.lock).toMatchObject({ path: 'asset.bin', owner: server.credentials.username });
      expect(locked.serverLocks?.locks).toHaveLength(1);
      expect(locked.state.locks).toHaveLength(1);
      expect(prompts).toContain('username');
      expect(prompts).toContain('secret');
      // Single-use token replay fails.
      await expect(
        service.lfsLock(repo.id, lockPreview.token, undefined, scope.environment),
      ).rejects.toMatchObject({ code: 'STALE_LFS_LOCK' });

      // 2. Modified file triggers warning & requires --force to unlock.
      await writeFile(join(repoPath, 'asset.bin'), 'modified locally\n');
      const dirtyUnlockPreview = await service.lfsUnlockPreview(repo.id, 'origin', {
        path: 'asset.bin',
      });
      expect(dirtyUnlockPreview).toMatchObject({
        path: 'asset.bin',
        modified: true,
        forceRecommended: true,
      });
      expect(dirtyUnlockPreview.warnings.join(' ')).toMatch(/uncommitted local modifications/i);
      await expect(
        service.lfsUnlock(repo.id, dirtyUnlockPreview.token, false, undefined, scope.environment),
      ).rejects.toThrow(/uncommitted changes|modified|--force/i);
      // Consumed on failure.
      await expect(
        service.lfsUnlock(repo.id, dirtyUnlockPreview.token, true, undefined, scope.environment),
      ).rejects.toMatchObject({ code: 'STALE_LFS_UNLOCK' });

      const forceUnlockPreview = await service.lfsUnlockPreview(repo.id, 'origin', {
        path: 'asset.bin',
      });
      const unlocked = await service.lfsUnlock(
        repo.id,
        forceUnlockPreview.token,
        true,
        undefined,
        scope.environment,
      );
      expect(unlocked.unlocked).toBe(true);
      expect(unlocked.serverLocks?.locks).toEqual([]);
      expect(unlocked.state.locks).toEqual([]);

      // 3. Another owner's lock unlocked by lockId with explicit --force opt-in.
      server.locks.set('foreign-7', {
        id: 'foreign-7',
        path: 'notes.txt',
        owner: { name: 'Another Owner' },
        locked_at: '2026-12-09T12:30:00Z',
      });
      await service.lfsLocks(repo.id, 'origin', undefined, scope.environment);
      const foreignPreview = await service.lfsUnlockPreview(repo.id, 'origin', {
        lockId: 'foreign-7',
      });
      expect(foreignPreview).toMatchObject({
        lockId: 'foreign-7',
        owner: 'Another Owner',
        forceRecommended: true,
      });
      expect(foreignPreview.warnings.join(' ')).toContain('Another Owner');
      await expect(
        service.lfsUnlock(repo.id, foreignPreview.token, false, undefined, scope.environment),
      ).rejects.toThrow(/owned by Another Owner/i);
      const foreignForcePreview = await service.lfsUnlockPreview(repo.id, 'origin', {
        lockId: 'foreign-7',
      });
      const foreignUnlocked = await service.lfsUnlock(
        repo.id,
        foreignForcePreview.token,
        true,
        undefined,
        scope.environment,
      );
      expect(foreignUnlocked.serverLocks?.locks).toEqual([]);

      // 4. Cancellation interrupts a stalled lock request cleanly.
      const cancelPreview = await service.lfsLockPreview(repo.id, 'origin', 'notes.txt');
      let started!: () => void;
      const waiting = new Promise<void>((resolve) => {
        started = resolve;
      });
      server.setStall(true, started);
      const controller = new AbortController();
      const pending = service.lfsLock(
        repo.id,
        cancelPreview.token,
        controller.signal,
        scope.environment,
      );
      await waiting;
      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
      server.setStall(false);

      scope.close();
    } finally {
      await broker.close();
      await service.dispose();
      await server.close();
    }
  },
);

test.skipIf(!hasLfs)(
  'LFS lock validation rejects untracked, missing, symlinked, unsafe paths and enforces TLS',
  async () => {
    let tlsRequests = 0;
    const tlsServer = createHttpsServer(
      {
        key: await readFile(new URL('../test-fixtures/tls/localhost-test.key', import.meta.url)),
        cert: await readFile(new URL('../test-fixtures/tls/localhost-test.crt', import.meta.url)),
      },
      (_req, res) => {
        tlsRequests++;
        res.writeHead(200).end('{}');
      },
    );
    await new Promise<void>((resolve) => tlsServer.listen(0, '127.0.0.1', resolve));
    const addr = tlsServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP listener');
    const tlsEndpoint = `https://127.0.0.1:${addr.port}/lfs`;

    const repoPath = createFixture(join(root, 'lock-guards'));
    fixtureGit(repoPath, ['config', 'lfs.url', tlsEndpoint]);
    fixtureGit(repoPath, ['config', `http.${tlsEndpoint}.sslVerify`, 'false']);
    await writeFile(join(repoPath, 'tracked.bin'), 'data\n');
    await writeFile(join(repoPath, 'deleted.bin'), 'gone\n');
    await writeFile(join(repoPath, 'untracked.bin'), 'not tracked\n');
    fixtureGit(repoPath, ['add', 'tracked.bin', 'deleted.bin']);
    fixtureGit(repoPath, ['commit', '-m', 'Tracked files']);
    await rm(join(repoPath, 'deleted.bin'));

    const service = new RepositoryService('git');
    try {
      const repo = await service.open(repoPath);
      await expect(
        service.lfsLockPreview(repo.id, 'origin', 'untracked.bin'),
      ).rejects.toMatchObject({ code: 'LFS_LOCK_UNTRACKED' });
      await expect(service.lfsLockPreview(repo.id, 'origin', 'deleted.bin')).rejects.toMatchObject({
        code: 'LFS_LOCK_MISSING',
      });
      await expect(
        service.lfsLockPreview(repo.id, 'missing-remote', 'tracked.bin'),
      ).rejects.toMatchObject({ code: 'UNKNOWN_REMOTE' });
      await expect(service.lfsLockPreview(repo.id, 'origin', '../escape')).rejects.toThrow();
      await expect(service.lfsLockPreview(repo.id, 'origin', '--remote=x')).rejects.toThrow();
      if (process.platform !== 'win32') {
        const outside = join(root, 'outside-lock-file');
        await writeFile(outside, 'outside\n');
        await rm(join(repoPath, 'tracked.bin'));
        await symlink(outside, join(repoPath, 'tracked.bin'));
        await expect(
          service.lfsLockPreview(repo.id, 'origin', 'tracked.bin'),
        ).rejects.toMatchObject({ code: 'LFS_PATH' });
        await rm(join(repoPath, 'tracked.bin'));
        fixtureGit(repoPath, ['checkout', '--', 'tracked.bin']);
      }
      const tlsPreview = await service.lfsLockPreview(repo.id, 'origin', 'tracked.bin');
      expect(tlsPreview.transport).toBe('https');
      await expect(service.lfsLock(repo.id, tlsPreview.token)).rejects.toMatchObject({
        code: 'TLS_CERTIFICATE_INVALID',
      });
      expect(tlsRequests).toBe(0);
    } finally {
      await service.dispose();
      tlsServer.closeAllConnections();
      await new Promise<void>((resolve) => tlsServer.close(() => resolve()));
    }
  },
);

test.skipIf(!hasLfs)(
  'non-HTTP(S) LFS endpoint classification supports file:// opt-in, SSH endpoints and custom transfer agents',
  async () => {
    const bare = join(root, 'file-lfs-bare.git');
    fixtureGit(root, ['init', '--bare', '-b', 'main', bare]);
    const producer = join(root, 'file-lfs-producer');
    fixtureGit(root, ['clone', `file://${bare}`, producer]);
    fixtureGit(producer, ['config', 'user.name', 'Test']);
    fixtureGit(producer, ['config', 'user.email', 'test@example.test']);
    fixtureGit(producer, ['lfs', 'install', '--local']);
    fixtureGit(producer, ['lfs', 'track', '*.bin']);
    const content = Buffer.from('local file transport LFS payload\n');
    await writeFile(join(producer, 'file-asset.bin'), content);
    fixtureGit(producer, ['add', '.']);
    fixtureGit(producer, ['commit', '-m', 'Add file-transport LFS object']);
    fixtureGit(producer, ['push', 'origin', 'HEAD:main']);

    const consumer = join(root, 'file-lfs-consumer');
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
    await rm(join(consumer, '.git/lfs/objects'), { recursive: true, force: true });
    fixtureGit(consumer, ['remote', 'add', 'ssh-url', 'ssh://git@example.test:2222/team/repo.git']);
    fixtureGit(consumer, ['remote', 'add', 'ssh-scp', 'git@example.test:team/repo.git']);
    fixtureGit(consumer, ['remote', 'add', 'https-custom', 'https://example.test/team/repo.git']);

    const service = new RepositoryService('git');
    try {
      const repo = await service.open(consumer);

      // 1. file:// transport requires explicit opt-in and succeeds when opted in.
      const filePreview = await service.lfsPullPreview(repo.id, 'origin');
      expect(filePreview).toMatchObject({
        remote: 'origin',
        transport: 'file',
        requiresLocalOptIn: true,
        customTransfers: [],
      });
      expect(filePreview.endpoint).toMatch(/^file:\/\//);
      await expect(service.lfsPull(repo.id, filePreview.token)).rejects.toMatchObject({
        code: 'LFS_LOCAL_TRANSPORT',
      });
      await expect(service.lfsLocks(repo.id, 'origin')).rejects.toMatchObject({
        code: 'LFS_LOCK_UNSUPPORTED',
      });
      const optedIn = await service.lfsPullPreview(repo.id, 'origin');
      const pulled = await service.lfsPull(
        repo.id,
        optedIn.token,
        undefined,
        undefined,
        undefined,
        true,
      );
      expect(pulled.files.find((f) => f.path === 'file-asset.bin')).toMatchObject({
        checkout: true,
        downloaded: true,
      });
      expect(await readFile(join(consumer, 'file-asset.bin'))).toEqual(content);

      // 2. SSH URL and SCP-like SSH endpoints classify cleanly as 'ssh'.
      const sshUrlPreview = await service.lfsPullPreview(repo.id, 'ssh-url');
      expect(sshUrlPreview).toMatchObject({
        remote: 'ssh-url',
        transport: 'ssh',
        endpoint: 'ssh://git@example.test:2222/team/repo.git',
        requiresLocalOptIn: false,
      });
      const sshScpPreview = await service.lfsPullPreview(repo.id, 'ssh-scp');
      expect(sshScpPreview).toMatchObject({
        remote: 'ssh-scp',
        transport: 'ssh',
        endpoint: 'git@example.test:team/repo.git',
        requiresLocalOptIn: false,
      });

      // 3. Configured lfs.customtransfer.<name>.path classifies as 'custom' with agent names surfaced.
      fixtureGit(consumer, ['config', 'lfs.customtransfer.myagent.path', '/bin/true']);
      const customPreview = await service.lfsPullPreview(repo.id, 'https-custom');
      expect(customPreview).toMatchObject({
        remote: 'https-custom',
        transport: 'custom',
        customTransfers: ['myagent'],
        requiresLocalOptIn: false,
      });
      fixtureGit(consumer, ['config', '--remove-section', 'lfs.customtransfer.myagent']);
    } finally {
      await service.dispose();
    }
  },
);

test.skipIf(!hasLfs || process.platform === 'win32')(
  'SSH LFS pull uses SSH_ASKPASS without clobbering the SSH endpoint and custom transfer agents run when configured',
  async () => {
    const content = Buffer.from('ssh-authenticated LFS object payload\n');
    const oid = createHash('sha256').update(content).digest('hex');
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${content.length}\n`;
    let endpoint = '';
    const authHeaders: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      authHeaders.push(request.headers.authorization);
      if (request.headers.authorization !== 'Bearer ssh-derived-token') {
        response.writeHead(401).end();
        return;
      }
      if (request.url === '/lfs/objects/batch') {
        response.writeHead(200, { 'Content-Type': 'application/vnd.git-lfs+json' });
        response.end(
          JSON.stringify({
            transfer: 'basic',
            objects: [
              {
                oid,
                size: content.length,
                actions: {
                  download: {
                    href: `${endpoint}/object`,
                    header: { Authorization: 'Bearer ssh-derived-token' },
                  },
                },
              },
            ],
          }),
        );
      } else if (request.url === '/lfs/object') {
        response.writeHead(200, { 'Content-Length': content.length });
        response.end(content);
      } else response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP listener');
    endpoint = `http://127.0.0.1:${addr.port}/lfs`;

    // Fake ssh command that exercises SSH_ASKPASS and responds to git-lfs-authenticate.
    const fakeSsh = join(root, 'fake-ssh.sh');
    await writeFile(
      fakeSsh,
      `#!/bin/sh
pass=$("$SSH_ASKPASS" "Enter passphrase for key '/tmp/test_ed25519': ")
if [ "$pass" != "ssh-passphrase-42" ]; then
  echo "Permission denied (publickey)." >&2
  exit 255
fi
printf '{"href":"%s","header":{"Authorization":"Bearer ssh-derived-token"}}\n' "${endpoint}"
`,
      { mode: 0o755 },
    );

    const repoPath = createFixture(join(root, 'ssh-lfs-repo'));
    await writeFile(
      join(repoPath, '.gitattributes'),
      '*.bin filter=lfs diff=lfs merge=lfs -text\n',
    );
    await writeFile(join(repoPath, 'ssh-asset.bin'), pointer);
    fixtureGit(repoPath, ['add', '.']);
    fixtureGit(repoPath, ['commit', '-m', 'SSH LFS pointer']);
    fixtureGit(repoPath, [
      'remote',
      'set-url',
      'origin',
      'ssh://git@example.test:2222/team/repo.git',
    ]);

    const requestId = randomUUID();
    const prompts: string[] = [];
    const broker = new AskpassBroker(askpassHelper, (event) => {
      if (event.type === 'authenticationPrompt') {
        prompts.push(event.kind);
        broker.answer(requestId, event.promptId, 'ssh-passphrase-42');
      }
    });
    const service = new RepositoryService('git');
    try {
      const repo = await service.open(repoPath);
      const preview = await service.lfsPullPreview(repo.id, 'origin');
      expect(preview).toMatchObject({
        transport: 'ssh',
        endpoint: 'ssh://git@example.test:2222/team/repo.git',
        requiresLocalOptIn: false,
      });
      const scope = await broker.open(requestId, 'Download LFS objects');
      const pulled = await service.lfsPull(repo.id, preview.token, undefined, undefined, {
        ...scope.environment,
        GIT_SSH_COMMAND: fakeSsh,
      });
      scope.close();
      expect(prompts).toContain('secret');
      expect(authHeaders).toContain('Bearer ssh-derived-token');
      expect(pulled.files.find((f) => f.path === 'ssh-asset.bin')).toMatchObject({
        checkout: true,
        downloaded: true,
      });
      expect(await readFile(join(repoPath, 'ssh-asset.bin'))).toEqual(content);
    } finally {
      await broker.close();
      await service.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

test.skipIf(!hasLfs)(
  'saved-account reviewed push uploads LFS objects using scoped HTTPS credentials without leaking tokens',
  async () => {
    const bareRoot = join(root, 'smart-bare');
    const seed = createFixture(join(root, 'smart-seed'));
    const remote = await smartHttpsLfsRemote(bareRoot, { initialSource: seed });

    // Separate HTTPS host to verify saved provider credentials never leak to other hosts.
    const otherHostAuthorizations: (string | undefined)[] = [];
    const otherHost = createHttpsServer(
      {
        key: await readFile(new URL('../test-fixtures/tls/localhost-test.key', import.meta.url)),
        cert: await readFile(new URL('../test-fixtures/tls/localhost-test.crt', import.meta.url)),
      },
      (request, response) => {
        otherHostAuthorizations.push(request.headers.authorization);
        response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Other host"' });
        response.end();
      },
    );
    await new Promise<void>((resolve) => otherHost.listen(0, '127.0.0.1', resolve));
    const otherAddr = otherHost.address();
    if (!otherAddr || typeof otherAddr === 'string') throw new Error('Expected TCP listener');
    const otherLfsUrl = `https://127.0.0.1:${otherAddr.port}/foreign-lfs`;

    const local = createFixture(join(root, 'smart-local'));
    fixtureGit(local, ['remote', 'set-url', 'origin', remote.url]);
    fixtureGit(local, ['lfs', 'install', '--local']);
    fixtureGit(local, ['lfs', 'track', '*.bin']);
    const content = Buffer.from('saved provider account LFS upload payload\n');
    const oid = createHash('sha256').update(content).digest('hex');
    await writeFile(join(local, 'provider-asset.bin'), content);
    fixtureGit(local, ['add', '.']);
    fixtureGit(local, ['commit', '-m', 'Add LFS asset for saved-account push']);
    const tip = fixtureGit(local, ['rev-parse', 'HEAD']);

    const broker = new AskpassBroker(askpassHelper, () => {
      throw new Error('Saved provider credentials must not emit interactive prompts');
    });
    const service = new RepositoryService('git');
    try {
      const repo = await service.open(local);
      const target = await service.providerRemoteTarget(repo.id, 'origin', 'push');
      const scope = await broker.open(randomUUID(), 'Push repository', undefined, {
        url: remote.url,
        ...remote.credentials,
      });
      const env = { ...scope.environment, GIT_SSL_CAINFO: remote.certificate };
      const authz = { ...target, username: remote.credentials.username };
      const plan = await service.pushPreview(
        repo.id,
        { name: 'origin', source: 'refs/heads/main', destination: 'refs/heads/main' },
        undefined,
        undefined,
        env,
        authz,
      );
      expect(remote.uploads.size).toBe(0);
      await service.push(repo.id, { plan }, undefined, undefined, env, authz);
      scope.close();

      expect(remote.uploads.get(oid)).toEqual(content);
      expect(remote.lfsEvents).toContain('verify-locks');
      expect(remote.lfsEvents).toContain('batch:upload');
      expect(remote.lfsEvents).toContain('upload');
      expect(fixtureGit(remote.bareRepo, ['rev-parse', 'refs/heads/main'])).toBe(tip);
      expect(fixtureGit(remote.bareRepo, ['show', 'refs/heads/main:provider-asset.bin'])).toContain(
        `oid sha256:${oid}`,
      );
      expect(await readFile(join(local, '.git/config'), 'utf8')).not.toContain(
        remote.credentials.password,
      );

      // Now point lfs.url to another HTTPS host and prove the saved token is NEVER sent there.
      fixtureGit(local, ['config', 'lfs.url', otherLfsUrl]);
      await writeFile(join(local, 'other-host.bin'), 'must not leak token\n');
      fixtureGit(local, ['add', 'other-host.bin']);
      fixtureGit(local, ['commit', '-m', 'Attempt push with separate LFS host']);
      const target2 = await service.providerRemoteTarget(repo.id, 'origin', 'push');
      const scope2 = await broker.open(randomUUID(), 'Push repository', undefined, {
        url: remote.url,
        ...remote.credentials,
      });
      const env2 = { ...scope2.environment, GIT_SSL_CAINFO: remote.certificate };
      const authz2 = { ...target2, username: remote.credentials.username };
      const plan2 = await service.pushPreview(
        repo.id,
        { name: 'origin', source: 'refs/heads/main', destination: 'refs/heads/main' },
        undefined,
        undefined,
        env2,
        authz2,
      );
      await expect(
        service.push(repo.id, { plan: plan2 }, undefined, undefined, env2, authz2),
      ).rejects.toThrow();
      scope2.close();
      expect(otherHostAuthorizations.length).toBeGreaterThan(0);
      expect(otherHostAuthorizations.every((header) => header === undefined)).toBe(true);
      expect(fixtureGit(remote.bareRepo, ['rev-parse', 'refs/heads/main'])).toBe(tip);
    } finally {
      await broker.close();
      await service.dispose();
      await remote.close();
      otherHost.closeAllConnections();
      await new Promise<void>((resolve) => otherHost.close(() => resolve()));
    }
  },
);
