import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fixtureGit } from './index.js';

/** Local LFS batch/basic upload fixture. It never forwards requests to another host. */
export async function lfsRemote(options: { authenticated?: boolean; tls?: boolean } = {}) {
  const credentials = { username: 'fixture-lfs', password: 'fixture-lfs-token' };
  const authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`;
  const uploads = new Map<string, Buffer>();
  const events: string[] = [];
  let mode: 'accept' | 'reject' | 'stall' = 'accept';
  let url = '';
  let started!: () => void;
  const uploadStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  const json = (response: ServerResponse, body: unknown, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/vnd.git-lfs+json' });
    response.end(JSON.stringify(body));
  };
  const body = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 4 * 1024 * 1024) throw new Error('Fixture request too large');
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  };
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    if (options.authenticated && request.headers.authorization !== authorization) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LFS upload fixture"' });
      response.end();
      return;
    }
    const path = new URL(request.url!, 'http://fixture.test').pathname;
    if (path === '/lfs/locks/verify' && request.method === 'POST') {
      events.push('verify-locks');
      json(response, { ours: [], theirs: [] });
    } else if (path === '/lfs/objects/batch' && request.method === 'POST') {
      const input: { operation: string; objects: { oid: string; size: number }[] } = JSON.parse(
        (await body(request)).toString(),
      );
      if (input.operation !== 'upload') {
        json(response, { message: 'Only uploads are supported' }, 400);
        return;
      }
      events.push('batch');
      json(response, {
        transfer: 'basic',
        objects: input.objects.map(({ oid, size }) => ({
          oid,
          size,
          authenticated: true,
          ...(uploads.has(oid)
            ? {}
            : {
                actions: {
                  upload: {
                    href: `${url}/objects/${oid}`,
                    header: { Authorization: authorization },
                  },
                },
              }),
        })),
      });
    } else if (/^\/lfs\/objects\/[a-f0-9]{64}$/.test(path) && request.method === 'PUT') {
      const oid = path.slice(path.lastIndexOf('/') + 1);
      const bytes = await body(request);
      events.push('upload');
      started();
      if (mode === 'stall') return;
      if (mode === 'reject') {
        json(response, { message: 'Fixture upload denied' }, 403);
        return;
      }
      if (createHash('sha256').update(bytes).digest('hex') !== oid) {
        json(response, { message: 'Object hash mismatch' }, 422);
        return;
      }
      uploads.set(oid, bytes);
      response.writeHead(200);
      response.end();
    } else json(response, { message: 'Unexpected fixture route' }, 404);
  };
  const handler = (request: IncomingMessage, response: ServerResponse) => {
    void handle(request, response).catch(() => {
      if (!response.headersSent) json(response, { message: 'Invalid fixture request' }, 400);
      else response.destroy();
    });
  };
  const certificate = resolve('packages/test-fixtures/tls/localhost-test.crt');
  const server = options.tls
    ? createSecureServer(
        {
          key: await readFile(resolve('packages/test-fixtures/tls/localhost-test.key')),
          cert: await readFile(certificate),
        },
        handler,
      )
    : createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  url = `${options.tls ? 'https' : 'http'}://127.0.0.1:${address.port}/lfs`;
  return {
    url,
    certificate,
    credentials,
    uploads,
    events,
    uploadStarted,
    setUploadMode(value: typeof mode) {
      mode = value;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

/** Local Smart HTTPS Git + LFS server using real git-http-backend and verified TLS. */
export async function smartHttpsLfsRemote(
  bareRoot: string,
  options: {
    repoPath?: string;
    username?: string;
    password?: string;
    initialSource?: string;
    uploadHrefOverride?: (oid: string) => string;
  } = {},
) {
  const repoPath = options.repoPath ?? 'team/project.git';
  const bareRepo = join(bareRoot, repoPath);
  await mkdir(dirname(bareRepo), { recursive: true });
  fixtureGit(bareRoot, ['init', '--bare', '-b', 'main', bareRepo]);
  fixtureGit(bareRepo, ['config', 'http.receivepack', 'true']);
  if (options.initialSource)
    fixtureGit(options.initialSource, ['push', bareRepo, 'HEAD:refs/heads/main']);
  const credentials = {
    username: options.username ?? 'fixture-user',
    password: options.password ?? 'fixture-provider-lfs-token',
  };
  const authorization =
    'Basic ' + Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  const gitExecPath = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
  const httpBackend = join(gitExecPath, 'git-http-backend');
  const uploads = new Map<string, Buffer>();
  const lfsEvents: string[] = [];
  const gitRequests: string[] = [];
  let url = '';
  const readBody = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 8 * 1024 * 1024) throw new Error('Fixture request too large');
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  };
  const json = (response: ServerResponse, body: unknown, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/vnd.git-lfs+json' });
    response.end(JSON.stringify(body));
  };
  const lfsPrefix = `/${repoPath}/info/lfs`;
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.headers.authorization !== authorization) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Smart HTTPS LFS fixture"' });
      response.end();
      return;
    }
    const parsedUrl = new URL(request.url!, 'https://localhost');
    const body = await readBody(request);
    if (parsedUrl.pathname === `${lfsPrefix}/locks/verify` && request.method === 'POST') {
      lfsEvents.push('verify-locks');
      json(response, { ours: [], theirs: [] });
      return;
    }
    if (parsedUrl.pathname === `${lfsPrefix}/objects/batch` && request.method === 'POST') {
      const input: { operation: string; objects: { oid: string; size: number }[] } = JSON.parse(
        body.toString('utf8'),
      );
      lfsEvents.push(`batch:${input.operation}`);
      json(response, {
        transfer: 'basic',
        objects: input.objects.map(({ oid, size }) => {
          if (input.operation === 'upload') {
            return {
              oid,
              size,
              ...(uploads.has(oid)
                ? {}
                : {
                    actions: {
                      upload: {
                        href: options.uploadHrefOverride
                          ? options.uploadHrefOverride(oid)
                          : `${url}/info/lfs/objects/${oid}`,
                      },
                    },
                  }),
            };
          }
          return {
            oid,
            size,
            actions: { download: { href: `${url}/info/lfs/objects/${oid}` } },
          };
        }),
      });
      return;
    }
    if (parsedUrl.pathname.startsWith(`${lfsPrefix}/objects/`) && request.method === 'PUT') {
      const oid = parsedUrl.pathname.slice(parsedUrl.pathname.lastIndexOf('/') + 1);
      if (createHash('sha256').update(body).digest('hex') !== oid) {
        json(response, { message: 'Object hash mismatch' }, 422);
        return;
      }
      lfsEvents.push('upload');
      uploads.set(oid, body);
      response.writeHead(200);
      response.end();
      return;
    }
    if (parsedUrl.pathname.startsWith(`${lfsPrefix}/objects/`) && request.method === 'GET') {
      const oid = parsedUrl.pathname.slice(parsedUrl.pathname.lastIndexOf('/') + 1);
      const data = uploads.get(oid);
      if (!data) {
        response.writeHead(404);
        response.end();
        return;
      }
      lfsEvents.push('download');
      response.writeHead(200, { 'Content-Length': data.length });
      response.end(data);
      return;
    }
    gitRequests.push(`${request.method} ${parsedUrl.pathname}${parsedUrl.search}`);
    const cgi = spawn(httpBackend, [], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: bareRoot,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: parsedUrl.pathname,
        QUERY_STRING: parsedUrl.search.slice(1),
        REQUEST_METHOD: request.method ?? 'GET',
        CONTENT_TYPE: request.headers['content-type'] ?? '',
        CONTENT_LENGTH: String(body.length),
        REMOTE_USER: credentials.username,
      },
    });
    const out: Buffer[] = [];
    cgi.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    cgi.stdin.on('error', () => {});
    cgi.stdin.end(body);
    await new Promise<void>((resolve, reject) => {
      cgi.once('error', reject);
      cgi.once('close', () => resolve());
    });
    const raw = Buffer.concat(out);
    const separator = raw.indexOf('\r\n\r\n');
    const head = separator >= 0 ? raw.subarray(0, separator).toString('utf8') : '';
    const payload = separator >= 0 ? raw.subarray(separator + 4) : raw;
    let status = 200;
    const headers: Record<string, string> = {};
    for (const line of head.split('\r\n')) {
      const split = line.indexOf(':');
      if (split < 0) continue;
      const key = line.slice(0, split).trim();
      const value = line.slice(split + 1).trim();
      if (key.toLowerCase() === 'status') status = Number.parseInt(value, 10) || 200;
      else headers[key] = value;
    }
    response.writeHead(status, headers);
    response.end(payload);
  };
  const certificate = resolve('packages/test-fixtures/tls/localhost-test.crt');
  const server = createSecureServer(
    {
      key: await readFile(resolve('packages/test-fixtures/tls/localhost-test.key')),
      cert: await readFile(certificate),
    },
    (request, response) => {
      void handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
        else response.destroy();
      });
    },
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  const origin = `https://127.0.0.1:${address.port}`;
  url = `${origin}/${repoPath}`;
  return {
    origin,
    url,
    bareRepo,
    certificate,
    credentials,
    uploads,
    lfsEvents,
    gitRequests,
    environment: {
      ...process.env,
      GIT_SSL_CAINFO: certificate,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
