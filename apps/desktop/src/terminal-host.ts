import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  MAX_TERMINAL_SESSIONS,
  terminalEventSchema,
  terminalReadySchema,
  type Result,
  type TerminalEvent,
  type TerminalRequest,
} from '@openkraken/ipc-contract';

export { MAX_TERMINAL_SESSIONS };

interface Session {
  id: string;
  child: UtilityProcess;
  stopped: Promise<void>;
  ended?: boolean;
}
export class TerminalHost {
  private sessions = new Map<string, Session>();
  get running() {
    for (const session of this.sessions.values()) if (!session.ended) return true;
    return false;
  }
  get size() {
    return this.sessions.size;
  }
  constructor(private emit: (event: TerminalEvent) => void) {}
  async request(
    request: TerminalRequest,
    repository?: { id: string; path: string },
  ): Promise<Result> {
    if (request.method === 'terminalOpen') {
      if (!repository || repository.id !== request.repoId)
        return {
          kind: 'error',
          code: 'TERMINAL_REPOSITORY',
          message: 'Open this repository before starting a terminal.',
        };
      if (this.sessions.has(request.sessionId))
        return {
          kind: 'error',
          code: 'TERMINAL_BUSY',
          message: 'This terminal session is already open.',
        };
      if (this.sessions.size >= MAX_TERMINAL_SESSIONS)
        return {
          kind: 'error',
          code: 'TERMINAL_BUSY',
          message: `Close an existing terminal before opening another (maximum ${MAX_TERMINAL_SESSIONS} sessions).`,
        };
      return this.open(request, repository.path);
    }
    if (request.method === 'terminalClose') {
      if (this.sessions.has(request.sessionId)) await this.close(request.sessionId);
      return { kind: 'terminalAck' };
    }
    const session = this.sessions.get(request.sessionId);
    if (!session || session.ended)
      return {
        kind: 'error',
        code: 'TERMINAL_CLOSED',
        message: 'This terminal session has ended.',
      };
    session.child.postMessage(request);
    return { kind: 'terminalAck' };
  }
  private open(
    request: Extract<TerminalRequest, { method: 'terminalOpen' }>,
    cwd: string,
  ): Promise<Result> {
    const child = utilityProcess.fork(join(__dirname, 'terminal-service.cjs'), [], {
      serviceName: 'OpenKraken Terminal',
      stdio: 'ignore',
    });
    const session: Session = {
      id: request.sessionId,
      child,
      stopped: new Promise((resolve) => child.once('exit', () => resolve())),
    };
    this.sessions.set(session.id, session);
    return new Promise((resolve) => {
      let settled = false;
      let exited = false;
      const finish = (result: Result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        finish({
          kind: 'error',
          code: 'TERMINAL_START',
          message: 'The terminal did not start. Check your default shell and try again.',
        });
        void this.close(session.id);
      }, 10000);
      child.on('message', (message) => {
        if (this.sessions.get(session.id) !== session) return;
        const ready = terminalReadySchema.safeParse(message);
        if (ready.success && ready.data.id === session.id) {
          finish({ kind: 'terminalOpened', sessionId: session.id, shell: ready.data.shell });
          return;
        }
        const event = terminalEventSchema.safeParse(message);
        if (!event.success || event.data.id !== session.id) return;
        if (event.data.type === 'terminalExit') {
          exited = true;
          session.ended = true;
        }
        this.emit(event.data);
      });
      child.once('exit', () => {
        if (this.sessions.get(session.id) === session) {
          this.sessions.delete(session.id);
          if (!exited)
            this.emit({ type: 'terminalExit', id: session.id, exitCode: null, signal: null });
        }
        finish({
          kind: 'error',
          code: 'TERMINAL_START',
          message: 'The terminal could not start. Check your default shell and try again.',
        });
      });
      child.postMessage({
        type: 'start',
        sessionId: session.id,
        cwd,
        cols: request.cols,
        rows: request.rows,
      });
    });
  }
  private async closeSession(session: Session) {
    try {
      session.child.postMessage({
        id: randomUUID(),
        method: 'terminalClose',
        sessionId: session.id,
      });
    } catch {
      /* Child process may already be exiting. */
    }
    const deadline = setTimeout(() => {
      try {
        session.child.kill();
      } catch {
        /* Already exited. */
      }
    }, 1000);
    await session.stopped;
    clearTimeout(deadline);
  }
  async close(sessionId?: string) {
    if (sessionId !== undefined) {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      await this.closeSession(session);
      return;
    }
    const open = [...this.sessions.values()];
    if (!open.length) return;
    await Promise.all(open.map((session) => this.closeSession(session)));
  }
}
