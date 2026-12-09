import { afterAll, expect, test } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixture, fixtureGit } from '../test-fixtures/src/index.js';
import { RepositoryService } from './src/repository.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-gitflow-'));
afterAll(() => rm(root, { recursive: true, force: true }));

const defaultConfig = {
  master: 'main',
  develop: 'develop',
  feature: 'feature/',
  release: 'release/',
  hotfix: 'hotfix/',
  support: 'support/',
  versiontag: 'v',
};

test('inspects uninitialized repo, initializes AVH local config, and creates develop branch', async () => {
  const path = createFixture(join(root, 'init-repo'), 'linear', 2);
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(path);
    const before = await service.gitFlowState(repo.id);
    expect(before.initialized).toBe(false);
    expect(before.masterExists).toBe(true);
    expect(before.developExists).toBe(false);
    expect(before.config.master).toBe('main');
    expect(before.config.develop).toBe('develop');

    const after = await service.gitFlowInit(repo.id, {
      revision: before.revision,
      config: defaultConfig,
    });
    expect(after.initialized).toBe(true);
    expect(after.masterExists).toBe(true);
    expect(after.developExists).toBe(true);
    expect(after.config).toEqual(defaultConfig);

    // Verify native local Git config keys match AVH git-flow conventions.
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.branch.master'])).toBe('main');
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.branch.develop'])).toBe(
      'develop',
    );
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.prefix.feature'])).toBe(
      'feature/',
    );
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.prefix.release'])).toBe(
      'release/',
    );
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.prefix.hotfix'])).toBe(
      'hotfix/',
    );
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.prefix.support'])).toBe(
      'support/',
    );
    expect(fixtureGit(path, ['config', '--local', '--get', 'gitflow.prefix.versiontag'])).toBe('v');
    expect(fixtureGit(path, ['rev-parse', 'develop'])).toBe(
      fixtureGit(path, ['rev-parse', 'main']),
    );

    // Stale revision is rejected.
    await expect(
      service.gitFlowInit(repo.id, { revision: before.revision, config: defaultConfig }),
    ).rejects.toThrow(/changed/i);
  } finally {
    await service.dispose();
  }
});

test('feature start and finish support no-ff, squash, keep-branch, dirty guard, and ref validation', async () => {
  const path = createFixture(join(root, 'feature-repo'), 'linear', 2);
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(path);
    const init = await service.gitFlowState(repo.id);
    let state = await service.gitFlowInit(repo.id, {
      revision: init.revision,
      config: defaultConfig,
    });

    // Rejects invalid ref names.
    await expect(
      service.gitFlowStart(repo.id, {
        revision: state.revision,
        kind: 'feature',
        name: '../bad',
      }),
    ).rejects.toThrow();

    // Start feature/auth from develop.
    state = await service.gitFlowStart(repo.id, {
      revision: state.revision,
      kind: 'feature',
      name: 'auth',
    });
    expect(state.currentBranch).toBe('feature/auth');
    expect(state.features.map((f) => f.branch)).toEqual(['feature/auth']);

    // Commit work on feature/auth.
    await writeFile(join(path, 'auth.txt'), 'auth implementation\n');
    fixtureGit(path, ['add', 'auth.txt']);
    fixtureGit(path, ['commit', '-m', 'Add auth']);
    const featureOid = fixtureGit(path, ['rev-parse', 'HEAD']);

    // Dirty tracked working tree blocks start & finish.
    await writeFile(join(path, 'auth.txt'), 'uncommitted edit\n');
    const dirtyState = await service.gitFlowState(repo.id);
    expect(dirtyState.dirtyTracked).toBe(true);
    await expect(
      service.gitFlowStart(repo.id, {
        revision: dirtyState.revision,
        kind: 'feature',
        name: 'other',
      }),
    ).rejects.toThrow(/tracked changes/i);
    await expect(
      service.gitFlowFinishPreview(repo.id, {
        kind: 'feature',
        name: 'auth',
        mergeMode: 'no-ff',
        deleteBranch: true,
        createTag: false,
        tagType: 'annotated',
      }),
    ).rejects.toThrow(/tracked changes/i);
    fixtureGit(path, ['checkout', '--', 'auth.txt']);

    // Preview and finish feature/auth with no-ff and deleteBranch=true.
    const preview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'feature',
      name: 'auth',
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: false,
      tagType: 'annotated',
    });
    expect(preview.hasPredictedConflicts).toBe(false);
    expect(preview.steps).toHaveLength(2);
    expect(preview.steps[0]!.description).toContain("Merge 'feature/auth' into 'develop'");
    expect(preview.steps[1]!.kind).toBe('delete-branch');

    const finished = await service.gitFlowFinish(repo.id, preview.token);
    expect(finished.completed).toBe(true);
    expect(finished.conflicted).toBe(false);
    expect(finished.state.currentBranch).toBe('develop');
    expect(finished.state.features).toHaveLength(0);
    // Merge commit on develop has two parents, second parent is featureOid.
    const parents = fixtureGit(path, ['rev-list', '--parents', '-1', 'develop']).split(' ');
    expect(parents).toHaveLength(3);
    expect(parents[2]).toBe(featureOid);
    // Token is single-use.
    await expect(service.gitFlowFinish(repo.id, preview.token)).rejects.toThrow(/review/i);

    // Start second feature and finish with squash + retain branch.
    state = await service.gitFlowStart(repo.id, {
      revision: finished.state.revision,
      kind: 'feature',
      name: 'billing',
    });
    await writeFile(join(path, 'billing.txt'), 'v1\n');
    fixtureGit(path, ['add', 'billing.txt']);
    fixtureGit(path, ['commit', '-m', 'Billing step 1']);
    await writeFile(join(path, 'billing.txt'), 'v2\n');
    fixtureGit(path, ['commit', '-am', 'Billing step 2']);

    const squashPreview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'feature',
      name: 'billing',
      mergeMode: 'squash',
      deleteBranch: false,
      createTag: false,
      tagType: 'annotated',
    });
    expect(squashPreview.steps).toHaveLength(1);
    const squashResult = await service.gitFlowFinish(repo.id, squashPreview.token);
    expect(squashResult.completed).toBe(true);
    expect(squashResult.state.currentBranch).toBe('develop');
    expect(squashResult.state.features.map((f) => f.branch)).toEqual(['feature/billing']);
    expect(fixtureGit(path, ['rev-list', '--parents', '-1', 'develop']).split(' ')).toHaveLength(2);
    expect(fixtureGit(path, ['show', 'develop:billing.txt'])).toBe('v2');
  } finally {
    await service.dispose();
  }
});

test('release and hotfix finish merge into production, tag, merge back into develop, and delete branch', async () => {
  const path = createFixture(join(root, 'release-hotfix-repo'), 'linear', 2);
  const service = new RepositoryService('git');
  try {
    const repo = await service.open(path);
    const initial = await service.gitFlowState(repo.id);
    let state = await service.gitFlowInit(repo.id, {
      revision: initial.revision,
      config: defaultConfig,
    });

    // Advance develop ahead of main.
    fixtureGit(path, ['switch', 'develop']);
    await writeFile(join(path, 'feature.txt'), 'ready for release\n');
    fixtureGit(path, ['add', 'feature.txt']);
    fixtureGit(path, ['commit', '-m', 'Feature work on develop']);

    // Start release/1.0.0 from develop.
    state = await service.gitFlowState(repo.id);
    state = await service.gitFlowStart(repo.id, {
      revision: state.revision,
      kind: 'release',
      name: '1.0.0',
    });
    expect(state.currentBranch).toBe('release/1.0.0');
    await writeFile(join(path, 'version.txt'), '1.0.0\n');
    fixtureGit(path, ['add', 'version.txt']);
    fixtureGit(path, ['commit', '-m', 'Bump version to 1.0.0']);

    const releasePreview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'release',
      name: '1.0.0',
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: true,
      tagType: 'annotated',
      tagMessage: 'Release 1.0.0 notes',
    });
    expect(releasePreview.tagName).toBe('v1.0.0');
    expect(releasePreview.steps.map((s) => s.kind)).toEqual([
      'merge',
      'tag',
      'merge',
      'delete-branch',
    ]);

    const releaseDone = await service.gitFlowFinish(repo.id, releasePreview.token);
    expect(releaseDone.completed).toBe(true);
    expect(releaseDone.conflicted).toBe(false);
    expect(releaseDone.state.releases).toHaveLength(0);
    expect(fixtureGit(path, ['show', 'main:version.txt'])).toBe('1.0.0');
    expect(fixtureGit(path, ['show', 'develop:version.txt'])).toBe('1.0.0');
    expect(fixtureGit(path, ['cat-file', '-t', 'refs/tags/v1.0.0'])).toBe('tag');
    expect(fixtureGit(path, ['tag', '-n1', 'v1.0.0'])).toContain('Release 1.0.0 notes');
    expect(fixtureGit(path, ['rev-parse', 'v1.0.0^{commit}'])).toBe(
      fixtureGit(path, ['rev-parse', 'main']),
    );

    // Start hotfix/1.0.1 from main (not develop).
    fixtureGit(path, ['switch', 'develop']);
    await writeFile(join(path, 'next-dev.txt'), 'next cycle\n');
    fixtureGit(path, ['add', 'next-dev.txt']);
    fixtureGit(path, ['commit', '-m', 'Next cycle work']);

    state = await service.gitFlowState(repo.id);
    state = await service.gitFlowStart(repo.id, {
      revision: state.revision,
      kind: 'hotfix',
      name: '1.0.1',
    });
    expect(state.currentBranch).toBe('hotfix/1.0.1');
    // Branched from main, so next-dev.txt is not present.
    expect(fixtureGit(path, ['rev-parse', 'HEAD'])).toBe(fixtureGit(path, ['rev-parse', 'main']));
    await writeFile(join(path, 'hotfix.txt'), 'urgent fix\n');
    fixtureGit(path, ['add', 'hotfix.txt']);
    fixtureGit(path, ['commit', '-m', 'Fix production issue']);

    const hotfixPreview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'hotfix',
      name: '1.0.1',
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: true,
      tagType: 'lightweight',
    });
    expect(hotfixPreview.tagName).toBe('v1.0.1');
    const hotfixDone = await service.gitFlowFinish(repo.id, hotfixPreview.token);
    expect(hotfixDone.completed).toBe(true);
    expect(hotfixDone.state.hotfixes).toHaveLength(0);
    expect(fixtureGit(path, ['show', 'main:hotfix.txt'])).toBe('urgent fix');
    expect(fixtureGit(path, ['show', 'develop:hotfix.txt'])).toBe('urgent fix');
    expect(fixtureGit(path, ['cat-file', '-t', 'refs/tags/v1.0.1'])).toBe('commit');
  } finally {
    await service.dispose();
  }
});

test('finish predicts conflicts, pauses with native MERGE_HEAD, retains branch, and rejects stale tokens', async () => {
  const path = createFixture(join(root, 'conflict-repo'), 'linear', 2);
  const service = new RepositoryService('git', { dataDir: join(root, 'conflict-data') });
  try {
    const repo = await service.open(path);
    const initial = await service.gitFlowState(repo.id);
    let state = await service.gitFlowInit(repo.id, {
      revision: initial.revision,
      config: defaultConfig,
    });
    state = await service.gitFlowStart(repo.id, {
      revision: state.revision,
      kind: 'feature',
      name: 'conflict-demo',
    });
    await writeFile(join(path, 'tracked.txt'), 'feature version\n');
    fixtureGit(path, ['commit', '-am', 'Feature edits tracked.txt']);

    // Diverge develop on the same file.
    fixtureGit(path, ['switch', 'develop']);
    await writeFile(join(path, 'tracked.txt'), 'develop version\n');
    fixtureGit(path, ['commit', '-am', 'Develop edits tracked.txt']);

    const preview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'feature',
      name: 'conflict-demo',
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: false,
      tagType: 'annotated',
    });
    expect(preview.hasPredictedConflicts).toBe(true);
    expect(preview.steps[0]!.predictedConflicts).toEqual(['tracked.txt']);

    // A branch move invalidates the reviewed token.
    fixtureGit(path, ['commit', '--allow-empty', '-m', 'Unexpected move']);
    await expect(service.gitFlowFinish(repo.id, preview.token)).rejects.toThrow(/changed/i);

    // Re-preview and finish -> stops cleanly in native merge conflict state without deleting branch.
    const freshPreview = await service.gitFlowFinishPreview(repo.id, {
      kind: 'feature',
      name: 'conflict-demo',
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: false,
      tagType: 'annotated',
    });
    const result = await service.gitFlowFinish(repo.id, freshPreview.token);
    expect(result.completed).toBe(false);
    expect(result.conflicted).toBe(true);
    expect(result.state.operationInProgress).toBe(true);
    expect(result.state.features.map((f) => f.branch)).toEqual(['feature/conflict-demo']);

    // OpenKraken's native operation state detects the live merge conflict cleanly.
    const op = await service.operationState(repo.id);
    expect(op.kind).toBe('merge');
    expect(op.conflicts).toBe(1);
    expect(op.actions).toEqual(['continue', 'abort']);
  } finally {
    await service.dispose();
  }
});
