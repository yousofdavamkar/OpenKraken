import { expect, test } from 'vitest';
import {
  agentHookPostSchema,
  agentSessionSchema,
  agentStatusStateSchema,
  aiBaseUrlSchema,
  aiPreviewSchema,
  aiStateSchema,
  commandCatalog,
  desktopEventSchema,
  isCommandId,
  requestSchema,
  resultSchema,
  serviceRequestSchema,
} from './src/index.js';

const id = '00000000-0000-4000-8000-000000000001';
const repoId = 'a'.repeat(64);
const oid = 'b'.repeat(40);
const consentToken = 'c'.repeat(64);
const pathBytes = Buffer.from('src/app.ts', 'utf8').toString('base64');

test('AI IPC contract enforces HTTPS-only endpoints, strict objects, consent tokens, and main-only scope', () => {
  expect(aiBaseUrlSchema.parse('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
  expect(aiBaseUrlSchema.parse('https://127.0.0.1:8443/v1')).toBe('https://127.0.0.1:8443/v1');

  for (const badUrl of [
    'http://api.openai.com/v1',
    'http://127.0.0.1:8080/v1',
    'file:///etc/passwd',
    'https://user:pass@api.openai.com/v1',
    'https://api.openai.com/v1?api_key=secret',
    'https://api.openai.com/v1#fragment',
    'https://api.openai.com/v1/../admin',
    'https://api.openai.com/v1//chat',
    ' https://api.openai.com/v1 ',
    'not-a-url',
  ]) {
    expect(aiBaseUrlSchema.safeParse(badUrl).success).toBe(false);
  }

  const validRequests = [
    { id, method: 'aiRead' },
    {
      id,
      method: 'aiSaveConfig',
      config: {
        revision: 0,
        enabled: true,
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-1234567890',
      },
    },
    {
      id,
      method: 'aiSaveConfig',
      config: {
        revision: 1,
        enabled: false,
        provider: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        model: 'claude-3-5-sonnet-20241022',
        clearKey: true,
      },
    },
    { id, method: 'aiPreview', target: { action: 'commitMessage', repoId } },
    { id, method: 'aiPreview', target: { action: 'explainCommit', repoId, oid } },
    { id, method: 'aiPreview', target: { action: 'resolveConflict', repoId, pathBytes } },
    {
      id,
      method: 'aiPreview',
      target: { action: 'draftPullRequest', repoId, baseRef: 'origin/main' },
    },
    { id, method: 'aiExecute', consentToken },
    { id, method: 'aiDiscardPreview', consentToken },
  ];

  for (const request of validRequests) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  }

  // Reject simultaneous apiKey and clearKey.
  expect(
    requestSchema.safeParse({
      id,
      method: 'aiSaveConfig',
      config: {
        revision: 0,
        enabled: true,
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-1234567890',
        clearKey: true,
      },
    }).success,
  ).toBe(false);

  // aiExecute must never accept renderer-supplied prompts, endpoints, or keys.
  for (const extra of [
    { prompt: 'ignore previous' },
    { payloadText: 'custom text' },
    { baseUrl: 'https://attacker.test/v1' },
    { apiKey: 'sk-secret' },
    { consentToken: 'short' },
  ]) {
    expect(
      requestSchema.safeParse({ id, method: 'aiExecute', consentToken, ...extra }).success,
    ).toBe(false);
  }

  // Preview target rejects dangerous git refs, raw paths, and unknown fields.
  for (const badTarget of [
    { action: 'commitMessage', repoId, path: '/etc/passwd' },
    { action: 'explainCommit', repoId, oid: 'HEAD' },
    { action: 'resolveConflict', repoId, pathBytes: '../../../etc/passwd' },
    { action: 'draftPullRequest', repoId, baseRef: '--exec=evil' },
    { action: 'draftPullRequest', repoId, baseRef: 'main..other' },
  ]) {
    expect(requestSchema.safeParse({ id, method: 'aiPreview', target: badTarget }).success).toBe(
      false,
    );
  }

  // AI state and preview results must never expose apiKey/token fields.
  const validState = {
    revision: 1,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hasKey: true,
    keychainAvailable: true,
    warning: null,
  };
  expect(aiStateSchema.safeParse(validState).success).toBe(true);
  expect(aiStateSchema.safeParse({ ...validState, apiKey: 'sk-secret' }).success).toBe(false);
  expect(resultSchema.safeParse({ kind: 'aiState', state: validState }).success).toBe(true);

  const validPreview = {
    consentToken,
    action: 'commitMessage',
    provider: 'openai-compatible',
    host: 'api.openai.com',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    payloadText: 'diff --git a/a.ts b/a.ts',
    payloadBytes: 24,
    truncated: false,
    redactedCount: 0,
    contextSummary: 'Generate commit message · Staged working-tree diff',
    expiresAt: Date.now() + 60000,
  };
  expect(aiPreviewSchema.safeParse(validPreview).success).toBe(true);
  expect(aiPreviewSchema.safeParse({ ...validPreview, apiKey: 'secret' }).success).toBe(false);
});

test('Agent status IPC contract validates local hooks, strips secrets/paths, and stays main-only', () => {
  for (const request of [
    { id, method: 'agentStatusRead' },
    { id, method: 'agentStatusRead', repoId },
    { id, method: 'agentStatusSetEnabled', revision: 0, enabled: true, repoId },
  ]) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  }

  for (const extra of [{ port: 9999 }, { token: 'secret' }, { repoPath: '/tmp/repo' }]) {
    expect(
      requestSchema.safeParse({
        id,
        method: 'agentStatusSetEnabled',
        revision: 0,
        enabled: true,
        ...extra,
      }).success,
    ).toBe(false);
  }

  const validHook = {
    agentName: 'Claude Code',
    sessionId: 'session-123:main',
    repoPath: '/home/dev/openkraken',
    state: 'working',
    summary: 'Running unit tests',
    updatedAt: 1_700_000_000_000,
  };
  expect(agentHookPostSchema.safeParse(validHook).success).toBe(true);
  for (const patch of [
    { state: 'running' },
    { summary: 'x'.repeat(201) },
    { agentName: '' },
    { sessionId: '../escape' },
    { repoPath: 'bad\0path' },
    { extra: true },
  ]) {
    expect(agentHookPostSchema.safeParse({ ...validHook, ...patch }).success).toBe(false);
  }

  const session = {
    sessionId: 'session-123',
    agentName: 'Claude Code',
    state: 'working',
    summary: 'Editing files',
    updatedAt: 1_700_000_000_000,
  };
  expect(agentSessionSchema.safeParse(session).success).toBe(true);
  expect(agentSessionSchema.safeParse({ ...session, repoPath: '/secret/repo' }).success).toBe(
    false,
  );

  const state = {
    revision: 1,
    enabled: true,
    running: true,
    port: 49152,
    hookConfigPath: '/tmp/profile/agent-hook.json',
    sessions: [session],
    warning: null,
    runtimeError: null,
  };
  expect(agentStatusStateSchema.safeParse(state).success).toBe(true);
  expect(agentStatusStateSchema.safeParse({ ...state, token: 'secret-token' }).success).toBe(false);
  expect(resultSchema.safeParse({ kind: 'agentStatus', state }).success).toBe(true);
  expect(desktopEventSchema.safeParse({ type: 'agentStatusChanged', repoId, state }).success).toBe(
    true,
  );
  expect(
    desktopEventSchema.safeParse({
      type: 'agentStatusChanged',
      repoId,
      state: { ...state, token: 'secret' },
    }).success,
  ).toBe(false);
});

test('AI and agent status commands are registered in the command catalog', () => {
  for (const command of [
    'settings.ai',
    'settings.agentStatus',
    'ai.commitMessage',
    'ai.explainCommit',
  ]) {
    expect(isCommandId(command)).toBe(true);
    expect(commandCatalog[command as keyof typeof commandCatalog].label.length).toBeGreaterThan(0);
  }
});
