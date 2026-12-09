import { expect, test } from 'vitest';
import { isTrustedDocument, windowPreferences } from './src/security.js';
import {
  requestSchema,
  serviceRequestSchema,
  serviceResponseSchema,
  resultSchema,
  parseUserTheme,
  activityEntrySchema,
  activityStateSchema,
  desktopEventSchema,
} from '../../packages/ipc-contract/src/index.js';
test('interrupted Git requests carry only a bounded set of request identities', () => {
  const requestIds = ['00000000-0000-4000-8000-000000000001'];
  const event = { type: 'gitRequestsInterrupted', requestIds };
  expect(desktopEventSchema.safeParse(event).success).toBe(true);
  expect(requestSchema.safeParse(event).success).toBe(false);
  for (const patch of [
    { requestIds: Array(9).fill(requestIds[0]) },
    { requestIds: ['arbitrary'] },
    { text: 'secret' },
    { path: '/outside' },
  ])
    expect(desktopEventSchema.safeParse({ ...event, ...patch }).success).toBe(false);
});
test('activity IPC permits reading and clearing but never renderer-supplied log entries or free text', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  for (const method of ['activityRead', 'activityClear']) {
    expect(requestSchema.safeParse({ id, method }).success).toBe(true);
    expect(serviceRequestSchema.safeParse({ id, method }).success).toBe(false);
    for (const fields of [{ path: '/outside' }, { entries: [] }, { message: 'secret' }])
      expect(requestSchema.safeParse({ id, method, ...fields }).success).toBe(false);
  }
  const entry = { id, action: 'commit', startedAt: 1, finishedAt: 2, outcome: 'succeeded' };
  expect(activityEntrySchema.safeParse(entry).success).toBe(true);
  for (const fields of [
    { message: 'secret' },
    { action: 'arbitrary text' },
    { outcome: 'untrusted' },
    { startedAt: Infinity },
  ])
    expect(activityEntrySchema.safeParse({ ...entry, ...fields }).success).toBe(false);
  expect(
    activityStateSchema.safeParse({ entries: Array(501).fill(entry), warning: null }).success,
  ).toBe(false);
});
test('submodule add and remove IPC enforce strict paths, service-owned identities and explicit local opt-in', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const addPreview = {
    ...base,
    method: 'submoduleAddPreview',
    url: 'https://example.test/team/lib.git',
    path: 'libs/core',
    branch: 'main',
  };
  const addConfirm = { ...base, method: 'addSubmodule', token: base.id, allowLocal: false };
  const removePreview = {
    ...base,
    method: 'submoduleRemovePreview',
    submoduleId: 'b'.repeat(64),
    revision: 'c'.repeat(64),
  };
  const removeConfirm = { ...base, method: 'removeSubmodule', token: base.id };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(addPreview).success).toBe(true);
    expect(schema.safeParse(addConfirm).success).toBe(true);
    expect(schema.safeParse(removePreview).success).toBe(true);
    expect(schema.safeParse(removeConfirm).success).toBe(true);
    for (const badPath of [
      '../outside',
      'libs/../outside',
      '/absolute',
      'libs/trailing/',
      '.git',
      'libs/.git/hooks',
      'libs\\.git',
      '-option',
      'a:b',
      'bad\npath',
      '',
    ])
      expect(schema.safeParse({ ...addPreview, path: badPath }).success).toBe(false);
    for (const badUrl of ['-option', 'https://example.test/\nbad', ''])
      expect(schema.safeParse({ ...addPreview, url: badUrl }).success).toBe(false);
    for (const badBranch of ['--force', 'two words', 'line\nbreak', ''])
      expect(schema.safeParse({ ...addPreview, branch: badBranch }).success).toBe(false);
    for (const extra of [{ force: true }, { recursive: true }, { args: ['--depth=1'] }])
      expect(schema.safeParse({ ...addPreview, ...extra }).success).toBe(false);
    for (const extra of [
      { url: 'file:///outside' },
      { path: 'libs/other' },
      { branch: 'main' },
      { force: true },
      { allowLocal: undefined },
      { token: 'invalid' },
    ])
      expect(schema.safeParse({ ...addConfirm, ...extra }).success).toBe(false);
    for (const extra of [
      { path: 'libs/core' },
      { force: true },
      { url: 'https://example.test/lib.git' },
      { submoduleId: '../outside' },
      { revision: 'HEAD' },
    ])
      expect(schema.safeParse({ ...removePreview, ...extra }).success).toBe(false);
    for (const extra of [
      { path: 'libs/core' },
      { submoduleId: 'b'.repeat(64) },
      { force: true },
      { token: 'invalid' },
    ])
      expect(schema.safeParse({ ...removeConfirm, ...extra }).success).toBe(false);
  }
});

test('LFS lock and unlock IPC enforce strict relative paths, review tokens and explicit force opt-in', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const lockPreview = { ...base, method: 'lfsLockPreview', remote: 'origin', path: 'assets/a.bin' };
  const lockConfirm = { ...base, method: 'lfsLock', token: base.id };
  const unlockByPath = {
    ...base,
    method: 'lfsUnlockPreview',
    remote: 'origin',
    path: 'assets/a.bin',
  };
  const unlockById = { ...base, method: 'lfsUnlockPreview', remote: 'origin', lockId: 'lock-42' };
  const unlockConfirm = { ...base, method: 'lfsUnlock', token: base.id, force: false };
  const pullLocal = { ...base, method: 'lfsPull', token: base.id, allowLocal: true };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(lockPreview).success).toBe(true);
    expect(schema.safeParse(lockConfirm).success).toBe(true);
    expect(schema.safeParse(unlockByPath).success).toBe(true);
    expect(schema.safeParse(unlockById).success).toBe(true);
    expect(schema.safeParse(unlockConfirm).success).toBe(true);
    expect(schema.safeParse(pullLocal).success).toBe(true);
    expect(schema.safeParse({ ...pullLocal, allowLocal: 'yes' }).success).toBe(false);
    expect(
      schema.safeParse({ ...base, method: 'lfsUnlockPreview', remote: 'origin' }).success,
    ).toBe(false);
    for (const badPath of [
      '../secret',
      '/etc/passwd',
      '--force',
      '.git/config',
      'a\\b',
      'a:b',
      'a\0b',
      'a\nb',
      '',
    ]) {
      expect(schema.safeParse({ ...lockPreview, path: badPath }).success).toBe(false);
      expect(schema.safeParse({ ...unlockByPath, path: badPath }).success).toBe(false);
    }
    for (const badId of ['--force', 'has space', 'line\nbreak', ''])
      expect(schema.safeParse({ ...unlockById, lockId: badId }).success).toBe(false);
    for (const extra of [
      { path: 'assets/a.bin' },
      { remote: 'origin' },
      { endpoint: 'https://outside.test' },
      { force: true },
      { token: 'invalid' },
    ])
      expect(schema.safeParse({ ...lockConfirm, ...extra }).success).toBe(false);
    for (const extra of [
      { path: 'assets/a.bin' },
      { lockId: 'lock-42' },
      { remote: 'origin' },
      { endpoint: 'https://outside.test' },
      { force: undefined },
      { token: 'invalid' },
    ])
      expect(schema.safeParse({ ...unlockConfirm, ...extra }).success).toBe(false);
  }
  for (const action of ['addSubmodule', 'removeSubmodule', 'lfsLock', 'lfsUnlock'])
    expect(
      activityEntrySchema.safeParse({
        id: base.id,
        action,
        startedAt: 1,
        finishedAt: 2,
        outcome: 'succeeded',
      }).success,
    ).toBe(true);
});

test('submodule URL synchronization accepts only service reviews and no caller paths or network controls', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const preview = { ...base, method: 'submoduleSyncPreview' };
  const sync = { ...base, method: 'syncSubmodules', token: base.id };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(preview).success).toBe(true);
    expect(schema.safeParse(sync).success).toBe(true);
    for (const fields of [
      { path: '/outside' },
      { url: 'https://outside.test' },
      { force: true },
      { recursive: false },
      { args: ['--all'] },
      { allowLocal: true },
    ]) {
      expect(schema.safeParse({ ...preview, ...fields }).success).toBe(false);
      expect(schema.safeParse({ ...sync, ...fields }).success).toBe(false);
    }
    expect(schema.safeParse({ ...sync, token: 'invalid' }).success).toBe(false);
  }
});
test('LFS setup accepts a checkout mode for review and only a token for confirmation', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const preview = { ...base, method: 'lfsSetupPreview', skipSmudge: true };
  const install = { ...base, method: 'lfsSetup', token: base.id };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(preview).success).toBe(true);
    expect(schema.safeParse(install).success).toBe(true);
    expect(schema.safeParse({ ...preview, skipSmudge: 'true' }).success).toBe(false);
    for (const fields of [
      { configPath: '/outside' },
      { hooksPath: '/outside' },
      { force: true },
      { global: true },
      { args: ['--force'] },
    ]) {
      expect(schema.safeParse({ ...preview, ...fields }).success).toBe(false);
      expect(schema.safeParse({ ...install, ...fields }).success).toBe(false);
    }
    expect(schema.safeParse({ ...install, skipSmudge: false }).success).toBe(false);
    expect(schema.safeParse({ ...install, token: 'invalid' }).success).toBe(false);
  }
});
test('LFS lock refresh accepts only a configured remote identity and no caller network controls', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000001',
    method: 'lfsLocks',
    repoId: 'a'.repeat(64),
    remote: 'origin',
  };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(request).success).toBe(true);
    for (const remote of ['--all', 'two names', 'line\nremote', ''])
      expect(schema.safeParse({ ...request, remote }).success).toBe(false);
    for (const fields of [
      { endpoint: 'https://outside.test' },
      { path: '/outside' },
      { args: ['--verify'] },
      { sslVerify: false },
      { limit: 0 },
    ])
      expect(schema.safeParse({ ...request, ...fields }).success).toBe(false);
  }
});
test('LFS pulls accept only reviewed tokens and reject caller endpoints, paths and transport overrides', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const preview = { ...base, method: 'lfsPullPreview', remote: 'origin' };
  const pull = { ...base, method: 'lfsPull', token: base.id };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(preview).success).toBe(true);
    expect(schema.safeParse(pull).success).toBe(true);
    for (const remote of ['--all', 'two names', 'line\nremote', ''])
      expect(schema.safeParse({ ...preview, remote }).success).toBe(false);
    for (const fields of [
      { endpoint: 'https://outside.test' },
      { path: '/outside' },
      { remote: 'other' },
      { args: ['--all'] },
      { sslVerify: false },
      { token: 'invalid' },
    ])
      expect(schema.safeParse({ ...pull, ...fields }).success).toBe(false);
  }
});

test('LFS inspection accepts a repository identity without caller paths or network options', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000001',
    method: 'lfsState',
    repoId: 'a'.repeat(64),
  };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse(request).success).toBe(true);
    for (const fields of [
      { repoId: '../repo' },
      { path: '/outside' },
      { url: 'https://outside.test' },
      { remote: 'origin' },
      { pull: true },
      { args: ['--all'] },
    ])
      expect(schema.safeParse({ ...request, ...fields }).success).toBe(false);
  }
});

test('submodule updates accept only a reviewed token and explicit local transport choice', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', repoId: 'a'.repeat(64) };
  const request = { ...base, method: 'updateSubmodules', token: base.id, allowLocal: false };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse({ ...base, method: 'submoduleUpdatePreview' }).success).toBe(true);
    expect(schema.safeParse(request).success).toBe(true);
    for (const fields of [
      { path: '/outside' },
      { url: 'file:///outside' },
      { force: true },
      { remote: true },
      { token: 'invalid' },
      { allowLocal: undefined },
    ])
      expect(schema.safeParse({ ...request, ...fields }).success).toBe(false);
  }
});

test('submodule IPC selects reviewed identities and rejects caller paths and Git options', () => {
  const base = { id: '00000000-0000-4000-8000-000000000000', repoId: 'a'.repeat(64) };
  const open = {
    ...base,
    method: 'openSubmodule',
    submoduleId: 'b'.repeat(64),
    revision: 'c'.repeat(64),
  };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    expect(schema.safeParse({ ...base, method: 'submodules' }).success).toBe(true);
    expect(schema.safeParse(open).success).toBe(true);
    for (const extra of [
      { path: '/arbitrary' },
      { url: 'ext::command' },
      { force: true },
      { recursive: true },
      { submoduleId: '../child' },
      { revision: 'HEAD' },
    ])
      expect(schema.safeParse({ ...open, ...extra }).success).toBe(false);
  }
});
test('worktree IPC accepts reviewed identities but reserves destination paths for main', () => {
  const base = { id: '00000000-0000-4000-8000-000000000000', repoId: 'a'.repeat(64) };
  for (const schema of [requestSchema, serviceRequestSchema]) {
    const preview = { ...base, method: 'worktreePrunePreview' };
    const prune = { ...base, method: 'pruneWorktrees', token: base.id };
    expect(schema.safeParse(preview).success).toBe(true);
    expect(schema.safeParse(prune).success).toBe(true);
    expect(schema.safeParse({ ...prune, token: 'invented' }).success).toBe(false);
    expect(schema.safeParse({ ...base, method: 'pruneWorktrees' }).success).toBe(false);
    for (const extra of [
      { path: '/arbitrary' },
      { force: true },
      { cutoff: '2099-01-01T00:00:00.000Z' },
      { report: 'remove something else' },
      { candidates: [] },
    ]) {
      expect(schema.safeParse({ ...preview, ...extra }).success).toBe(false);
      expect(schema.safeParse({ ...prune, ...extra }).success).toBe(false);
    }
  }
  const open = {
    ...base,
    method: 'openWorktree',
    worktreeId: 'b'.repeat(64),
    revision: 'c'.repeat(64),
  };
  expect(requestSchema.safeParse(open).success).toBe(true);
  expect(requestSchema.safeParse({ ...open, path: '/arbitrary' }).success).toBe(false);
  expect(requestSchema.safeParse({ ...open, worktreeId: '../other' }).success).toBe(false);
  const add = {
    ...base,
    method: 'addWorktree',
    options: {
      revision: 'c'.repeat(64),
      mode: 'new',
      branch: 'topic',
      oid: 'd'.repeat(40),
    },
  };
  expect(requestSchema.safeParse(add).success).toBe(true);
  expect(serviceRequestSchema.safeParse(add).success).toBe(false);
  expect(requestSchema.safeParse({ ...add, path: '/destination' }).success).toBe(false);
  expect(serviceRequestSchema.safeParse({ ...add, path: '/destination' }).success).toBe(true);
  for (const options of [
    { ...add.options, force: true },
    { ...add.options, branch: '--force' },
    { ...add.options, oid: 'HEAD' },
    { ...add.options, revision: '' },
  ])
    expect(requestSchema.safeParse({ ...add, options }).success).toBe(false);
  const selected = { worktreeId: open.worktreeId, revision: open.revision };
  for (const options of [
    { ...selected, action: 'lock', reason: 'portable drive' },
    { ...selected, action: 'unlock' },
    { ...selected, action: 'remove' },
  ]) {
    const request = { ...base, method: 'worktreeAction', options };
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(true);
    expect(
      requestSchema.safeParse({ ...request, options: { ...options, force: true } }).success,
    ).toBe(false);
    expect(
      requestSchema.safeParse({ ...request, options: { ...options, path: '/arbitrary' } }).success,
    ).toBe(false);
  }
  for (const reason of ['x'.repeat(1025), 'bad\0reason'])
    expect(
      requestSchema.safeParse({
        ...base,
        method: 'worktreeAction',
        options: { ...selected, action: 'lock', reason },
      }).success,
    ).toBe(false);
});
test('terminal IPC is bounded, session-scoped and excluded from the Git service', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const sessionId = '00000000-0000-4000-8000-000000000001';
  const open = {
    id,
    sessionId,
    method: 'terminalOpen',
    repoId: 'a'.repeat(64),
    cols: 80,
    rows: 24,
  };
  for (const request of [
    open,
    { id, sessionId, method: 'terminalInput', data: 'git status\r' },
    { id, sessionId, method: 'terminalAck', sequence: 1 },
    { id, sessionId, method: 'terminalResize', cols: 91, rows: 27 },
    { id, sessionId, method: 'terminalClose' },
  ]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  }
  for (const fields of [
    { cwd: '/tmp' },
    { shell: '/bin/sh' },
    { args: ['-c', 'echo injected'] },
    { env: { TOKEN: 'secret' } },
    { repoId: '../repository' },
    { sessionId: 'unbound' },
    { cols: 0 },
    { rows: 501 },
    { cols: 80.5 },
  ])
    expect(requestSchema.safeParse({ ...open, ...fields }).success).toBe(false);
  expect(
    requestSchema.safeParse({ id, sessionId, method: 'terminalInput', data: 'x'.repeat(8193) })
      .success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id,
      sessionId,
      method: 'terminalAck',
      sequence: Number.MAX_SAFE_INTEGER + 1,
    }).success,
  ).toBe(false);
});
test('custom themes accept bounded named hex tokens and reject CSS, unknown fields and incomplete selections', () => {
  const custom = {
    version: 1,
    name: 'Paper',
    base: 'light',
    colors: { background: '#fff', accent: '#12345678' },
  };
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'appearanceSave',
    revision: 0,
    mode: 'custom',
    custom,
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(parseUserTheme(JSON.stringify(custom))).toEqual(custom);
  for (const fields of [
    { version: 2 },
    { name: 'x'.repeat(81) },
    { base: 'system' },
    { colors: { background: 'url(https://example.test)' } },
    { colors: { background: 'red' } },
    { colors: { background: '#12345' } },
    { colors: { unknownToken: '#fff' } },
    { css: '* { display: none }' },
  ])
    expect(requestSchema.safeParse({ ...request, custom: { ...custom, ...fields } }).success).toBe(
      false,
    );
  expect(() => parseUserTheme('{broken')).toThrow('valid JSON');
  expect(() => parseUserTheme(' '.repeat(32769))).toThrow('32,768');
  expect(
    resultSchema.safeParse({
      kind: 'appearancePreferences',
      state: { revision: 0, mode: 'custom', custom: null, warning: null },
    }).success,
  ).toBe(false);
});
test('appearance requests are strict main-only preferences with bounded revisions and known modes', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const save = { id, method: 'appearanceSave', revision: 0, mode: 'light' };
  for (const request of [{ id, method: 'appearancePreferences' }, save]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  }
  for (const fields of [
    { mode: 'neon' },
    { revision: -1 },
    { revision: 0.5 },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { css: 'url(https://example.test)' },
  ])
    expect(requestSchema.safeParse({ ...save, ...fields }).success).toBe(false);
  expect(
    resultSchema.safeParse({
      kind: 'appearancePreferences',
      state: { revision: 0, mode: 'system', warning: null },
    }).success,
  ).toBe(true);
});
test('Bitbucket pull details have a separate strict main-process IPC request', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerBitbucketPullRequest',
    accountId: 'a'.repeat(64),
    options: { repository: { owner: 'team', name: 'project' }, number: 7 },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const options of [
    { ...request.options, number: 0 },
    { ...request.options, token: 'private' },
    { ...request.options, url: 'https://other.test' },
  ])
    expect(requestSchema.safeParse({ ...request, options }).success).toBe(false);
});
test('Bitbucket workspace IPC keeps scoped reads in main and rejects arbitrary URLs and numeric identities', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const accountId = 'a'.repeat(64);
  const workspace = { id: '{20000000-0000-4000-8000-000000000001}', slug: 'team' };
  const request = {
    id,
    accountId,
    method: 'providerBitbucketRepositories',
    options: { workspace, page: 1 },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const options of [
    { workspace: { ...workspace, id: '1' }, page: 1 },
    { workspace: { ...workspace, slug: '../team' }, page: 1 },
    { workspace, page: 101 },
    { workspace, page: 1, url: 'https://attacker.test' },
  ])
    expect(requestSchema.safeParse({ ...request, options }).success).toBe(false);
  const list = { id, accountId, method: 'providerBitbucketWorkspaces', page: 1 };
  expect(requestSchema.safeParse(list).success).toBe(true);
  expect(serviceRequestSchema.safeParse(list).success).toBe(false);
  const result = {
    kind: 'providerBitbucketWorkspaces',
    page: { workspaces: [workspace], nextPage: null, limited: false },
  };
  expect(resultSchema.safeParse(result).success).toBe(true);
  expect(resultSchema.safeParse({ ...result, token: 'secret' }).success).toBe(false);
});
test('exact top-level document only', () => {
  const url = 'file:///app/index.html';
  expect(isTrustedDocument({ url, parent: null }, url, true)).toBe(true);
  for (const frame of [
    null,
    { url: 'https://evil.test', parent: null },
    { url: url + '?evil', parent: null },
    { url, parent: {} },
  ])
    expect(isTrustedDocument(frame, url, true)).toBe(false);
  expect(isTrustedDocument({ url, parent: null }, url, false)).toBe(false);
  expect(windowPreferences).toMatchObject({
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  });
});
test('contract rejects arbitrary commands, paths, channels and malformed replies', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  for (const request of [
    { id, method: 'exec', command: 'git' },
    { id, method: 'open', path: '/private' },
    { id, method: 'refresh', repoId: '../private' },
  ])
    expect(requestSchema.safeParse(request).success).toBe(false);
  expect(serviceRequestSchema.safeParse({ id, method: 'open' }).success).toBe(false);
  expect(
    serviceResponseSchema.safeParse({ id, result: { kind: 'snapshot', snapshot: {} } }).success,
  ).toBe(false);
});

test('provider IPC rejects malformed hosts and keeps credential requests out of the Git service', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerConnect',
    options: { provider: 'github', origin: 'https://github.com', token: 'fixture-pat' },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const origin of [
    'not a URL',
    '',
    'https://',
    'http://github.com',
    'https://user:secret@github.com',
  ])
    expect(
      requestSchema.safeParse({ ...request, options: { ...request.options, origin } }).success,
    ).toBe(false);
});

test('device IPC accepts only session IDs for browser opening and rejects private challenge fields', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const open = { id, method: 'providerDeviceOpen', challengeId: id };
  expect(requestSchema.safeParse(open).success).toBe(true);
  expect(requestSchema.safeParse({ ...open, url: 'https://other.test' }).success).toBe(false);
  expect(serviceRequestSchema.safeParse(open).success).toBe(false);
  const response = {
    id,
    result: {
      kind: 'providerDevice',
      challenge: {
        id,
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://github.com/login/device',
        expiresAt: 900000,
        nextPollAt: 5000,
      },
    },
  };
  expect(serviceResponseSchema.safeParse(response).success).toBe(true);
  expect(
    serviceResponseSchema.safeParse({
      ...response,
      result: {
        ...response.result,
        challenge: { ...response.result.challenge, deviceCode: 'private' },
      },
    }).success,
  ).toBe(false);
});

test('GitLab IPC exposes only bounded loopback metadata and cannot open arbitrary URLs or accept private PKCE material', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const options = { origin: 'https://gitlab.com', clientId: 'public-client', callbackPort: 47653 };
  const start = { id, method: 'providerGitLabStart', options };
  expect(requestSchema.safeParse(start).success).toBe(true);
  expect(serviceRequestSchema.safeParse(start).success).toBe(false);
  for (const fields of [
    { callbackPort: 80 },
    { callbackPort: 65536 },
    { redirectUri: 'https://attacker.test' },
    { codeVerifier: 'secret' },
    { clientSecret: 'secret' },
    { origin: 'http://gitlab.com' },
  ])
    expect(requestSchema.safeParse({ ...start, options: { ...options, ...fields } }).success).toBe(
      false,
    );
  const open = { id, method: 'providerGitLabOpen', challengeId: id };
  expect(requestSchema.safeParse(open).success).toBe(true);
  expect(requestSchema.safeParse({ ...open, url: 'https://attacker.test' }).success).toBe(false);
  const challenge = {
    id,
    origin: options.origin,
    redirectUri: 'http://127.0.0.1:47653/callback',
    expiresAt: 600000,
  };
  expect(resultSchema.safeParse({ kind: 'providerGitLab', challenge }).success).toBe(true);
  for (const fields of [
    { state: 'secret' },
    { codeVerifier: 'secret' },
    { code: 'secret' },
    { redirectUri: 'http://localhost:47653/callback' },
    { redirectUri: 'http://127.0.0.1:80/callback' },
  ])
    expect(
      resultSchema.safeParse({ kind: 'providerGitLab', challenge: { ...challenge, ...fields } })
        .success,
    ).toBe(false);
});

test('repository browsing accepts bounded page numbers without renderer-supplied hosts or tokens', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerRepositories',
    accountId: 'a'.repeat(64),
    page: 1,
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const fields of [
    { page: 0 },
    { page: 101 },
    { page: 1.5 },
    { url: 'https://attacker.test' },
    { token: 'secret' },
  ])
    expect(requestSchema.safeParse({ ...request, ...fields }).success).toBe(false);
});

test('nested provider clone paths retain every namespace component and reject noncanonical credential targets', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const url = 'https://gitlab.example.test/company/division/team/project.git';
  const request = {
    id,
    method: 'clone',
    path: '/chosen/folder',
    options: { url },
    credential: { url, username: 'oauth2', password: 'fixture-secret' },
  };
  expect(serviceRequestSchema.safeParse(request).success).toBe(true);
  for (const path of [
    'company//team/project.git',
    'company/../team/project.git',
    'company/%2e%2e/team/project.git',
    'company/team%2fproject.git',
    'company/team/project.git/',
    'company/team/project.git?token=secret',
    'company/team/project.git#secret',
    'company/team\\project.git',
  ]) {
    const target = `https://gitlab.example.test/${path}`;
    expect(
      serviceRequestSchema.safeParse({
        ...request,
        options: { url: target },
        credential: { ...request.credential, url: target },
      }).success,
    ).toBe(false);
  }
  expect(
    requestSchema.safeParse({
      id,
      method: 'providerPullRequests',
      accountId: 'a'.repeat(64),
      options: {
        repository: { owner: 'company/division/team', name: 'project' },
        state: 'open',
        page: 1,
      },
    }).success,
  ).toBe(true);
});

test('saved clone tokens are accepted only by the private utility contract for the exact requested URL', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'clone',
    options: { url: 'https://github.com/team/project.git' },
    providerAccountId: 'a'.repeat(64),
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  const credential = {
    url: request.options.url,
    username: 'fixture-user',
    password: 'fixture-secret',
  };
  expect(requestSchema.safeParse({ ...request, credential }).success).toBe(false);
  const internal = {
    id: request.id,
    method: 'clone',
    path: '/chosen/folder',
    options: request.options,
    credential,
  };
  expect(serviceRequestSchema.safeParse(internal).success).toBe(true);
  expect(
    serviceRequestSchema.safeParse({
      ...internal,
      credential: { ...credential, url: 'https://other.test/team/project.git' },
    }).success,
  ).toBe(false);
  expect(
    serviceResponseSchema.safeParse({
      id: request.id,
      result: { kind: 'providerCredential', credential },
    }).success,
  ).toBe(false);
});

test('provider Git requests expose account selection but keep resolved targets and credentials private', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const operation = {
    method: 'fetch',
    repoId: 'a'.repeat(64),
    name: 'origin',
    revision: 'c'.repeat(64),
  };
  const request = { id, method: 'providerGit', accountId: 'b'.repeat(64), operation };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  const credential = {
    url: 'https://github.com/team/project.git',
    username: 'fixture-user',
    password: 'fixture-secret',
  };
  expect(requestSchema.safeParse({ ...request, credential }).success).toBe(false);
  const target = { id, method: 'providerGitTarget', operation };
  expect(requestSchema.safeParse(target).success).toBe(false);
  expect(serviceRequestSchema.safeParse(target).success).toBe(true);
  expect(
    serviceRequestSchema.safeParse({
      id,
      method: 'providerGit',
      operation,
      credential,
      token: 'c'.repeat(64),
    }).success,
  ).toBe(true);
  for (const extra of [
    { background: true },
    { url: 'https://other.test/team/project.git' },
    { credential },
  ])
    expect(
      requestSchema.safeParse({ ...request, operation: { ...operation, ...extra } }).success,
    ).toBe(false);
});

test('saved-account push accepts a reviewed plan but no caller-supplied destination URL or credential', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    repoId = 'a'.repeat(64),
    accountId = 'b'.repeat(64),
    revision = 'c'.repeat(64);
  const selection = { name: 'origin', source: 'refs/heads/main', destination: 'refs/heads/main' };
  const preview = {
    id,
    method: 'providerGit',
    accountId,
    operation: { method: 'pushPreview', repoId, selection, revision },
  };
  expect(requestSchema.safeParse(preview).success).toBe(true);
  expect(
    requestSchema.safeParse({
      ...preview,
      operation: { ...preview.operation, url: 'https://other.test/team/project.git' },
    }).success,
  ).toBe(false);
  const plan = {
    ...selection,
    sourceOid: '1'.repeat(40),
    remoteOid: '2'.repeat(40),
    token: revision,
    url: 'https://github.com/team/project.git',
  };
  const push = {
    id,
    method: 'providerGit',
    accountId,
    operation: { method: 'push', repoId, options: { plan, force: true, upstream: true } },
  };
  expect(requestSchema.safeParse(push).success).toBe(true);
  expect(
    requestSchema.safeParse({
      ...push,
      operation: { ...push.operation, credential: { password: 'secret' } },
    }).success,
  ).toBe(false);
});

test('saved pull requires working and remote revisions and resolves its upstream internally', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    repoId = 'a'.repeat(64);
  const options = { mode: 'ff-only', revision: 'b'.repeat(64) };
  const preview = { id, method: 'providerPullPreview', repoId, options };
  expect(requestSchema.safeParse(preview).success).toBe(true);
  expect(serviceRequestSchema.safeParse(preview).success).toBe(true);
  const operation = { method: 'pull', repoId, options, revision: 'c'.repeat(64) };
  const request = { id, method: 'providerGit', accountId: 'd'.repeat(64), operation };
  expect(requestSchema.safeParse(request).success).toBe(true);
  for (const extra of [
    { revision: undefined },
    { name: 'another' },
    { upstream: 'refs/heads/other' },
    { url: 'https://other.test/team/repo.git' },
    { credential: { password: 'secret' } },
  ])
    expect(
      requestSchema.safeParse({ ...request, operation: { ...operation, ...extra } }).success,
    ).toBe(false);
});

test('saved remote deletion requires a reviewed ref and exact tip without caller credentials', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    repoId = 'a'.repeat(64),
    accountId = 'b'.repeat(64),
    revision = 'c'.repeat(64);
  const selection = { name: 'origin', destination: 'refs/tags/release' };
  const preview = {
    id,
    method: 'providerGit',
    accountId,
    operation: { method: 'deleteRemotePreview', repoId, selection, revision },
  };
  expect(requestSchema.safeParse(preview).success).toBe(true);
  const plan = {
    ...selection,
    token: revision,
    url: 'https://github.com/team/repo.git',
    remoteOid: '1'.repeat(40),
  };
  const request = {
    id,
    method: 'providerGit',
    accountId,
    operation: { method: 'deleteRemote', repoId, plan },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  for (const override of [
    { remoteOid: null },
    { remoteOid: '' },
    { token: undefined },
    { destination: 'refs/notes/private' },
  ])
    expect(
      requestSchema.safeParse({
        ...request,
        operation: { ...request.operation, plan: { ...plan, ...override } },
      }).success,
    ).toBe(false);
  for (const extra of [
    { credential: { password: 'secret' } },
    { url: 'https://other.test/team/repo.git' },
    { force: true },
  ])
    expect(
      requestSchema.safeParse({ ...preview, operation: { ...preview.operation, ...extra } })
        .success,
    ).toBe(false);
});

test('pull-request browsing accepts only bounded repository selectors and account IDs', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    accountId = 'a'.repeat(64);
  const repository = { owner: 'team', name: 'project' };
  const list = {
    id,
    method: 'providerPullRequests',
    accountId,
    options: { repository, state: 'open', page: 1 },
  };
  const detail = {
    id,
    method: 'providerPullRequest',
    accountId,
    options: { repository, number: 1 },
  };
  expect(requestSchema.safeParse(list).success).toBe(true);
  expect(requestSchema.safeParse(detail).success).toBe(true);
  expect(serviceRequestSchema.safeParse(list).success).toBe(false);
  expect(serviceRequestSchema.safeParse(detail).success).toBe(false);
  for (const extra of [
    { page: 0 },
    { page: 101 },
    { state: 'unknown' },
    { origin: 'https://other.test' },
    { token: 'secret' },
    { repository: { owner: '../other', name: 'project' } },
  ])
    expect(
      requestSchema.safeParse({ ...list, options: { ...list.options, ...extra } }).success,
    ).toBe(false);
  for (const number of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    expect(
      requestSchema.safeParse({ ...detail, options: { ...detail.options, number } }).success,
    ).toBe(false);
});

test('PR files and review IPC require bounded pages, revisions and explicit review events', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    accountId = 'a'.repeat(64);
  const options = {
    repository: { owner: 'team', name: 'project' },
    number: 1,
    revision: { head: '1'.repeat(40), base: '2'.repeat(40) },
  };
  const files = { id, accountId, method: 'providerPullFiles', options: { ...options, page: 1 } };
  const review = {
    id,
    accountId,
    method: 'providerSubmitReview',
    options: { ...options, event: 'COMMENT', body: 'Review text' },
  };
  expect(requestSchema.safeParse(files).success).toBe(true);
  expect(requestSchema.safeParse(review).success).toBe(true);
  expect(serviceRequestSchema.safeParse(review).success).toBe(false);
  expect(
    requestSchema.safeParse({ ...files, options: { ...files.options, page: 31 } }).success,
  ).toBe(false);
  for (const extra of [
    { revision: undefined },
    { event: 'PENDING' },
    { event: 'REQUEST_CHANGES', body: ' ' },
    { event: 'COMMENT', body: '' },
    { body: 'x'.repeat(65537) },
    { token: 'secret' },
    { comments: [] },
    { url: 'https://other.test' },
  ])
    expect(
      requestSchema.safeParse({ ...review, options: { ...review.options, ...extra } }).success,
    ).toBe(false);
});

test('inline comment IPC accepts only explicit line or reply targets and stays out of the Git utility', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    accountId: 'a'.repeat(64),
    method: 'providerCreateComment',
    options: {
      repository: { owner: 'team', name: 'project' },
      number: 1,
      revision: { head: '1'.repeat(40), base: '2'.repeat(40) },
      body: 'A comment',
      target: { kind: 'line', path: 'src/main.ts', side: 'RIGHT', line: 2 },
    },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      options: { ...request.options, target: { kind: 'reply', commentId: 10 } },
    }).success,
  ).toBe(true);
  for (const extra of [
    { body: ' ' },
    { body: 'x'.repeat(65537) },
    { revision: undefined },
    { url: 'https://other.test' },
    { token: 'secret' },
    { target: { kind: 'line', path: 'x', line: 0, side: 'LEFT' } },
    { target: { kind: 'reply', commentId: Number.MAX_SAFE_INTEGER + 1 } },
    { target: { kind: 'reply', commentId: 10, path: 'x' } },
  ])
    expect(
      requestSchema.safeParse({ ...request, options: { ...request.options, ...extra } }).success,
    ).toBe(false);
});

test('PR creation IPC requires reviewed commits and literal branch/template selectors', () => {
  const common = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const options = {
    repository: { owner: 'team', name: 'project' },
    source: { owner: 'contributor', name: 'fork' },
    head: 'feature/name',
    base: 'main',
    revision: { head: '1'.repeat(40), base: '2'.repeat(40) },
    title: 'Change',
    body: '',
    draft: false,
    maintainerCanModify: false,
  };
  const create = { ...common, method: 'providerCreatePull', options };
  expect(requestSchema.safeParse(create).success).toBe(true);
  expect(serviceRequestSchema.safeParse(create).success).toBe(false);
  for (const extra of [
    { revision: undefined },
    { title: ' ' },
    { title: 'x\ny' },
    { body: 'x'.repeat(65537) },
    { head: '../main' },
    { head: 'feature:other' },
    { head: 'a@{1}' },
    { base: '-main' },
    { url: 'https://other.test' },
    { token: 'secret' },
  ])
    expect(requestSchema.safeParse({ ...create, options: { ...options, ...extra } }).success).toBe(
      false,
    );
  const template = {
    ...common,
    method: 'providerPullTemplate',
    options: {
      repository: options.repository,
      revision: options.revision.base,
      path: '.github/PULL_REQUEST_TEMPLATE/bug.md',
    },
  };
  expect(requestSchema.safeParse(template).success).toBe(true);
  expect(serviceRequestSchema.safeParse(template).success).toBe(false);
  for (const path of [
    '../README.md',
    '.github/PULL_REQUEST_TEMPLATE/../secret',
    'README.md',
    '/pull_request_template.md',
  ])
    expect(
      requestSchema.safeParse({ ...template, options: { ...template.options, path } }).success,
    ).toBe(false);
});

test('PR merge IPC requires explicit method and reviewed branch identities without rule bypass options', () => {
  const common = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const options = {
    repository: { owner: 'team', name: 'project' },
    number: 1,
    revision: { head: '1'.repeat(40), base: '2'.repeat(40), headRef: 'feature', baseRef: 'main' },
    method: 'squash',
  };
  const merge = { ...common, method: 'providerMergePull', options };
  const preview = {
    ...common,
    method: 'providerMergePreview',
    options: { repository: options.repository, number: 1 },
  };
  expect(requestSchema.safeParse(merge).success).toBe(true);
  expect(requestSchema.safeParse(preview).success).toBe(true);
  expect(serviceRequestSchema.safeParse(merge).success).toBe(false);
  expect(serviceRequestSchema.safeParse(preview).success).toBe(false);
  for (const extra of [
    { revision: undefined },
    { revision: { head: options.revision.head, base: options.revision.base } },
    { method: 'queue' },
    { method: 'rebase', commitTitle: 'Custom' },
    { commitTitle: ' ' },
    { commitTitle: 'x\ny' },
    { commitMessage: 'x'.repeat(65537) },
    { bypass_rules: true },
    { merge_action: 'merge_queue' },
    { url: 'https://other.test' },
    { token: 'secret' },
  ])
    expect(requestSchema.safeParse({ ...merge, options: { ...options, ...extra } }).success).toBe(
      false,
    );
});

test('PR check IPC permits bounded selectors but no caller-supplied GraphQL or credentials', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    accountId: 'a'.repeat(64),
    method: 'providerPullChecks',
    options: {
      repository: { owner: 'team', name: 'project' },
      number: 1,
      head: '1'.repeat(40),
      after: null,
    },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const extra of [
    { head: undefined },
    { head: 'main' },
    { after: '' },
    { after: 'x'.repeat(2049) },
    { after: 'a\nb' },
    { query: 'mutation {}' },
    { url: 'https://other.test/graphql' },
    { token: 'secret' },
  ])
    expect(
      requestSchema.safeParse({ ...request, options: { ...request.options, ...extra } }).success,
    ).toBe(false);
});

test('issue browsing IPC permits bounded repository selectors but no credentials or arbitrary URLs', () => {
  const common = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const repository = { owner: 'team', name: 'project' };
  const requests = [
    { ...common, method: 'providerIssues', options: { repository, state: 'open', page: 1 } },
    { ...common, method: 'providerIssue', options: { repository, number: 1 } },
    { ...common, method: 'providerIssueComments', options: { repository, number: 1, page: 1 } },
  ];
  for (const request of requests) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    for (const extra of [
      { token: 'secret' },
      { url: 'https://other.test' },
      { repository: { owner: '..', name: 'project' } },
      { page: 101 },
      { number: -1 },
    ])
      expect(
        requestSchema.safeParse({ ...request, options: { ...request.options, ...extra } }).success,
      ).toBe(false);
  }
});

test('polling policy IPC exposes only account timing and validates retry timestamps', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerPollingPolicy',
    accountId: 'a'.repeat(64),
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  expect(requestSchema.safeParse({ ...request, token: 'secret' }).success).toBe(false);
  const policy = { minimumIntervalMs: 120000, blockedUntil: 1793491320000 };
  expect(resultSchema.safeParse({ kind: 'providerPollingPolicy', policy }).success).toBe(true);
  expect(
    resultSchema.safeParse({
      kind: 'providerPollingPolicy',
      policy: { ...policy, token: 'secret' },
    }).success,
  ).toBe(false);
  for (const retryAt of [-1, Infinity, 1.5, 8640000000000001]) {
    expect(
      resultSchema.safeParse({
        kind: 'error',
        code: 'PROVIDER_RATE_LIMIT',
        message: 'Wait',
        retryAt,
      }).success,
    ).toBe(false);
    expect(
      resultSchema.safeParse({
        kind: 'providerPollingPolicy',
        policy: { ...policy, blockedUntil: retryAt },
      }).success,
    ).toBe(false);
  }
  expect(
    resultSchema.parse({
      kind: 'error',
      code: 'PROVIDER_RATE_LIMIT',
      message: 'Wait',
      retryAt: 1793491320000,
    }),
  ).toMatchObject({ retryAt: 1793491320000 });
});

test('issue action IPC requires bounded text and reviewed state without unrelated changes', () => {
  const common = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const target = {
    repository: { owner: 'team', name: 'project' },
    number: 1,
    revision: 'a'.repeat(64),
  };
  const create = { action: 'create', repository: target.repository, title: 'Title', body: '' };
  const comment = { action: 'comment', ...target, body: 'Comment' };
  const state = { action: 'state', ...target, state: 'closed', reason: 'completed' };
  const preview = {
    ...common,
    method: 'providerIssueActionPreview',
    options: { repository: target.repository, number: 1 },
  };
  expect(requestSchema.safeParse(preview).success).toBe(true);
  expect(serviceRequestSchema.safeParse(preview).success).toBe(false);
  for (const options of [create, comment, state]) {
    const request = { ...common, method: 'providerWriteIssue', options };
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    for (const extra of [
      { token: 'secret' },
      { url: 'https://other.test' },
      { labels: ['injected'] },
      { body: 'x'.repeat(65537) },
    ])
      expect(
        requestSchema.safeParse({ ...request, options: { ...options, ...extra } }).success,
      ).toBe(false);
  }
  for (const options of [
    { ...create, title: ' ' },
    { ...create, title: 'a\nb' },
    { ...comment, body: ' ' },
    { ...comment, revision: undefined },
    { ...state, revision: undefined },
    { ...state, state: 'open' },
    { ...state, reason: 'reopened' },
    { ...state, reason: 'duplicate', duplicate_issue_id: 2 },
  ])
    expect(
      requestSchema.safeParse({ ...common, method: 'providerWriteIssue', options }).success,
    ).toBe(false);
});

test('GitLab detail IPC accepts nested selectors but never passes provider reads to the Git service', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerMergeRequest',
    accountId: 'a'.repeat(64),
    options: { repository: { owner: 'group/subgroup', name: 'project' }, number: 7 },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const owner of ['../group', 'group/%2Fsecret', 'group//secret'])
    expect(
      requestSchema.safeParse({
        ...request,
        options: { ...request.options, repository: { owner, name: 'project' } },
      }).success,
    ).toBe(false);
  expect(requestSchema.safeParse({ ...request, token: 'secret' }).success).toBe(false);
});

test('GitLab file reads require all three diff revisions and bounded manual pages', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerMergeRequestFiles',
    accountId: 'a'.repeat(64),
    options: {
      repository: { owner: 'group/subgroup', name: 'project' },
      number: 7,
      revision: { head: '1'.repeat(40), base: '2'.repeat(40), start: '3'.repeat(40) },
      page: 1,
    },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const page of [0, 31, 1.5])
    expect(
      requestSchema.safeParse({ ...request, options: { ...request.options, page } }).success,
    ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      options: { ...request.options, revision: { head: '1'.repeat(40), base: '2'.repeat(40) } },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      options: { ...request.options, endpoint: 'https://attacker.test' },
    }).success,
  ).toBe(false);
});

test('GitLab discussions use bounded selectors and never enter the Git service', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerMergeRequestDiscussions',
    accountId: 'a'.repeat(64),
    options: { repository: { owner: 'group/subgroup', name: 'project' }, number: 7, page: 1 },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const page of [0, 11, 1.5])
    expect(
      requestSchema.safeParse({ ...request, options: { ...request.options, page } }).success,
    ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      options: { ...request.options, endpoint: 'https://attacker.test' },
    }).success,
  ).toBe(false);
});

test('GitLab reviewed discussion writes use strict public IPC and cannot enter the Git service', () => {
  const intent = {
    action: 'reply',
    repository: { owner: 'group/subgroup', name: 'project' },
    number: 7,
    discussionId: 'b'.repeat(40),
    body: 'Reply',
  };
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerWriteMergeDiscussion',
    accountId: 'a'.repeat(64),
    options: { intent, revision: 'c'.repeat(64) },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const options of [
    { intent },
    { ...request.options, revision: 'invalid' },
    { ...request.options, intent: { ...intent, discussionId: '../other' } },
    { ...request.options, intent: { ...intent, body: ' ' } },
    { ...request.options, intent: { ...intent, endpoint: 'https://attacker.test' } },
  ])
    expect(requestSchema.safeParse({ ...request, options }).success).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      method: 'providerMergeDiscussionPreview',
      options: intent,
    }).success,
  ).toBe(true);
});

test('GitLab inline discussion selectors require exact three-SHA locations and bounded file pages', () => {
  const options = {
    action: 'inline',
    repository: { owner: 'group/subgroup', name: 'project' },
    number: 7,
    body: 'Comment',
    page: 2,
    position: {
      revision: { base: '2'.repeat(40), head: '1'.repeat(40), start: '3'.repeat(40) },
      oldPath: 'old.ts',
      newPath: 'new.ts',
      oldLine: null,
      newLine: 21,
    },
  };
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerMergeDiscussionPreview',
    accountId: 'a'.repeat(64),
    options,
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const invalid of [
    { ...options, page: 31 },
    { ...options, position: { ...options.position, newLine: null } },
    { ...options, position: { ...options.position, oldLine: 0 } },
    { ...options, position: { ...options.position, revision: { head: '1'.repeat(40) } } },
    { ...options, position: { ...options.position, endpoint: 'https://attacker.test' } },
  ])
    expect(requestSchema.safeParse({ ...request, options: invalid }).success).toBe(false);
});

test('GitLab approval IPC requires a reviewed commit and keeps approval passwords out of reads and revocations', () => {
  const options = {
    repository: { owner: 'group/subgroup', name: 'project' },
    number: 7,
    head: '1'.repeat(40),
    action: 'approve',
    revision: 'a'.repeat(64),
    password: 'transient-password',
  };
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'providerWriteMergeApproval',
    accountId: 'a'.repeat(64),
    options,
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const invalid of [
    { ...options, head: '' },
    { ...options, revision: undefined },
    { ...options, action: 'unapprove' },
    { ...options, action: 'reset' },
  ])
    expect(requestSchema.safeParse({ ...request, options: invalid }).success).toBe(false);
  expect(
    requestSchema.safeParse({ ...request, method: 'providerMergeApprovalPreview' }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...request,
      method: 'providerMergeApprovals',
      options: { repository: options.repository, number: 7 },
    }).success,
  ).toBe(true);
});
test('GitLab creation and template IPC bind drafts and reviewed selections without Git-service access', () => {
  const envelope = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const repository = { owner: 'group/subgroup', name: 'project' };
  const intent = {
    repository,
    source: repository,
    head: 'feature/topic',
    base: 'main',
    title: 'Title',
    body: 'Body',
    draft: true,
    maintainerCanModify: false,
  };
  const write = {
    ...envelope,
    method: 'providerCreateMergeRequest',
    options: { intent, revision: 'b'.repeat(64) },
  };
  expect(requestSchema.safeParse(write).success).toBe(true);
  expect(serviceRequestSchema.safeParse(write).success).toBe(false);
  expect(requestSchema.safeParse({ ...write, options: { intent } }).success).toBe(false);
  expect(
    requestSchema.safeParse({
      ...write,
      options: { ...write.options, intent: { ...intent, head: '../bad' } },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...envelope,
      method: 'providerPreviewMergeCreation',
      options: intent,
    }).success,
  ).toBe(true);
  const template = {
    ...envelope,
    method: 'providerMergeTemplate',
    options: { repository, revision: 'c'.repeat(64), key: 'Feature' },
  };
  expect(requestSchema.safeParse(template).success).toBe(true);
  expect(serviceRequestSchema.safeParse(template).success).toBe(false);
  for (const key of ['..', '.', '../outside', 'bad\\name', 'bad\nname'])
    expect(
      requestSchema.safeParse({ ...template, options: { ...template.options, key } }).success,
    ).toBe(false);
});
test('GitLab merge IPC requires reviewed intent and rejects queues, unsupported methods and message mismatches', () => {
  const envelope = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const target = { repository: { owner: 'group/subgroup', name: 'project' }, number: 7 };
  const intent = {
    ...target,
    head: 'b'.repeat(40),
    squash: true,
    removeSourceBranch: false,
    squashMessage: 'Message',
  };
  const write = {
    ...envelope,
    method: 'providerMergeRequestMerge',
    options: { intent, revision: 'c'.repeat(64) },
  };
  expect(requestSchema.safeParse(write).success).toBe(true);
  expect(serviceRequestSchema.safeParse(write).success).toBe(false);
  expect(requestSchema.safeParse({ ...write, options: { intent } }).success).toBe(false);
  for (const changed of [
    { ...intent, autoMerge: true },
    { ...intent, method: 'rebase' },
    { ...intent, head: 'bad' },
    { ...intent, squash: false },
  ])
    expect(
      requestSchema.safeParse({ ...write, options: { ...write.options, intent: changed } }).success,
    ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...envelope,
      method: 'providerMergeRequestMergeState',
      options: target,
    }).success,
  ).toBe(true);
  expect(
    requestSchema.safeParse({
      ...envelope,
      method: 'providerMergeRequestMergePreview',
      options: intent,
    }).success,
  ).toBe(true);
});

test('GitLab pipelines and jobs require bounded pages and pinned commits outside the Git service', () => {
  const base = {
    id: '00000000-0000-4000-8000-000000000000',
    accountId: 'a'.repeat(64),
    options: {
      repository: { owner: 'group/subgroup', name: 'project' },
      number: 7,
      head: '1'.repeat(40),
      page: 1,
    },
  };
  for (const request of [
    { ...base, method: 'providerMergeRequestPipelines' },
    {
      ...base,
      method: 'providerMergeRequestPipelineJobs',
      options: { ...base.options, pipelineId: '9', pipelineSha: '2'.repeat(40), pipelinePage: 1 },
    },
  ]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    for (const extra of [
      { page: 0 },
      { page: 11 },
      { head: 'bad' },
      { endpoint: 'https://attacker.test' },
    ])
      expect(
        requestSchema.safeParse({ ...request, options: { ...request.options, ...extra } }).success,
      ).toBe(false);
    expect(requestSchema.safeParse({ ...request, token: 'secret' }).success).toBe(false);
  }
  const jobs = {
    ...base,
    method: 'providerMergeRequestPipelineJobs',
    options: { ...base.options, pipelineId: '9', pipelineSha: '2'.repeat(40), pipelinePage: 1 },
  };
  for (const extra of [
    { pipelineId: '9007199254740992' },
    { pipelineId: '../9' },
    { pipelinePage: 11 },
    { pipelineSha: '' },
  ])
    expect(
      requestSchema.safeParse({ ...jobs, options: { ...jobs.options, ...extra } }).success,
    ).toBe(false);
});

test('GitLab issue action IPC binds explicit visibility and revision without GitHub state reasons or secret fields', () => {
  const base = { id: '00000000-0000-4000-8000-000000000000', accountId: 'a'.repeat(64) };
  const intent = {
    action: 'create',
    repository: { owner: 'group/subgroup', name: 'project' },
    title: 'Test',
    body: 'Body',
    confidential: true,
  };
  const preview = { ...base, method: 'providerGitLabIssueActionPreview', options: intent };
  const write = {
    ...base,
    method: 'providerWriteGitLabIssue',
    options: { intent, revision: 'b'.repeat(64) },
  };
  for (const request of [preview, write]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    expect(requestSchema.safeParse({ ...request, token: 'secret' }).success).toBe(false);
  }
  expect(requestSchema.safeParse({ ...write, options: { intent } }).success).toBe(false);
  for (const extra of [
    { confidential: undefined },
    { title: 'x'.repeat(256) },
    { endpoint: 'https://attacker.test' },
  ])
    expect(requestSchema.safeParse({ ...preview, options: { ...intent, ...extra } }).success).toBe(
      false,
    );
  const state = { action: 'state', repository: intent.repository, number: 7, state: 'closed' };
  expect(requestSchema.safeParse({ ...preview, options: state }).success).toBe(true);
  expect(
    requestSchema.safeParse({ ...preview, options: { ...state, reason: 'completed' } }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      ...preview,
      options: { action: 'comment', repository: intent.repository, number: 7, body: 'Body' },
    }).success,
  ).toBe(false);
});

test('Bitbucket file and diff reads require pinned revisions and stay in the main process', () => {
  const options = {
    repository: { owner: 'team', name: 'project' },
    number: 1,
    page: 1,
    revision: {
      repositoryId: '{20000000-0000-4000-8000-000000000001}',
      sourceRepositoryId: '{20000000-0000-4000-8000-000000000002}',
      sourceCommit: '1'.repeat(40),
      destinationCommit: '2'.repeat(40),
    },
  };
  for (const method of ['providerBitbucketPullFiles', 'providerBitbucketPullDiff']) {
    const input =
      method === 'providerBitbucketPullDiff' ? { ...options, path: 'file.ts' } : options;
    const request = {
      id: '00000000-0000-4000-8000-000000000000',
      accountId: 'a'.repeat(64),
      method,
      options: input,
    };
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    for (const invalid of [
      { ...input, url: 'https://attacker.test' },
      { ...input, page: 101 },
      { ...input, revision: { ...options.revision, sourceCommit: '1234567' } },
    ])
      expect(requestSchema.safeParse({ ...request, options: invalid }).success).toBe(false);
  }
});

test('Bitbucket comment pages require a repository UUID and keep all credentials and URLs out of their main-only IPC contract', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    accountId: 'a'.repeat(64),
    method: 'providerBitbucketPullComments',
    options: {
      repository: { owner: 'team', name: 'project' },
      number: 1,
      repositoryId: '{20000000-0000-4000-8000-000000000001}',
      page: 1,
    },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const options of [
    { ...request.options, page: 101 },
    { ...request.options, repositoryId: '1' },
    { ...request.options, token: 'secret' },
    { ...request.options, url: 'https://attacker.test' },
  ])
    expect(requestSchema.safeParse({ ...request, options }).success).toBe(false);
  expect(
    resultSchema.safeParse({
      kind: 'providerBitbucketPullComments',
      page: { comments: [], nextPage: null, limited: false },
    }).success,
  ).toBe(true);
  expect(
    resultSchema.safeParse({
      kind: 'providerBitbucketPullComments',
      token: 'secret',
      page: { comments: [], nextPage: null, limited: false },
    }).success,
  ).toBe(false);
});

test('command preferences accept only bounded known data on strict main-only routes', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const requests = [
    { id, method: 'commandPreferences' },
    { id, method: 'commandKeymapSave', revision: 0, keymap: '{}' },
    {
      id,
      method: 'commandPreferencesMigrate',
      keymap: '{}',
      usage: { 'repository.clone': { weight: 1, time: 100 } },
    },
    { id, method: 'commandInvoked', command: 'repository.clone' },
  ];
  for (const request of requests) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    expect(requestSchema.safeParse({ ...request, path: '/tmp/arbitrary' }).success).toBe(false);
  }
  expect(requestSchema.safeParse({ ...requests[1], keymap: 'x'.repeat(32769) }).success).toBe(
    false,
  );
  expect(requestSchema.safeParse({ ...requests[1], revision: -1 }).success).toBe(false);
  expect(
    requestSchema.safeParse({
      ...requests[2],
      usage: { 'unknown.command': { weight: 1, time: 1 } },
    }).success,
  ).toBe(false);
  expect(requestSchema.safeParse({ ...requests[3], command: 'shell.run' }).success).toBe(false);
  expect(
    resultSchema.safeParse({
      kind: 'commandPreferences',
      state: { revision: 0, keymap: '{}', usage: {}, initialized: true, warning: null },
    }).success,
  ).toBe(true);
});

test('native command context is bounded, main-only and cannot carry arbitrary actions', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'commandContext',
    revision: 0,
    available: ['app.commands', 'repository.clone'],
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  expect(requestSchema.safeParse({ ...request, available: ['shell.run'] }).success).toBe(false);
  expect(
    requestSchema.safeParse({ ...request, available: Array(65).fill('app.commands') }).success,
  ).toBe(false);
  expect(requestSchema.safeParse({ ...request, javascript: 'arbitrary code' }).success).toBe(false);
});

test('commit drafts are bounded main-only data with no caller-selected filesystem path', () => {
  const request = {
    id: '00000000-0000-4000-8000-000000000000',
    method: 'commitDraftSave',
    repoId: 'opened-repository',
    revision: null,
    draft: { message: 'Text', amendMessage: '', amend: false, amendHead: null, sign: 'default' },
  };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const patch of [
    { path: '/tmp/arbitrary' },
    { revision: '../arbitrary' },
    { repoId: '' },
    { draft: { ...request.draft, message: 'x'.repeat(65537) } },
    { draft: { ...request.draft, amendMessage: 'x'.repeat(65537) } },
    { draft: { ...request.draft, sign: 'shell' } },
    { draft: { ...request.draft, token: 'secret' } },
  ])
    expect(requestSchema.safeParse({ ...request, ...patch }).success).toBe(false);
  expect(
    resultSchema.safeParse({ kind: 'commitDraft', state: { revision: null, draft: null } }).success,
  ).toBe(true);
  expect(
    resultSchema.safeParse({
      kind: 'commitDraft',
      state: { revision: null, draft: null, path: '/tmp/arbitrary' },
    }).success,
  ).toBe(false);
});

test('working-file recovery messages stay in main and validate the file identity and draft contents', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const open = { id, method: 'workingDraftOpen', session: id, repoId: 'opened', pathBytes: 'YQ==' };
  const draft = { token: 'f'.repeat(64), text: 'draft', newline: 'crlf' };
  const write = { id, method: 'workingDraftWrite', session: id, draft };
  const close = { id, method: 'workingDraftClose', session: id, discard: true };
  for (const request of [
    { id, method: 'workingDraftList', repoId: 'opened' },
    open,
    write,
    { ...write, draft: null },
    close,
  ]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    expect(requestSchema.safeParse({ ...request, path: '/tmp/file' }).success).toBe(false);
  }
  for (const patch of [
    { token: '' },
    { text: '\0' },
    { text: 'x'.repeat(2097153) },
    { newline: 'mixed' },
  ]) {
    expect(requestSchema.safeParse({ ...write, draft: { ...draft, ...patch } }).success).toBe(
      false,
    );
  }
});

test('conflict recovery limits line choices to the worker bounds and keeps recovered text out of the Git service', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const draft = {
    editor: 'conflict',
    token: 'e'.repeat(64),
    text: 'reviewed',
    choices: [{ index: 1, ours: '01', theirs: '' }],
  };
  const request = { id, method: 'workingDraftWrite', session: id, draft };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  for (const choices of [
    [{ index: 2000, ours: '', theirs: '' }],
    [draft.choices[0], draft.choices[0]],
    [{ index: 0, ours: 'x', theirs: '' }],
    [{ index: 0, ours: '1'.repeat(10001), theirs: '' }],
  ]) {
    expect(requestSchema.safeParse({ ...request, draft: { ...draft, choices } }).success).toBe(
      false,
    );
  }
});

test('native editor draft storage accepts bounded text and reviewed identities on main-only routes', () => {
  const id = '00000000-0000-4000-8000-000000000000',
    repoId = 'a'.repeat(64);
  const write = { id, method: 'nativeDraftWrite', requestId: id, promptId: id, text: 'edited' };
  for (const request of [
    write,
    { id, method: 'nativeDraftCandidates', requestId: id, promptId: id },
    { id, method: 'nativeDraftDismiss', requestId: id, promptId: id, discard: false },
    { id, method: 'nativeDraftRead', repoId, promptId: id },
    { id, method: 'nativeDraftRemove', repoId, promptId: id, revision: 'f'.repeat(64) },
  ]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    expect(requestSchema.safeParse({ ...request, path: 'arbitrary' }).success).toBe(false);
  }
  expect(requestSchema.safeParse({ ...write, text: '\0' }).success).toBe(false);
  expect(requestSchema.safeParse({ ...write, text: 'ü'.repeat(524289) }).success).toBe(false);
});

test('Bitbucket build and merge check reads have main-only, bounded IPC inputs', () => {
  const common = {
    id: '00000000-0000-4000-8000-000000000000',
    accountId: 'a'.repeat(64),
  };
  const endpoint = { repository: null, branch: 'main', commit: '123abcd' };
  const review = {
    repository: { owner: 'team', name: 'project' },
    number: 1,
    repositoryId: '{20000000-0000-4000-8000-000000000001}',
    source: endpoint,
  };
  const statuses = {
    ...common,
    method: 'providerBitbucketPullStatuses',
    options: { ...review, page: 1 },
  };
  const merge = {
    ...common,
    method: 'providerBitbucketPullMergeability',
    options: { ...review, destination: endpoint },
  };
  for (const request of [statuses, merge]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    expect(
      requestSchema.safeParse({
        ...request,
        options: { ...request.options, url: 'https://ci.invalid' },
      }).success,
    ).toBe(false);
  }
  expect(requestSchema.safeParse({ ...merge, options: review }).success).toBe(false);
  expect(requestSchema.safeParse({ ...statuses, options: { ...review, page: 101 } }).success).toBe(
    false,
  );
});
