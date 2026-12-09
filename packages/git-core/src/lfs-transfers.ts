import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
  remoteNameSchema,
  lfsLocksSchema,
  lfsLockIdSchema,
  lfsRelativePathSchema,
  lfsLockResultSchema,
  lfsUnlockResultSchema,
  type LfsLockPreview,
  type LfsLockResult,
  type LfsPullPreview,
  type LfsTransport,
  type LfsUnlockPreview,
  type LfsUnlockResult,
  type Repository,
} from '@openkraken/ipc-contract';
import { GitError, type RunOptions, type runGit } from './runner.js';
import { NulDecoder } from './parsers.js';
import { lfsState, parseLfsLocks } from './lfs.js';
import { GitProgressLines, redactGitMessage } from './progress.js';
import { transportError, validateUrl } from './remotes.js';

type Run = (args: string[], options?: RunOptions) => ReturnType<typeof runGit>;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

/** Go randomizes map order when `git lfs env` lists multiple remotes; group continuations and sort. */
function normalizeLfsEnv(output: Buffer): string {
  const blocks: string[] = [];
  for (const line of output.toString('utf8').split('\n')) {
    if (line.startsWith('  ') && blocks.length) blocks[blocks.length - 1] += `\n${line}`;
    else blocks.push(line);
  }
  return blocks.sort().join('\n');
}

export interface LfsPullPlan {
  token: string;
  remote: string;
  fingerprint: string;
  requiresLocalOptIn: boolean;
  expiresAt: number;
}

export interface LfsLockPlan {
  token: string;
  remote: string;
  path: string;
  fingerprint: string;
  expiresAt: number;
}

export interface LfsUnlockPlan {
  token: string;
  remote: string;
  path?: string;
  lockId?: string;
  fingerprint: string;
  expiresAt: number;
}

const baseTransferOptions = [
  '-c',
  'lfs.remote.autodetect=false',
  '-c',
  'lfs.remote.searchall=false',
  '-c',
  'lfs.transfer.enablehrefrewrite=false',
  '-c',
  'lfs.skipdownloaderrors=false',
];

const nativeLockEntry = z.object({
  id: z.string().min(1).max(4096),
  path: z
    .string()
    .min(1)
    .max(32768)
    .refine((value) => !value.includes('\0')),
  owner: z.object({ name: z.string().max(4096) }).optional(),
  locked_at: z.string().max(128).optional(),
});

const nativeLockOutput = z.union([z.array(nativeLockEntry).length(1), nativeLockEntry]);

const nativeUnlockEntry = z.object({
  id: z.string().max(4096).optional(),
  path: z.string().max(32768).optional(),
  unlocked: z.literal(true),
});

const nativeUnlockOutput = z.union([z.array(nativeUnlockEntry).length(1), nativeUnlockEntry]);

function parseLockActionOutput(output: Buffer) {
  try {
    const parsed = nativeLockOutput.parse(JSON.parse(output.toString('utf8')));
    const lock = Array.isArray(parsed) ? parsed[0]! : parsed;
    return {
      id: lock.id,
      path: lock.path,
      ...(lock.owner ? { owner: lock.owner.name } : {}),
      ...(lock.locked_at ? { lockedAt: lock.locked_at } : {}),
    };
  } catch {
    throw new GitError('LFS_LOCK_OUTPUT', 'Git LFS returned invalid lock confirmation output');
  }
}

function parseUnlockActionOutput(output: Buffer) {
  try {
    const parsed = nativeUnlockOutput.parse(JSON.parse(output.toString('utf8')));
    const entry = Array.isArray(parsed) ? parsed[0]! : parsed;
    return entry.unlocked;
  } catch {
    throw new GitError('LFS_LOCK_OUTPUT', 'Git LFS returned invalid unlock confirmation output');
  }
}

export class LfsTransfers {
  constructor(
    private repo: Repository,
    private run: Run,
    private plans: Map<string, LfsPullPlan>,
    private lockPlans: Map<string, LfsLockPlan> = new Map(),
    private unlockPlans: Map<string, LfsUnlockPlan> = new Map(),
  ) {}

  private async configFile(signal?: AbortSignal): Promise<string | null> {
    const path = join(this.repo.path, '.lfsconfig');
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024)
      throw new GitError(
        'LFS_CONFIG',
        'The checkout .lfsconfig must be a regular file no larger than 1 MiB',
      );
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const buffer = Buffer.alloc(1024 * 1024 + 1);
      let length = 0;
      while (length < buffer.length) {
        if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (
        length > 1024 * 1024 ||
        after.ino !== info.ino ||
        after.dev !== info.dev ||
        after.size !== info.size ||
        after.mtimeMs !== info.mtimeMs ||
        after.ctimeMs !== info.ctimeMs
      )
        throw new GitError('LFS_CONFIG', 'The checkout .lfsconfig changed during inspection');
      return digest(buffer.subarray(0, length));
    } finally {
      await file.close();
    }
  }

  private async target(remote: string, signal?: AbortSignal) {
    remoteNameSchema.parse(remote);
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Open a working checkout before using Git LFS remotes');
    const remotes = (await this.run(['remote'], { signal, maxBytes: 1024 * 1024 })).stdout
      .toString('utf8')
      .trimEnd()
      .split('\n');
    if (!remotes.includes(remote))
      throw new GitError('UNKNOWN_REMOTE', 'Select a configured remote');
    const lfsConfig = await this.configFile(signal);
    const config = await this.run(['config', '--null', '--list'], {
      signal,
      maxBytes: 2 * 1024 * 1024,
    });
    const tls = new Set<string>();
    const customTransferSet = new Set<string>();
    let remoteUrl: string | undefined;
    let remoteLfsUrl: string | undefined;
    let globalLfsUrl: string | undefined;
    for (const record of config.stdout.toString('utf8').split('\0').filter(Boolean)) {
      const split = record.indexOf('\n');
      const key = record.slice(0, split < 0 ? undefined : split);
      const value = split < 0 ? '' : record.slice(split + 1);
      if (/^http\..*\.sslverify$/i.test(key)) tls.add(key);
      if ((/^lfs\.standalonetransferagent$/i.test(key) && value) || /^lfs\.extension\./i.test(key))
        throw new GitError(
          'LFS_CUSTOM_TRANSFER',
          'This action does not run standalone transfer agents or LFS extensions',
        );
      const customMatch = /^lfs\.customtransfer\.(.+)\.path$/i.exec(key);
      if (customMatch && value.trim()) {
        const agent = redactGitMessage(customMatch[1]!).slice(0, 256);
        if (agent) customTransferSet.add(agent);
        if (customTransferSet.size > 32)
          throw new GitError('LFS_LIMIT', 'Too many custom LFS transfer agents configured');
      }
      if (key === `remote.${remote}.url`) remoteUrl = value;
      else if (key === `remote.${remote}.lfsurl`) remoteLfsUrl = value;
      else if (/^lfs\.url$/i.test(key)) globalLfsUrl = value;
    }
    if (tls.size > 256 || [...tls].join('').length > 65536)
      throw new GitError('LFS_LIMIT', 'Too many URL-specific TLS settings to enforce');
    const customTransfers = [...customTransferSet].sort();
    const branch = (
      await this.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], {
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 4096,
      })
    ).stdout
      .toString('utf8')
      .trimEnd();
    const scope = [
      '-c',
      `remote.lfsdefault=${remote}`,
      ...(branch ? ['-c', `branch.${branch}.remote=${remote}`] : []),
    ];
    const environment = await this.run([...scope, ...baseTransferOptions, 'lfs', 'env'], {
      signal,
      maxBytes: 2 * 1024 * 1024,
    });
    const lines = environment.stdout.toString('utf8').split('\n');
    const namedIndexes: number[] = [];
    const defaultIndexes: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.startsWith(`Endpoint (${remote})=`)) namedIndexes.push(i);
      else if (lines[i]!.startsWith('Endpoint=')) defaultIndexes.push(i);
    }
    const useNamed = namedIndexes.length > 0;
    const candidateIndexes = useNamed ? namedIndexes : defaultIndexes;
    if (candidateIndexes.length !== 1)
      throw new GitError(
        'LFS_ENDPOINT',
        'Git LFS did not report one unambiguous endpoint for this remote',
      );
    const endpointLineIndex = candidateIndexes[0]!;
    const rawEndpoint = lines[endpointLineIndex]!.slice(
      useNamed ? `Endpoint (${remote})=`.length : 'Endpoint='.length,
    ).replace(/ \(auth=[^\r\n]*\)$/, '');
    const sshMatch = /^\s+SSH=(.+)$/.exec(lines[endpointLineIndex + 1] ?? '');
    const sshEndpoint = sshMatch?.[1]?.trim();
    if (
      !rawEndpoint ||
      ['\r', '\n', '\0'].some((character) => rawEndpoint.includes(character)) ||
      (sshEndpoint && ['\r', '\n', '\0'].some((character) => sshEndpoint.includes(character)))
    )
      throw new GitError('LFS_ENDPOINT', 'Git LFS reported an invalid endpoint');
    validateUrl(rawEndpoint);
    if (sshEndpoint) validateUrl(sshEndpoint);
    const isFile = /^file:\/\//i.test(rawEndpoint) || isAbsolute(rawEndpoint);
    const isSsh =
      Boolean(sshEndpoint) ||
      /^ssh:\/\//i.test(rawEndpoint) ||
      (!/^[a-z][a-z0-9+.-]*:\/\//i.test(rawEndpoint) &&
        !isAbsolute(rawEndpoint) &&
        /^[^/:\s]+:.+/.test(rawEndpoint));
    const isHttps = /^https:\/\//i.test(rawEndpoint);
    const isHttp = /^http:\/\//i.test(rawEndpoint);
    if (!isFile && !isSsh && !isHttps && !isHttp)
      throw new GitError(
        'LFS_ENDPOINT',
        'Unsupported Git LFS endpoint protocol; use HTTP(S), SSH, file://, or a configured custom transfer agent',
      );
    const transport: LfsTransport =
      customTransfers.length > 0
        ? 'custom'
        : isFile
          ? 'file'
          : isSsh
            ? 'ssh'
            : isHttps
              ? 'https'
              : 'http';
    const requiresLocalOptIn = isFile;
    let endpoint = rawEndpoint;
    if (isSsh) {
      const explicitSsh = [remoteLfsUrl, globalLfsUrl, remoteUrl].find(
        (candidate) => candidate && /^ssh:\/\//i.test(candidate),
      );
      endpoint = explicitSsh ?? sshEndpoint ?? rawEndpoint;
    }
    endpoint = redactGitMessage(endpoint);
    const transferArgs = [
      '-c',
      `lfs.basictransfersonly=${transport === 'http' || transport === 'https' ? 'true' : 'false'}`,
      ...baseTransferOptions,
    ];
    const endpointArgs = !isSsh && !isFile ? ['-c', `lfs.url=${rawEndpoint}`] : scope;
    const filters = lines.filter((line) => /^Fetch(?:Include|Exclude)=/.test(line));
    return {
      endpoint,
      rawEndpoint,
      transport,
      requiresLocalOptIn,
      customTransfers,
      transferArgs,
      endpointArgs,
      filters,
      tls: [...tls],
      config,
      environment,
      lfsConfig,
    };
  }

  private async assertTrackedFile(filePath: string, signal?: AbortSignal) {
    lfsRelativePathSchema.parse(filePath);
    const listed = await this.run(['ls-files', '-z', '--', `:(literal)${filePath}`], {
      signal,
      maxBytes: 1024 * 1024,
    });
    const tracked = listed.stdout.toString('utf8').split('\0').filter(Boolean);
    if (!tracked.includes(filePath))
      throw new GitError(
        'LFS_LOCK_UNTRACKED',
        'Only repository-tracked files can be locked in Git LFS',
      );
  }

  private async inspectWorkingFile(filePath: string) {
    const parts = filePath.split('/');
    if (
      parts.length > 128 ||
      isAbsolute(filePath) ||
      parts.some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase())) ||
      (process.platform === 'win32' && /[\\:]/.test(filePath))
    )
      throw new GitError('LFS_PATH', 'Unsafe LFS file path');
    for (let i = 1; i <= parts.length; i++) {
      const current = join(this.repo.path, ...parts.slice(0, i));
      let info;
      try {
        info = await lstat(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return { exists: false as const, stat: 'missing' as const };
        throw error;
      }
      if (info.isSymbolicLink() || (i < parts.length ? !info.isDirectory() : !info.isFile()))
        throw new GitError(
          'LFS_PATH',
          'Repair symbolic links or non-file paths before using Git LFS on this file',
        );
      if (i === parts.length)
        return {
          exists: true as const,
          stat: [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs] as const,
        };
    }
    return { exists: false as const, stat: 'missing' as const };
  }

  private async inspect(remote: string, signal?: AbortSignal) {
    remoteNameSchema.parse(remote);
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Open a working checkout before pulling LFS objects');
    await this.configFile(signal);
    const names = await readdir(this.repo.gitDir);
    if (
      [
        'MERGE_HEAD',
        'MERGE_AUTOSTASH',
        'CHERRY_PICK_HEAD',
        'REVERT_HEAD',
        'REBASE_HEAD',
        'BISECT_LOG',
        'sequencer',
        'rebase-merge',
        'rebase-apply',
        'index.lock',
      ].some((name) => names.includes(name))
    )
      throw new GitError(
        'LFS_OPERATION',
        'Finish the current Git operation before pulling LFS objects',
      );
    const index = await this.run(['ls-files', '--stage', '-z'], {
      signal,
      maxBytes: 16 * 1024 * 1024,
    });
    const stages = new NulDecoder((record) => {
      const tab = record.indexOf(9);
      const fields = /^([0-7]{6}) ([0-9a-f]{40}(?:[0-9a-f]{24})?) ([0-3])$/.exec(
        record.subarray(0, tab).toString('ascii'),
      );
      if (tab < 0 || !fields) throw new GitError('LFS_INDEX', 'Git returned invalid index entries');
      if (fields[3] !== '0')
        throw new GitError('LFS_OPERATION', 'Resolve index conflicts before pulling LFS objects');
    });
    stages.push(index.stdout);
    stages.finish();
    const state = await lfsState(this.run, signal);
    if (!state.available)
      throw new GitError('LFS_UNAVAILABLE', 'Install Git LFS before downloading objects');
    const resolved = await this.target(remote, signal);
    const head = await this.run(['rev-parse', '--verify', 'HEAD'], { signal, maxBytes: 4096 });
    const attributes = await this.run(['check-attr', '-z', '--stdin', 'filter'], {
      signal,
      stdin: state.files.map((file) => file.path + '\0').join(''),
      maxBytes: 16 * 1024 * 1024,
    });
    const metadata: unknown[] = [];
    for (const file of state.files) {
      if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
      const parts = file.path.split('/');
      if (
        parts.length > 128 ||
        isAbsolute(file.path) ||
        parts.some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase())) ||
        (process.platform === 'win32' && /[\\:]/.test(file.path))
      )
        throw new GitError('LFS_PATH', 'Unsafe LFS checkout path');
      for (let i = 1; i <= parts.length; i++) {
        const path = join(this.repo.path, ...parts.slice(0, i));
        let info;
        try {
          info = await lstat(path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            metadata.push([path, 'missing']);
            break;
          }
          throw error;
        }
        if (info.isSymbolicLink() || (i < parts.length ? !info.isDirectory() : !info.isFile()))
          throw new GitError(
            'LFS_PATH',
            'Repair symbolic links or non-file LFS paths before downloading',
          );
        if (i === parts.length)
          metadata.push([path, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]);
      }
    }
    return {
      state,
      ...resolved,
      fingerprint: digest(
        JSON.stringify([
          digest(resolved.config.stdout),
          digest(normalizeLfsEnv(resolved.environment.stdout)),
          digest(head.stdout),
          digest(index.stdout),
          digest(attributes.stdout),
          resolved.lfsConfig,
          state.files,
          metadata,
        ]),
      ),
    };
  }

  private async inspectLock(remote: string, filePath: string, signal?: AbortSignal) {
    const state = await lfsState(this.run, signal);
    if (!state.available)
      throw new GitError('LFS_UNAVAILABLE', 'Install Git LFS before managing file locks');
    const target = await this.target(remote, signal);
    if (target.requiresLocalOptIn)
      throw new GitError(
        'LFS_LOCK_UNSUPPORTED',
        'Local file:// LFS remotes do not support server file locking',
      );
    await this.assertTrackedFile(filePath, signal);
    const working = await this.inspectWorkingFile(filePath);
    if (!working.exists)
      throw new GitError(
        'LFS_LOCK_MISSING',
        'File must exist in the working checkout before locking',
      );
    const indexEntry = await this.run(
      ['ls-files', '--stage', '-z', '--', `:(literal)${filePath}`],
      {
        signal,
        maxBytes: 65536,
      },
    );
    const attr = await this.run(['check-attr', '-z', 'filter', '--', `:(literal)${filePath}`], {
      signal,
      maxBytes: 65536,
    });
    const attrParts = attr.stdout.toString('utf8').split('\0');
    const trackedByLfs =
      attrParts[2] === 'lfs' || state.files.some((file) => file.path === filePath);
    const existingLock = state.locks.find((lock) => lock.path === filePath);
    return {
      target,
      trackedByLfs,
      existingLock,
      fingerprint: digest(
        JSON.stringify([
          remote,
          filePath,
          target.endpoint,
          target.transport,
          target.customTransfers,
          digest(target.config.stdout),
          digest(normalizeLfsEnv(target.environment.stdout)),
          target.lfsConfig,
          digest(indexEntry.stdout),
          working.stat,
        ]),
      ),
    };
  }

  private async inspectUnlock(
    remote: string,
    input: { path?: string; lockId?: string },
    signal?: AbortSignal,
  ) {
    if (!input.path && !input.lockId)
      throw new GitError('LFS_UNLOCK_TARGET', 'Specify a tracked file path or lock ID to unlock');
    const state = await lfsState(this.run, signal);
    if (!state.available)
      throw new GitError('LFS_UNAVAILABLE', 'Install Git LFS before managing file locks');
    const target = await this.target(remote, signal);
    if (target.requiresLocalOptIn)
      throw new GitError(
        'LFS_LOCK_UNSUPPORTED',
        'Local file:// LFS remotes do not support server file locking',
      );
    const lockId = input.lockId ? lfsLockIdSchema.parse(input.lockId) : undefined;
    const requestedPath = input.path ? lfsRelativePathSchema.parse(input.path) : undefined;
    if (requestedPath && !lockId) await this.assertTrackedFile(requestedPath, signal);
    const cachedLock = lockId
      ? state.locks.find((lock) => lock.id === lockId)
      : state.locks.find((lock) => lock.path === requestedPath);
    const effectivePath =
      requestedPath ??
      (cachedLock && lfsRelativePathSchema.safeParse(cachedLock.path).success
        ? cachedLock.path
        : undefined);
    let modified = false;
    let missing = false;
    let workingStat: unknown = null;
    if (effectivePath) {
      const working = await this.inspectWorkingFile(effectivePath);
      missing = !working.exists;
      workingStat = working.stat;
      if (working.exists) {
        const status = await this.run(
          [
            'status',
            '--porcelain=v2',
            '-z',
            '--untracked-files=no',
            '--',
            `:(literal)${effectivePath}`,
          ],
          { signal, maxBytes: 65536 },
        );
        modified = status.stdout.length > 0;
      }
    }
    const localUser = (
      await this.run(['config', '--get', 'user.name'], {
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 4096,
      })
    ).stdout
      .toString('utf8')
      .trim();
    const warnings: string[] = [];
    let forceRecommended = false;
    if (modified) {
      forceRecommended = true;
      warnings.push(
        'This file has uncommitted local modifications. Standard unlock refuses unless force unlock is enabled.',
      );
    }
    if (missing && effectivePath) {
      forceRecommended = true;
      warnings.push(
        'This file is missing from the working checkout. Force unlock may be required to release its lock.',
      );
    }
    if (cachedLock?.owner && (!localUser || cachedLock.owner !== localUser)) {
      forceRecommended = true;
      warnings.push(
        `This lock is owned by ${cachedLock.owner}. Force unlock overrides server ownership checks and can cause conflicting edits.`,
      );
    }
    return {
      target,
      path: effectivePath,
      lockId,
      owner: cachedLock?.owner,
      lockedAt: cachedLock?.lockedAt,
      modified,
      missing,
      forceRecommended,
      warnings,
      fingerprint: digest(
        JSON.stringify([
          remote,
          requestedPath ?? null,
          lockId ?? null,
          target.endpoint,
          target.transport,
          target.customTransfers,
          digest(target.config.stdout),
          digest(normalizeLfsEnv(target.environment.stdout)),
          target.lfsConfig,
          modified,
          missing,
          workingStat,
        ]),
      ),
    };
  }

  async locks(remote: string, signal?: AbortSignal, authentication?: NodeJS.ProcessEnv) {
    try {
      const target = await this.target(remote, signal);
      if (target.requiresLocalOptIn)
        throw new GitError(
          'LFS_LOCK_UNSUPPORTED',
          'Local file:// LFS remotes do not support server file locking',
        );
      const args = [
        ...target.transferArgs,
        ...target.tls.flatMap((key) => ['-c', `${key}=true`]),
        ...target.endpointArgs,
        'lfs',
        'locks',
        `--remote=${remote}`,
      ];
      const options: RunOptions = {
        signal,
        readOnly: false,
        timeoutMs: 180000,
        maxBytes: 8 * 1024 * 1024,
        env: { ...authentication, GIT_ALLOW_PROTOCOL: 'http:https:ssh' },
      };
      // Native --json can return success and [] when the server query failed.
      // A successful non-JSON query refreshes the complete native cache; only
      // then read that cache as JSON without making another server request.
      await this.run(args, options);
      const output = await this.run([...args, '--cached', '--json'], options);
      return lfsLocksSchema.parse({
        remote,
        endpoint: target.endpoint,
        transport: target.transport,
        customTransfers: target.customTransfers,
        checkedAt: new Date().toISOString(),
        locks: parseLfsLocks(output.stdout),
      });
    } catch (error) {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    }
  }

  async lockPreview(
    remote: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<LfsLockPreview> {
    const inspected = await this.inspectLock(remote, filePath, signal).catch((error: unknown) => {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    });
    const token = randomUUID();
    for (const [id, plan] of this.lockPlans)
      if (plan.expiresAt < Date.now()) this.lockPlans.delete(id);
    if (this.lockPlans.size >= 32) this.lockPlans.delete(this.lockPlans.keys().next().value!);
    this.lockPlans.set(this.repo.id, {
      token,
      remote,
      path: filePath,
      fingerprint: inspected.fingerprint,
      expiresAt: Date.now() + 600000,
    });
    return {
      token,
      remote,
      endpoint: inspected.target.endpoint,
      transport: inspected.target.transport,
      customTransfers: inspected.target.customTransfers,
      path: filePath,
      trackedByLfs: inspected.trackedByLfs,
      ...(inspected.existingLock ? { existingLock: inspected.existingLock } : {}),
    };
  }

  async lock(
    token: string,
    signal?: AbortSignal,
    authentication?: NodeJS.ProcessEnv,
  ): Promise<LfsLockResult> {
    const plan = this.lockPlans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError('STALE_LFS_LOCK', 'Review the LFS lock again before continuing');
    this.lockPlans.delete(this.repo.id);
    const inspected = await this.inspectLock(plan.remote, plan.path, signal).catch(
      (error: unknown) => {
        if (error instanceof GitError) throw transportError(error);
        throw error;
      },
    );
    if (inspected.fingerprint !== plan.fingerprint)
      throw new GitError(
        'STALE_LFS_LOCK',
        'Repository files or LFS configuration changed. Review locking this file again.',
      );
    let locked;
    try {
      const result = await this.run(
        [
          ...inspected.target.transferArgs,
          ...inspected.target.tls.flatMap((key) => ['-c', `${key}=true`]),
          ...inspected.target.endpointArgs,
          'lfs',
          'lock',
          '--json',
          `--remote=${plan.remote}`,
          '--',
          plan.path,
        ],
        {
          signal,
          readOnly: false,
          timeoutMs: 180000,
          maxBytes: 8 * 1024 * 1024,
          env: { ...authentication, GIT_ALLOW_PROTOCOL: 'http:https:ssh' },
        },
      );
      locked = parseLockActionOutput(result.stdout);
    } catch (error) {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    }
    let serverLocks;
    let refreshWarning: string | undefined;
    try {
      serverLocks = await this.locks(plan.remote, signal, authentication);
    } catch (error) {
      if (signal?.aborted || (error instanceof GitError && error.code === 'CANCELLED')) throw error;
      refreshWarning =
        'Lock was acquired on the server, but refreshing the lock list failed. Refresh server locks to verify.';
    }
    const state = await lfsState(this.run, signal);
    return lfsLockResultSchema.parse({
      lock: locked,
      state,
      ...(serverLocks ? { serverLocks } : {}),
      ...(refreshWarning ? { refreshWarning } : {}),
    });
  }

  async unlockPreview(
    remote: string,
    input: { path?: string; lockId?: string },
    signal?: AbortSignal,
  ): Promise<LfsUnlockPreview> {
    const inspected = await this.inspectUnlock(remote, input, signal).catch((error: unknown) => {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    });
    const token = randomUUID();
    for (const [id, plan] of this.unlockPlans)
      if (plan.expiresAt < Date.now()) this.unlockPlans.delete(id);
    if (this.unlockPlans.size >= 32) this.unlockPlans.delete(this.unlockPlans.keys().next().value!);
    this.unlockPlans.set(this.repo.id, {
      token,
      remote,
      ...(input.path ? { path: input.path } : {}),
      ...(input.lockId ? { lockId: input.lockId } : {}),
      fingerprint: inspected.fingerprint,
      expiresAt: Date.now() + 600000,
    });
    return {
      token,
      remote,
      endpoint: inspected.target.endpoint,
      transport: inspected.target.transport,
      customTransfers: inspected.target.customTransfers,
      ...(inspected.path ? { path: inspected.path } : {}),
      ...(inspected.lockId ? { lockId: inspected.lockId } : {}),
      ...(inspected.owner ? { owner: inspected.owner } : {}),
      ...(inspected.lockedAt ? { lockedAt: inspected.lockedAt } : {}),
      modified: inspected.modified,
      missing: inspected.missing,
      forceRecommended: inspected.forceRecommended,
      warnings: inspected.warnings,
    };
  }

  async unlock(
    token: string,
    force: boolean,
    signal?: AbortSignal,
    authentication?: NodeJS.ProcessEnv,
  ): Promise<LfsUnlockResult> {
    const plan = this.unlockPlans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError(
        'STALE_LFS_UNLOCK',
        'Review releasing the LFS lock again before continuing',
      );
    this.unlockPlans.delete(this.repo.id);
    const inspected = await this.inspectUnlock(
      plan.remote,
      { path: plan.path, lockId: plan.lockId },
      signal,
    ).catch((error: unknown) => {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    });
    if (inspected.fingerprint !== plan.fingerprint)
      throw new GitError(
        'STALE_LFS_UNLOCK',
        'Repository files or LFS configuration changed. Review releasing this lock again.',
      );
    try {
      const result = await this.run(
        [
          ...inspected.target.transferArgs,
          ...inspected.target.tls.flatMap((key) => ['-c', `${key}=true`]),
          ...inspected.target.endpointArgs,
          'lfs',
          'unlock',
          '--json',
          `--remote=${plan.remote}`,
          ...(force ? ['--force'] : []),
          ...(plan.lockId ? [`--id=${plan.lockId}`] : ['--', plan.path!]),
        ],
        {
          signal,
          readOnly: false,
          timeoutMs: 180000,
          maxBytes: 8 * 1024 * 1024,
          env: { ...authentication, GIT_ALLOW_PROTOCOL: 'http:https:ssh' },
        },
      );
      parseUnlockActionOutput(result.stdout);
    } catch (error) {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    }
    let serverLocks;
    let refreshWarning: string | undefined;
    try {
      serverLocks = await this.locks(plan.remote, signal, authentication);
    } catch (error) {
      if (signal?.aborted || (error instanceof GitError && error.code === 'CANCELLED')) throw error;
      refreshWarning =
        'Lock was released on the server, but refreshing the lock list failed. Refresh server locks to verify.';
    }
    const state = await lfsState(this.run, signal);
    return lfsUnlockResultSchema.parse({
      unlocked: true,
      state,
      ...(serverLocks ? { serverLocks } : {}),
      ...(refreshWarning ? { refreshWarning } : {}),
    });
  }

  async preview(remote: string, signal?: AbortSignal): Promise<LfsPullPreview> {
    const inspected = await this.inspect(remote, signal).catch((error: unknown) => {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    });
    const token = randomUUID();
    for (const [id, plan] of this.plans) if (plan.expiresAt < Date.now()) this.plans.delete(id);
    if (this.plans.size >= 32) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(this.repo.id, {
      token,
      remote,
      fingerprint: inspected.fingerprint,
      requiresLocalOptIn: inspected.requiresLocalOptIn,
      expiresAt: Date.now() + 600000,
    });
    return {
      token,
      remote,
      endpoint: inspected.endpoint,
      transport: inspected.transport,
      requiresLocalOptIn: inspected.requiresLocalOptIn,
      customTransfers: inspected.customTransfers,
      filters: inspected.filters,
      files: inspected.state.files,
    };
  }

  async pull(
    token: string,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    allowLocal = false,
  ) {
    const plan = this.plans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError('STALE_LFS_PULL', 'Review the LFS download again before continuing');
    const inspected = await this.inspect(plan.remote, signal).catch((error: unknown) => {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    });
    if (inspected.fingerprint !== plan.fingerprint) {
      this.plans.delete(this.repo.id);
      throw new GitError(
        'STALE_LFS_PULL',
        'Repository files or LFS configuration changed. Review the download again',
      );
    }
    this.plans.delete(this.repo.id);
    if (inspected.requiresLocalOptIn && !allowLocal)
      throw new GitError(
        'LFS_LOCAL_TRANSPORT',
        'Enable local-file transport opt-in to download LFS objects from a local path or file:// endpoint',
      );
    const progress = onProgress ? new GitProgressLines(onProgress) : undefined;
    try {
      await this.run(
        [
          ...inspected.transferArgs,
          ...inspected.tls.flatMap((key) => ['-c', `${key}=true`]),
          ...inspected.endpointArgs,
          'lfs',
          'pull',
          '--',
          plan.remote,
        ],
        {
          signal,
          readOnly: false,
          timeoutMs: 180000,
          maxBytes: 8 * 1024 * 1024,
          env: {
            ...authentication,
            GIT_ALLOW_PROTOCOL: allowLocal ? 'file:http:https:ssh' : 'http:https:ssh',
            GIT_LFS_SKIP_DOWNLOAD_ERRORS: '0',
            GIT_LFS_FORCE_PROGRESS: '1',
            GIT_LFS_PROGRESS: '',
          },
          onStdout: progress ? (chunk) => progress.push(chunk) : undefined,
          onStderr: progress ? (chunk) => progress.push(chunk) : undefined,
        },
      );
    } catch (error) {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    } finally {
      progress?.end();
    }
    return lfsState(this.run, signal);
  }
}
