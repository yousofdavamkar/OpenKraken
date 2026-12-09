import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';
import { protection } from '../../tests/provider-protection.js';
import { providerServer } from '../../tests/provider-server.js';
import { AppSettings } from './src/app-settings.js';
import { AiCredentialError, AiVault, electronSecretProtection } from './src/ai-vault.js';
import { AiService, AiServiceError, redactAndBoundPayload } from './src/ai-service.js';

const server = providerServer();

const cleanupDirs: string[] = [];
afterEach(async () => {
  while (cleanupDirs.length) {
    const dir = cleanupDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Dev',
      GIT_AUTHOR_EMAIL: 'dev@example.test',
      GIT_COMMITTER_NAME: 'Test Dev',
      GIT_COMMITTER_EMAIL: 'dev@example.test',
    },
  }).trim();
}

async function createTempRepo() {
  const repo = await makeTempDir('ok-ai-repo-');
  git(repo, ['init', '-b', 'main']);
  await writeFile(join(repo, 'app.ts'), 'export const value = 1;\n', 'utf8');
  git(repo, ['add', 'app.ts']);
  git(repo, ['commit', '-m', 'Initial commit']);
  return repo;
}

test('AiVault uses OS safeStorage protection, refuses Linux plaintext backend, and never writes plaintext keys', async () => {
  const linuxBasic = electronSecretProtection(
    {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'basic_text',
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (buf) => ({ result: buf.toString(), shouldReEncrypt: false }),
    },
    'linux',
  );
  expect(await linuxBasic.available()).toBe(false);

  const linuxLibsecret = electronSecretProtection(
    {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (buf) => ({ result: buf.toString(), shouldReEncrypt: false }),
    },
    'linux',
  );
  expect(await linuxLibsecret.available()).toBe(true);

  const profile = await makeTempDir('ok-ai-vault-');
  const blockedVault = new AiVault(profile, linuxBasic);
  await expect(blockedVault.write('sk-secret-key')).rejects.toMatchObject({
    code: 'KEYCHAIN_UNAVAILABLE',
  });

  const vault = new AiVault(profile, protection());
  expect(await vault.has()).toBe(false);
  expect(await vault.read()).toBeUndefined();

  await vault.write('sk-super-secret-value-123');
  expect(await vault.has()).toBe(true);
  expect(await vault.read()).toBe('sk-super-secret-value-123');

  const files = await readdir(join(profile, 'ai-secrets'));
  expect(files).toHaveLength(1);
  const storedBytes = await readFile(join(profile, 'ai-secrets', files[0]!));
  expect(storedBytes.includes(Buffer.from('sk-super-secret-value-123'))).toBe(false);
  if (process.platform !== 'win32') {
    expect((await stat(join(profile, 'ai-secrets'))).mode & 0o777).toBe(0o700);
    expect((await stat(join(profile, 'ai-secrets', files[0]!))).mode & 0o777).toBe(0o600);
  }

  // Tampered file fails cleanly as CREDENTIAL_INVALID.
  await writeFile(join(profile, 'ai-secrets', files[0]!), Buffer.from('corrupt-bytes'));
  await expect(vault.read()).rejects.toBeInstanceOf(AiCredentialError);

  await vault.remove();
  expect(await vault.has()).toBe(false);
});

test('AI assistant is disabled by default and enforces explicit single-use consent previews', async () => {
  const profile = await makeTempDir('ok-ai-consent-');
  const repo = await createTempRepo();
  const repoId = '1'.repeat(64);
  await writeFile(join(repo, 'app.ts'), 'export const value = 2;\n', 'utf8');
  git(repo, ['add', 'app.ts']);

  let fetchCalls = 0;
  let nowMs = 1_700_000_000_000;
  const settings = new AppSettings(profile);
  const vault = new AiVault(profile, protection());
  const ai = new AiService(settings, vault, {
    fetchFn: async (...args) => {
      fetchCalls++;
      return fetch(...args);
    },
    now: () => nowMs,
    consentTtlMs: 60_000,
  });

  const initial = await ai.readState();
  expect(initial).toMatchObject({
    enabled: false,
    hasKey: false,
    keychainAvailable: true,
    provider: 'openai-compatible',
  });

  // Disabled by default: preview and execute both refuse with zero outbound calls.
  await expect(ai.preview({ action: 'commitMessage', repoId }, () => repo)).rejects.toMatchObject({
    code: 'AI_DISABLED',
  });
  await expect(ai.execute('a'.repeat(64))).rejects.toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
  expect(fetchCalls).toBe(0);

  // Cannot enable without an API key.
  await expect(
    ai.saveConfig({
      revision: 0,
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    }),
  ).rejects.toMatchObject({ code: 'AI_NO_KEY' });

  // Save key & enable.
  const configured = await ai.saveConfig({
    revision: 0,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-test-key-abcdef',
  });
  expect(configured).toMatchObject({ enabled: true, hasKey: true, revision: 1 });
  expect(JSON.stringify(configured)).not.toContain('sk-test-key-abcdef');
  expect(await readFile(join(profile, 'settings.json'), 'utf8')).not.toContain(
    'sk-test-key-abcdef',
  );

  // Preview succeeds without issuing any outbound HTTP call.
  const preview = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  expect(fetchCalls).toBe(0);
  expect(preview.host).toBe('api.openai.com');
  expect(preview.model).toBe('gpt-4o-mini');
  expect(preview.payloadText).toContain('export const value = 2;');

  // Discarding preview prevents execution.
  ai.discardPreview(preview.consentToken);
  await expect(ai.execute(preview.consentToken)).rejects.toMatchObject({
    code: 'AI_CONSENT_REQUIRED',
  });
  expect(fetchCalls).toBe(0);

  // Expired preview is rejected with zero outbound HTTP calls.
  const expiring = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  nowMs += 60_001;
  await expect(ai.execute(expiring.consentToken)).rejects.toMatchObject({
    code: 'AI_CONSENT_EXPIRED',
  });
  expect(fetchCalls).toBe(0);

  // Config changes invalidate pending previews.
  const beforeConfigChange = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  await ai.saveConfig({
    revision: 1,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
  });
  await expect(ai.execute(beforeConfigChange.consentToken)).rejects.toMatchObject({
    code: 'AI_CONSENT_REQUIRED',
  });
  expect(fetchCalls).toBe(0);

  // Valid single-use execution sends exact payload once, then rejects replay.
  server.use(
    http.post('https://api.openai.com/v1/chat/completions', async ({ request }) => {
      expect(request.headers.get('authorization')).toBe('Bearer sk-test-key-abcdef');
      const body = (await request.json()) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      expect(body.model).toBe('gpt-4.1-mini');
      expect(body.messages[1]?.content).toBe(approved.payloadText);
      return HttpResponse.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: 'Update exported value to 2',
                body: '- Bump exported value constant in app.ts',
              }),
            },
          },
        ],
      });
    }),
  );

  const approved = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  const output = await ai.execute(approved.consentToken);
  expect(fetchCalls).toBe(1);
  expect(output).toEqual({
    action: 'commitMessage',
    subject: 'Update exported value to 2',
    body: '- Bump exported value constant in app.ts',
    message: 'Update exported value to 2\n\n- Bump exported value constant in app.ts',
  });

  // Replay of the same consent token is refused without hitting the network.
  await expect(ai.execute(approved.consentToken)).rejects.toMatchObject({
    code: 'AI_CONSENT_REQUIRED',
  });
  expect(fetchCalls).toBe(1);
});

test('redactAndBoundPayload strips secrets and truncates oversized diffs safely', () => {
  const sample = [
    'token = "ghp_1234567890abcdefghij1234567890"',
    'openai = "sk-proj-secretvalue1234567890abcdef"',
    'remote = "https://alice:topsecret@git.example.test/org/repo.git"',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
  ].join('\n');

  const redacted = redactAndBoundPayload(sample, 4096);
  expect(redacted.redactedCount).toBe(4);
  expect(redacted.truncated).toBe(false);
  expect(redacted.payloadText).not.toContain('ghp_1234567890');
  expect(redacted.payloadText).not.toContain('sk-proj-secretvalue');
  expect(redacted.payloadText).not.toContain('topsecret');
  expect(redacted.payloadText).not.toContain('MIIEpAIBAAKCAQEA');
  expect(redacted.payloadText).toContain('[REDACTED PRIVATE KEY]');
  expect(redacted.payloadText).toContain('https://[REDACTED]@git.example.test');

  const huge = 'a'.repeat(50_000);
  const bounded = redactAndBoundPayload(huge, 1024);
  expect(bounded.truncated).toBe(true);
  expect(bounded.payloadBytes).toBeLessThanOrEqual(1024);
  expect(bounded.payloadText).toContain('truncated');
});

test('AI transport refuses redirects, oversized responses, timeouts, and sanitizes upstream errors', async () => {
  const profile = await makeTempDir('ok-ai-transport-');
  const repo = await createTempRepo();
  const repoId = '2'.repeat(64);
  await writeFile(join(repo, 'app.ts'), 'export const value = 3;\n', 'utf8');
  git(repo, ['add', 'app.ts']);

  const settings = new AppSettings(profile);
  const vault = new AiVault(profile, protection());
  let fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  const ai = new AiService(settings, vault, {
    fetchFn: (input, init) => fetchImpl(input, init),
    timeoutMs: 120,
    maxResponseBytes: 512,
  });

  await ai.saveConfig({
    revision: 0,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-never-echo-me-999999',
  });

  // Verify redirect refusal and cookie-free flags.
  let observedInit: RequestInit | undefined;
  fetchImpl = async (_input, init) => {
    observedInit = init;
    return new Response(null, {
      status: 302,
      headers: { location: 'https://evil.example.test/steal' },
    });
  };
  const redirectPreview = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  await expect(ai.execute(redirectPreview.consentToken)).rejects.toMatchObject({
    code: 'AI_REDIRECT_REFUSED',
  });
  expect(observedInit?.redirect).toBe('error');
  expect(observedInit?.credentials).toBe('omit');
  expect(observedInit?.cache).toBe('no-store');

  // Verify 401 sanitized error never leaks raw upstream body or key.
  fetchImpl = async () =>
    new Response(
      JSON.stringify({ error: 'Invalid token sk-never-echo-me-999999 from internal cluster' }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    );
  const authPreview = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  let authErr: unknown;
  try {
    await ai.execute(authPreview.consentToken);
  } catch (error) {
    authErr = error;
  }
  expect(authErr).toBeInstanceOf(AiServiceError);
  expect((authErr as AiServiceError).code).toBe('AI_AUTH_FAILED');
  expect((authErr as Error).message).not.toContain('sk-never-echo-me-999999');
  expect((authErr as Error).message).not.toContain('internal cluster');

  // Verify oversized response refusal.
  fetchImpl = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: 'x'.repeat(2048) } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const bigPreview = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  await expect(ai.execute(bigPreview.consentToken)).rejects.toMatchObject({
    code: 'AI_RESPONSE_TOO_LARGE',
  });

  // Verify timeout enforcement.
  fetchImpl = async (_input, init) =>
    await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      );
    });
  const timeoutPreview = await ai.preview({ action: 'commitMessage', repoId }, () => repo);
  await expect(ai.execute(timeoutPreview.consentToken)).rejects.toMatchObject({
    code: 'AI_TIMEOUT',
  });
});

test('AI supports explainCommit, resolveConflict, and draftPullRequest across Anthropic and OpenAI-compatible providers', async () => {
  const profile = await makeTempDir('ok-ai-actions-');
  const repo = await createTempRepo();
  const repoId = '3'.repeat(64);

  // Create a feature branch commit for explainCommit & draftPullRequest.
  git(repo, ['checkout', '-b', 'feature/greeting']);
  await writeFile(
    join(repo, 'app.ts'),
    'export const value = 1;\nexport const greet = () => "hi";\n',
  );
  git(repo, ['add', 'app.ts']);
  git(repo, ['commit', '-m', 'Add greeting helper']);
  const featureOid = git(repo, ['rev-parse', 'HEAD']);

  const settings = new AppSettings(profile);
  const vault = new AiVault(profile, protection());
  const ai = new AiService(settings, vault, { fetchFn: fetch });

  // Configure Anthropic provider.
  await ai.saveConfig({
    revision: 0,
    enabled: true,
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-sonnet-20241022',
    apiKey: 'sk-ant-fixture-token-1234',
  });

  server.use(
    http.post('https://api.anthropic.com/v1/messages', async ({ request }) => {
      expect(request.headers.get('x-api-key')).toBe('sk-ant-fixture-token-1234');
      expect(request.headers.get('anthropic-version')).toBe('2023-06-01');
      const body = (await request.json()) as {
        system: string;
        messages: Array<{ role: string; content: string }>;
      };
      if (body.system.includes('pull/merge request')) {
        return HttpResponse.json({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                title: 'Add greeting helper',
                description: '## Summary\n- Exports `greet()` in `app.ts`.',
              }),
            },
          ],
        });
      }
      return HttpResponse.json({
        content: [
          {
            type: 'text',
            text: 'This commit adds a greet() function exporting the string "hi" in app.ts.',
          },
        ],
      });
    }),
  );

  // 1. Explain commit.
  const explainPreview = await ai.preview(
    { action: 'explainCommit', repoId, oid: featureOid },
    () => repo,
  );
  expect(explainPreview.payloadText).toContain('Add greeting helper');
  const explainResult = await ai.execute(explainPreview.consentToken);
  expect(explainResult).toEqual({
    action: 'explainCommit',
    explanation: 'This commit adds a greet() function exporting the string "hi" in app.ts.',
  });

  // 2. Draft PR/MR description.
  const prPreview = await ai.preview(
    { action: 'draftPullRequest', repoId, baseRef: 'main' },
    () => repo,
  );
  expect(prPreview.payloadText).toContain('Branch: feature/greeting');
  expect(prPreview.payloadText).toContain('Add greeting helper');
  const prResult = await ai.execute(prPreview.consentToken);
  expect(prResult).toEqual({
    action: 'draftPullRequest',
    title: 'Add greeting helper',
    description: '## Summary\n- Exports `greet()` in `app.ts`.',
  });

  // 3. Create a real merge conflict and test resolveConflict.
  git(repo, ['checkout', 'main']);
  await writeFile(join(repo, 'app.ts'), 'export const value = 10;\n');
  git(repo, ['add', 'app.ts']);
  git(repo, ['commit', '-m', 'Update value on main']);
  git(repo, ['checkout', 'feature/greeting']);
  await writeFile(
    join(repo, 'app.ts'),
    'export const value = 20;\nexport const greet = () => "hi";\n',
  );
  git(repo, ['add', 'app.ts']);
  git(repo, ['commit', '-m', 'Update value on feature']);
  try {
    git(repo, ['merge', 'main']);
  } catch {
    /* Expected merge conflict. */
  }

  await ai.saveConfig({
    revision: 1,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  });

  server.use(
    http.post('https://api.openai.com/v1/chat/completions', async () =>
      HttpResponse.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                resolvedText: 'export const value = 20;\nexport const greet = () => "hi";\n',
                explanation: 'Kept feature value and greeting helper.',
              }),
            },
          },
        ],
      }),
    ),
  );

  const conflictPreview = await ai.preview(
    {
      action: 'resolveConflict',
      repoId,
      pathBytes: Buffer.from('app.ts', 'utf8').toString('base64'),
    },
    () => repo,
  );
  expect(conflictPreview.payloadText).toContain('<<< BASE >>>');
  expect(conflictPreview.payloadText).toContain('<<< OURS >>>');
  expect(conflictPreview.payloadText).toContain('<<< THEIRS >>>');

  const conflictResult = await ai.execute(conflictPreview.consentToken);
  expect(conflictResult).toEqual({
    action: 'resolveConflict',
    resolvedText: 'export const value = 20;\nexport const greet = () => "hi";\n',
    explanation: 'Kept feature value and greeting helper.',
  });
});
