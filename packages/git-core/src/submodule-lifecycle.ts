import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, realpath, rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, sep } from 'node:path';
import {
  submoduleBranchSchema,
  submodulePathSchema,
  submoduleUrlSchema,
  type Repository,
  type SubmoduleAddPreview,
  type SubmoduleRemovePreview,
  type SubmoduleTransport,
} from '@openkraken/ipc-contract';
import { GitError, type RunOptions, type runGit } from './runner.js';
import { Submodules } from './submodules.js';
import { GitProgressLines, redactGitMessage } from './progress.js';
import { transportError, validateUrl } from './remotes.js';
import { NulDecoder } from './parsers.js';

type Run = (args: string[], options: RunOptions) => ReturnType<typeof runGit>;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

const OPERATION_MARKERS = [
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
];

function utf8(bytes: Buffer) {
  const value = bytes.toString('utf8');
  if (!Buffer.from(value).equals(bytes))
    throw new GitError('SUBMODULE_ENCODING', 'Submodule paths and configuration must use UTF-8');
  return value;
}

function safeRelativeSegments(value: string, code = 'SUBMODULE_PATH') {
  const segments = value.split('/');
  if (
    !value ||
    isAbsolute(value) ||
    value.startsWith('-') ||
    value.endsWith('/') ||
    value.includes('\0') ||
    value.includes('\\') ||
    value.includes(':') ||
    segments.length > 128 ||
    segments.some((part) => !part || ['.', '..', '.git'].includes(part.toLowerCase()))
  )
    throw new GitError(code, 'Submodule path must stay inside its parent checkout');
  return segments;
}

function safeModuleNameSegments(name: string) {
  const segments = name.split('/');
  if (
    !name ||
    isAbsolute(name) ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.includes('\0') ||
    name.includes('\\') ||
    segments.length > 128 ||
    segments.some((part) => !part || part === '.' || part === '..')
  )
    throw new GitError(
      'SUBMODULE_METADATA',
      'Stored submodule metadata name is invalid or escapes the repository Git directory',
    );
  return segments;
}

export function classifySubmoduleUrl(value: string): {
  transport: SubmoduleTransport;
  requiresLocalOptIn: boolean;
} {
  submoduleUrlSchema.parse(value);
  validateUrl(value);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new GitError('INVALID_REMOTE_URL', 'Enter a valid submodule repository URL');
    }
    if (parsed.protocol === 'file:') return { transport: 'file', requiresLocalOptIn: true };
    if (!parsed.hostname)
      throw new GitError('INVALID_REMOTE_URL', 'Enter a submodule URL with a valid host');
    if (parsed.protocol === 'https:') return { transport: 'https', requiresLocalOptIn: false };
    if (parsed.protocol === 'http:') return { transport: 'http', requiresLocalOptIn: false };
    if (parsed.protocol === 'ssh:') return { transport: 'ssh', requiresLocalOptIn: false };
    if (parsed.protocol === 'git:') return { transport: 'git', requiresLocalOptIn: false };
    throw new GitError(
      'INVALID_REMOTE_URL',
      'Use HTTPS, HTTP, SSH, Git, file://, or an absolute local repository path',
    );
  }
  if (isAbsolute(value)) return { transport: 'file', requiresLocalOptIn: true };
  if (
    !(process.platform === 'win32' && /^[A-Za-z]:[\\/]/.test(value)) &&
    /^(?:[^/:\s@]+@)?[A-Za-z0-9][A-Za-z0-9.-]*:[^\s:][^\s]*$/.test(value)
  )
    return { transport: 'ssh', requiresLocalOptIn: false };
  throw new GitError(
    'INVALID_REMOTE_URL',
    'Use HTTPS, HTTP, SSH, Git, file://, or an absolute local repository path',
  );
}

async function checkPendingOperations(gitDir: string, message: string) {
  const names = await readdir(gitDir);
  if (OPERATION_MARKERS.some((name) => names.includes(name)))
    throw new GitError('SUBMODULE_OPERATION', message);
}

async function inspectGitmodulesFile(repoPath: string) {
  const path = join(repoPath, '.gitmodules');
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024)
      throw new GitError(
        'SUBMODULE_CONFIG',
        'Submodule configuration (.gitmodules) must be a regular file up to 1 MiB',
      );
    return [info.dev, info.ino, info.mode, info.size, info.mtimeMs, info.ctimeMs];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function resolveContainedModuleDir(
  baseGitDir: string,
  moduleName: string,
): Promise<{ root: string; target: string } | null> {
  const segments = safeModuleNameSegments(moduleName);
  const modulesRoot = join(baseGitDir, 'modules');
  let rootInfo;
  try {
    rootInfo = await lstat(modulesRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory())
    throw new GitError(
      'SUBMODULE_METADATA',
      'Stored submodule metadata directory must not be a symbolic link',
    );
  const canonicalRoot = await realpath(modulesRoot);
  let cursor = modulesRoot;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    let info;
    try {
      info = await lstat(cursor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new GitError(
        'SUBMODULE_METADATA',
        'Stored submodule metadata must not use symbolic links or non-directory paths',
      );
  }
  const canonicalTarget = await realpath(cursor);
  if (canonicalTarget === canonicalRoot || !canonicalTarget.startsWith(canonicalRoot + sep))
    throw new GitError(
      'SUBMODULE_METADATA',
      'Stored submodule metadata path escapes the repository Git directory',
    );
  return { root: canonicalRoot, target: canonicalTarget };
}

async function assertNoSymlinksUnder(dir: string, signal?: AbortSignal) {
  let visited = 0;
  const walk = async (current: string, depth: number): Promise<void> => {
    if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
    if (++visited > 10000 || depth > 32)
      throw new GitError('SUBMODULE_LIMIT', 'Stored submodule metadata is too large to review');
    const info = await lstat(current);
    if (info.isSymbolicLink())
      throw new GitError(
        'SUBMODULE_METADATA',
        'Repair symbolic links in stored submodule metadata before removing this submodule',
      );
    if (!info.isDirectory()) return;
    for (const name of await readdir(current)) await walk(join(current, name), depth + 1);
  };
  await walk(dir, 0);
}

export interface SubmoduleAddPlan {
  token: string;
  url: string;
  path: string;
  branch?: string;
  requiresLocalOptIn: boolean;
  fingerprint: string;
  expiresAt: number;
}

export class SubmoduleAdd {
  constructor(
    private repo: Repository,
    private run: Run,
    private plans: Map<string, SubmoduleAddPlan>,
  ) {}

  private async inspect(
    input: { url: string; path: string; branch?: string },
    signal?: AbortSignal,
  ) {
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Open a working checkout before adding a submodule');
    const url = submoduleUrlSchema.parse(input.url);
    const path = submodulePathSchema.parse(input.path);
    const branch = input.branch ? submoduleBranchSchema.parse(input.branch) : undefined;
    const { transport, requiresLocalOptIn } = classifySubmoduleUrl(url);
    const segments = safeRelativeSegments(path);
    if (branch) {
      const check = await this.run(['check-ref-format', '--branch', branch], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 128],
        maxBytes: 4096,
      });
      if (check.exitCode) throw new GitError('INVALID_REF', 'Choose a valid submodule branch name');
    }
    await checkPendingOperations(
      this.repo.gitDir,
      'Finish the pending Git operation or index write before adding a submodule',
    );
    const gitmodulesMeta = await inspectGitmodulesFile(this.repo.path);
    const existingState = await new Submodules(this.repo, this.run).list(signal);
    const index = await this.run(['ls-files', '--stage', '-z'], {
      cwd: this.repo.path,
      signal,
      maxBytes: 16 * 1024 * 1024,
    });
    const decoder = new NulDecoder((record) => {
      const tab = record.indexOf(9);
      const fields = /^([0-7]{6}) ([0-9a-f]{40}(?:[0-9a-f]{24})?) ([0-3])$/.exec(
        record.subarray(0, tab).toString('ascii'),
      );
      if (tab < 0 || !fields)
        throw new GitError('SUBMODULE_INDEX', 'Git returned invalid index entries');
      if (fields[3] !== '0')
        throw new GitError(
          'SUBMODULE_NOT_READY',
          'Resolve index conflicts before adding a submodule',
        );
      const tracked = utf8(record.subarray(tab + 1));
      if (tracked === path || tracked.startsWith(`${path}/`) || path.startsWith(`${tracked}/`))
        throw new GitError(
          'SUBMODULE_PATH_OCCUPIED',
          `Destination path ${path} is already tracked in this repository`,
        );
    });
    decoder.push(index.stdout);
    decoder.finish();
    if (gitmodulesMeta) {
      const declared = await this.run(
        [
          'config',
          '--null',
          '--no-includes',
          '--file',
          join(this.repo.path, '.gitmodules'),
          '--get-regexp',
          '^submodule\\..*\\.path$',
        ],
        { cwd: this.repo.path, signal, maxBytes: 1024 * 1024, allowedExitCodes: [0, 1] },
      );
      for (const record of utf8(declared.stdout).split('\0').filter(Boolean)) {
        const split = record.indexOf('\n');
        const declaredPath = split < 0 ? '' : record.slice(split + 1);
        if (
          declaredPath === path ||
          declaredPath.startsWith(`${path}/`) ||
          path.startsWith(`${declaredPath}/`)
        )
          throw new GitError(
            'SUBMODULE_PATH_OCCUPIED',
            `Destination path ${path} is already declared in .gitmodules`,
          );
      }
    }
    let parentCursor = this.repo.path;
    for (let i = 0; i < segments.length - 1; i++) {
      parentCursor = join(parentCursor, segments[i]!);
      try {
        const info = await lstat(parentCursor);
        if (info.isSymbolicLink() || !info.isDirectory())
          throw new GitError(
            'SUBMODULE_PATH',
            'Destination parent path must be a real directory without symbolic links',
          );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
        throw error;
      }
    }
    const targetPath = join(this.repo.path, ...segments);
    try {
      await lstat(targetPath);
      throw new GitError(
        'SUBMODULE_PATH_EXISTS',
        `Destination path ${path} already exists in this checkout`,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    for (const baseGitDir of new Set([this.repo.gitDir, this.repo.commonDir])) {
      const existingModule = await resolveContainedModuleDir(baseGitDir, path);
      if (existingModule)
        throw new GitError(
          'SUBMODULE_METADATA_EXISTS',
          `Stored Git metadata already exists for ${path}. Clean it up or choose another destination path.`,
        );
    }
    const config = await this.run(['config', '--null', '--list'], {
      cwd: this.repo.path,
      signal,
      maxBytes: 2 * 1024 * 1024,
    });
    const tls = new Set<string>();
    const sources: SubmoduleAddPreview['sources'] = [];
    for (const record of config.stdout.toString('utf8').split('\0').filter(Boolean)) {
      const split = record.indexOf('\n');
      const key = split < 0 ? record : record.slice(0, split);
      const value = split < 0 ? '' : record.slice(split + 1);
      if (/^http\..*\.sslverify$/i.test(key)) tls.add(key);
      if (/^url\..*\.insteadof$/i.test(key) || /^remote\..*\.url$/i.test(key)) {
        sources.push({
          repository: this.repo.gitDir,
          setting: redactGitMessage(key),
          value: redactGitMessage(value),
        });
        if (sources.length > 2048)
          throw new GitError('SUBMODULE_LIMIT', 'Too many Git URL settings to review');
      }
    }
    if ([...tls].join('').length > 65536 || tls.size > 256)
      throw new GitError('SUBMODULE_LIMIT', 'Too many URL-specific TLS settings to enforce');
    const head = (
      await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 4096,
      })
    ).stdout
      .toString('utf8')
      .trim();
    return {
      url,
      path,
      branch,
      transport,
      requiresLocalOptIn,
      sources,
      tls: [...tls],
      fingerprint: hash(
        JSON.stringify([
          url,
          path,
          branch ?? null,
          transport,
          head,
          existingState.revision,
          gitmodulesMeta,
          hash(index.stdout),
          hash(config.stdout),
        ]),
      ),
    };
  }

  async preview(
    input: { url: string; path: string; branch?: string },
    signal?: AbortSignal,
  ): Promise<SubmoduleAddPreview> {
    const inspected = await this.inspect(input, signal);
    const token = randomUUID();
    for (const [id, plan] of this.plans) if (plan.expiresAt < Date.now()) this.plans.delete(id);
    if (this.plans.size >= 32) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(this.repo.id, {
      token,
      url: inspected.url,
      path: inspected.path,
      branch: inspected.branch,
      requiresLocalOptIn: inspected.requiresLocalOptIn,
      fingerprint: inspected.fingerprint,
      expiresAt: Date.now() + 600000,
    });
    return {
      token,
      url: redactGitMessage(inspected.url),
      path: inspected.path,
      ...(inspected.branch ? { branch: inspected.branch } : {}),
      transport: inspected.transport,
      requiresLocalOptIn: inspected.requiresLocalOptIn,
      sources: inspected.sources,
    };
  }

  async add(
    token: string,
    allowLocal: boolean,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
  ) {
    const plan = this.plans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError(
        'STALE_SUBMODULE_ADD',
        'Review adding this submodule again before continuing',
      );
    this.plans.delete(this.repo.id);
    const inspected = await this.inspect(
      { url: plan.url, path: plan.path, branch: plan.branch },
      signal,
    );
    if (inspected.fingerprint !== plan.fingerprint)
      throw new GitError(
        'STALE_SUBMODULE_ADD',
        'Repository or Git configuration changed. Review adding this submodule again.',
      );
    if (inspected.requiresLocalOptIn && !allowLocal)
      throw new GitError(
        'SUBMODULE_LOCAL_TRANSPORT',
        'Enable local-file transport opt-in to add a submodule from a local path or file:// URL',
      );
    const progress = onProgress ? new GitProgressLines(onProgress) : undefined;
    try {
      await this.run(
        [
          ...inspected.tls.flatMap((key) => ['-c', `${key}=true`]),
          'submodule',
          'add',
          ...(plan.branch ? ['-b', plan.branch] : []),
          '--',
          plan.url,
          plan.path,
        ],
        {
          cwd: this.repo.path,
          signal,
          readOnly: false,
          timeoutMs: 180000,
          maxBytes: 8 * 1024 * 1024,
          env: {
            ...authentication,
            GIT_ALLOW_PROTOCOL: allowLocal ? 'file:https:http:ssh:git' : 'https:http:ssh:git',
            GIT_PROTOCOL_FROM_USER: '0',
          },
          onStderr: progress ? (chunk) => progress.push(chunk) : undefined,
        },
      );
    } catch (error) {
      if (error instanceof GitError) throw transportError(error);
      throw error;
    } finally {
      progress?.end();
    }
    return new Submodules(this.repo, this.run).list(signal);
  }
}

export interface SubmoduleRemovePlan {
  token: string;
  submoduleId: string;
  path: string;
  name: string;
  initialized: boolean;
  registered: boolean;
  moduleDirs: { root: string; target: string }[];
  fingerprint: string;
  expiresAt: number;
}

export class SubmoduleRemove {
  constructor(
    private repo: Repository,
    private run: Run,
    private plans: Map<string, SubmoduleRemovePlan>,
  ) {}

  private async inspect(submoduleId: string, expectedRevision?: string, signal?: AbortSignal) {
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Open a working checkout before removing a submodule');
    const state = await new Submodules(this.repo, this.run).list(signal);
    if (expectedRevision !== undefined && state.revision !== expectedRevision)
      throw new GitError('STALE_SUBMODULES', 'Submodules changed. Refresh the list and try again.');
    const entry = state.entries.find((candidate) => candidate.id === submoduleId);
    if (!entry) throw new GitError('SUBMODULE_NOT_FOUND', 'This submodule is not registered');
    if (entry.depth !== 0)
      throw new GitError(
        'SUBMODULE_NESTED_REMOVE',
        'Open the parent submodule checkout to remove a nested submodule',
      );
    const segments = safeRelativeSegments(entry.path);
    const moduleName = entry.name ?? entry.path;
    safeModuleNameSegments(moduleName);
    const moduleDirsMap = new Map<string, { root: string; target: string }>();
    for (const baseGitDir of new Set([this.repo.gitDir, this.repo.commonDir])) {
      const located = await resolveContainedModuleDir(baseGitDir, moduleName);
      if (located) moduleDirsMap.set(located.target, located);
    }
    const moduleDirs = [...moduleDirsMap.values()];
    for (const dir of moduleDirs) await assertNoSymlinksUnder(dir.target, signal);
    if (entry.state === 'conflict' || entry.state === 'unavailable')
      throw new GitError(
        'SUBMODULE_NOT_READY',
        `Resolve or repair ${entry.path} before removing this submodule`,
      );
    await checkPendingOperations(
      this.repo.gitDir,
      'Finish the pending Git operation or index write before removing a submodule',
    );
    const gitmodulesMeta = await inspectGitmodulesFile(this.repo.path);
    const parentIndex = await this.run(['ls-files', '--stage', '-z'], {
      cwd: this.repo.path,
      signal,
      maxBytes: 16 * 1024 * 1024,
    });
    const indexStages = new NulDecoder((record) => {
      const tab = record.indexOf(9);
      const fields = /^([0-7]{6}) ([0-9a-f]{40}(?:[0-9a-f]{24})?) ([0-3])$/.exec(
        record.subarray(0, tab).toString('ascii'),
      );
      if (tab < 0 || !fields)
        throw new GitError('SUBMODULE_INDEX', 'Git returned invalid index entries');
      if (fields[3] !== '0')
        throw new GitError(
          'SUBMODULE_NOT_READY',
          'Resolve index conflicts before removing a submodule',
        );
    });
    indexStages.push(parentIndex.stdout);
    indexStages.finish();
    const parentStaged = await this.run(
      ['--literal-pathspecs', 'diff', '--cached', '--quiet', '--no-ext-diff', '--', entry.path],
      { cwd: this.repo.path, signal, allowedExitCodes: [0, 1] },
    );
    if (parentStaged.exitCode)
      throw new GitError(
        'SUBMODULE_STAGED',
        `Commit or unstage changes to ${entry.path} in the parent repository before removing it`,
      );
    const checkoutPath = join(this.repo.path, ...segments);
    const gitDirs = new Set<string>();
    const text = async (cwd: string, args: string[], allowedExitCodes?: number[]) =>
      (await this.run(args, { cwd, signal, maxBytes: 2 * 1024 * 1024, allowedExitCodes })).stdout
        .toString('utf8')
        .replace(/\n$/, '');
    let cursor = this.repo.path;
    let checkoutExists = true;
    for (const part of segments) {
      cursor = join(cursor, part);
      try {
        const info = await lstat(cursor);
        if (info.isSymbolicLink() || !info.isDirectory())
          throw new GitError(
            'SUBMODULE_PATH',
            'Submodule folder must not contain symbolic links or non-directory entries',
          );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          checkoutExists = false;
          break;
        }
        throw error;
      }
    }
    if (entry.initialized) {
      if (!checkoutExists)
        throw new GitError('SUBMODULE_NOT_READY', `Repair ${entry.path} before removing it`);
      const metadata = await lstat(join(checkoutPath, '.git'));
      if (metadata.isSymbolicLink() || (!metadata.isFile() && !metadata.isDirectory()))
        throw new GitError('SUBMODULE_PATH', 'Submodule Git metadata must not be a symbolic link');
      const canonicalCheckout = await realpath(checkoutPath);
      const top = await realpath(await text(checkoutPath, ['rev-parse', '--show-toplevel']));
      if (top !== canonicalCheckout)
        throw new GitError('SUBMODULE_REPLACED', 'This folder resolves to another checkout');
      const canonicalGitDir = await realpath(
        await text(checkoutPath, ['rev-parse', '--absolute-git-dir']),
      );
      if (canonicalGitDir === this.repo.gitDir || canonicalGitDir === this.repo.commonDir)
        throw new GitError('SUBMODULE_CYCLE', 'Submodule points back to its parent repository');
      gitDirs.add(canonicalGitDir);
      const status = await this.run(
        [
          'status',
          '--porcelain=v2',
          '-z',
          '--untracked-files=all',
          '--ignored=matching',
          '--ignore-submodules=none',
        ],
        { cwd: canonicalCheckout, signal, maxBytes: 8 * 1024 * 1024 },
      );
      if (status.stdout.length)
        throw new GitError(
          'SUBMODULE_NOT_CLEAN',
          `Commit, stash or move changed, untracked, ignored or nested-submodule files in ${entry.path} before removing it`,
        );
    } else if (checkoutExists) {
      const remaining = await readdir(checkoutPath);
      if (remaining.length)
        throw new GitError(
          'SUBMODULE_NOT_CLEAN',
          `Move or remove remaining files in ${entry.path} before removing this submodule`,
        );
    }
    for (const dir of moduleDirs) gitDirs.add(dir.target);
    // Inspect nested stored modules inside this submodule as well.
    let scanned = 0;
    const visitStored = async (dir: string, depth: number): Promise<void> => {
      if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
      if (++scanned > 10000 || depth > 32)
        throw new GitError('SUBMODULE_LIMIT', 'Stored submodule metadata is too large to review');
      let info;
      try {
        info = await lstat(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      if (info.isSymbolicLink())
        throw new GitError(
          'SUBMODULE_METADATA',
          'Repair symbolic links in stored submodule metadata before removing this submodule',
        );
      if (!info.isDirectory()) return;
      const names = await readdir(dir);
      if (names.includes('HEAD') && (names.includes('config') || names.includes('commondir'))) {
        gitDirs.add(dir);
        if (gitDirs.size > 256)
          throw new GitError('SUBMODULE_LIMIT', 'Too many nested submodule repositories to review');
        await visitStored(join(dir, 'modules'), depth + 1);
        await visitStored(join(dir, 'worktrees'), depth + 1);
      } else for (const name of names) await visitStored(join(dir, name), depth + 1);
    };
    for (const dir of [...gitDirs]) await visitStored(join(dir, 'modules'), 0);
    const gitDirFingerprints: string[] = [];
    for (const gitDir of gitDirs) {
      await checkPendingOperations(
        gitDir,
        `Finish the pending Git operation in ${entry.path} before removing it`,
      );
      const prefix = [`--git-dir=${gitDir}`, `--work-tree=${this.repo.path}`];
      const subIndex = await this.run([...prefix, 'ls-files', '--stage', '-z'], {
        cwd: this.repo.path,
        signal,
        maxBytes: 16 * 1024 * 1024,
      });
      const flags = new NulDecoder((record) => {
        const flag = record[0];
        if (flag === 83 || (flag !== undefined && flag >= 97 && flag <= 122))
          throw new GitError(
            'SUBMODULE_INDEX_FLAGS',
            `Clear skip-worktree and assume-unchanged flags in ${entry.path} before removing it`,
          );
      });
      await this.run([...prefix, 'ls-files', '-v', '-z'], {
        cwd: this.repo.path,
        signal,
        maxBytes: 16 * 1024 * 1024,
        onStdout: (chunk) => flags.push(chunk),
      });
      flags.finish();
      const staged = await this.run([...prefix, 'diff', '--cached', '--quiet', '--no-ext-diff'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
      });
      if (staged.exitCode)
        throw new GitError(
          'SUBMODULE_STAGED',
          `Commit or preserve staged changes in ${entry.path} before removing it`,
        );
      const head = await text(
        this.repo.path,
        [...prefix, 'rev-parse', '--verify', '--quiet', 'HEAD'],
        [0, 1],
      );
      if (
        head &&
        !(await text(this.repo.path, [
          ...prefix,
          'for-each-ref',
          `--contains=${head}`,
          '--format=%(refname)',
          'refs/heads',
          'refs/tags',
          'refs/remotes',
        ]))
      )
        throw new GitError(
          'SUBMODULE_UNREFERENCED',
          `Create a branch or tag at ${head} before removing ${entry.path}`,
        );
      gitDirFingerprints.push(hash(JSON.stringify([gitDir, head, hash(subIndex.stdout)])));
    }
    const localConfig = await this.run(['config', '--local', '--null', '--list'], {
      cwd: this.repo.path,
      signal,
      maxBytes: 2 * 1024 * 1024,
      allowedExitCodes: [0, 1],
    });
    const sectionPrefix = `submodule.${moduleName}.`;
    const registered = localConfig.stdout
      .toString('utf8')
      .split('\0')
      .some((record) => {
        const split = record.indexOf('\n');
        const key = split < 0 ? record : record.slice(0, split);
        return key.startsWith(sectionPrefix);
      });
    return {
      entry,
      moduleName,
      registered,
      moduleDirs,
      fingerprint: hash(
        JSON.stringify([
          state.revision,
          entry.id,
          entry.path,
          moduleName,
          registered,
          gitmodulesMeta,
          hash(parentIndex.stdout),
          hash(localConfig.stdout),
          moduleDirs.map((dir) => dir.target),
          gitDirFingerprints,
        ]),
      ),
    };
  }

  async preview(
    submoduleId: string,
    revision: string,
    signal?: AbortSignal,
  ): Promise<SubmoduleRemovePreview> {
    const inspected = await this.inspect(submoduleId, revision, signal);
    const token = randomUUID();
    for (const [id, plan] of this.plans) if (plan.expiresAt < Date.now()) this.plans.delete(id);
    if (this.plans.size >= 32) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(this.repo.id, {
      token,
      submoduleId: inspected.entry.id,
      path: inspected.entry.path,
      name: inspected.moduleName,
      initialized: inspected.entry.initialized,
      registered: inspected.registered,
      moduleDirs: inspected.moduleDirs,
      fingerprint: inspected.fingerprint,
      expiresAt: Date.now() + 600000,
    });
    return {
      token,
      submoduleId: inspected.entry.id,
      path: inspected.entry.path,
      ...(inspected.entry.name ? { name: inspected.entry.name } : {}),
      ...(inspected.entry.url ? { url: redactGitMessage(inspected.entry.url) } : {}),
      initialized: inspected.entry.initialized,
      ...(inspected.moduleDirs[0] ? { moduleGitDir: inspected.moduleDirs[0].target } : {}),
      hasStoredMetadata: inspected.moduleDirs.length > 0,
    };
  }

  async remove(token: string, signal?: AbortSignal) {
    const plan = this.plans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError(
        'STALE_SUBMODULE_REMOVE',
        'Review removing this submodule again before continuing',
      );
    this.plans.delete(this.repo.id);
    const inspected = await this.inspect(plan.submoduleId, undefined, signal);
    if (inspected.fingerprint !== plan.fingerprint)
      throw new GitError(
        'STALE_SUBMODULE_REMOVE',
        'Submodules or repository state changed. Review removing this submodule again.',
      );
    if (plan.initialized || plan.registered) {
      await this.run(['--literal-pathspecs', 'submodule', 'deinit', '--', plan.path], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
        timeoutMs: 180000,
        maxBytes: 8 * 1024 * 1024,
        env: { GIT_ALLOW_PROTOCOL: '' },
      });
    }
    await this.run(['--literal-pathspecs', 'rm', '--', plan.path], {
      cwd: this.repo.path,
      signal,
      readOnly: false,
      timeoutMs: 180000,
      maxBytes: 8 * 1024 * 1024,
      env: { GIT_ALLOW_PROTOCOL: '' },
    });
    // Git's submodule matching treats wildcard characters in names specially; unset any residual keys.
    const sectionPrefix = `submodule.${plan.name}.`;
    const unsetSectionKeys = async (configArgs: string[]) => {
      const listed = await this.run(['config', ...configArgs, '--null', '--list'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 2 * 1024 * 1024,
      });
      const keys = new Set<string>();
      for (const record of listed.stdout.toString('utf8').split('\0').filter(Boolean)) {
        const split = record.indexOf('\n');
        const key = split < 0 ? record : record.slice(0, split);
        if (key.startsWith(sectionPrefix)) keys.add(key);
      }
      for (const key of keys) {
        await this.run(['config', ...configArgs, '--unset-all', key], {
          cwd: this.repo.path,
          signal,
          readOnly: false,
          allowedExitCodes: [0, 5],
          maxBytes: 65536,
        });
      }
      return keys.size > 0;
    };
    await unsetSectionKeys(['--local']);
    const gitmodulesPath = join(this.repo.path, '.gitmodules');
    if (await inspectGitmodulesFile(this.repo.path)) {
      const removedFromGitmodules = await unsetSectionKeys([
        '--no-includes',
        '--file',
        gitmodulesPath,
      ]);
      if (removedFromGitmodules) {
        await this.run(['add', '--', '.gitmodules'], {
          cwd: this.repo.path,
          signal,
          readOnly: false,
          maxBytes: 65536,
        });
      }
    }
    // Re-verify containment inside <gitDir>/modules/ right before deleting stored metadata.
    for (const baseGitDir of new Set([this.repo.gitDir, this.repo.commonDir])) {
      const verified = await resolveContainedModuleDir(baseGitDir, plan.name);
      if (!verified) continue;
      await assertNoSymlinksUnder(verified.target, signal);
      await rm(verified.target, { recursive: true, force: false });
      let parent = dirname(verified.target);
      while (parent !== verified.root && parent.startsWith(verified.root + sep)) {
        try {
          await rmdir(parent);
        } catch {
          break;
        }
        parent = dirname(parent);
      }
    }
    return new Submodules(this.repo, this.run).list(signal);
  }
}
