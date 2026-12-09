import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve, sep } from 'node:path';
import {
  agentHookPostSchema,
  agentSessionIdSchema,
  agentSessionSchema,
  agentStatusStateSchema,
  type AgentSession,
  type AgentStatusState,
} from '@openkraken/ipc-contract';
import type { AppSettings } from './app-settings.js';

export const MAX_AGENT_BODY_BYTES = 16 * 1024;
export const MAX_AGENT_SESSIONS = 32;
export const DEFAULT_AGENT_STALE_MS = 5 * 60 * 1000;
const DEFAULT_SWEEP_INTERVAL_MS = 30_000;

interface StoredSession {
  sessionId: string;
  agentName: string;
  canonicalRepoPath: string;
  state: AgentSession['state'];
  summary?: string;
  updatedAt: number;
  receivedAt: number;
}

export interface AgentStatusEvent {
  type: 'agentStatusChanged';
  repoId: string | null;
  state: AgentStatusState;
}

export interface AgentStatusOptions {
  now?: () => number;
  staleMs?: number;
  sweepIntervalMs?: number;
  platform?: NodeJS.Platform;
  onChange?: (event: AgentStatusEvent) => void;
}

async function canonicalizePath(
  inputPath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const resolved = await realpath(inputPath).catch(() => resolve(inputPath));
  let normalized = resolved;
  while (normalized.length > 1 && normalized.endsWith(sep)) {
    normalized = normalized.slice(0, -1);
  }
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function constantTimeBearerMatch(header: string | undefined, expectedToken: string): boolean {
  if (!header) return false;
  const prefix = 'Bearer ';
  if (!header.startsWith(prefix)) return false;
  const provided = header.slice(prefix.length);
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    // Perform a dummy constant-time comparison to avoid leaking length via timing branch.
    timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::ffff:127.0.0.1';
}

function isAllowedHostHeader(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase();
  return normalized === `127.0.0.1:${port}` || normalized === `localhost:${port}`;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
  closeConnection = false,
) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload, 'utf8'),
    'cache-control': 'no-store',
    ...(closeConnection ? { connection: 'close' } : {}),
  });
  res.end(payload);
}

export class AgentStatusService {
  private readonly hookFile: string;
  private readonly now: () => number;
  private readonly staleMs: number;
  private readonly sweepIntervalMs: number;
  private readonly platform: NodeJS.Platform;
  private readonly onChange?: (event: AgentStatusEvent) => void;

  private server: Server | undefined;
  private port: number | null = null;
  private token: string | null = null;
  private hookWritten = false;
  private runtimeError: string | null = null;
  private sweepTimer: ReturnType<typeof setInterval> | undefined;
  private sessions = new Map<string, StoredSession>();
  private activeRepo: { id: string; canonicalPath: string } | undefined;
  private lifecycle: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly directory: string,
    private readonly settings: AppSettings,
    options: AgentStatusOptions = {},
  ) {
    this.hookFile = join(directory, 'agent-hook.json');
    this.now = options.now ?? Date.now;
    this.staleMs = options.staleMs ?? DEFAULT_AGENT_STALE_MS;
    this.sweepIntervalMs = options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
    this.platform = options.platform ?? process.platform;
    this.onChange = options.onChange;
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lifecycle.then(work, work);
    this.lifecycle = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  get hookConfigPath(): string {
    return this.hookFile;
  }

  get isRunning(): boolean {
    return this.server !== undefined && this.port !== null;
  }

  async initialize(): Promise<void> {
    await this.enqueue(async () => {
      if (this.closed) return;
      const saved = await this.settings.readAgentStatusSettings();
      if (saved.enabled) {
        await this.startReceiverLocked();
      }
    });
  }

  async setActiveRepository(repo: { id: string; path: string } | undefined): Promise<void> {
    if (!repo) {
      this.activeRepo = undefined;
      await this.emitCurrentState();
      return;
    }
    const canonicalPath = await canonicalizePath(repo.path, this.platform);
    this.activeRepo = { id: repo.id, canonicalPath };
    await this.emitCurrentState();
  }

  async readState(repoPath?: string): Promise<AgentStatusState> {
    await this.lifecycle;
    const saved = await this.settings.readAgentStatusSettings();
    const canonicalPath = repoPath
      ? await canonicalizePath(repoPath, this.platform)
      : this.activeRepo?.canonicalPath;
    return this.buildState(saved, canonicalPath);
  }

  setEnabled(enabled: boolean, revision: number, repoPath?: string): Promise<AgentStatusState> {
    return this.enqueue(async () => {
      if (this.closed) throw new Error('Coding-agent status service is shutting down.');
      const saved = await this.settings.saveAgentStatusSettings(enabled, revision);
      if (enabled) {
        await this.startReceiverLocked();
      } else {
        await this.stopReceiverLocked();
      }
      const canonicalPath = repoPath
        ? await canonicalizePath(repoPath, this.platform)
        : this.activeRepo?.canonicalPath;
      const state = this.buildState(saved, canonicalPath);
      this.notifyChange(state);
      return state;
    });
  }

  close(): Promise<void> {
    return this.enqueue(async () => {
      this.closed = true;
      await this.stopReceiverLocked();
    });
  }

  private pruneExpired(): boolean {
    const cutoff = this.now() - this.staleMs;
    let activeAffected = false;
    for (const [id, session] of this.sessions) {
      if (session.receivedAt < cutoff) {
        if (this.activeRepo && session.canonicalRepoPath === this.activeRepo.canonicalPath) {
          activeAffected = true;
        }
        this.sessions.delete(id);
      }
    }
    return activeAffected;
  }

  private sessionsFor(canonicalPath: string | undefined): AgentSession[] {
    this.pruneExpired();
    if (!canonicalPath || !this.isRunning) return [];
    const matched: AgentSession[] = [];
    for (const session of this.sessions.values()) {
      if (session.canonicalRepoPath !== canonicalPath) continue;
      matched.push(
        agentSessionSchema.parse({
          sessionId: session.sessionId,
          agentName: session.agentName,
          state: session.state,
          ...(session.summary !== undefined ? { summary: session.summary } : {}),
          updatedAt: session.updatedAt,
        }),
      );
    }
    matched.sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId));
    return matched;
  }

  private buildState(
    saved: {
      revision: number;
      enabled: boolean;
      warning: 'corrupt' | 'unreadable' | 'unsupported-version' | null;
    },
    canonicalPath: string | undefined,
  ): AgentStatusState {
    const running = this.isRunning;
    return agentStatusStateSchema.parse({
      revision: saved.revision,
      enabled: saved.enabled,
      running,
      port: running ? this.port : null,
      hookConfigPath: running && this.hookWritten ? this.hookFile : null,
      sessions: saved.enabled && running ? this.sessionsFor(canonicalPath) : [],
      warning: saved.warning,
      runtimeError: this.runtimeError,
    });
  }

  private async emitCurrentState() {
    if (this.closed || !this.onChange) return;
    const saved = await this.settings.readAgentStatusSettings();
    const state = this.buildState(saved, this.activeRepo?.canonicalPath);
    this.notifyChange(state);
  }

  private notifyChange(state: AgentStatusState) {
    if (this.closed || !this.onChange) return;
    this.onChange({
      type: 'agentStatusChanged',
      repoId: this.activeRepo?.id ?? null,
      state,
    });
  }

  private async writeHookFile(port: number, token: string): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const raw = JSON.stringify(
      {
        version: 1,
        port,
        token,
        pid: process.pid,
      },
      null,
      2,
    );
    const temporary = `${this.hookFile}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(raw, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.hookFile);
      this.hookWritten = true;
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  private async removeHookFile(): Promise<void> {
    if (!this.hookWritten) return;
    this.hookWritten = false;
    await rm(this.hookFile, { force: true }).catch(() => {});
  }

  private async startReceiverLocked(): Promise<void> {
    if (this.server) return;
    this.runtimeError = null;
    const token = randomBytes(32).toString('hex');
    const server = createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    server.headersTimeout = 5_000;
    server.requestTimeout = 10_000;
    server.keepAliveTimeout = 5_000;

    try {
      const port = await new Promise<number>((resolvePort, rejectPort) => {
        const onError = (error: Error) => {
          server.off('listening', onListening);
          rejectPort(error);
        };
        const onListening = () => {
          server.off('error', onError);
          const address = server.address() as AddressInfo | null;
          if (!address || typeof address === 'string' || !address.port) {
            rejectPort(new Error('Could not bind loopback port.'));
            return;
          }
          resolvePort(address.port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(0, '127.0.0.1');
      });

      this.server = server;
      this.port = port;
      this.token = token;
      await this.writeHookFile(port, token);

      this.sweepTimer = setInterval(() => {
        if (this.pruneExpired()) {
          void this.emitCurrentState();
        }
      }, this.sweepIntervalMs);
      this.sweepTimer.unref?.();
    } catch {
      this.runtimeError = 'Could not start the local coding-agent status receiver.';
      this.server = server;
      await this.stopReceiverLocked();
    }
  }

  private async stopReceiverLocked(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
    const server = this.server;
    this.server = undefined;
    this.port = null;
    this.token = null;
    this.sessions.clear();
    await this.removeHookFile();
    if (server && server.listening) {
      server.closeAllConnections?.();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    }
  }

  private async readBody(req: IncomingMessage): Promise<string | null> {
    const contentLength = req.headers['content-length'];
    if (contentLength !== undefined) {
      const declared = Number(contentLength);
      if (!Number.isFinite(declared) || declared < 0 || declared > MAX_AGENT_BODY_BYTES) {
        return null;
      }
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_AGENT_BODY_BYTES) {
        return null;
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const activePort = this.port;
    const activeToken = this.token;
    if (!activePort || !activeToken) {
      sendJson(res, 503, { error: 'Receiver unavailable' });
      return;
    }

    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      sendJson(res, 403, { error: 'Loopback access only' });
      return;
    }

    if (!isAllowedHostHeader(req.headers.host, activePort)) {
      sendJson(res, 403, { error: 'Invalid host header' });
      return;
    }

    if (!constantTimeBearerMatch(req.headers.authorization, activeToken)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const rawUrl = req.url ?? '/';
    let pathname: string;
    try {
      pathname = new URL(rawUrl, `http://127.0.0.1:${activePort}`).pathname;
    } catch {
      sendJson(res, 400, { error: 'Invalid URL' });
      return;
    }

    if (pathname === '/v1/status') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const contentType = req.headers['content-type'] ?? '';
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
        sendJson(res, 415, { error: 'Expected application/json' });
        return;
      }

      let rawBody: string | null;
      try {
        rawBody = await this.readBody(req);
      } catch {
        sendJson(res, 400, { error: 'Could not read request body' });
        return;
      }
      if (rawBody === null) {
        sendJson(res, 413, { error: 'Payload too large' }, true);
        req.resume();
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON payload' });
        return;
      }

      const validated = agentHookPostSchema.safeParse(parsedJson);
      if (!validated.success) {
        sendJson(res, 400, { error: 'Invalid status payload' });
        return;
      }

      const payload = validated.data;
      const canonicalRepoPath = await canonicalizePath(payload.repoPath, this.platform);
      if (!this.isRunning) {
        sendJson(res, 503, { error: 'Receiver stopped' });
        return;
      }

      const expiredActive = this.pruneExpired();
      const existing = this.sessions.get(payload.sessionId);
      if (!existing && this.sessions.size >= MAX_AGENT_SESSIONS) {
        sendJson(res, 429, { error: 'Session limit reached' });
        return;
      }

      const timestamp = this.now();
      const summary = payload.summary?.trim() ? payload.summary.trim() : undefined;
      this.sessions.set(payload.sessionId, {
        sessionId: payload.sessionId,
        agentName: payload.agentName,
        canonicalRepoPath,
        state: payload.state,
        ...(summary !== undefined ? { summary } : {}),
        updatedAt: payload.updatedAt ?? timestamp,
        receivedAt: timestamp,
      });

      const affectsActive =
        expiredActive ||
        (!!this.activeRepo &&
          (canonicalRepoPath === this.activeRepo.canonicalPath ||
            existing?.canonicalRepoPath === this.activeRepo.canonicalPath));
      if (affectsActive) {
        void this.emitCurrentState();
      }

      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname.startsWith('/v1/status/')) {
      if (req.method !== 'DELETE') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const encodedId = pathname.slice('/v1/status/'.length);
      if (!encodedId || encodedId.includes('/')) {
        sendJson(res, 400, { error: 'Invalid session identifier' });
        return;
      }
      let sessionId: string;
      try {
        sessionId = decodeURIComponent(encodedId);
      } catch {
        sendJson(res, 400, { error: 'Invalid session identifier' });
        return;
      }
      if (!agentSessionIdSchema.safeParse(sessionId).success) {
        sendJson(res, 400, { error: 'Invalid session identifier' });
        return;
      }

      const existing = this.sessions.get(sessionId);
      const removed = this.sessions.delete(sessionId);
      if (
        removed &&
        this.activeRepo &&
        existing?.canonicalRepoPath === this.activeRepo.canonicalPath
      ) {
        void this.emitCurrentState();
      }
      sendJson(res, 200, { ok: true, removed });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }
}
