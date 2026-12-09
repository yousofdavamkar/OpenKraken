import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { AppSettings } from './src/app-settings.js';
import {
  AgentStatusService,
  MAX_AGENT_BODY_BYTES,
  MAX_AGENT_SESSIONS,
  type AgentStatusEvent,
} from './src/agent-status.js';

const cleanupDirs: string[] = [];
const activeServices: AgentStatusService[] = [];

afterEach(async () => {
  while (activeServices.length) {
    await activeServices.pop()!.close();
  }
  while (cleanupDirs.length) {
    await rm(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function sendRawHttp(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

test('AgentStatusService is disabled by default and creates no listener or hook file until enabled', async () => {
  const profile = await makeTempDir('ok-agent-default-');
  const settings = new AppSettings(profile);
  const service = new AgentStatusService(profile, settings);
  activeServices.push(service);

  await service.initialize();
  expect(service.isRunning).toBe(false);
  expect(existsSync(join(profile, 'agent-hook.json'))).toBe(false);

  const state = await service.readState();
  expect(state).toEqual({
    revision: 0,
    enabled: false,
    running: false,
    port: null,
    hookConfigPath: null,
    sessions: [],
    warning: null,
    runtimeError: null,
  });
});

test('AgentStatusService enforces loopback auth, Host validation, body limits, schema bounds, session cap, and clean teardown', async () => {
  const profile = await makeTempDir('ok-agent-security-');
  const repoA = join(profile, 'repo-a');
  const repoB = join(profile, 'repo-b');
  await mkdir(repoA, { recursive: true });
  await mkdir(repoB, { recursive: true });

  const events: AgentStatusEvent[] = [];
  let clock = 1_700_000_000_000;
  const settings = new AppSettings(profile);
  const service = new AgentStatusService(profile, settings, {
    now: () => clock,
    staleMs: 5 * 60 * 1000,
    sweepIntervalMs: 60_000,
    onChange: (event) => events.push(event),
  });
  activeServices.push(service);

  const repoAId = 'a'.repeat(64);
  const repoBId = 'b'.repeat(64);
  await service.setActiveRepository({ id: repoAId, path: repoA });

  const enabled = await service.setEnabled(true, 0, repoA);
  expect(enabled.enabled).toBe(true);
  expect(enabled.running).toBe(true);
  expect(enabled.port).toBeGreaterThan(0);
  expect(enabled.hookConfigPath).toBe(join(profile, 'agent-hook.json'));

  // Verify 0600 hook file contents.
  const hookFilePath = join(profile, 'agent-hook.json');
  expect(existsSync(hookFilePath)).toBe(true);
  if (process.platform !== 'win32') {
    expect((await stat(hookFilePath)).mode & 0o777).toBe(0o600);
  }
  const hookMeta = JSON.parse(await readFile(hookFilePath, 'utf8')) as {
    version: number;
    port: number;
    token: string;
    pid: number;
  };
  expect(hookMeta.version).toBe(1);
  expect(hookMeta.port).toBe(enabled.port);
  expect(hookMeta.pid).toBe(process.pid);
  expect(hookMeta.token).toMatch(/^[0-9a-f]{64}$/);
  // Token must never appear in state or events.
  expect(JSON.stringify(enabled)).not.toContain(hookMeta.token);
  expect(JSON.stringify(events)).not.toContain(hookMeta.token);

  const port = hookMeta.port;
  const authHeaders = {
    host: `127.0.0.1:${port}`,
    authorization: `Bearer ${hookMeta.token}`,
    'content-type': 'application/json',
  };

  // Missing token -> 401.
  const noAuth = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json' },
    body: '{}',
  });
  expect(noAuth.status).toBe(401);

  // Wrong token -> 401.
  const badAuth = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: { ...authHeaders, authorization: `Bearer ${'0'.repeat(64)}` },
    body: '{}',
  });
  expect(badAuth.status).toBe(401);

  // DNS rebinding Host header -> 403.
  const badHost = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: { ...authHeaders, host: `attacker.example:${port}` },
    body: '{}',
  });
  expect(badHost.status).toBe(403);

  // Oversized body > 16 KiB -> 413.
  const hugeBody = JSON.stringify({
    agentName: 'Agent',
    sessionId: 'huge',
    repoPath: repoA,
    state: 'working',
    summary: 'x'.repeat(MAX_AGENT_BODY_BYTES + 100),
  });
  const tooLarge = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: authHeaders,
    body: hugeBody,
  });
  expect(tooLarge.status).toBe(413);

  // Summary > 200 chars or extra fields -> 400.
  const badSchema = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: authHeaders,
    body: JSON.stringify({
      agentName: 'Agent',
      sessionId: 'bad-summary',
      repoPath: repoA,
      state: 'working',
      summary: 'x'.repeat(201),
    }),
  });
  expect(badSchema.status).toBe(400);

  // Post for unrelated repoB -> accepted by hook, NEVER leaked in repoA state or events!
  events.length = 0;
  const repoBPost = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: authHeaders,
    body: JSON.stringify({
      agentName: 'Private Agent',
      sessionId: 'session-b',
      repoPath: repoB,
      state: 'working',
      summary: 'Working on secret repo',
    }),
  });
  expect(repoBPost.status).toBe(200);
  const stateForA = await service.readState(repoA);
  expect(stateForA.sessions).toEqual([]);
  expect(JSON.stringify(stateForA)).not.toContain('repo-b');
  expect(JSON.stringify(stateForA)).not.toContain('Private Agent');
  expect(events).toHaveLength(0);

  // Post for repoA via symlink -> canonical path matches repoA and emits event!
  let symlinkPath = repoA;
  if (process.platform !== 'win32') {
    symlinkPath = join(profile, 'repo-a-link');
    await symlink(repoA, symlinkPath);
  }
  const repoAPost = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: authHeaders,
    body: JSON.stringify({
      agentName: 'Claude Code',
      sessionId: 'session-a',
      repoPath: symlinkPath,
      state: 'working',
      summary: 'Implementing tests',
    }),
  });
  expect(repoAPost.status).toBe(200);
  const updatedA = await service.readState(repoA);
  expect(updatedA.sessions).toEqual([
    {
      sessionId: 'session-a',
      agentName: 'Claude Code',
      state: 'working',
      summary: 'Implementing tests',
      updatedAt: clock,
    },
  ]);

  // Switching active repo to repoB reveals only repoB's session.
  await service.setActiveRepository({ id: repoBId, path: repoB });
  const stateForB = await service.readState(repoB);
  expect(stateForB.sessions).toHaveLength(1);
  expect(stateForB.sessions[0]?.sessionId).toBe('session-b');

  // DELETE /v1/status/:sessionId removes the session cleanly.
  const deleted = await sendRawHttp({
    port,
    method: 'DELETE',
    path: '/v1/status/session-b',
    headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${hookMeta.token}` },
  });
  expect(deleted.status).toBe(200);
  expect((await service.readState(repoB)).sessions).toEqual([]);

  // Session cap: fill up to 32 active sessions, then 33rd returns 429.
  for (let i = 1; i < MAX_AGENT_SESSIONS; i++) {
    const res = await sendRawHttp({
      port,
      method: 'POST',
      path: '/v1/status',
      headers: authHeaders,
      body: JSON.stringify({
        agentName: `Agent ${i}`,
        sessionId: `cap-${i}`,
        repoPath: repoA,
        state: 'idle',
      }),
    });
    expect(res.status).toBe(200);
  }
  const overflow = await sendRawHttp({
    port,
    method: 'POST',
    path: '/v1/status',
    headers: authHeaders,
    body: JSON.stringify({
      agentName: 'Overflow Agent',
      sessionId: 'cap-overflow',
      repoPath: repoA,
      state: 'working',
    }),
  });
  expect(overflow.status).toBe(429);

  // Automatic stale expiry after 5 minutes clears expired sessions.
  clock += 5 * 60 * 1000 + 1;
  expect((await service.readState(repoA)).sessions).toEqual([]);

  // Disable cleans up agent-hook.json and stops HTTP listener.
  const disabled = await service.setEnabled(false, 1, repoA);
  expect(disabled.enabled).toBe(false);
  expect(disabled.running).toBe(false);
  expect(disabled.port).toBeNull();
  expect(existsSync(hookFilePath)).toBe(false);
  await expect(
    sendRawHttp({ port, method: 'POST', path: '/v1/status', headers: authHeaders, body: '{}' }),
  ).rejects.toThrow();

  // Re-enable and verify close() (app quit) also removes agent-hook.json cleanly.
  await service.setEnabled(true, 2, repoA);
  expect(existsSync(hookFilePath)).toBe(true);
  await service.close();
  expect(service.isRunning).toBe(false);
  expect(existsSync(hookFilePath)).toBe(false);
});
