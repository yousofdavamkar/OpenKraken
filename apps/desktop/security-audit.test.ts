import {
  chmod,
  link,
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { afterEach, describe, expect, test } from 'vitest';
import { GitProgressLines, redactGitMessage } from '../../packages/git-core/src/progress.js';
import {
  desktopEventSchema,
  refSchema,
  requestSchema,
  resultSchema,
  serviceRequestSchema,
  serviceResponseSchema,
} from '@openkraken/ipc-contract';
import { protection } from '../../tests/provider-protection.js';
import { AiCredentialError, AiVault } from './src/ai-vault.js';
import { redactAndBoundPayload } from './src/ai-service.js';
import { Diagnostics } from './src/diagnostics.js';
import { resolveRepoRelativePath } from './src/external-tools.js';
import { JiraCredentialError, JiraVault } from './src/jira-vault.js';
import {
  ProviderCredentialError,
  ProviderVault,
  electronSecretProtection,
} from './src/provider-vault.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  while (temporaryDirectories.length) {
    const dir = temporaryDirectories.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(dir);
  return dir;
}

type ZodLike = {
  def?: {
    type?: string;
    shape?: Record<string, ZodLike>;
    catchall?: ZodLike;
    options?: ZodLike[];
    element?: ZodLike;
    innerType?: ZodLike;
    in?: ZodLike;
    out?: ZodLike;
    left?: ZodLike;
    right?: ZodLike;
    items?: ZodLike[];
    rest?: ZodLike | null;
    keyType?: ZodLike;
    valueType?: ZodLike;
    getter?: () => ZodLike;
    values?: unknown[];
  };
  safeParse?: (value: unknown) => {
    success: boolean;
    error?: { issues: Array<{ code: string; keys?: string[]; path?: PropertyKey[] }> };
  };
};

function collectNonStrictObjects(
  root: ZodLike,
  rootPath: string,
  allowedStripNodes: Set<object> = new Set(),
): string[] {
  const seen = new Set<object>();
  const violations: string[] = [];

  function walk(node: ZodLike | undefined | null, path: string) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const def = node.def;
    if (!def) return;
    if (def.type === 'object') {
      const catchallType = def.catchall?.def?.type;
      if (catchallType !== 'never') {
        const isAllowedStrip = allowedStripNodes.has(node) && catchallType === undefined;
        if (!isAllowedStrip) violations.push(path);
      }
      for (const [key, child] of Object.entries(def.shape ?? {})) {
        walk(child, `${path}.${key}`);
      }
      if (def.catchall) walk(def.catchall, `${path}.<catchall>`);
      return;
    }
    if (def.type === 'union' || def.type === 'discriminatedUnion') {
      (def.options ?? []).forEach((option, index) => {
        const methodLiteral = option.def?.shape?.method?.def?.values?.[0];
        const kindLiteral = option.def?.shape?.kind?.def?.values?.[0];
        const typeLiteral = option.def?.shape?.type?.def?.values?.[0];
        const label =
          typeof methodLiteral === 'string'
            ? methodLiteral
            : typeof kindLiteral === 'string'
              ? kindLiteral
              : typeof typeLiteral === 'string'
                ? typeLiteral
                : String(index);
        walk(option, `${path}[${label}]`);
      });
      return;
    }
    if (def.type === 'array') walk(def.element, `${path}[]`);
    if (def.innerType) walk(def.innerType, path);
    if (def.in) walk(def.in, `${path}.in`);
    if (def.out) walk(def.out, `${path}.out`);
    if (def.left) walk(def.left, `${path}.left`);
    if (def.right) walk(def.right, `${path}.right`);
    if (def.items) def.items.forEach((item, index) => walk(item, `${path}[${index}]`));
    if (def.rest) walk(def.rest, `${path}[rest]`);
    if (def.keyType) walk(def.keyType, `${path}.<key>`);
    if (def.valueType) walk(def.valueType, `${path}.<value>`);
    if (def.getter) walk(def.getter(), `${path}.<lazy>`);
  }

  walk(root, rootPath);
  return violations;
}

function unionBranchMap(schema: ZodLike) {
  const map = new Map<string, ZodLike>();
  for (const option of schema.def?.options ?? []) {
    const method = option.def?.shape?.method?.def?.values?.[0];
    if (typeof method === 'string') map.set(method, option);
  }
  return map;
}

describe('M8 security audit: IPC schema strictness and trust boundaries', () => {
  test('every object schema across requestSchema, serviceRequestSchema, and desktopEventSchema enforces .strict(), and result/response schemas enforce .strict() everywhere except strip-mode refSchema', () => {
    const allowedOutboundStrip = new Set<object>([refSchema as unknown as object]);
    const violations = [
      ...collectNonStrictObjects(requestSchema as unknown as ZodLike, 'requestSchema'),
      ...collectNonStrictObjects(
        serviceRequestSchema as unknown as ZodLike,
        'serviceRequestSchema',
      ),
      ...collectNonStrictObjects(desktopEventSchema as unknown as ZodLike, 'desktopEventSchema'),
      ...collectNonStrictObjects(
        serviceResponseSchema as unknown as ZodLike,
        'serviceResponseSchema',
        allowedOutboundStrip,
      ),
      ...collectNonStrictObjects(
        resultSchema as unknown as ZodLike,
        'resultSchema',
        allowedOutboundStrip,
      ),
    ];
    expect(violations).toEqual([]);

    // Confirm refSchema strips unknown keys rather than passing them through.
    const parsedRef = refSchema.parse({
      name: 'refs/heads/main',
      shortName: 'main',
      kind: 'local',
      target: 'a'.repeat(40),
      objectType: 'commit',
      peeledType: '',
      isHead: true,
      __injectedExtra__: 'must-be-stripped',
    });
    expect(parsedRef).not.toHaveProperty('__injectedExtra__');
  });

  test('every branch of requestSchema and serviceRequestSchema rejects unexpected unknown keys at runtime', () => {
    const requestBranches = unionBranchMap(requestSchema as unknown as ZodLike);
    const serviceBranches = unionBranchMap(serviceRequestSchema as unknown as ZodLike);
    expect(requestBranches.size).toBeGreaterThan(200);
    expect(serviceBranches.size).toBeGreaterThan(60);

    const probeKey = '__unexpectedSecurityAuditKey__';
    for (const [method, branch] of requestBranches) {
      const parsed = branch.safeParse?.({
        id: '11111111-1111-4111-8111-111111111111',
        method,
        [probeKey]: 'injected',
      });
      expect(parsed?.success, `requestSchema.${method} must reject unknown keys`).toBe(false);
      const unrecognized = parsed?.error?.issues.some(
        (issue) => issue.code === 'unrecognized_keys' && issue.keys?.includes(probeKey),
      );
      expect(unrecognized, `requestSchema.${method} must report unrecognized_keys`).toBe(true);
    }

    for (const [method, branch] of serviceBranches) {
      const parsed = branch.safeParse?.({
        id: '11111111-1111-4111-8111-111111111111',
        method,
        [probeKey]: 'injected',
      });
      expect(parsed?.success, `serviceRequestSchema.${method} must reject unknown keys`).toBe(
        false,
      );
      const unrecognized = parsed?.error?.issues.some(
        (issue) => issue.code === 'unrecognized_keys' && issue.keys?.includes(probeKey),
      );
      expect(unrecognized, `serviceRequestSchema.${method} must report unrecognized_keys`).toBe(
        true,
      );
    }
  });

  test('every main-only method is rejected by serviceRequestSchema and cannot cross into the Git utility process', () => {
    const requestBranches = unionBranchMap(requestSchema as unknown as ZodLike);
    const serviceBranches = unionBranchMap(serviceRequestSchema as unknown as ZodLike);
    const mainOnlyMethods = [...requestBranches.keys()].filter((m) => !serviceBranches.has(m));
    expect(mainOnlyMethods.length).toBeGreaterThan(150);

    // Explicitly verify every sensitive main-process domain is represented in main-only methods.
    const requiredMainOnlySamples = [
      'providerAccounts',
      'providerConnect',
      'providerDisconnect',
      'providerVerify',
      'providerDeviceStart',
      'providerGitLabStart',
      'providerBitbucketStart',
      'aiRead',
      'aiSaveConfig',
      'aiPreview',
      'aiExecute',
      'agentStatusRead',
      'agentStatusSetEnabled',
      'jiraAccounts',
      'jiraConnect',
      'jiraDisconnect',
      'jiraIssues',
      'sshKeysList',
      'sshKeyGenerate',
      'sshKeyUpload',
      'externalToolsRead',
      'externalToolsSave',
      'externalToolsPickExecutable',
      'terminalOpen',
      'terminalInput',
      'terminalClose',
      'updatesRead',
      'updatesCheck',
      'updatesInstall',
      'crashReporting',
      'diagnosticsRead',
      'contextMenu',
      'userPreferencesRead',
      'userPreferencesSave',
      'repoPreferencesSave',
      'appearance',
      'appearanceSave',
      'commandPreferences',
      'avatars',
      'repositoryTabsRead',
      'repositoryTabClose',
      'reopenRepository',
      'openDiscoveredRepository',
      'repositoryLink',
      'activityRead',
      'workingDraftOpen',
      'commitDraftSave',
    ];
    for (const method of requiredMainOnlySamples) {
      expect(requestBranches.has(method), `${method} must exist in requestSchema`).toBe(true);
      expect(
        serviceBranches.has(method),
        `${method} must NOT be present in serviceRequestSchema`,
      ).toBe(false);
    }

    // Verify NONE of the main-only methods pass serviceRequestSchema.
    for (const method of mainOnlyMethods) {
      const parsed = serviceRequestSchema.safeParse({
        id: '11111111-1111-4111-8111-111111111111',
        method,
      });
      expect(parsed.success, `serviceRequestSchema must reject main-only method ${method}`).toBe(
        false,
      );
    }

    // Verify no forbidden prefix ever leaks into serviceRequestSchema.
    const forbiddenServicePrefixes = [
      'ai',
      'agentStatus',
      'jira',
      'sshKey',
      'externalTool',
      'terminal',
      'update',
      'checkUpdate',
      'downloadUpdate',
      'installUpdate',
      'crashReport',
      'diagnostic',
      'showContextMenu',
      'preference',
      'savePreference',
      'appearance',
      'saveAppearance',
      'repositoryTab',
      'closeRepositoryTab',
      'reorderRepositoryTab',
      'reopenRepository',
      'openDiscoveredRepository',
      'repositoryLink',
      'activity',
      'command',
      'avatar',
      'workingDraft',
      'commitDraft',
      'pullDraft',
      'issueDraft',
      'reviewDraft',
      'mergeDraft',
    ];
    for (const method of serviceBranches.keys()) {
      for (const prefix of forbiddenServicePrefixes) {
        if (prefix === 'update' && method === 'updateSubmodules') continue;
        expect(
          method.startsWith(prefix),
          `Git utility schema unexpectedly exposes ${method} (matches ${prefix})`,
        ).toBe(false);
      }
      if (method.startsWith('provider')) {
        expect(['providerGit', 'providerGitTarget', 'providerPullPreview']).toContain(method);
      }
    }

    // Verify internal utility-only method cannot be sent by the renderer.
    expect(requestBranches.has('providerGitTarget')).toBe(false);
    expect(
      requestSchema.safeParse({
        id: '11111111-1111-4111-8111-111111111111',
        method: 'providerGitTarget',
        repoId: 'a'.repeat(64),
        remote: 'origin',
      }).success,
    ).toBe(false);
  });

  test('renderer requests cannot inject filesystem paths or raw credentials on dialog/auth-gated methods', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const repoId = 'a'.repeat(64);
    expect(requestSchema.safeParse({ id, method: 'open', path: '/etc/passwd' }).success).toBe(
      false,
    );
    expect(requestSchema.safeParse({ id, method: 'init', path: '/tmp/evil' }).success).toBe(false);
    expect(
      requestSchema.safeParse({
        id,
        method: 'clone',
        url: 'https://example.com/repo.git',
        targetPath: '/tmp/evil',
      }).success,
    ).toBe(false);
    expect(requestSchema.safeParse({ id, method: 'discover', path: '/' }).success).toBe(false);
    expect(
      requestSchema.safeParse({
        id,
        method: 'addWorktree',
        repoId,
        targetPath: '/tmp/evil',
        newBranch: 'feat/test',
      }).success,
    ).toBe(false);
    expect(
      requestSchema.safeParse({
        id,
        method: 'providerGit',
        repoId,
        credential: { username: 'x-access-token', secret: 'ghp_injected' },
        operation: { method: 'fetch', remote: 'origin', prune: false, tags: false },
      }).success,
    ).toBe(false);
  });
});

describe('M8 security audit: URL redaction, path containment, and diagnostics boundaries', () => {
  test('redactGitMessage and GitProgressLines mask credentials, @ in passwords, apostrophes, and query tokens safely', () => {
    const samples = [
      {
        input:
          "fatal: could not access 'https://alice:pa'ss@w0rd@git.example.com/org/repo.git?token=sec'ret&x=1#frag'",
        host: 'git.example.com',
        secrets: ['alice', "pa'ss@w0rd", "sec'ret", 'frag'],
      },
      {
        input: 'remote: https://ghp_SuperSecretToken1234567890@github.com/org/private.git',
        host: 'github.com',
        secrets: ['ghp_SuperSecretToken1234567890'],
      },
      {
        input: 'ssh://git:my@pass@gitlab.example.com/group/project.git?private_token=glpat-123',
        host: 'gitlab.example.com',
        secrets: ['my@pass', 'glpat-123'],
      },
    ];

    for (const { input, host, secrets } of samples) {
      const redacted = redactGitMessage(input);
      for (const secret of secrets) {
        expect(redacted).not.toContain(secret);
      }
      expect(redacted).toContain(host);
    }

    // Non-secret SSH username without password remains readable while query params are still redacted.
    expect(redactGitMessage('ssh://git@github.com/org/repo.git?token=abc')).toBe(
      'ssh://git@github.com/org/repo.git[redacted parameters]',
    );

    // Split chunks across credential boundary in GitProgressLines never emit unmasked tokens.
    const emitted: string[] = [];
    const lines = new GitProgressLines((line) => emitted.push(line));
    lines.push(Buffer.from("Fetching 'https://user:sec"));
    lines.push(Buffer.from("ret@p'ass@example.com/repo.git?access_token=tok'123'\n"));
    lines.end();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toContain('secret');
    expect(emitted[0]).not.toContain("p'ass");
    expect(emitted[0]).not.toContain("tok'123");
    expect(emitted[0]).toContain('[credentials]@example.com');
  });

  test('redactAndBoundPayload masks HTTP(S) userinfo with @ and apostrophes, ssh passwords, auth headers, and query/fragment tokens', () => {
    const raw = [
      "remote = 'https://alice:pa'ss@w0rd@git.example.com/org/repo.git?access_token=tok'abc&other=ok#id_token=frag_sec'",
      'mirror = https://ghp_1234567890abcdefghij123456@github.com/org/repo.git',
      'ssh_pass = ssh://deploy:p@ssword@git.example.com/org/repo.git',
      'ssh_key = ssh://git@github.com/org/repo.git',
      'Authorization: Bearer my-bearer-secret-value',
      'Authorization: Basic dXNlcjpzZWNyZXQ=',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nabcdef123456\n-----END OPENSSH PRIVATE KEY-----',
      'token=sk-ant-1234567890abcdef1234567890',
    ].join('\n');

    const result = redactAndBoundPayload(raw);
    expect(result.redactedCount).toBeGreaterThanOrEqual(7);
    expect(result.payloadText).not.toContain("pa'ss@w0rd");
    expect(result.payloadText).not.toContain("tok'abc");
    expect(result.payloadText).not.toContain('frag_sec');
    expect(result.payloadText).not.toContain('ghp_1234567890abcdefghij123456');
    expect(result.payloadText).not.toContain('p@ssword');
    expect(result.payloadText).not.toContain('my-bearer-secret-value');
    expect(result.payloadText).not.toContain('dXNlcjpzZWNyZXQ=');
    expect(result.payloadText).not.toContain('abcdef123456');
    expect(result.payloadText).not.toContain('sk-ant-1234567890abcdef1234567890');
    // Preserves non-secret SSH username.
    expect(result.payloadText).toContain('ssh://git@github.com/org/repo.git');
  });

  test('Diagnostics enforces strict content-free allowlists and never persists credentials or URLs', async () => {
    const dir = await makeTempDir('ok-diag-audit-');
    const diagnostics = new Diagnostics(dir, {
      version: '0.1.0',
      platform: process.platform,
      arch: process.arch,
    });
    const secretUrl = 'https://user:supersecret@git.example.com/repo?token=secret123';
    diagnostics.failure('git', `crashed on ${secretUrl}`);
    await diagnostics.track(
      {
        id: '11111111-1111-4111-8111-111111111111',
        method: 'fetch',
        repoId: 'a'.repeat(64),
        name: 'origin',
      },
      async () => ({
        kind: 'error',
        code: `RAW_${secretUrl}`,
        message: `fatal: ${secretUrl}`,
      }),
    );
    const state = await diagnostics.read();
    await diagnostics.close();

    const files = await readdir(dir);
    expect(files).toContain('diagnostics-0.json');
    const persisted = await readFile(join(dir, 'diagnostics-0.json'), 'utf8');
    expect(persisted).not.toContain('supersecret');
    expect(persisted).not.toContain('secret123');
    expect(persisted).not.toContain('git.example.com');
    expect(JSON.stringify(state)).not.toContain('supersecret');
    expect(state.entries.some((e) => e.type === 'process' && e.reason === 'unknown')).toBe(true);
    expect(state.entries.some((e) => e.type === 'request' && e.code === 'OTHER')).toBe(true);
  });

  test('resolveRepoRelativePath rejects traversal, .git, Windows backslashes, and colon paths across platforms', () => {
    const repo = '/tmp/safe-repo';
    const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64');

    expect(resolveRepoRelativePath(repo, b64('src/index.ts'), 'linux')).toEqual({
      absPath: join(repo, 'src/index.ts'),
      relPath: 'src/index.ts',
    });
    for (const bad of [
      '',
      '../outside.txt',
      '/etc/passwd',
      '.git',
      '.git/config',
      'sub/.git/hooks/pre-commit',
      'foo\\.git\\config',
      '..\\..\\Windows\\System32\\cmd.exe',
      'C:evil.txt',
      'C:\\Windows\\win.ini',
      'foo:bar.txt',
      'bad\0file.txt',
    ]) {
      expect(
        () => resolveRepoRelativePath(repo, b64(bad), 'linux'),
        `linux must reject ${bad}`,
      ).toThrow();
      expect(
        () => resolveRepoRelativePath(repo, b64(bad), 'win32'),
        `win32 must reject ${bad}`,
      ).toThrow();
    }
  });
});

describe('M8 security audit: AiVault, JiraVault, and ProviderVault keychain & filesystem hardening', () => {
  test('all three vaults refuse Linux plaintext backends (basic_text, unknown) and accept real Linux keychains', async () => {
    type LinuxBackend = Parameters<typeof electronSecretProtection>[0] extends {
      getSelectedStorageBackend?: () => infer R;
    }
      ? R
      : never;
    const makeSafeStorage = (backend: LinuxBackend) =>
      electronSecretProtection(
        {
          isAsyncEncryptionAvailable: async () => true,
          getSelectedStorageBackend: () => backend,
          encryptStringAsync: async (text) => Buffer.from(text),
          decryptStringAsync: async (buf) => ({ result: buf.toString(), shouldReEncrypt: false }),
        },
        'linux',
      );

    for (const badBackend of ['basic_text', 'unknown'] as const) {
      const blocked = makeSafeStorage(badBackend);
      expect(await blocked.available()).toBe(false);
      const profile = await makeTempDir('ok-vault-linux-block-');
      await expect(new AiVault(profile, blocked).write('sk-test-secret')).rejects.toMatchObject({
        code: 'KEYCHAIN_UNAVAILABLE',
      });
      await expect(
        new JiraVault(profile, blocked).write('cloud:https://org.atlassian.net', {
          deployment: 'cloud',
          email: 'dev@example.test',
          token: 'jira-secret-token',
        }),
      ).rejects.toMatchObject({
        code: 'KEYCHAIN_UNAVAILABLE',
      });
      await expect(
        new ProviderVault(profile, blocked).write(
          'github:https://api.github.com',
          'ghp_secret_value',
        ),
      ).rejects.toMatchObject({
        code: 'KEYCHAIN_UNAVAILABLE',
      });
    }

    for (const goodBackend of ['gnome_libsecret', 'kwallet6'] as const) {
      expect(await makeSafeStorage(goodBackend).available()).toBe(true);
    }
  });

  test('AiVault, JiraVault, and ProviderVault enforce 0600 permissions, reject symlinks and hard links, and never leak secrets in errors', async () => {
    const profile = await makeTempDir('ok-vault-fs-audit-');
    const aiSecret = 'sk-ai-ultra-secret-987654321';
    const jiraSecret = 'ATATT3x-jira-ultra-secret-987654321';
    const providerSecret = 'ghp_provider_ultra_secret_987654321';
    const jiraKey = 'cloud:https://team.atlassian.net';
    const providerKey = 'github:https://api.github.com';

    const prot = protection();
    const aiVault = new AiVault(profile, prot);
    const jiraVault = new JiraVault(profile, prot);
    const providerVault = new ProviderVault(profile, prot);

    await aiVault.write(aiSecret);
    await jiraVault.write(jiraKey, {
      deployment: 'cloud',
      email: 'dev@example.test',
      token: jiraSecret,
    });
    await providerVault.write(providerKey, providerSecret);

    const vaultEntries = [
      {
        name: 'AiVault',
        dir: join(profile, 'ai-secrets'),
        secret: aiSecret,
        read: () => aiVault.read(),
        ErrorClass: AiCredentialError,
      },
      {
        name: 'JiraVault',
        dir: join(profile, 'jira-secrets'),
        secret: jiraSecret,
        read: () => jiraVault.read(jiraKey),
        ErrorClass: JiraCredentialError,
      },
      {
        name: 'ProviderVault',
        dir: join(profile, 'provider-secrets'),
        secret: providerSecret,
        read: () => providerVault.read(providerKey),
        ErrorClass: ProviderCredentialError,
      },
    ];

    for (const entry of vaultEntries) {
      const files = await readdir(entry.dir);
      expect(files).toHaveLength(1);
      const filePath = join(entry.dir, files[0]!);
      const raw = await readFile(filePath);
      expect(raw.includes(Buffer.from(entry.secret))).toBe(false);

      if (process.platform !== 'win32') {
        expect((await stat(entry.dir)).mode & 0o777).toBe(0o700);
        expect((await lstat(filePath)).mode & 0o777).toBe(0o600);

        // Overly permissive mode (0644) must be rejected on read.
        await chmod(filePath, 0o644);
        await expect(
          entry.read(),
          `${entry.name} must reject 0644 secret file`,
        ).rejects.toBeInstanceOf(entry.ErrorClass);
        await chmod(filePath, 0o600);

        // Hard-linked secret file (nlink > 1) must be rejected on read.
        const hardLinkPath = join(profile, `${entry.name}-hardlink`);
        await link(filePath, hardLinkPath);
        await expect(
          entry.read(),
          `${entry.name} must reject hard-linked secret file`,
        ).rejects.toBeInstanceOf(entry.ErrorClass);
        await rm(hardLinkPath, { force: true });

        // Symlink replacing secret file must be rejected via O_NOFOLLOW / lstat.
        const realCopy = join(profile, `${entry.name}-symlink-target`);
        await writeFile(realCopy, raw, { mode: 0o600 });
        await rm(filePath);
        await symlink(realCopy, filePath);
        await expect(
          entry.read(),
          `${entry.name} must reject symlinked secret file`,
        ).rejects.toBeInstanceOf(entry.ErrorClass);
        await rm(filePath);
        await writeFile(filePath, raw, { mode: 0o600 });
      }
    }

    // Secrets must never appear in errors when encryption/decryption fails.
    const failingProtection = {
      available: async () => true,
      encrypt: async (text: string) => {
        throw new Error(`OS keychain failure for payload: ${text}`);
      },
      decrypt: async () => {
        throw new Error(`OS keychain decrypt failure: ${aiSecret} ${jiraSecret} ${providerSecret}`);
      },
    };
    const badAi = new AiVault(profile, failingProtection);
    const badJira = new JiraVault(profile, failingProtection);
    const badProvider = new ProviderVault(profile, failingProtection);

    for (const op of [
      () => badAi.write(aiSecret),
      () => badAi.read(),
      () =>
        badJira.write(jiraKey, {
          deployment: 'cloud',
          email: 'dev@example.test',
          token: jiraSecret,
        }),
      () => badJira.read(jiraKey),
      () => badProvider.write(providerKey, providerSecret),
      () => badProvider.read(providerKey),
    ]) {
      let caught: unknown;
      try {
        await op();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      const message = (caught as Error).message;
      expect(message).not.toContain(aiSecret);
      expect(message).not.toContain(jiraSecret);
      expect(message).not.toContain(providerSecret);
    }

    // Symlinked vault directories must be rejected on save.
    if (process.platform !== 'win32') {
      const symlinkProfile = await makeTempDir('ok-vault-symlink-dir-');
      const targetDir = await makeTempDir('ok-vault-real-dir-');
      await chmod(targetDir, 0o700);
      await symlink(targetDir, join(symlinkProfile, 'ai-secrets'));
      await symlink(targetDir, join(symlinkProfile, 'jira-secrets'));
      await symlink(targetDir, join(symlinkProfile, 'provider-secrets'));

      await expect(new AiVault(symlinkProfile, prot).write(aiSecret)).rejects.toMatchObject({
        code: 'CREDENTIAL_IO',
      });
      await expect(
        new JiraVault(symlinkProfile, prot).write(jiraKey, {
          deployment: 'cloud',
          email: 'dev@example.test',
          token: jiraSecret,
        }),
      ).rejects.toMatchObject({
        code: 'CREDENTIAL_IO',
      });
      await expect(
        new ProviderVault(symlinkProfile, prot).write(providerKey, providerSecret),
      ).rejects.toMatchObject({
        code: 'CREDENTIAL_IO',
      });
    }
  });
});
