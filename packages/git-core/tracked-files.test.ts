import { afterAll, expect, test } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { RepositoryService } from './src/repository.js';
import { trackedFiles } from './src/tracked-files.js';
import { runGit } from './src/runner.js';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-tracked-files-'));
afterAll(() => rm(root, { recursive: true, force: true }));

test('trackedFiles lists NUL-delimited byte-safe paths, skips untracked files, and deduplicates conflict stages', async () => {
  const repoPath = createFixture(join(root, 'basic'), 'linear', 2);
  await mkdir(join(repoPath, 'nested/dir'), { recursive: true });
  await writeFile(join(repoPath, 'nested/dir/hello world.txt'), 'hello\n');
  await writeFile(join(repoPath, 'nested/dir/Ångström.md'), 'unicode\n');
  await writeFile(join(repoPath, 'untracked.tmp'), 'ignore me\n');
  fixtureGit(repoPath, ['add', 'nested/dir/hello world.txt', 'nested/dir/Ångström.md']);
  fixtureGit(repoPath, ['commit', '-m', 'Add tracked files']);

  // Create a real merge conflict so the same file occupies stages 1/2/3 in the index.
  fixtureGit(repoPath, ['checkout', '-b', 'conflict-side', 'HEAD~1']);
  await writeFile(join(repoPath, 'conflict.txt'), 'side\n');
  fixtureGit(repoPath, ['add', 'conflict.txt']);
  fixtureGit(repoPath, ['commit', '-m', 'Side']);
  fixtureGit(repoPath, ['checkout', 'main']);
  await writeFile(join(repoPath, 'conflict.txt'), 'main\n');
  fixtureGit(repoPath, ['add', 'conflict.txt']);
  fixtureGit(repoPath, ['commit', '-m', 'Main']);
  try {
    fixtureGit(repoPath, ['merge', 'conflict-side']);
  } catch {
    /* Expected merge conflict. */
  }

  const service = new RepositoryService('git', { dataDir: join(root, 'basic-profile') });
  try {
    const repo = await service.open(repoPath);
    const result = await service.trackedFiles(repo.id);
    expect(result.truncated).toBe(false);
    const paths = result.files.map((file) => file.path);
    expect(paths).toContain('nested/dir/hello world.txt');
    expect(paths).toContain('nested/dir/Ångström.md');
    expect(paths).not.toContain('untracked.tmp');
    expect(paths.filter((p) => p === 'conflict.txt')).toHaveLength(1);
    for (const file of result.files) {
      expect(Buffer.from(file.pathBytes, 'base64').toString('utf8')).toBe(file.path);
    }
  } finally {
    await service.dispose();
  }
});

test('trackedFiles enforces entry and byte caps and stops cleanly with truncated=true', async () => {
  const repoPath = createFixture(join(root, 'capped'), 'linear', 2);
  for (let i = 0; i < 25; i++) {
    await writeFile(join(repoPath, `file-${String(i).padStart(2, '0')}.txt`), `body ${i}\n`);
  }
  fixtureGit(repoPath, ['add', '.']);
  fixtureGit(repoPath, ['commit', '-m', 'Many files']);

  const run = (args: string[], options?: Parameters<typeof runGit>[2]) =>
    runGit('git', args, { cwd: repoPath, ...options });

  const limitedByCount = await trackedFiles(run, { limit: 10 });
  expect(limitedByCount.truncated).toBe(true);
  expect(limitedByCount.files).toHaveLength(10);

  // Create enough paths to exceed a small 1 KiB byte cap.
  for (let i = 0; i < 60; i++) {
    await writeFile(
      join(repoPath, `long-tracked-filename-segment-${String(i).padStart(3, '0')}.txt`),
      'x\n',
    );
  }
  fixtureGit(repoPath, ['add', '.']);
  const limitedByBytes = await trackedFiles(run, { maxBytes: 1024 });
  expect(limitedByBytes.truncated).toBe(true);
  expect(limitedByBytes.files.length).toBeGreaterThan(0);
  expect(limitedByBytes.files.length).toBeLessThan(85);
});

test('trackedFiles honors AbortSignal cancellation and supports bare and unborn repositories', async () => {
  const unbornPath = join(root, 'unborn');
  await mkdir(unbornPath, { recursive: true });
  fixtureGit(unbornPath, ['init', '--initial-branch=main']);

  const sourcePath = createFixture(join(root, 'bare-source'), 'linear', 2);
  const barePath = join(root, 'bare.git');
  fixtureGit(root, ['clone', '--bare', sourcePath, barePath]);

  const service = new RepositoryService('git', { dataDir: join(root, 'modes-profile') });
  try {
    const unborn = await service.open(unbornPath);
    expect(await service.trackedFiles(unborn.id)).toEqual({ files: [], truncated: false });

    const bare = await service.open(barePath);
    const bareFiles = await service.trackedFiles(bare.id);
    expect(bareFiles.truncated).toBe(false);
    expect(bareFiles.files.length).toBeGreaterThan(0);

    const controller = new AbortController();
    controller.abort();
    await expect(service.trackedFiles(bare.id, controller.signal)).rejects.toMatchObject({
      code: 'CANCELLED',
    });
  } finally {
    await service.dispose();
  }
});

test('clean tracked files can be edited and undone via workingFile while rejecting invalid paths', async () => {
  const repoPath = createFixture(join(root, 'edit-clean'), 'linear', 2);
  await writeFile(join(repoPath, 'clean.txt'), 'original line\n');
  fixtureGit(repoPath, ['add', 'clean.txt']);
  fixtureGit(repoPath, ['commit', '-m', 'Track clean file']);

  const service = new RepositoryService('git', { dataDir: join(root, 'edit-profile') });
  try {
    const repo = await service.open(repoPath);
    const pathBytes = Buffer.from('clean.txt').toString('base64');
    const loaded = await service.workingFile(repo.id, { pathBytes });
    expect(loaded.path).toBe('clean.txt');
    expect(loaded.text).toBe('original line\n');

    await service.saveWorkingFile(repo.id, {
      pathBytes,
      token: loaded.token,
      text: 'edited line\n',
    });
    expect(await readFile(join(repoPath, 'clean.txt'), 'utf8')).toBe('edited line\n');

    await service.undo(repo.id);
    expect(await readFile(join(repoPath, 'clean.txt'), 'utf8')).toBe('original line\n');

    await expect(
      service.workingFile(repo.id, { pathBytes: Buffer.from('../escape.txt').toString('base64') }),
    ).rejects.toMatchObject({ code: 'INVALID_PATH' });
    await expect(
      service.workingFile(repo.id, {
        pathBytes: Buffer.from('nonexistent.txt').toString('base64'),
      }),
    ).rejects.toMatchObject({ code: 'STALE_STATUS' });
  } finally {
    await service.dispose();
  }
});
