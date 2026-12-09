import { afterAll, expect, test } from 'vitest';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import fc from 'fast-check';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';
import { RepositoryService } from './src/repository.js';
import { WorkingTree } from './src/working-tree.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-hunk-discard-'));
afterAll(() => rm(root, { recursive: true, force: true }));

const bytes = (path: string) => Buffer.from(path).toString('base64');

async function setup(name: string) {
  const path = createFixture(join(root, name));
  const service = new RepositoryService('git', { dataDir: join(root, 'profile') });
  const repo = await service.open(path);
  const work = new WorkingTree('git', repo, join(root, 'profile'));
  return { path, repo, work };
}

test('partial discard reverts only selected lines, preserves staged index, and supports guarded undo/redo', async () => {
  const { path, work } = await setup('partial-basic');
  const file = join(path, 'tracked.txt');
  await writeFile(file, 'head-1\nkeep\nhead-2\n');
  fixtureGit(path, ['add', 'tracked.txt']);
  fixtureGit(path, ['commit', '-m', 'Base lines']);

  // Stage a change so HEAD, index, and worktree all differ.
  await writeFile(file, 'staged-1\nkeep\nstaged-2\n');
  await work.files('stage', [bytes('tracked.txt')]);
  const preDiscard = Buffer.from('work-1\nkeep\nwork-2\n');
  await writeFile(file, preDiscard);

  const preview = await work.diff(bytes('tracked.txt'), 'worktree');
  const firstReplacement = preview.hunks
    .flatMap((h) => h.lines)
    .filter((l) => ['staged-1', 'work-1'].includes(l.text))
    .map((l) => l.id);

  const state = await work.discardLines({
    pathBytes: bytes('tracked.txt'),
    token: preview.token,
    lines: firstReplacement,
  });
  expect(state.undo?.label).toBe('Discard lines');

  const postDiscard = Buffer.from('staged-1\nkeep\nwork-2\n');
  expect(await readFile(file)).toEqual(postDiscard);
  // Staged index must be completely untouched.
  expect(fixtureGit(path, ['show', ':tracked.txt'])).toBe('staged-1\nkeep\nstaged-2');

  // Reusing the old token is rejected.
  await expect(
    work.discardLines({
      pathBytes: bytes('tracked.txt'),
      token: preview.token,
      lines: firstReplacement,
    }),
  ).rejects.toMatchObject({ code: 'STALE_DIFF' });

  // Undo restores exact pre-discard bytes; redo restores exact post-discard bytes.
  await work.undo();
  expect(await readFile(file)).toEqual(preDiscard);
  expect(fixtureGit(path, ['show', ':tracked.txt'])).toBe('staged-1\nkeep\nstaged-2');

  await work.undo(true);
  expect(await readFile(file)).toEqual(postDiscard);

  // Editing after discard prevents Undo from overwriting newer work.
  await writeFile(file, 'newer external edit\n');
  await expect(work.undo()).rejects.toMatchObject({ code: 'STALE_UNDO' });
  expect(await readFile(file, 'utf8')).toBe('newer external edit\n');
});

test('partial discard rejects stale worktree, stale index, and autocrlf raw-byte edits', async () => {
  const { path, work } = await setup('stale-reject');
  const file = join(path, 'tracked.txt');
  await writeFile(file, 'one\ntwo\n');
  fixtureGit(path, ['add', 'tracked.txt']);
  fixtureGit(path, ['commit', '-m', 'Base']);

  await writeFile(file, 'ONE\ntwo\n');
  const preview = await work.diff(bytes('tracked.txt'), 'worktree');
  const ids = preview.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind !== 'context')
    .map((l) => l.id);

  // Modify worktree after preview.
  await writeFile(file, 'ONE\nTWO\n');
  await expect(
    work.discardLines({ pathBytes: bytes('tracked.txt'), token: preview.token, lines: ids }),
  ).rejects.toMatchObject({ code: 'STALE_DIFF' });
  expect(await readFile(file, 'utf8')).toBe('ONE\nTWO\n');

  // Modify index after preview.
  const preview2 = await work.diff(bytes('tracked.txt'), 'worktree');
  const ids2 = preview2.hunks
    .flatMap((h) => h.lines)
    .filter((l) => ['one', 'ONE'].includes(l.text))
    .map((l) => l.id);
  fixtureGit(path, ['add', 'tracked.txt']);
  await writeFile(file, 'ONE\nTWO-again\n');
  await expect(
    work.discardLines({ pathBytes: bytes('tracked.txt'), token: preview2.token, lines: ids2 }),
  ).rejects.toMatchObject({ code: 'STALE_DIFF' });

  // Under autocrlf=true, changing raw CRLF/LF bytes without changing cleaned diff still invalidates token.
  fixtureGit(path, ['config', 'core.autocrlf', 'true']);
  await writeFile(file, 'alpha\r\nbeta\r\n');
  fixtureGit(path, ['add', 'tracked.txt']);
  await writeFile(file, 'ALPHA\r\nbeta\r\n');
  const preview3 = await work.diff(bytes('tracked.txt'), 'worktree');
  const ids3 = preview3.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind !== 'context')
    .map((l) => l.id);
  await writeFile(file, 'ALPHA\nbeta\n');
  await expect(
    work.discardLines({ pathBytes: bytes('tracked.txt'), token: preview3.token, lines: ids3 }),
  ).rejects.toMatchObject({ code: 'STALE_DIFF' });
  expect(await readFile(file, 'utf8')).toBe('ALPHA\nbeta\n');
});

test('partial discard preserves CRLF, mixed endings, and missing trailing newlines', async () => {
  const { path, work } = await setup('eol-eof');

  // 1. CRLF partial discard
  const crlfFile = join(path, 'crlf.txt');
  await writeFile(crlfFile, 'one\r\ntwo\r\nthree\r\n');
  fixtureGit(path, ['add', 'crlf.txt']);
  fixtureGit(path, ['commit', '-m', 'CRLF base']);
  await writeFile(crlfFile, 'ONE\r\ntwo\r\nTHREE\r\n');
  const crlfDiff = await work.diff(bytes('crlf.txt'), 'worktree');
  const crlfIds = crlfDiff.hunks
    .flatMap((h) => h.lines)
    .filter((l) => ['one\r', 'ONE\r'].includes(l.text))
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('crlf.txt'),
    token: crlfDiff.token,
    lines: crlfIds,
  });
  expect(await readFile(crlfFile, 'utf8')).toBe('one\r\ntwo\r\nTHREE\r\n');
  await work.undo();
  expect(await readFile(crlfFile, 'utf8')).toBe('ONE\r\ntwo\r\nTHREE\r\n');

  // 2. Missing trailing newline on both sides: discarding only deleted line keeps both lines separated!
  const noNlFile = join(path, 'nonl.txt');
  await writeFile(noNlFile, 'a\nb');
  fixtureGit(path, ['add', 'nonl.txt']);
  fixtureGit(path, ['commit', '-m', 'No newline base']);
  await writeFile(noNlFile, 'a\nc');
  const noNlDiff = await work.diff(bytes('nonl.txt'), 'worktree');
  const restoreBOnly = noNlDiff.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind === 'del' && l.text === 'b')
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('nonl.txt'),
    token: noNlDiff.token,
    lines: restoreBOnly,
  });
  expect(await readFile(noNlFile, 'utf8')).toBe('a\nb\nc');
  await work.undo();
  expect(await readFile(noNlFile, 'utf8')).toBe('a\nc');

  // Discarding both -b and +c restores exact missing trailing newline!
  const noNlDiff2 = await work.diff(bytes('nonl.txt'), 'worktree');
  const bothIds = noNlDiff2.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind !== 'context')
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('nonl.txt'),
    token: noNlDiff2.token,
    lines: bothIds,
  });
  expect(await readFile(noNlFile, 'utf8')).toBe('a\nb');
});

test('partial discard handles untracked files (partial and full deletion) and deleted tracked files', async () => {
  const { path, work } = await setup('untracked-deleted');

  // Untracked file partial discard -> removes only selected line and preserves exact file mode
  const untracked = join(path, 'untracked.sh');
  await writeFile(untracked, '#!/bin/sh\necho keep\necho drop\n');
  if (process.platform !== 'win32') await chmod(untracked, 0o755);
  const uDiff = await work.diff(bytes('untracked.sh'), 'worktree');
  const dropLine = uDiff.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.text === 'echo drop')
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('untracked.sh'),
    token: uDiff.token,
    lines: dropLine,
  });
  expect(await readFile(untracked, 'utf8')).toBe('#!/bin/sh\necho keep\n');
  if (process.platform !== 'win32') expect((await stat(untracked)).mode & 0o777).toBe(0o755);

  // Restrictive permissions (0o600) must never be widened by partial discard.
  const secret = join(path, 'secret.txt');
  await writeFile(secret, 'keep\ndrop\n', { mode: 0o600 });
  if (process.platform !== 'win32') await chmod(secret, 0o600);
  const sDiff = await work.diff(bytes('secret.txt'), 'worktree');
  await work.discardLines({
    pathBytes: bytes('secret.txt'),
    token: sDiff.token,
    lines: sDiff.hunks
      .flatMap((h) => h.lines)
      .filter((l) => l.text === 'drop')
      .map((l) => l.id),
  });
  expect(await readFile(secret, 'utf8')).toBe('keep\n');
  if (process.platform !== 'win32') expect((await stat(secret)).mode & 0o777).toBe(0o600);
  await rm(secret);

  // Untracked file full discard -> moves file to trash; Undo restores bytes and mode
  const uDiffAll = await work.diff(bytes('untracked.sh'), 'worktree');
  const allLines = uDiffAll.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind !== 'context')
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('untracked.sh'),
    token: uDiffAll.token,
    lines: allLines,
  });
  await expect(readFile(untracked)).rejects.toMatchObject({ code: 'ENOENT' });
  await work.undo();
  expect(await readFile(untracked, 'utf8')).toBe('#!/bin/sh\necho keep\n');
  if (process.platform !== 'win32') expect((await stat(untracked)).mode & 0o777).toBe(0o755);
  await work.undo(true);
  await expect(readFile(untracked)).rejects.toMatchObject({ code: 'ENOENT' });

  // Deleted tracked file: discard a subset of deletions -> recreates file with restored lines
  const tracked = join(path, 'tracked.txt');
  await writeFile(tracked, 'line-a\nline-b\nline-c\n');
  fixtureGit(path, ['add', 'tracked.txt']);
  fixtureGit(path, ['commit', '-m', 'Three lines']);
  await rm(tracked);
  const dDiff = await work.diff(bytes('tracked.txt'), 'worktree');
  const restoreAC = dDiff.hunks
    .flatMap((h) => h.lines)
    .filter((l) => ['line-a', 'line-c'].includes(l.text))
    .map((l) => l.id);
  await work.discardLines({
    pathBytes: bytes('tracked.txt'),
    token: dDiff.token,
    lines: restoreAC,
  });
  expect(await readFile(tracked, 'utf8')).toBe('line-a\nline-c\n');
  await work.undo();
  await expect(readFile(tracked)).rejects.toMatchObject({ code: 'ENOENT' });
  await work.undo(true);
  expect(await readFile(tracked, 'utf8')).toBe('line-a\nline-c\n');
});

test('partial discard refuses binary files, symlinks, conflicts, and invalid line selections', async () => {
  const { path, work } = await setup('unsupported');

  // Binary file
  await writeFile(join(path, 'bin.dat'), Buffer.from([0, 1, 2, 255]));
  const binDiff = await work.diff(bytes('bin.dat'), 'worktree');
  expect(binDiff.partialReason).toBeTruthy();
  await expect(
    work.discardLines({ pathBytes: bytes('bin.dat'), token: binDiff.token, lines: [0] }),
  ).rejects.toMatchObject({ code: 'PARTIAL_UNSUPPORTED' });

  // Symlink typechange
  if (process.platform !== 'win32') {
    const outside = join(root, 'outside-link.txt');
    await writeFile(outside, 'outside\n');
    await rm(join(path, 'tracked.txt'));
    await symlink(outside, join(path, 'tracked.txt'));
    const linkDiff = await work.diff(bytes('tracked.txt'), 'worktree');
    expect(linkDiff.partialReason).toBeTruthy();
    await expect(
      work.discardLines({ pathBytes: bytes('tracked.txt'), token: linkDiff.token, lines: [0] }),
    ).rejects.toMatchObject({ code: 'PARTIAL_UNSUPPORTED' });
    fixtureGit(path, ['checkout', '--', 'tracked.txt']);
  }

  // Invalid/duplicate line IDs
  await writeFile(join(path, 'tracked.txt'), 'changed\n');
  const validDiff = await work.diff(bytes('tracked.txt'), 'worktree');
  const firstId = validDiff.hunks.flatMap((h) => h.lines).find((l) => l.kind !== 'context')!.id;
  await expect(
    work.discardLines({
      pathBytes: bytes('tracked.txt'),
      token: validDiff.token,
      lines: [firstId, firstId],
    }),
  ).rejects.toMatchObject({ code: 'INVALID_SELECTION' });
  await expect(
    work.discardLines({
      pathBytes: bytes('tracked.txt'),
      token: validDiff.token,
      lines: [9999],
    }),
  ).rejects.toMatchObject({ code: 'INVALID_SELECTION' });

  // Unresolved conflict
  fixtureGit(path, ['checkout', '--', 'tracked.txt']);
  fixtureGit(path, ['checkout', '-b', 'branch-b']);
  await writeFile(join(path, 'tracked.txt'), 'from-b\n');
  fixtureGit(path, ['commit', '-am', 'Branch B']);
  fixtureGit(path, ['checkout', 'main']);
  await writeFile(join(path, 'tracked.txt'), 'from-main\n');
  fixtureGit(path, ['commit', '-am', 'Main']);
  spawnSync('git', ['merge', 'branch-b'], { cwd: path });
  const conflictDiff = await work.diff(bytes('tracked.txt'), 'worktree');
  expect(conflictDiff.partialReason).toBeTruthy();
  await expect(
    work.discardLines({
      pathBytes: bytes('tracked.txt'),
      token: conflictDiff.token,
      lines: [0],
    }),
  ).rejects.toMatchObject({ code: 'PARTIAL_UNSUPPORTED' });
});

test('random line-selection discards match exact expected bytes and undo/redo byte-for-byte against real Git', async () => {
  const { path, work } = await setup('property');
  const file = join(path, 'tracked.txt');
  const cases = fc.sample(
    fc.record({
      eol: fc.constantFrom('\n', '\r\n'),
      rows: fc.array(
        fc.record({
          remove: fc.boolean(),
          add: fc.boolean(),
          selectRemove: fc.boolean(),
          selectAdd: fc.boolean(),
        }),
        { minLength: 1, maxLength: 14 },
      ),
    }),
    { seed: 42019, numRuns: 35 },
  );

  let executed = 0;
  for (const [caseIndex, spec] of cases.entries()) {
    const baseLines: string[] = [];
    const workLines: string[] = [];
    const expectedLines: string[] = [];
    const selectedText = new Set<string>();

    let removed: { text: string; selected: boolean }[] = [];
    let inserted: { text: string; selected: boolean }[] = [];
    const flush = () => {
      expectedLines.push(
        ...removed.filter((l) => l.selected).map((l) => l.text),
        ...inserted.filter((l) => !l.selected).map((l) => l.text),
      );
      removed = [];
      inserted = [];
    };

    spec.rows.forEach((row, j) => {
      const oldLine = `old-${caseIndex}-${j}`;
      const newLine = `new-${caseIndex}-${j}`;
      baseLines.push(oldLine);
      if (!row.remove) {
        workLines.push(oldLine);
        flush();
        expectedLines.push(oldLine);
      } else {
        removed.push({ text: oldLine, selected: row.selectRemove });
      }
      if (row.add) {
        workLines.push(newLine);
        inserted.push({ text: newLine, selected: row.selectAdd });
      }
      if (row.remove && row.selectRemove) selectedText.add(oldLine);
      if (row.add && row.selectAdd) selectedText.add(newLine);
    });
    flush();

    const format = (lines: string[]) => (lines.length ? lines.join(spec.eol) + spec.eol : '');

    const baseContent = Buffer.from(format(baseLines));
    const workContent = Buffer.from(format(workLines));
    if (baseContent.equals(workContent)) continue;

    await writeFile(file, baseContent);
    fixtureGit(path, ['add', 'tracked.txt']);
    await writeFile(file, workContent);

    const diff = await work.diff(bytes('tracked.txt'), 'worktree');
    if (diff.partialReason) continue;
    const stripCr = (text: string) => (text.endsWith('\r') ? text.slice(0, -1) : text);
    const ids = diff.hunks
      .flatMap((h) => h.lines)
      .filter((l) => l.kind !== 'context' && selectedText.has(stripCr(l.text)))
      .map((l) => l.id);
    if (!ids.length) continue;

    const expectedContent = Buffer.from(format(expectedLines));

    await work.discardLines({
      pathBytes: bytes('tracked.txt'),
      token: diff.token,
      lines: ids,
    });
    const afterDiscard = await readFile(file);
    expect(afterDiscard, `case ${caseIndex}`).toEqual(expectedContent);

    // Staged blob must remain untouched.
    const stagedBlob = spawnSync('git', ['cat-file', 'blob', ':tracked.txt'], { cwd: path }).stdout;
    expect(Buffer.from(stagedBlob)).toEqual(baseContent);

    // Undo restores exact pre-discard bytes; redo restores exact post-discard bytes.
    await work.undo();
    expect(await readFile(file), `case ${caseIndex} undo`).toEqual(workContent);
    await work.undo(true);
    expect(await readFile(file), `case ${caseIndex} redo`).toEqual(expectedContent);
    executed++;
  }
  expect(executed).toBeGreaterThan(20);

  // Exhaustive EOF no-newline combinations: discarding all lines always restores base byte-for-byte.
  for (const eol of ['\n', '\r\n'] as const) {
    for (const baseTrailing of [false, true]) {
      for (const workTrailing of [false, true]) {
        const base = Buffer.from(`a${eol}b${baseTrailing ? eol : ''}`);
        const changed = Buffer.from(`a${eol}c${workTrailing ? eol : ''}`);
        await writeFile(file, base);
        fixtureGit(path, ['add', 'tracked.txt']);
        await writeFile(file, changed);
        const diff = await work.diff(bytes('tracked.txt'), 'worktree');
        const allIds = diff.hunks
          .flatMap((h) => h.lines)
          .filter((l) => l.kind !== 'context')
          .map((l) => l.id);
        await work.discardLines({
          pathBytes: bytes('tracked.txt'),
          token: diff.token,
          lines: allIds,
        });
        expect(await readFile(file)).toEqual(base);
        await work.undo();
        expect(await readFile(file)).toEqual(changed);
      }
    }
  }
}, 60000);
