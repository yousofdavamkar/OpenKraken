import { createHash, randomUUID } from 'node:crypto';
import {
  gitFlowFinishOptionsSchema,
  gitFlowInitOptionsSchema,
  gitFlowStartOptionsSchema,
  oidSchema,
  type GitFlowBranch,
  type GitFlowConfig,
  type GitFlowFinishOptions,
  type GitFlowFinishPreview,
  type GitFlowFinishStep,
  type GitFlowInitOptions,
  type GitFlowKind,
  type GitFlowMergeMode,
  type GitFlowStartOptions,
  type GitFlowState,
  type Repository,
} from '@openkraken/ipc-contract';
import { predictMerge } from './merge-prediction.js';
import { inspectOperation } from './operation-state.js';
import { StatusParser } from './parsers.js';
import { redactGitMessage } from './progress.js';
import { GitError, type RunOptions, type runGit } from './runner.js';

type Run = (args: string[], options?: RunOptions) => ReturnType<typeof runGit>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const DEFAULT_PREFIXES = {
  feature: 'feature/',
  release: 'release/',
  hotfix: 'hotfix/',
  support: 'support/',
  versiontag: '',
} as const;

export interface GitFlowFinishPlan {
  token: string;
  fingerprint: string;
  expiresAt: number;
  options: GitFlowFinishOptions;
  config: GitFlowConfig;
  branch: string;
  branchOid: string;
  tagName?: string;
}

export interface GitFlowFinishedResult {
  state: GitFlowState;
  completed: boolean;
  conflicted: boolean;
  summary: string;
}

interface LocalBranch {
  name: string;
  ref: string;
  oid: string;
  current: boolean;
}

function mergeModeLabel(mode: GitFlowMergeMode): string {
  if (mode === 'no-ff') return 'no-fast-forward merge commit';
  if (mode === 'squash') return 'squash merge';
  return 'fast-forward when possible';
}

export class GitFlow {
  constructor(
    private repo: Repository,
    private run: Run,
    private plans: Map<string, GitFlowFinishPlan>,
  ) {}

  private async readLocalConfig(signal?: AbortSignal): Promise<Map<string, string>> {
    const result = await this.run(['config', '--local', '--null', '--get-regexp', '^gitflow\\.'], {
      cwd: this.repo.path,
      signal,
      allowedExitCodes: [0, 1],
      maxBytes: 256 * 1024,
    });
    const entries = new Map<string, string>();
    if (result.exitCode !== 0 || !result.stdout.length) return entries;
    for (const raw of result.stdout.toString('utf8').split('\0')) {
      if (!raw) continue;
      const newline = raw.indexOf('\n');
      if (newline < 0) entries.set(raw, '');
      else entries.set(raw.slice(0, newline), raw.slice(newline + 1));
    }
    return entries;
  }

  private async readLocalBranches(signal?: AbortSignal): Promise<LocalBranch[]> {
    const { stdout } = await this.run(
      ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(HEAD)', 'refs/heads'],
      {
        cwd: this.repo.path,
        signal,
        maxBytes: 4 * 1024 * 1024,
      },
    );
    const branches: LocalBranch[] = [];
    for (const line of stdout.toString('utf8').split('\n')) {
      if (!line) continue;
      const [ref, oid, headFlag] = line.split('\0');
      if (!ref?.startsWith('refs/heads/') || !oid) continue;
      branches.push({
        name: ref.slice('refs/heads/'.length),
        ref,
        oid,
        current: headFlag === '*',
      });
    }
    branches.sort((a, b) => a.name.localeCompare(b.name));
    return branches;
  }

  private async inspectInternal(signal?: AbortSignal) {
    const [configMap, branches, headOidResult, symbolicHeadResult, operation] = await Promise.all([
      this.readLocalConfig(signal),
      this.readLocalBranches(signal),
      this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 1024,
      }),
      this.run(['symbolic-ref', '-q', 'HEAD'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
        maxBytes: 4096,
      }),
      inspectOperation(this.repo.gitDir),
    ]);

    let dirtyTracked = false;
    if (!this.repo.isBare) {
      const parser = new StatusParser();
      await this.run(['status', '--porcelain=v2', '-z', '--untracked-files=no'], {
        cwd: this.repo.path,
        signal,
        maxBytes: 8 * 1024 * 1024,
        onStdout: (chunk) => parser.push(chunk),
      });
      dirtyTracked = parser
        .finish()
        .entries.some((entry) => !['untracked', 'ignored'].includes(entry.kind));
    }

    const branchMap = new Map(branches.map((branch) => [branch.name, branch]));
    const headOid = headOidResult.stdout.toString('utf8').trim();
    const hasCommits = oidSchema.safeParse(headOid).success;
    const headRef = symbolicHeadResult.stdout.toString('utf8').trim();
    const currentBranch = headRef.startsWith('refs/heads/')
      ? headRef.slice('refs/heads/'.length)
      : null;

    const configuredMaster = configMap.get('gitflow.branch.master')?.trim() || '';
    const configuredDevelop = configMap.get('gitflow.branch.develop')?.trim() || '';
    const configPresent = Boolean(configuredMaster && configuredDevelop);

    const suggestedMaster =
      configuredMaster ||
      (branchMap.has('main')
        ? 'main'
        : branchMap.has('master')
          ? 'master'
          : (currentBranch ?? 'main'));
    const suggestedDevelop = configuredDevelop || 'develop';

    const config: GitFlowConfig = {
      master: suggestedMaster,
      develop: suggestedDevelop,
      feature: configMap.get('gitflow.prefix.feature') || DEFAULT_PREFIXES.feature,
      release: configMap.get('gitflow.prefix.release') || DEFAULT_PREFIXES.release,
      hotfix: configMap.get('gitflow.prefix.hotfix') || DEFAULT_PREFIXES.hotfix,
      support: configMap.get('gitflow.prefix.support') || DEFAULT_PREFIXES.support,
      versiontag: configMap.get('gitflow.prefix.versiontag') ?? DEFAULT_PREFIXES.versiontag,
    };

    const masterExists = branchMap.has(config.master);
    const developExists = branchMap.has(config.develop);
    const initialized = configPresent && masterExists && developExists;

    const listKind = (kind: GitFlowKind, prefix: string): GitFlowBranch[] => {
      if (!prefix) return [];
      const result: GitFlowBranch[] = [];
      for (const branch of branches) {
        if (branch.name === config.master || branch.name === config.develop) continue;
        if (!branch.name.startsWith(prefix) || branch.name.length <= prefix.length) continue;
        result.push({
          kind,
          name: branch.name.slice(prefix.length),
          branch: branch.name,
          ref: branch.ref,
          oid: branch.oid,
          current: branch.current,
        });
      }
      return result.slice(0, 1000);
    };

    const features = listKind('feature', config.feature);
    const releases = listKind('release', config.release);
    const hotfixes = listKind('hotfix', config.hotfix);
    const operationInProgress = operation.details.kind !== 'none';

    const revision = hash(
      JSON.stringify([
        configPresent,
        config,
        currentBranch,
        headOid,
        dirtyTracked,
        operation.details.kind,
        branches.map((branch) => [branch.name, branch.oid]),
      ]),
    );

    const state: GitFlowState = {
      revision,
      initialized,
      configPresent,
      masterExists,
      developExists,
      hasCommits,
      currentBranch,
      dirtyTracked,
      operationInProgress,
      config,
      localBranches: branches.slice(0, 5000).map((branch) => branch.name),
      features,
      releases,
      hotfixes,
    };

    return { state, branchMap, headOid };
  }

  async state(signal?: AbortSignal): Promise<GitFlowState> {
    return (await this.inspectInternal(signal)).state;
  }

  private async validateRef(ref: string, signal?: AbortSignal) {
    try {
      await this.run(['check-ref-format', ref], { cwd: this.repo.path, signal });
    } catch {
      throw new GitError('INVALID_REF_NAME', `Invalid Git reference name: ${ref}`);
    }
  }

  async init(input: GitFlowInitOptions, signal?: AbortSignal): Promise<GitFlowState> {
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Git-Flow requires a repository with a working tree.');
    const options = gitFlowInitOptionsSchema.parse(input);
    const { state, branchMap } = await this.inspectInternal(signal);
    if (state.revision !== options.revision)
      throw new GitError(
        'STALE_GITFLOW',
        'Repository branches or Git-Flow settings changed. Refresh and review again.',
      );
    if (state.operationInProgress)
      throw new GitError(
        'OPERATION_IN_PROGRESS',
        'Finish or abort the active Git operation before initializing Git-Flow.',
      );
    if (!state.hasCommits)
      throw new GitError('UNBORN_HEAD', 'Create an initial commit before initializing Git-Flow.');

    const { config } = options;
    await Promise.all([
      this.validateRef(`refs/heads/${config.master}`, signal),
      this.validateRef(`refs/heads/${config.develop}`, signal),
      this.validateRef(`refs/heads/${config.feature}sample`, signal),
      this.validateRef(`refs/heads/${config.release}sample`, signal),
      this.validateRef(`refs/heads/${config.hotfix}sample`, signal),
      this.validateRef(`refs/heads/${config.support}sample`, signal),
      this.validateRef(`refs/tags/${config.versiontag}1.0.0`, signal),
    ]);

    if (!branchMap.has(config.master))
      await this.run(['branch', '--', config.master, 'HEAD'], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
      });

    if (!branchMap.has(config.develop))
      await this.run(['branch', '--', config.develop, `refs/heads/${config.master}`], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
      });

    const entries: [string, string][] = [
      ['gitflow.branch.master', config.master],
      ['gitflow.branch.develop', config.develop],
      ['gitflow.prefix.feature', config.feature],
      ['gitflow.prefix.release', config.release],
      ['gitflow.prefix.hotfix', config.hotfix],
      ['gitflow.prefix.support', config.support],
      ['gitflow.prefix.versiontag', config.versiontag],
    ];
    for (const [key, value] of entries) {
      await this.run(['config', '--local', key, value], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
      });
    }

    return this.state(signal);
  }

  async start(input: GitFlowStartOptions, signal?: AbortSignal): Promise<GitFlowState> {
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Git-Flow requires a repository with a working tree.');
    const options = gitFlowStartOptionsSchema.parse(input);
    const { state, branchMap } = await this.inspectInternal(signal);
    if (state.revision !== options.revision)
      throw new GitError(
        'STALE_GITFLOW',
        'Repository branches or Git-Flow settings changed. Refresh and try again.',
      );
    if (!state.initialized)
      throw new GitError('GITFLOW_UNINITIALIZED', 'Initialize Git-Flow before starting a branch.');
    if (state.operationInProgress)
      throw new GitError(
        'OPERATION_IN_PROGRESS',
        'Finish or abort the active Git operation before starting a Git-Flow branch.',
      );
    if (state.dirtyTracked)
      throw new GitError(
        'GITFLOW_DIRTY',
        'Commit or stash tracked changes before starting a Git-Flow branch.',
      );

    const prefix = state.config[options.kind];
    const baseBranch = options.kind === 'hotfix' ? state.config.master : state.config.develop;
    const fullBranch = `${prefix}${options.name}`;

    await this.validateRef(`refs/heads/${fullBranch}`, signal);
    await this.run(['check-ref-format', '--branch', fullBranch], {
      cwd: this.repo.path,
      signal,
    }).catch(() => {
      throw new GitError('INVALID_REF_NAME', `Invalid Git branch name: ${fullBranch}`);
    });

    if (branchMap.has(fullBranch))
      throw new GitError('GITFLOW_BRANCH_EXISTS', `Branch '${fullBranch}' already exists.`);
    if (!branchMap.has(baseBranch))
      throw new GitError(
        'GITFLOW_BASE_MISSING',
        `Base branch '${baseBranch}' does not exist in this repository.`,
      );

    await this.run(['switch', '--no-track', '-c', fullBranch, `refs/heads/${baseBranch}`], {
      cwd: this.repo.path,
      signal,
      readOnly: false,
    });

    return this.state(signal);
  }

  private async inspectFinishTarget(options: GitFlowFinishOptions, signal?: AbortSignal) {
    if (this.repo.isBare)
      throw new GitError('BARE_REPOSITORY', 'Git-Flow requires a repository with a working tree.');
    const { state, branchMap } = await this.inspectInternal(signal);
    if (!state.initialized)
      throw new GitError('GITFLOW_UNINITIALIZED', 'Initialize Git-Flow before finishing a branch.');
    if (state.operationInProgress)
      throw new GitError(
        'OPERATION_IN_PROGRESS',
        'Finish or abort the active Git operation before finishing a Git-Flow branch.',
      );
    if (state.dirtyTracked)
      throw new GitError(
        'GITFLOW_DIRTY',
        'Commit or stash tracked changes before finishing a Git-Flow branch.',
      );

    const prefix = state.config[options.kind];
    const branch = `${prefix}${options.name}`;
    const branchEntry = branchMap.get(branch);
    if (!branchEntry)
      throw new GitError('GITFLOW_BRANCH_MISSING', `Branch '${branch}' does not exist.`);

    const developEntry = branchMap.get(state.config.develop);
    const masterEntry = branchMap.get(state.config.master);
    if (!developEntry)
      throw new GitError(
        'GITFLOW_BASE_MISSING',
        `Develop branch '${state.config.develop}' does not exist.`,
      );
    if (options.kind !== 'feature' && !masterEntry)
      throw new GitError(
        'GITFLOW_BASE_MISSING',
        `Production branch '${state.config.master}' does not exist.`,
      );

    const createTag = options.kind !== 'feature' && options.createTag;
    const tagName = createTag ? `${state.config.versiontag}${options.name}` : undefined;
    let existingTagOid = '';
    if (tagName) {
      await this.validateRef(`refs/tags/${tagName}`, signal);
      const existingTag = await this.run(
        ['rev-parse', '--verify', '--quiet', `refs/tags/${tagName}`],
        {
          cwd: this.repo.path,
          signal,
          allowedExitCodes: [0, 1],
          maxBytes: 1024,
        },
      );
      existingTagOid = existingTag.stdout.toString('utf8').trim();
      if (existingTagOid)
        throw new GitError('GITFLOW_TAG_EXISTS', `Tag '${tagName}' already exists.`);
    }

    const fingerprint = hash(
      JSON.stringify([
        state.revision,
        options,
        branchEntry.oid,
        developEntry.oid,
        masterEntry?.oid ?? '',
        existingTagOid,
      ]),
    );

    return {
      state,
      branch,
      branchEntry,
      developEntry,
      masterEntry,
      createTag,
      tagName,
      fingerprint,
    };
  }

  async previewFinish(
    input: GitFlowFinishOptions,
    signal?: AbortSignal,
  ): Promise<GitFlowFinishPreview> {
    const options = gitFlowFinishOptionsSchema.parse(input);
    const inspected = await this.inspectFinishTarget(options, signal);
    const { state, branch, branchEntry, developEntry, masterEntry, createTag, tagName } = inspected;
    const modeNote = mergeModeLabel(options.mergeMode);
    const steps: GitFlowFinishStep[] = [];
    let hasPredictedConflicts = false;

    const runPredict = (head: string, target: string) =>
      predictMerge(
        (args, settings) => this.run(args, { cwd: this.repo.path, ...settings }),
        head,
        target,
        signal,
      );

    if (options.kind === 'feature') {
      const predDevelop = await runPredict(developEntry.oid, branchEntry.oid);
      const conflicts = predDevelop.clean ? [] : predDevelop.paths.map((item) => item.path);
      if (!predDevelop.clean) hasPredictedConflicts = true;
      steps.push({
        kind: 'merge',
        description: `Merge '${branch}' into '${state.config.develop}' (${modeNote})`,
        source: branch,
        target: state.config.develop,
        predictedConflicts: conflicts,
      });
    } else {
      const predMaster = await runPredict(masterEntry!.oid, branchEntry.oid);
      const masterConflicts = predMaster.clean ? [] : predMaster.paths.map((item) => item.path);
      if (!predMaster.clean) hasPredictedConflicts = true;
      steps.push({
        kind: 'merge',
        description: `Merge '${branch}' into '${state.config.master}' (${modeNote})`,
        source: branch,
        target: state.config.master,
        predictedConflicts: masterConflicts,
      });
      if (createTag && tagName) {
        steps.push({
          kind: 'tag',
          description: `Create ${options.tagType} tag '${tagName}' on '${state.config.master}'`,
          target: tagName,
        });
      }
      const predDevelop = await runPredict(developEntry.oid, branchEntry.oid);
      const developConflicts = predDevelop.clean ? [] : predDevelop.paths.map((item) => item.path);
      if (!predDevelop.clean) hasPredictedConflicts = true;
      steps.push({
        kind: 'merge',
        description: `Merge '${branch}' back into '${state.config.develop}' (${modeNote})`,
        source: branch,
        target: state.config.develop,
        predictedConflicts: developConflicts,
      });
    }

    if (options.deleteBranch) {
      steps.push({
        kind: 'delete-branch',
        description: `Delete local branch '${branch}'`,
        target: branch,
      });
    }

    const token = randomUUID();
    for (const [key, value] of this.plans) if (value.expiresAt < Date.now()) this.plans.delete(key);
    if (this.plans.size >= 32) this.plans.delete(this.plans.keys().next().value!);
    this.plans.set(this.repo.id, {
      token,
      fingerprint: inspected.fingerprint,
      expiresAt: Date.now() + 600000,
      options,
      config: state.config,
      branch,
      branchOid: branchEntry.oid,
      ...(tagName ? { tagName } : {}),
    });

    return {
      token,
      kind: options.kind,
      name: options.name,
      branch,
      ...(tagName ? { tagName } : {}),
      steps,
      hasPredictedConflicts,
    };
  }

  private async hasUnmergedEntries(signal?: AbortSignal): Promise<boolean> {
    const { stdout } = await this.run(['ls-files', '--unmerged', '-z'], {
      cwd: this.repo.path,
      signal,
      maxBytes: 1024 * 1024,
    });
    return stdout.length > 0;
  }

  private async mergeInto(
    targetBranch: string,
    sourceBranch: string,
    mode: GitFlowMergeMode,
    squashMessage: string,
    signal?: AbortSignal,
  ): Promise<{ conflicted: boolean }> {
    await this.run(['switch', '--', targetBranch], {
      cwd: this.repo.path,
      signal,
      readOnly: false,
      timeoutMs: 120000,
    });

    if (mode === 'squash') {
      const result = await this.run(['merge', '--squash', '--no-autostash', '--', sourceBranch], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
        allowedExitCodes: [0, 1],
        timeoutMs: 180000,
        env: { GIT_EDITOR: 'true' },
      });
      if (await this.hasUnmergedEntries(signal)) return { conflicted: true };
      if (result.exitCode !== 0)
        throw new GitError(
          'GIT_FAILED',
          redactGitMessage(`${result.stdout.toString('utf8')}\n${result.stderr}`.trim()),
        );
      const diffCheck = await this.run(['diff', '--cached', '--quiet'], {
        cwd: this.repo.path,
        signal,
        allowedExitCodes: [0, 1],
      });
      if (diffCheck.exitCode === 1) {
        await this.run(['commit', '--no-edit', '-m', squashMessage], {
          cwd: this.repo.path,
          signal,
          readOnly: false,
          timeoutMs: 120000,
          env: { GIT_EDITOR: 'true' },
        });
      }
      return { conflicted: false };
    }

    const flag = mode === 'no-ff' ? '--no-ff' : '--ff';
    const result = await this.run(
      ['merge', flag, '--no-autostash', '--no-edit', '--', sourceBranch],
      {
        cwd: this.repo.path,
        signal,
        readOnly: false,
        allowedExitCodes: [0, 1],
        timeoutMs: 180000,
        env: { GIT_EDITOR: 'true' },
      },
    );
    if (result.exitCode !== 0) {
      const operation = await inspectOperation(this.repo.gitDir);
      if (operation.details.kind === 'merge' || (await this.hasUnmergedEntries(signal)))
        return { conflicted: true };
      throw new GitError(
        'GIT_FAILED',
        redactGitMessage(`${result.stdout.toString('utf8')}\n${result.stderr}`.trim()),
      );
    }
    return { conflicted: false };
  }

  private async deleteLocalBranch(
    branch: string,
    expectedOid: string,
    squashMerged: boolean,
    signal?: AbortSignal,
  ) {
    if (squashMerged) {
      const currentOid = (
        await this.run(['rev-parse', '--verify', `refs/heads/${branch}`], {
          cwd: this.repo.path,
          signal,
        })
      ).stdout
        .toString('utf8')
        .trim();
      if (currentOid !== expectedOid)
        throw new GitError(
          'STALE_GITFLOW',
          `Branch '${branch}' moved during finish and was kept to protect newer commits.`,
        );
      await this.run(['branch', '-D', '--', branch], {
        cwd: this.repo.path,
        signal,
        readOnly: false,
      });
      return;
    }
    await this.run(['branch', '-d', '--', branch], {
      cwd: this.repo.path,
      signal,
      readOnly: false,
    });
  }

  async finish(token: string, signal?: AbortSignal): Promise<GitFlowFinishedResult> {
    const plan = this.plans.get(this.repo.id);
    if (!plan || plan.token !== token || plan.expiresAt < Date.now())
      throw new GitError(
        'STALE_GITFLOW',
        'Review the Git-Flow finish plan again before executing.',
      );
    const inspected = await this.inspectFinishTarget(plan.options, signal);
    if (inspected.fingerprint !== plan.fingerprint) {
      this.plans.delete(this.repo.id);
      throw new GitError(
        'STALE_GITFLOW',
        'Repository branches or working state changed. Review the finish plan again.',
      );
    }
    this.plans.delete(this.repo.id);

    const { options, config, branch, branchOid, tagName } = plan;
    const squashMerged = options.mergeMode === 'squash';

    if (options.kind === 'feature') {
      const merged = await this.mergeInto(
        config.develop,
        branch,
        options.mergeMode,
        `Merge feature '${options.name}' into ${config.develop} (squashed)`,
        signal,
      );
      if (merged.conflicted) {
        return {
          state: await this.state(signal),
          completed: false,
          conflicted: true,
          summary: `Merge conflict while merging '${branch}' into '${config.develop}'. Resolve conflicts in the working tree panel; '${branch}' was retained.`,
        };
      }
      if (options.deleteBranch) {
        await this.deleteLocalBranch(branch, branchOid, squashMerged, signal);
      }
      return {
        state: await this.state(signal),
        completed: true,
        conflicted: false,
        summary: options.deleteBranch
          ? `Finished feature '${options.name}': merged into '${config.develop}' and deleted '${branch}'.`
          : `Finished feature '${options.name}': merged into '${config.develop}' (branch retained).`,
      };
    }

    const kindLabel = options.kind === 'release' ? 'Release' : 'Hotfix';
    const mergedMaster = await this.mergeInto(
      config.master,
      branch,
      options.mergeMode,
      `Merge ${options.kind} '${options.name}' into ${config.master} (squashed)`,
      signal,
    );
    if (mergedMaster.conflicted) {
      return {
        state: await this.state(signal),
        completed: false,
        conflicted: true,
        summary: `Merge conflict while merging '${branch}' into '${config.master}'. Resolve conflicts in the working tree panel; tagging, merging into '${config.develop}', and deleting '${branch}' were not run.`,
      };
    }

    if (tagName) {
      if (options.tagType === 'annotated') {
        const message = options.tagMessage?.trim() || `${kindLabel} ${options.name}`;
        await this.run(['tag', '-a', '-m', message, '--', tagName, 'HEAD'], {
          cwd: this.repo.path,
          signal,
          readOnly: false,
        });
      } else {
        await this.run(['tag', '--', tagName, 'HEAD'], {
          cwd: this.repo.path,
          signal,
          readOnly: false,
        });
      }
    }

    const mergedDevelop = await this.mergeInto(
      config.develop,
      branch,
      options.mergeMode,
      `Merge ${options.kind} '${options.name}' back into ${config.develop} (squashed)`,
      signal,
    );
    if (mergedDevelop.conflicted) {
      const tagNote = tagName ? ` and tagged '${tagName}'` : '';
      return {
        state: await this.state(signal),
        completed: false,
        conflicted: true,
        summary: `Merged '${branch}' into '${config.master}'${tagNote}, but encountered conflicts merging back into '${config.develop}'. Resolve conflicts in the working tree panel; '${branch}' was retained.`,
      };
    }

    if (options.deleteBranch) {
      await this.deleteLocalBranch(branch, branchOid, squashMerged, signal);
    }

    const tagNote = tagName ? `, created tag '${tagName}'` : '';
    const deleteNote = options.deleteBranch ? `, and deleted '${branch}'` : ' (branch retained)';
    return {
      state: await this.state(signal),
      completed: true,
      conflicted: false,
      summary: `Finished ${options.kind} '${options.name}': merged into '${config.master}'${tagNote}, merged back into '${config.develop}'${deleteNote}.`,
    };
  }
}
