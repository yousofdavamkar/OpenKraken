import { afterAll, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';
import { parseCommitSignature } from './src/commit-signature.js';
import { RepositoryService } from './src/repository.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-commit-signature-'));
afterAll(() => rm(root, { recursive: true, force: true }));

test('parseCommitSignature maps all Git signature status codes and metadata fields', () => {
  const cases = [
    ['G', 'valid'],
    ['B', 'bad'],
    ['U', 'unknown-validity'],
    ['X', 'expired'],
    ['Y', 'expired-key'],
    ['R', 'revoked-key'],
    ['E', 'cannot-check'],
    ['N', 'unsigned'],
  ] as const;

  for (const [code, status] of cases) {
    expect(
      parseCommitSignature(`${code}\0Alice <alice@example.test>\0KEY123\0FP456\0fully\n`),
    ).toEqual({
      code,
      status,
      signer: 'Alice <alice@example.test>',
      keyId: 'KEY123',
      fingerprint: 'FP456',
      trust: 'fully',
    });
  }

  // Unsigned with empty fields omits optional properties.
  expect(parseCommitSignature('N\0\0\0\0undefined\n')).toEqual({
    code: 'N',
    status: 'unsigned',
    trust: 'undefined',
  });

  // SSH signature without allowedSignersFile configured degrades to cannot-check (E).
  expect(
    parseCommitSignature(
      'N\0\0\0\0undefined\n',
      'error: gpg.ssh.allowedSignersFile needs to be configured and exist for ssh signature verification',
    ),
  ).toEqual({
    code: 'E',
    status: 'cannot-check',
    trust: 'undefined',
  });

  // Unexpected code safely falls back to cannot-check.
  expect(parseCommitSignature('?\0\0\0\0\n')).toEqual({
    code: 'E',
    status: 'cannot-check',
  });
});

test.skipIf(!!spawnSync('ssh-keygen', ['-V']).error)(
  'verifies SSH-signed, unknown-signer, missing-allowed-signers, tampered, and unsigned commits with real Git',
  async () => {
    const path = createFixture(join(root, 'signed-repo'));
    const key = join(root, 'signing-key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    const publicKey = (await readFile(`${key}.pub`, 'utf8')).trim();
    const allowed = join(root, 'allowed-signers');
    await writeFile(allowed, `test@example.test ${publicKey}\n`);

    fixtureGit(path, ['config', 'user.name', 'Test Author']);
    fixtureGit(path, ['config', 'user.email', 'test@example.test']);
    fixtureGit(path, ['config', 'commit.gpgSign', 'false']);
    await writeFile(join(path, 'tracked.txt'), 'unsigned content\n');
    fixtureGit(path, ['add', 'tracked.txt']);
    fixtureGit(path, ['commit', '-m', 'Unsigned commit']);
    const unsignedOid = fixtureGit(path, ['rev-parse', 'HEAD']);

    for (const [name, value] of [
      ['gpg.format', 'ssh'],
      ['user.signingKey', key],
      ['gpg.ssh.allowedSignersFile', allowed],
      ['log.showSignature', 'true'],
    ])
      fixtureGit(path, ['config', name!, value!]);

    await writeFile(join(path, 'tracked.txt'), 'signed content\n');
    fixtureGit(path, ['add', 'tracked.txt']);
    fixtureGit(path, ['commit', '-S', '-m', 'SSH signed commit']);
    const signedOid = fixtureGit(path, ['rev-parse', 'HEAD']);

    // Build a commit object with a tampered message so the signature fails verification (`B`).
    const rawCommit = execFileSync('git', ['cat-file', 'commit', signedOid], {
      cwd: path,
      encoding: 'utf8',
    });
    const tamperedOid = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
      cwd: path,
      input: rawCommit.replace('SSH signed commit', 'Tampered commit'),
      encoding: 'utf8',
    }).trim();

    const service = new RepositoryService('git');
    try {
      const repo = await service.open(path);

      // Valid signed commit (`G`) via both commitFiles and commitSignature.
      const signedFiles = await service.commitFiles(repo.id, signedOid);
      expect(signedFiles.files.map((f) => f.path)).toEqual(['tracked.txt']);
      expect(signedFiles.signature).toMatchObject({
        code: 'G',
        status: 'valid',
        signer: 'test@example.test',
        trust: 'fully',
      });
      expect(signedFiles.signature?.keyId).toMatch(/^SHA256:/);
      expect(signedFiles.signature?.fingerprint).toMatch(/^SHA256:/);
      expect(await service.commitSignature(repo.id, signedOid)).toEqual(signedFiles.signature);

      // Unsigned commit (`N`).
      const unsignedFiles = await service.commitFiles(repo.id, unsignedOid);
      expect(unsignedFiles.signature).toMatchObject({
        code: 'N',
        status: 'unsigned',
      });

      // Tampered commit (`B`).
      expect(await service.commitSignature(repo.id, tamperedOid)).toMatchObject({
        code: 'B',
        status: 'bad',
      });

      // Empty allowedSignersFile -> unknown validity (`U`).
      const emptyAllowed = join(root, 'empty-allowed-signers');
      await writeFile(emptyAllowed, '');
      fixtureGit(path, ['config', 'gpg.ssh.allowedSignersFile', emptyAllowed]);
      expect(await service.commitSignature(repo.id, signedOid)).toMatchObject({
        code: 'U',
        status: 'unknown-validity',
      });

      // Missing allowedSignersFile config -> cannot-check (`E`).
      fixtureGit(path, ['config', '--unset', 'gpg.ssh.allowedSignersFile']);
      expect(await service.commitSignature(repo.id, signedOid)).toMatchObject({
        code: 'E',
        status: 'cannot-check',
      });
    } finally {
      await service.dispose();
    }
  },
);
