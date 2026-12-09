import { execFile, type ChildProcess } from 'node:child_process';
import { constants } from 'node:fs';
import { access, chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  externalDiffLabels,
  externalDiffPresetIds,
  externalEditorLabels,
  externalEditorPresetIds,
  type DetectedExternalTool,
  type ExternalDiffPresetId,
  type ExternalDiffSelection,
  type ExternalEditorPresetId,
  type ExternalEditorSelection,
  type ExternalToolsSettings,
} from '@openkraken/ipc-contract';

const execFileAsync = promisify(execFile);

export type ExecutableChecker = (candidate: string) => Promise<boolean>;

async function defaultExecutableChecker(
  candidate: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    if (platform !== 'win32') await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Finds an executable on the provided PATH without invoking a shell. */
export async function findExecutableOnPath(
  command: string,
  envPath: string = process.env.PATH ?? '',
  platform: NodeJS.Platform = process.platform,
  checker?: ExecutableChecker,
): Promise<string | null> {
  if (!command || /[\\/\0]/.test(command)) return null;
  const check = checker ?? ((candidate: string) => defaultExecutableChecker(candidate, platform));
  const delimiter = platform === 'win32' ? ';' : ':';
  const dirs = envPath
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  const candidates =
    platform === 'win32'
      ? command.toLowerCase().endsWith('.exe')
        ? [command]
        : [`${command}.exe`, command]
      : [command];
  for (const dir of dirs) {
    for (const name of candidates) {
      const fullPath = join(dir, name);
      if (await check(fullPath)) return fullPath;
    }
  }
  return null;
}

const editorCommands: Record<ExternalEditorPresetId, string> = {
  code: 'code',
  codium: 'codium',
  cursor: 'cursor',
  zed: 'zed',
  subl: 'subl',
  nvim: 'nvim',
  vim: 'vim',
  kate: 'kate',
  gedit: 'gedit',
};

const diffCommands: Record<ExternalDiffPresetId, string> = {
  'git-difftool': 'git',
  meld: 'meld',
  kdiff3: 'kdiff3',
  bcompare: 'bcompare',
  code: 'code',
  codium: 'codium',
  cursor: 'cursor',
  vimdiff: 'vimdiff',
  opendiff: 'opendiff',
};

export async function detectExternalTools(options?: {
  envPath?: string;
  platform?: NodeJS.Platform;
  checker?: ExecutableChecker;
}): Promise<{ editors: DetectedExternalTool[]; diffTools: DetectedExternalTool[] }> {
  const envPath = options?.envPath ?? process.env.PATH ?? '';
  const platform = options?.platform ?? process.platform;
  const checker = options?.checker;

  const editors = await Promise.all(
    externalEditorPresetIds.map(async (id): Promise<DetectedExternalTool> => {
      const found = await findExecutableOnPath(editorCommands[id], envPath, platform, checker);
      return {
        id,
        label: externalEditorLabels[id],
        command: found ?? editorCommands[id],
        available: found !== null,
      };
    }),
  );

  const diffTools = await Promise.all(
    externalDiffPresetIds.map(async (id): Promise<DetectedExternalTool> => {
      const found = await findExecutableOnPath(diffCommands[id], envPath, platform, checker);
      return {
        id,
        label: externalDiffLabels[id],
        command: found ?? diffCommands[id],
        available: found !== null,
      };
    }),
  );

  return { editors, diffTools };
}

/** Validates a custom executable chosen via the native file picker. */
export async function validateCustomExecutable(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  if (!filePath || filePath.length > 4096 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(filePath))
    throw new Error('Selected executable path is invalid.');
  if (!isAbsolute(filePath)) throw new Error('Custom executable must be an absolute path.');
  let info;
  try {
    info = await stat(filePath);
  } catch {
    throw new Error('Selected executable does not exist.');
  }
  if (platform === 'darwin' && filePath.endsWith('.app') && info.isDirectory()) return filePath;
  if (!info.isFile()) throw new Error('Selected custom tool must be an executable file.');
  if (platform !== 'win32') {
    try {
      await access(filePath, constants.X_OK);
    } catch {
      throw new Error('Selected custom tool is not executable.');
    }
  }
  return filePath;
}

/** Strictly decodes and validates a repo-relative base64 path against `repoPath`. */
export function resolveRepoRelativePath(
  repoPath: string,
  pathBytes: string,
  platform: NodeJS.Platform = process.platform,
): { relPath: string; absPath: string } {
  const raw = Buffer.from(pathBytes, 'base64');
  if (raw.length === 0 || raw.toString('base64') !== pathBytes || raw.includes(0))
    throw new Error('Invalid repository-relative file path.');
  const relPath = raw.toString('utf8');
  if (!Buffer.from(relPath, 'utf8').equals(raw) || relPath.length > 4096)
    throw new Error('External tools require a valid UTF-8 file path.');
  if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(relPath))
    throw new Error('File path contains disallowed control characters.');
  if (relPath.startsWith('/') || (platform !== 'win32' && relPath.includes('\\')))
    throw new Error('File path must be repository-relative.');
  const segments = relPath.split('/');
  if (
    segments.some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')
  )
    throw new Error('File path must stay inside the repository working tree.');
  const absRepo = resolve(repoPath);
  const absPath = resolve(absRepo, ...segments);
  const prefix = absRepo.endsWith(sep) ? absRepo : `${absRepo}${sep}`;
  if (!absPath.startsWith(prefix)) throw new Error('File path escapes the repository directory.');
  return { relPath, absPath };
}

export interface ProcessInvocation {
  command: string;
  args: string[];
}

export function buildEditorInvocation(
  executable: string,
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): ProcessInvocation {
  if (platform === 'darwin' && executable.endsWith('.app'))
    return { command: '/usr/bin/open', args: ['-a', executable, '--args', targetPath] };
  return { command: executable, args: [targetPath] };
}

export function buildDiffInvocation(
  presetId: ExternalDiffPresetId | 'custom',
  executable: string,
  leftPath: string,
  rightPath: string,
  platform: NodeJS.Platform = process.platform,
): ProcessInvocation {
  const toolArgs =
    presetId === 'code' || presetId === 'codium' || presetId === 'cursor'
      ? ['--diff', leftPath, rightPath]
      : [leftPath, rightPath];
  if (platform === 'darwin' && executable.endsWith('.app'))
    return { command: '/usr/bin/open', args: ['-a', executable, '--args', ...toolArgs] };
  return { command: executable, args: toolArgs };
}

export type ProcessLauncher = (
  invocation: ProcessInvocation,
  cwd: string,
) => Promise<Pick<ChildProcess, 'once' | 'unref'> | void>;

async function defaultProcessLauncher(
  invocation: ProcessInvocation,
  cwd: string,
): Promise<ChildProcess> {
  return await new Promise<ChildProcess>((resolveLaunch, rejectLaunch) => {
    const child = execFile(invocation.command, invocation.args, {
      cwd,
      shell: false,
      windowsHide: true,
    });
    child.stdin?.end();
    child.stdout?.resume();
    child.stderr?.resume();
    const onError = (error: NodeJS.ErrnoException) => {
      rejectLaunch(
        new Error(
          `Could not launch external tool (${error.code ?? error.message}). Check your External Tools settings.`,
        ),
      );
    };
    child.once('error', onError);
    child.once('spawn', () => {
      child.off('error', onError);
      child.unref();
      resolveLaunch(child);
    });
  });
}

async function readGitBlob(git: string, repoPath: string, spec: string): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync(git, ['--literal-pathspecs', 'show', spec], {
      cwd: repoPath,
      shell: false,
      encoding: 'buffer',
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  } catch {
    return null;
  }
}

export class ExternalToolsHost {
  private pickedPaths = new Set<string>();
  private tempDirs = new Set<string>();
  private cleanupTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly options: {
      envPath?: () => string;
      platform?: NodeJS.Platform;
      checker?: ExecutableChecker;
      launcher?: ProcessLauncher;
      gitBinary?: () => Promise<string | null>;
    } = {},
  ) {}

  private platform() {
    return this.options.platform ?? process.platform;
  }

  private envPath() {
    return this.options.envPath ? this.options.envPath() : (process.env.PATH ?? '');
  }

  private launcher() {
    return this.options.launcher ?? defaultProcessLauncher;
  }

  async detect() {
    return detectExternalTools({
      envPath: this.envPath(),
      platform: this.platform(),
      checker: this.options.checker,
    });
  }

  /** Registers an executable chosen via a main-process native open dialog. */
  async acceptPickedExecutable(filePath: string): Promise<string> {
    const validated = await validateCustomExecutable(filePath, this.platform());
    this.pickedPaths.add(validated);
    return validated;
  }

  /** Verifies that any custom executable path was picked in main or already saved. */
  async verifySelections(
    editor: ExternalEditorSelection,
    diff: ExternalDiffSelection,
    current: ExternalToolsSettings,
  ) {
    if (editor.kind === 'custom') {
      const savedPath = current.editor.kind === 'custom' ? current.editor.path : null;
      if (editor.path !== savedPath && !this.pickedPaths.has(editor.path))
        throw new Error('Choose a custom editor executable using the native file picker.');
      await validateCustomExecutable(editor.path, this.platform());
    }
    if (diff.kind === 'custom') {
      const savedPath = current.diff.kind === 'custom' ? current.diff.path : null;
      if (diff.path !== savedPath && !this.pickedPaths.has(diff.path))
        throw new Error('Choose a custom diff tool executable using the native file picker.');
      await validateCustomExecutable(diff.path, this.platform());
    }
  }

  private async resolveEditor(
    selection: ExternalEditorSelection,
  ): Promise<{ label: string; executable: string }> {
    const platform = this.platform();
    if (selection.kind === 'custom') {
      const executable = await validateCustomExecutable(selection.path, platform);
      return { label: basename(executable), executable };
    }
    const { editors } = await this.detect();
    if (selection.kind === 'preset') {
      const match = editors.find((item) => item.id === selection.id);
      if (!match?.available)
        throw new Error(
          `${externalEditorLabels[selection.id]} was not found on PATH. Install it or choose another editor in External Tools.`,
        );
      return { label: match.label, executable: match.command };
    }
    const first = editors.find((item) => item.available);
    if (!first)
      throw new Error(
        'No supported external editor was detected on PATH. Choose a custom editor in External Tools.',
      );
    return { label: first.label, executable: first.command };
  }

  private async resolveGit(): Promise<string> {
    if (this.options.gitBinary) {
      const found = await this.options.gitBinary();
      if (found) return found;
    } else if (process.env.OPENKRAKEN_GIT) {
      return process.env.OPENKRAKEN_GIT;
    }
    const found = await findExecutableOnPath(
      'git',
      this.envPath(),
      this.platform(),
      this.options.checker,
    );
    if (!found) throw new Error('Git executable was not found on PATH.');
    return found;
  }

  private async resolveDiffTool(selection: ExternalDiffSelection): Promise<{
    id: ExternalDiffPresetId | 'custom';
    label: string;
    executable: string;
  }> {
    const platform = this.platform();
    if (selection.kind === 'custom') {
      const executable = await validateCustomExecutable(selection.path, platform);
      return { id: 'custom', label: basename(executable), executable };
    }
    const { diffTools } = await this.detect();
    if (selection.kind === 'preset') {
      if (selection.id === 'git-difftool')
        return {
          id: 'git-difftool',
          label: externalDiffLabels['git-difftool'],
          executable: await this.resolveGit(),
        };
      const match = diffTools.find((item) => item.id === selection.id);
      if (!match?.available)
        throw new Error(
          `${externalDiffLabels[selection.id]} was not found on PATH. Install it or choose another diff tool in External Tools.`,
        );
      return { id: selection.id, label: match.label, executable: match.command };
    }
    // Auto mode prefers a dedicated detected diff tool before falling back to git difftool.
    const detected = diffTools.find((item) => item.id !== 'git-difftool' && item.available);
    if (detected)
      return {
        id: detected.id as ExternalDiffPresetId,
        label: detected.label,
        executable: detected.command,
      };
    return {
      id: 'git-difftool',
      label: externalDiffLabels['git-difftool'],
      executable: await this.resolveGit(),
    };
  }

  async openInEditor(
    settings: ExternalToolsSettings,
    repoPath: string,
    pathBytes?: string,
  ): Promise<string> {
    const target = pathBytes
      ? resolveRepoRelativePath(repoPath, pathBytes, this.platform()).absPath
      : resolve(repoPath);
    const { label, executable } = await this.resolveEditor(settings.editor);
    const invocation = buildEditorInvocation(executable, target, this.platform());
    await this.launcher()(invocation, resolve(repoPath));
    return label;
  }

  async openInDiff(
    settings: ExternalToolsSettings,
    repoPath: string,
    pathBytes: string,
    side: 'worktree' | 'index',
  ): Promise<string> {
    const absRepo = resolve(repoPath);
    const { relPath, absPath } = resolveRepoRelativePath(absRepo, pathBytes, this.platform());
    const tool = await this.resolveDiffTool(settings.diff);
    if (tool.id === 'git-difftool') {
      const args = [
        '--literal-pathspecs',
        'difftool',
        '--no-prompt',
        ...(side === 'index' ? ['--cached'] : []),
        '--',
        relPath,
      ];
      await this.launcher()({ command: tool.executable, args }, absRepo);
      return tool.label;
    }

    const git = await this.resolveGit();
    const dir = await mkdtemp(join(tmpdir(), 'openkraken-diff-'));
    if (this.platform() !== 'win32') await chmod(dir, 0o700);
    this.tempDirs.add(dir);

    const safeName = basename(relPath).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
    let leftPath: string;
    let rightPath: string;
    try {
      if (side === 'worktree') {
        leftPath = join(dir, `staged-${safeName}`);
        const stagedContent = (await readGitBlob(git, absRepo, `:0:${relPath}`)) ?? Buffer.alloc(0);
        await writeFile(leftPath, stagedContent, { mode: 0o600 });
        try {
          const info = await stat(absPath);
          if (info.isFile()) {
            rightPath = absPath;
          } else {
            rightPath = join(dir, `working-${safeName}`);
            await writeFile(rightPath, Buffer.alloc(0), { mode: 0o600 });
          }
        } catch {
          rightPath = join(dir, `working-${safeName}`);
          await writeFile(rightPath, Buffer.alloc(0), { mode: 0o600 });
        }
      } else {
        leftPath = join(dir, `head-${safeName}`);
        rightPath = join(dir, `staged-${safeName}`);
        const headContent = (await readGitBlob(git, absRepo, `HEAD:${relPath}`)) ?? Buffer.alloc(0);
        const stagedContent = (await readGitBlob(git, absRepo, `:0:${relPath}`)) ?? Buffer.alloc(0);
        await writeFile(leftPath, headContent, { mode: 0o600 });
        await writeFile(rightPath, stagedContent, { mode: 0o600 });
      }
      const invocation = buildDiffInvocation(
        tool.id,
        tool.executable,
        leftPath,
        rightPath,
        this.platform(),
      );
      const child = await this.launcher()(invocation, absRepo);
      const cleanup = () => {
        if (!this.tempDirs.delete(dir)) return;
        void rm(dir, { recursive: true, force: true }).catch(() => {});
      };
      if (child && typeof child.once === 'function') {
        const delayMs =
          tool.id === 'code' || tool.id === 'codium' || tool.id === 'cursor' ? 15000 : 1000;
        child.once('exit', () => {
          const timer = setTimeout(() => {
            this.cleanupTimers.delete(timer);
            cleanup();
          }, delayMs);
          timer.unref();
          this.cleanupTimers.add(timer);
        });
      }
      return tool.label;
    } catch (error) {
      this.tempDirs.delete(dir);
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async close() {
    for (const timer of this.cleanupTimers) clearTimeout(timer);
    this.cleanupTimers.clear();
    const dirs = [...this.tempDirs];
    this.tempDirs.clear();
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})));
  }
}
