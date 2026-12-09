import { afterEach, expect, test } from 'vitest';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixture, fixtureGit } from '../../packages/test-fixtures/src/index.js';
import {
  buildDiffInvocation,
  buildEditorInvocation,
  detectExternalTools,
  ExternalToolsHost,
  findExecutableOnPath,
  resolveRepoRelativePath,
  validateCustomExecutable,
} from './src/external-tools.js';

const tempRoots: string[] = [];
afterEach(async () => {
  while (tempRoots.length) {
    const dir = tempRoots.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

test('detectExternalTools locates installed editors and diff tools from PATH', async () => {
  const available = new Set(['/opt/bin/code', '/usr/bin/meld', '/usr/bin/git']);
  const detected = await detectExternalTools({
    envPath: '/opt/bin:/usr/bin',
    platform: 'linux',
    checker: async (candidate) => available.has(candidate),
  });

  expect(detected.editors.find((item) => item.id === 'code')).toEqual({
    id: 'code',
    label: 'Visual Studio Code',
    command: '/opt/bin/code',
    available: true,
  });
  expect(detected.editors.find((item) => item.id === 'zed')?.available).toBe(false);
  expect(detected.diffTools.find((item) => item.id === 'meld')).toMatchObject({
    command: '/usr/bin/meld',
    available: true,
  });
  expect(detected.diffTools.find((item) => item.id === 'git-difftool')).toMatchObject({
    command: '/usr/bin/git',
    available: true,
  });
});

test('findExecutableOnPath supports Windows .exe lookup and rejects path separators', async () => {
  const available = new Set(['C:\\Tools\\code.exe']);
  expect(
    await findExecutableOnPath('code', 'C:\\Tools;C:\\Other', 'win32', async (candidate) =>
      available.has(candidate.replaceAll('/', '\\')),
    ),
  ).toBeTruthy();
  expect(await findExecutableOnPath('../code', '/usr/bin', 'linux', async () => true)).toBeNull();
});

test('resolveRepoRelativePath rejects traversal, .git, NUL and absolute paths', () => {
  const repo = '/tmp/my-repo';
  const ok = Buffer.from('src/app.ts').toString('base64');
  expect(resolveRepoRelativePath(repo, ok, 'linux')).toEqual({
    relPath: 'src/app.ts',
    absPath: '/tmp/my-repo/src/app.ts',
  });

  for (const bad of [
    Buffer.from('/etc/passwd').toString('base64'),
    Buffer.from('../secret.txt').toString('base64'),
    Buffer.from('src/../../secret.txt').toString('base64'),
    Buffer.from('.git/config').toString('base64'),
    Buffer.from('a\0b.txt').toString('base64'),
    Buffer.from('src\\file.txt').toString('base64'),
    Buffer.from('./file.txt').toString('base64'),
  ]) {
    expect(() => resolveRepoRelativePath(repo, bad, 'linux')).toThrow();
  }
});

test('buildEditorInvocation and buildDiffInvocation use fixed safe argument arrays', () => {
  expect(buildEditorInvocation('/usr/bin/code', '/repo/file.ts', 'linux')).toEqual({
    command: '/usr/bin/code',
    args: ['/repo/file.ts'],
  });
  expect(buildEditorInvocation('/Applications/Zed.app', '/repo/file.ts', 'darwin')).toEqual({
    command: '/usr/bin/open',
    args: ['-a', '/Applications/Zed.app', '--args', '/repo/file.ts'],
  });
  expect(buildDiffInvocation('code', '/usr/bin/code', '/tmp/a', '/tmp/b', 'linux')).toEqual({
    command: '/usr/bin/code',
    args: ['--diff', '/tmp/a', '/tmp/b'],
  });
  expect(buildDiffInvocation('meld', '/usr/bin/meld', '/tmp/a', '/tmp/b', 'linux')).toEqual({
    command: '/usr/bin/meld',
    args: ['/tmp/a', '/tmp/b'],
  });
});

test('ExternalToolsHost enforces picker trust for custom executables and launches without a shell', async () => {
  if (process.platform === 'win32') return;
  const root = await mkdtemp(join(tmpdir(), 'ok-ext-tools-'));
  tempRoots.push(root);
  const repo = createFixture(join(root, 'repo'));
  const output = join(root, 'invoked.txt');
  const marker = join(root, 'shell-expanded');
  const script = join(root, 'mock-tool.sh');
  await writeFile(script, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(output)}\n`);
  await chmod(script, 0o755);

  const nonExecutable = join(root, 'plain.txt');
  await writeFile(nonExecutable, 'not executable');
  await expect(validateCustomExecutable(nonExecutable, 'linux')).rejects.toThrow(/not executable/);
  await expect(validateCustomExecutable('relative/tool', 'linux')).rejects.toThrow(/absolute/);

  const host = new ExternalToolsHost();
  const baseSettings = {
    revision: 0,
    editor: { kind: 'auto' as const },
    diff: { kind: 'auto' as const },
  };
  // Renderer cannot save an arbitrary unpicked path.
  await expect(
    host.verifySelections({ kind: 'custom', path: script }, { kind: 'auto' }, baseSettings),
  ).rejects.toThrow(/native file picker/);

  // After main picks the executable, verification succeeds.
  expect(await host.acceptPickedExecutable(script)).toBe(script);
  await expect(
    host.verifySelections({ kind: 'custom', path: script }, { kind: 'auto' }, baseSettings),
  ).resolves.toBeUndefined();

  // Launch against a filename containing shell metacharacters: never shell-expanded.
  const trickyName = '$(touch shell-expanded).txt';
  const trickyFile = join(repo, trickyName);
  await writeFile(trickyFile, 'working copy\n');
  const pathBytes = Buffer.from(trickyName).toString('base64');

  const label = await host.openInEditor(
    { revision: 1, editor: { kind: 'custom', path: script }, diff: { kind: 'auto' } },
    repo,
    pathBytes,
  );
  expect(label).toBe('mock-tool.sh');

  // Wait briefly for the tiny script to finish writing.
  for (let i = 0; i < 40; i++) {
    try {
      const text = await readFile(output, 'utf8');
      if (text.trim()) break;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  expect((await readFile(output, 'utf8')).trim()).toBe(trickyFile);
  await expect(readFile(join(repo, 'shell-expanded'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });

  // External diff for staged and unstaged changes writes left/right files and launches custom diff tool.
  await writeFile(join(repo, 'tracked.txt'), 'staged version\n');
  fixtureGit(repo, ['add', 'tracked.txt']);
  await writeFile(join(repo, 'tracked.txt'), 'unstaged version\n');
  const diffOutput = join(root, 'diff-args.txt');
  const diffScript = join(root, 'mock-diff.sh');
  await writeFile(diffScript, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(diffOutput)}\n`);
  await chmod(diffScript, 0o755);
  await host.acceptPickedExecutable(diffScript);

  await host.openInDiff(
    { revision: 2, editor: { kind: 'auto' }, diff: { kind: 'custom', path: diffScript } },
    repo,
    Buffer.from('tracked.txt').toString('base64'),
    'worktree',
  );
  for (let i = 0; i < 40; i++) {
    try {
      const text = await readFile(diffOutput, 'utf8');
      if (text.trim()) break;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  const [left, right] = (await readFile(diffOutput, 'utf8')).trim().split('\n');
  expect(await readFile(left!, 'utf8')).toBe('staged version\n');
  expect(right).toBe(join(repo, 'tracked.txt'));
  await host.close();
});
