import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { TerminalEvent } from '@openkraken/ipc-contract';

type FakeChild = EventEmitter & {
  posted: unknown[];
  killed: boolean;
  postMessage: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  emitReady: (sessionId: string, shell?: string) => void;
  emitExit: (code?: number) => void;
};

const mocks = vi.hoisted(() => {
  const children: FakeChild[] = [];
  const fork = vi.fn(() => {
    const emitter = new EventEmitter();
    const child = Object.assign(emitter, {
      posted: [] as unknown[],
      killed: false,
      postMessage: vi.fn((message: unknown) => {
        child.posted.push(message);
      }),
      kill: vi.fn(() => {
        child.killed = true;
        child.emit('exit', 0);
      }),
      emitReady(sessionId: string, shell = 'sh') {
        child.emit('message', { type: 'ready', id: sessionId, shell });
      },
      emitExit(code = 0) {
        child.emit('exit', code);
      },
    });
    children.push(child);
    return child;
  });
  return { children, fork };
});

vi.mock('electron', () => ({
  utilityProcess: { fork: mocks.fork },
}));

import { MAX_TERMINAL_SESSIONS, TerminalHost } from './src/terminal-host.js';

const repo = { id: 'a'.repeat(64), path: '/tmp/openkraken-repo' };

function openSession(host: TerminalHost, sessionId = randomUUID(), shell = 'sh') {
  const promise = host.request(
    {
      id: randomUUID(),
      method: 'terminalOpen',
      sessionId,
      repoId: repo.id,
      cols: 80,
      rows: 24,
    },
    repo,
  );
  const child = mocks.children.at(-1)!;
  child.emitReady(sessionId, shell);
  return { promise, sessionId, child };
}

beforeEach(() => {
  mocks.children.length = 0;
  mocks.fork.mockClear();
  vi.useRealTimers();
});

describe('TerminalHost multi-session support', () => {
  test('supports up to 8 concurrent sessions and rejects the 9th with TERMINAL_BUSY', async () => {
    const events: TerminalEvent[] = [];
    const host = new TerminalHost((event) => events.push(event));
    expect(host.running).toBe(false);
    expect(host.size).toBe(0);

    const opened: { sessionId: string; child: FakeChild }[] = [];
    for (let i = 0; i < MAX_TERMINAL_SESSIONS; i++) {
      const entry = openSession(host, randomUUID(), `sh-${i}`);
      const result = await entry.promise;
      expect(result).toEqual({
        kind: 'terminalOpened',
        sessionId: entry.sessionId,
        shell: `sh-${i}`,
      });
      opened.push({ sessionId: entry.sessionId, child: entry.child });
    }
    expect(host.size).toBe(8);
    expect(host.running).toBe(true);

    // Duplicate session ID is rejected.
    expect(
      await host.request(
        {
          id: randomUUID(),
          method: 'terminalOpen',
          sessionId: opened[0]!.sessionId,
          repoId: repo.id,
          cols: 80,
          rows: 24,
        },
        repo,
      ),
    ).toMatchObject({ kind: 'error', code: 'TERMINAL_BUSY' });

    // 9th concurrent session is rejected.
    expect(
      await host.request(
        {
          id: randomUUID(),
          method: 'terminalOpen',
          sessionId: randomUUID(),
          repoId: repo.id,
          cols: 80,
          rows: 24,
        },
        repo,
      ),
    ).toMatchObject({ kind: 'error', code: 'TERMINAL_BUSY' });

    // Closing one session frees a slot while leaving the other 7 live.
    const closingChild = opened[3]!.child;
    closingChild.postMessage.mockImplementation((message: { method?: string }) => {
      closingChild.posted.push(message);
      if (message?.method === 'terminalClose') closingChild.emitExit(0);
    });
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalClose',
        sessionId: opened[3]!.sessionId,
      }),
    ).toEqual({ kind: 'terminalAck' });
    expect(host.size).toBe(7);
    expect(host.running).toBe(true);

    // Opening a replacement 8th session succeeds.
    const replacement = openSession(host);
    expect(await replacement.promise).toMatchObject({
      kind: 'terminalOpened',
      sessionId: replacement.sessionId,
    });
    expect(host.size).toBe(8);

    // Close all sessions cleanly.
    for (const child of mocks.children) {
      child.postMessage.mockImplementation((message: { method?: string }) => {
        child.posted.push(message);
        if (message?.method === 'terminalClose') child.emitExit(0);
      });
    }
    await host.close();
    expect(host.size).toBe(0);
    expect(host.running).toBe(false);
    expect(events.filter((e) => e.type === 'terminalExit').length).toBeGreaterThanOrEqual(8);
  });

  test('routes input, resize, ack, and exit independently per session', async () => {
    const events: TerminalEvent[] = [];
    const host = new TerminalHost((event) => events.push(event));
    const a = openSession(host);
    const b = openSession(host);
    await Promise.all([a.promise, b.promise]);

    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalInput',
        sessionId: a.sessionId,
        data: 'echo A\r',
      }),
    ).toEqual({ kind: 'terminalAck' });
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalResize',
        sessionId: b.sessionId,
        cols: 120,
        rows: 40,
      }),
    ).toEqual({ kind: 'terminalAck' });

    expect(a.child.posted.at(-1)).toMatchObject({ method: 'terminalInput', data: 'echo A\r' });
    expect(b.child.posted.at(-1)).toMatchObject({ method: 'terminalResize', cols: 120, rows: 40 });

    // Only session A exits; session B stays running.
    a.child.emit('message', {
      type: 'terminalExit',
      id: a.sessionId,
      exitCode: 0,
      signal: null,
    });
    expect(host.running).toBe(true);
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalInput',
        sessionId: a.sessionId,
        data: 'nope\r',
      }),
    ).toMatchObject({ kind: 'error', code: 'TERMINAL_CLOSED' });
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalInput',
        sessionId: b.sessionId,
        data: 'still alive\r',
      }),
    ).toEqual({ kind: 'terminalAck' });

    a.child.emitExit(0);
    expect(host.size).toBe(1);
    expect(host.running).toBe(true);

    b.child.emit('message', {
      type: 'terminalExit',
      id: b.sessionId,
      exitCode: 2,
      signal: null,
    });
    expect(host.running).toBe(false);
    b.child.emitExit(0);
    expect(host.size).toBe(0);
    expect(events).toEqual([
      { type: 'terminalExit', id: a.sessionId, exitCode: 0, signal: null },
      { type: 'terminalExit', id: b.sessionId, exitCode: 2, signal: null },
    ]);
  });

  test('isolates startup timeouts and force-kills stuck sessions on close', async () => {
    vi.useFakeTimers();
    const events: TerminalEvent[] = [];
    const host = new TerminalHost((event) => events.push(event));
    const healthy = openSession(host);
    expect(await healthy.promise).toMatchObject({ kind: 'terminalOpened' });

    const stuckId = randomUUID();
    const stuckPromise = host.request(
      {
        id: randomUUID(),
        method: 'terminalOpen',
        sessionId: stuckId,
        repoId: repo.id,
        cols: 80,
        rows: 24,
      },
      repo,
    );
    const stuckChild = mocks.children.at(-1)!;
    // Advance past 10s start timeout + 1s kill deadline.
    await vi.advanceTimersByTimeAsync(11500);
    expect(await stuckPromise).toMatchObject({ kind: 'error', code: 'TERMINAL_START' });
    expect(stuckChild.killed).toBe(true);
    expect(host.size).toBe(1);
    expect(host.running).toBe(true);
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalInput',
        sessionId: healthy.sessionId,
        data: 'ok\r',
      }),
    ).toEqual({ kind: 'terminalAck' });

    // Force-kill healthy session when it does not answer terminalClose.
    const closing = host.close();
    await vi.advanceTimersByTimeAsync(1100);
    await closing;
    expect(healthy.child.killed).toBe(true);
    expect(host.size).toBe(0);
    expect(host.running).toBe(false);
  });

  test('rejects opening a terminal for a missing or different repository', async () => {
    const host = new TerminalHost(() => {});
    expect(
      await host.request({
        id: randomUUID(),
        method: 'terminalOpen',
        sessionId: randomUUID(),
        repoId: repo.id,
        cols: 80,
        rows: 24,
      }),
    ).toMatchObject({ kind: 'error', code: 'TERMINAL_REPOSITORY' });
    expect(
      await host.request(
        {
          id: randomUUID(),
          method: 'terminalOpen',
          sessionId: randomUUID(),
          repoId: 'b'.repeat(64),
          cols: 80,
          rows: 24,
        },
        repo,
      ),
    ).toMatchObject({ kind: 'error', code: 'TERMINAL_REPOSITORY' });
  });
});
