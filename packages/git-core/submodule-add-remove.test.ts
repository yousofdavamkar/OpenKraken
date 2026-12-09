import { afterAll, expect, test } from 'vitest';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';
import { classifySubmoduleUrl } from './src/submodule-lifecycle.js';
import { RepositoryService } from './src/repository.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-submodule-lifecycle-'));
afterAll(() => rm(root, { recursive: true, force: true }));

test('submodule URL classification distinguishes protocols and rejects unsafe or credentialed URLs', () => {
  expect(classifySubmoduleUrl('https://github.com/org/repo.git')).toEqual({
    transport: 'https',
    requiresLocalOptIn: false,
  });
  expect(classifySubmoduleUrl('http://127.0.0.1:8080/repo.git')).toEqual({
    transport: 'http',
    requiresLocalOptIn: false,
  });
  expect(classifySubmoduleUrl('ssh://git@example.test:2222/org/repo.git')).toEqual({
    transport: 'ssh',
    requiresLocalOptIn: false,
  });
  expect(classifySubmoduleUrl('git@example.test:org/repo.git')).toEqual({
    transport: 'ssh',
    requiresLocalOptIn: false,
  });
  expect(classifySubmoduleUrl('git://example.test/org/repo.git')).toEqual({
    transport: 'git',
    requiresLocalOptIn: false,
  });
  expect(classifySubmoduleUrl('file:///tmp/repo.git')).toEqual({
    transport: 'file',
    requiresLocalOptIn: true,
  });
  expect(classifySubmoduleUrl('/tmp/repo.git')).toEqual({
    transport: 'file',
    requiresLocalOptIn: true,
  });
  for (const invalid of [
    'https://user:secret@example.test/repo.git',
    'https://example.test/repo.git?token=1',
    'ext::sh -c id',
    'ftp://example.test/repo.git',
    'relative/path',
    '../sibling.git',
  ])
    expect(() => classifySubmoduleUrl(invalid)).toThrow();
});

test('reviewed submodule add enforces local-file opt-in, branch validation, single-use tokens and stages the submodule', async () => {
  const source = createFixture(join(root, 'add-source'), 'linear', 2);
  fixtureGit(source, ['checkout', '-b', 'release']);
  fixtureGit(source, ['commit', '--allow-empty', '-m', 'Release branch commit']);
  const releaseTip = fixtureGit(source, ['rev-parse', 'HEAD']);
  const parent = createFixture(join(root, 'add-parent'), 'linear', 2);
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(parent);
    const preview = await service.submoduleAddPreview(repo.id, {
      url: source,
      path: 'libs/core',
      branch: 'release',
    });
    expect(preview).toMatchObject({
      url: source,
      path: 'libs/core',
      branch: 'release',
      transport: 'file',
      requiresLocalOptIn: true,
    });
    await expect(service.addSubmodule(repo.id, preview.token, false)).rejects.toMatchObject({
      code: 'SUBMODULE_LOCAL_TRANSPORT',
    });
    // Failed attempt consumes the single-use review token.
    await expect(service.addSubmodule(repo.id, preview.token, true)).rejects.toMatchObject({
      code: 'STALE_SUBMODULE_ADD',
    });
    // Stale review when config changes after preview.
    const stale = await service.submoduleAddPreview(repo.id, {
      url: source,
      path: 'libs/core',
      branch: 'release',
    });
    fixtureGit(parent, ['config', 'user.name', 'Changed User']);
    await expect(service.addSubmodule(repo.id, stale.token, true)).rejects.toMatchObject({
      code: 'STALE_SUBMODULE_ADD',
    });
    const reviewed = await service.submoduleAddPreview(repo.id, {
      url: source,
      path: 'libs/core',
      branch: 'release',
    });
    const progress: string[] = [];
    const state = await service.addSubmodule(repo.id, reviewed.token, true, undefined, (line) =>
      progress.push(line),
    );
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject({
      path: 'libs/core',
      state: 'clean',
      head: releaseTip,
      indexOid: releaseTip,
    });
    expect(
      fixtureGit(parent, ['config', '--file', '.gitmodules', 'submodule.libs/core.branch']),
    ).toBe('release');
    expect(fixtureGit(join(parent, 'libs/core'), ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(
      'release',
    );
    // Token cannot be replayed.
    await expect(service.addSubmodule(repo.id, reviewed.token, true)).rejects.toMatchObject({
      code: 'STALE_SUBMODULE_ADD',
    });
  } finally {
    await service.dispose();
  }
});

test('submodule add rejects occupied paths, invalid branches, operations, symlinks, untrusted TLS and helper rewrites', async () => {
  const source = createFixture(join(root, 'guard-add-source'), 'linear', 2);
  const parent = createFixture(join(root, 'guard-add-parent'), 'linear', 2);
  await writeFile(join(parent, 'existing.txt'), 'tracked\n');
  fixtureGit(parent, ['add', 'existing.txt']);
  fixtureGit(parent, ['commit', '-m', 'Add tracked file']);
  const service = new RepositoryService('git');
  let httpsRequests = 0;
  const httpsServer = createHttpsServer(
    {
      key: await readFile(new URL('../test-fixtures/tls/localhost-test.key', import.meta.url)),
      cert: await readFile(new URL('../test-fixtures/tls/localhost-test.crt', import.meta.url)),
    },
    (_req, res) => {
      httpsRequests++;
      res.writeHead(404).end();
    },
  );
  await new Promise<void>((resolve) => httpsServer.listen(0, '127.0.0.1', resolve));
  const httpsAddr = httpsServer.address();
  if (!httpsAddr || typeof httpsAddr === 'string') throw new Error('Expected TCP listener');
  const httpsUrl = `https://127.0.0.1:${httpsAddr.port}/lib.git`;

  let stalledRequests = 0;
  const stalledServer = createServer(() => {
    stalledRequests++;
  });
  await new Promise<void>((resolve) => stalledServer.listen(0, '127.0.0.1', resolve));
  const stalledAddr = stalledServer.address();
  if (!stalledAddr || typeof stalledAddr === 'string') throw new Error('Expected TCP listener');
  const stalledUrl = `http://127.0.0.1:${stalledAddr.port}/lib.git`;

  const previousGlobalConfig = process.env.GIT_CONFIG_GLOBAL;
  try {
    const repo = await service.open(parent);
    await expect(
      service.submoduleAddPreview(repo.id, { url: source, path: 'existing.txt' }),
    ).rejects.toMatchObject({ code: 'SUBMODULE_PATH_OCCUPIED' });
    await expect(
      service.submoduleAddPreview(repo.id, { url: source, path: 'existing.txt/sub' }),
    ).rejects.toMatchObject({ code: 'SUBMODULE_PATH_OCCUPIED' });
    await writeFile(join(parent, 'untracked-dir'), 'blocking file\n');
    await expect(
      service.submoduleAddPreview(repo.id, { url: source, path: 'untracked-dir' }),
    ).rejects.toMatchObject({ code: 'SUBMODULE_PATH_EXISTS' });
    await rm(join(parent, 'untracked-dir'));
    await expect(
      service.submoduleAddPreview(repo.id, {
        url: source,
        path: 'libs/bad-branch',
        branch: 'bad..branch',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_REF' });
    if (process.platform !== 'win32') {
      const outside = join(root, 'outside-parent');
      await writeFile(outside, 'outside\n');
      await symlink(outside, join(parent, 'sym-parent'));
      await expect(
        service.submoduleAddPreview(repo.id, { url: source, path: 'sym-parent/child' }),
      ).rejects.toMatchObject({ code: 'SUBMODULE_PATH' });
      await rm(join(parent, 'sym-parent'));
    }
    await writeFile(
      join(parent, '.git/MERGE_HEAD'),
      fixtureGit(parent, ['rev-parse', 'HEAD']) + '\n',
    );
    await expect(
      service.submoduleAddPreview(repo.id, { url: source, path: 'libs/during-merge' }),
    ).rejects.toMatchObject({ code: 'SUBMODULE_OPERATION' });
    await rm(join(parent, '.git/MERGE_HEAD'));

    // TLS verification enforced even with URL-specific sslVerify=false.
    fixtureGit(parent, ['config', `http.${httpsUrl}.sslVerify`, 'false']);
    const tlsReview = await service.submoduleAddPreview(repo.id, {
      url: httpsUrl,
      path: 'libs/tls-sub',
    });
    expect(tlsReview.transport).toBe('https');
    await expect(service.addSubmodule(repo.id, tlsReview.token, false)).rejects.toMatchObject({
      code: 'TLS_CERTIFICATE_INVALID',
    });
    expect(httpsRequests).toBe(0);

    // External helper URL rewrite is blocked by GIT_ALLOW_PROTOCOL.
    const globalConfig = join(root, 'add-global-config');
    fixtureGit(parent, [
      'config',
      '--file',
      globalConfig,
      'url.ext::echo forbidden.insteadOf',
      'https://rewrite.invalid/lib.git',
    ]);
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    const rewritten = await service.submoduleAddPreview(repo.id, {
      url: 'https://rewrite.invalid/lib.git',
      path: 'libs/rewritten',
    });
    expect(rewritten.sources.some((source) => source.setting.includes('insteadof'))).toBe(true);
    await expect(service.addSubmodule(repo.id, rewritten.token, true)).rejects.toThrow(
      /transport.*ext.*not allowed/i,
    );
    if (previousGlobalConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousGlobalConfig;

    // Cancellation interrupts a stalled HTTP add cleanly.
    const cancelReview = await service.submoduleAddPreview(repo.id, {
      url: stalledUrl,
      path: 'libs/stalled',
    });
    const controller = new AbortController();
    const pending = service.addSubmodule(repo.id, cancelReview.token, false, controller.signal);
    const deadline = Date.now() + 5000;
    while (stalledRequests === 0 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stalledRequests).toBeGreaterThan(0);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });

    // Bare repository rejected.
    const bare = join(root, 'add-bare.git');
    fixtureGit(parent, ['clone', '--bare', '.', bare]);
    await expect(
      service.submoduleAddPreview((await service.open(bare)).id, { url: source, path: 'libs/x' }),
    ).rejects.toMatchObject({ code: 'BARE_REPOSITORY' });
  } finally {
    if (previousGlobalConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousGlobalConfig;
    await service.dispose();
    httpsServer.closeAllConnections();
    stalledServer.closeAllConnections();
    await new Promise<void>((resolve) => httpsServer.close(() => resolve()));
    await new Promise<void>((resolve) => stalledServer.close(() => resolve()));
  }
});

test('reviewed submodule removal deinitializes, removes gitlink and cleans .git/modules safely', async () => {
  const source = createFixture(join(root, 'remove-source'), 'linear', 2);
  const parent = createFixture(join(root, 'remove-parent'), 'linear', 2);
  fixtureGit(parent, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '--',
    source,
    'libs/sub[1]',
  ]);
  fixtureGit(parent, ['commit', '-am', 'Register wildcard submodule']);
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(parent);
    const listed = await service.submodules(repo.id);
    const entry = listed.entries[0]!;
    const preview = await service.submoduleRemovePreview(repo.id, entry.id, listed.revision);
    expect(preview).toMatchObject({
      submoduleId: entry.id,
      path: 'libs/sub[1]',
      initialized: true,
      hasStoredMetadata: true,
    });
    expect(preview.moduleGitDir).toBe(join(repo.gitDir, 'modules', 'libs/sub[1]'));
    const after = await service.removeSubmodule(repo.id, preview.token);
    expect(after.entries).toEqual([]);
    await expect(stat(join(parent, 'libs/sub[1]'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(repo.gitDir, 'modules', 'libs/sub[1]'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(fixtureGit(parent, ['config', '--local', '--list'])).not.toContain(
      'submodule.libs/sub[1]',
    );
    expect(await readFile(join(parent, '.gitmodules'), 'utf8')).not.toContain('libs/sub[1]');
    // Replaying removal token fails.
    await expect(service.removeSubmodule(repo.id, preview.token)).rejects.toMatchObject({
      code: 'STALE_SUBMODULE_REMOVE',
    });
  } finally {
    await service.dispose();
  }
});

test('submodule removal blocks dirty, untracked, ignored, staged, unreferenced, nested and symlinked metadata', async () => {
  const leaf = createFixture(join(root, 'rm-guard-leaf'), 'linear', 2);
  const child = createFixture(join(root, 'rm-guard-child'), 'linear', 2);
  fixtureGit(child, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--', leaf, 'nested']);
  fixtureGit(child, ['commit', '-am', 'Add nested']);
  const parent = createFixture(join(root, 'rm-guard-parent'), 'linear', 2);
  fixtureGit(parent, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '--',
    child,
    'child',
  ]);
  fixtureGit(parent, ['commit', '-am', 'Add child']);
  fixtureGit(parent, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'update',
    '--init',
    '--recursive',
  ]);
  const childPath = join(parent, 'child');
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(parent);
    const list = () => service.submodules(repo.id);

    // Nested submodule cannot be removed from the grandparent repo directly.
    let current = await list();
    const top = current.entries.find((e) => e.path === 'child')!;
    const nested = current.entries.find((e) => e.path === 'child/nested')!;
    await expect(
      service.submoduleRemovePreview(repo.id, nested.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_NESTED_REMOVE' });
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, '0'.repeat(64)),
    ).rejects.toMatchObject({ code: 'STALE_SUBMODULES' });
    await expect(
      service.submoduleRemovePreview(repo.id, 'a'.repeat(64), current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_NOT_FOUND' });

    // Dirty untracked file in submodule blocks removal.
    await writeFile(join(childPath, 'draft.txt'), 'untracked\n');
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_NOT_CLEAN' });
    await rm(join(childPath, 'draft.txt'));

    // Ignored file inside submodule blocks removal.
    await writeFile(join(childPath, '.gitignore'), 'ignored.log\n');
    fixtureGit(childPath, ['add', '.gitignore']);
    fixtureGit(childPath, ['commit', '-m', 'Add gitignore']);
    fixtureGit(parent, ['add', 'child']);
    fixtureGit(parent, ['commit', '-m', 'Record child gitignore']);
    await writeFile(join(childPath, 'ignored.log'), 'ignored output\n');
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_NOT_CLEAN' });
    await rm(join(childPath, 'ignored.log'));

    // Dirty nested submodule blocks removal.
    await writeFile(join(childPath, 'nested/dirty.txt'), 'nested work\n');
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_NOT_CLEAN' });
    await rm(join(childPath, 'nested/dirty.txt'));

    // Index assume-unchanged flag blocks removal.
    fixtureGit(childPath, ['update-index', '--assume-unchanged', '.gitignore']);
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_INDEX_FLAGS' });
    fixtureGit(childPath, ['update-index', '--no-assume-unchanged', '.gitignore']);

    // Unreferenced detached commit blocks removal.
    fixtureGit(childPath, ['checkout', '--detach']);
    fixtureGit(childPath, ['commit', '--allow-empty', '-m', 'Detached commit']);
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_UNREFERENCED' });
    fixtureGit(childPath, ['branch', 'keep-detached']);

    // Staged parent gitlink change blocks removal.
    fixtureGit(parent, ['add', 'child']);
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_STAGED' });
    fixtureGit(parent, ['commit', '-m', 'Record child detached commit']);

    // Staged change in dormant/deinitialized module metadata blocks removal.
    await writeFile(join(childPath, 'staged.txt'), 'staged\n');
    fixtureGit(childPath, ['add', 'staged.txt']);
    const parked = join(root, 'parked-child-checkout');
    await rename(childPath, parked);
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_STAGED' });
    await rename(parked, childPath);
    fixtureGit(childPath, ['reset', '--hard', 'HEAD']);

    // Ongoing Git operation in submodule blocks removal.
    await writeFile(
      join(parent, '.git/modules/child/MERGE_HEAD'),
      fixtureGit(childPath, ['rev-parse', 'HEAD']) + '\n',
    );
    current = await list();
    await expect(
      service.submoduleRemovePreview(repo.id, top.id, current.revision),
    ).rejects.toMatchObject({ code: 'SUBMODULE_OPERATION' });
    await rm(join(parent, '.git/modules/child/MERGE_HEAD'));

    // Symlinked .git/modules/<name> escaping outside .git/modules/ is refused and target preserved.
    if (process.platform !== 'win32') {
      const outside = join(root, 'outside-module-target');
      const realModule = join(parent, '.git/modules/child');
      await rename(realModule, outside);
      await symlink(outside, realModule);
      current = await list();
      await expect(
        service.submoduleRemovePreview(repo.id, top.id, current.revision),
      ).rejects.toMatchObject({ code: 'SUBMODULE_METADATA' });
      await rm(realModule);
      await rename(outside, realModule);
      expect((await stat(join(realModule, 'HEAD'))).isFile()).toBe(true);
    }

    // Stale token after external state change is rejected.
    current = await list();
    const preview = await service.submoduleRemovePreview(repo.id, top.id, current.revision);
    await writeFile(join(childPath, 'late.txt'), 'late work\n');
    await expect(service.removeSubmodule(repo.id, preview.token)).rejects.toMatchObject({
      code: 'SUBMODULE_NOT_CLEAN',
    });
    await rm(join(childPath, 'late.txt'));

    // Clean removal succeeds and deletes .git/modules/child.
    current = await list();
    const fresh = await service.submoduleRemovePreview(repo.id, top.id, current.revision);
    const removed = await service.removeSubmodule(repo.id, fresh.token);
    expect(removed.entries).toEqual([]);
    await expect(stat(join(parent, '.git/modules/child'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  } finally {
    await service.dispose();
  }
});
