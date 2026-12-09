import { randomUUID } from 'node:crypto';
import type { Commit, Ref } from '@openkraken/ipc-contract';
import { rawHistoryStream } from './parsers.js';
import { GitError, runGit } from './runner.js';

/** One retained rev-list, backpressured at page boundaries. No skip/refetch or full-history buffer. */
export interface HistorySeed {
  commits: Commit[];
  hasMore: boolean;
  continuation?: (
    append: (page: { commits: Commit[]; hasMore: boolean }) => boolean,
  ) => Promise<void>;
  invalidate: () => void;
}
/** A late optional cache read may finish after its owner has moved on. */
export function waitForHistoryCache<T>(read: Promise<T>, signal: AbortSignal) {
  return new Promise<T | undefined>((resolve) => {
    const done = (value?: T) => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    };
    const abort = () => done();
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void read.then(done, abort);
  });
}
export class HistoryCursor {
  readonly id = randomUUID();
  private roots: readonly string[];
  private rawRoots?: Buffer;
  private rawExtraRoot?: string;
  get starts() {
    if (this.rawRoots !== undefined) {
      const text = this.rawRoots.toString('latin1');
      const seen = new Set<string>();
      for (let pos = 0; pos < text.length;) {
        const nl = text.indexOf('\n', pos);
        if (nl < 0) break;
        seen.add(text.slice(pos, nl));
        pos = nl + 1;
      }
      if (this.rawExtraRoot) seen.add(this.rawExtraRoot);
      this.roots = [...seen];
      this.rawRoots = undefined;
      this.rawExtraRoot = undefined;
    }
    return this.roots;
  }
  private buffer: Commit[] = [];
  private bufferedBytes = 0;
  private size(commit: Commit) {
    return (
      256 +
      2 *
        (commit.body.length +
          commit.author.name.length +
          commit.author.email.length +
          commit.committer.name.length +
          commit.committer.email.length) +
      commit.parents.length * 128
    );
  }
  private cached: Commit[] = [];
  private cachedMore = true;
  private offset = 0;
  private demand = 1;
  private done = false;
  private error?: Error;
  private reading = false;
  private changed?: () => void;
  private resume?: () => void;
  private controller = new AbortController();
  private completion: Promise<void>;
  constructor(
    git: string,
    cwd: string,
    starts: string[],
    readonly stashes: Commit[] = [],
    seed?: HistorySeed,
    prefetchUnreplaced?: number,
    rawRoots?: Buffer,
    rawExtraRoot?: string,
  ) {
    if (prefetchUnreplaced) this.demand = prefetchUnreplaced + 1;
    this.roots = rawRoots !== undefined ? [] : [...starts];
    this.rawRoots = rawRoots;
    this.rawExtraRoot = rawExtraRoot;
    if (seed) {
      this.cached = [...seed.commits];
      this.cachedMore = seed.hasMore;
      this.buffer = [...seed.commits];
      this.bufferedBytes = seed.commits.reduce((n, c) => n + this.size(c), 0);
    }
    const staleCache = (message: string) => {
      const error = new GitError('STALE_CACHE', message);
      this.error = error;
      seed?.invalidate();
      return error;
    };
    let validated = 0;
    const cacheRead = seed?.continuation?.((tail) => {
      if (!this.controller.signal.aborted) {
        const bytes = tail.commits.reduce((n, c) => n + this.size(c), 0);
        if (this.bufferedBytes + bytes <= 64 * 1024 * 1024) {
          this.cached.push(...tail.commits);
          this.buffer.push(...tail.commits);
          this.bufferedBytes += bytes;
          this.cachedMore = tail.hasMore;
          this.changed?.();
          return true;
        }
      }
      return false;
    });
    const cacheReady = cacheRead && waitForHistoryCache(cacheRead, this.controller.signal);
    const byBase = new Map<string, Commit[]>();
    const stashIds = new Set(stashes.map((c) => c.oid));
    const emittedStashes = new Set<string>();
    for (const stash of new Map(stashes.map((c) => [c.oid, c])).values()) {
      const base = stash.parents[0];
      if (base) byBase.set(base, [...(byBase.get(base) ?? []), stash]);
    }
    const { parser, formatArgs } = rawHistoryStream('walk', (commit) => {
      if (!stashes.length && !this.cached.length) {
        this.bufferedBytes += this.size(commit);
        if (this.bufferedBytes > 64 * 1024 * 1024)
          throw new GitError(
            'OUTPUT_LIMIT',
            'Buffered history exceeded 64 MiB; use a smaller page',
          );
        this.buffer.push(commit);
        return;
      }
      // If a branch reaches a stash object, its real DAG takes precedence over the overlay.
      if (stashIds.has(commit.oid)) emittedStashes.add(commit.oid);
      const overlay = (byBase.get(commit.oid) ?? []).filter((c) => !emittedStashes.has(c.oid));
      overlay.forEach((c) => emittedStashes.add(c.oid));
      const records = [...overlay, commit].filter((record) => {
        if (validated >= this.cached.length) return true;
        const expected = this.cached[validated++]!;
        if (
          record.oid !== expected.oid ||
          record.isStash !== expected.isStash ||
          record.parents.join(' ') !== expected.parents.join(' ')
        ) {
          throw staleCache('History cache changed; refresh to restart');
        }
        return false;
      });
      for (const record of records) this.bufferedBytes += this.size(record);
      if (this.bufferedBytes > 64 * 1024 * 1024)
        throw new GitError('OUTPUT_LIMIT', 'Buffered history exceeded 64 MiB; use a smaller page');
      this.buffer.push(...records);
      byBase.delete(commit.oid);
    });
    const startWalk = async () => {
      if (this.controller.signal.aborted) return;
      await runGit(
        git,
        ['rev-list', '--date-order', '--parents', '--no-abbrev-commit', ...formatArgs, '--stdin'],
        {
          cwd,
          env: prefetchUnreplaced ? { GIT_NO_REPLACE_OBJECTS: '1' } : undefined,
          stdin:
            rawRoots !== undefined
              ? rawExtraRoot
                ? [rawRoots, rawExtraRoot + '\n']
                : rawRoots
              : starts.join('\n') + '\n',
          signal: this.controller.signal,
          timeoutMs: 0,
          stdoutPages: { offset: () => this.offset, maxBytes: 1024 * 1024 * 1024 },
          onStdout: (chunk) => {
            const consumeChunk = () => {
              if (this.controller.signal.aborted) return;
              parser.push(chunk);
              this.changed?.();
              // Replaying cached records checks their topology without growing the buffer.
              if (
                validated >= this.cached.length &&
                this.buffer.length >= this.demand &&
                !this.controller.signal.aborted
              )
                return new Promise<void>((resolve) => {
                  this.resume = resolve;
                });
            };
            if (cacheReady) return cacheReady.then(consumeChunk);
            return consumeChunk();
          },
        },
      );
    };
    const hasRoots =
      starts.length > 0 || (rawRoots !== undefined && (rawRoots.length > 0 || !!rawExtraRoot));
    const walk = hasRoots
      ? seed && seed.commits.length > 0
        ? new Promise<void>((resolve) => setImmediate(resolve)).then(startWalk)
        : startWalk()
      : Promise.resolve();
    this.completion = walk
      .then(() => {
        if (this.controller.signal.aborted) return;
        parser.finish();
        if (validated < this.cached.length)
          throw staleCache('History cache is longer than Git history; refresh to restart');
        this.done = true;
      })
      .catch((error) => {
        this.error = error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => {
        this.changed?.();
      });
  }
  /** Git peels annotated tips before walking. Confirm the same ordered commits before adoption. */
  confirmRoots(ordered: readonly string[], refs: readonly Ref[]) {
    if (this.rawRoots !== undefined) {
      let peeled: Map<string, string> | undefined;
      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i]!;
        if (ref.objectType === 'tag' && ref.peeledType === 'commit' && ref.peeled) {
          peeled ??= new Map();
          peeled.set(ref.target, ref.peeled);
        }
      }
      const text = this.rawRoots.toString('latin1');
      let idx = 0;
      let misses = 0;
      let seen: Set<string> | undefined;
      const checkRoot = (root: string) => {
        const commit = peeled ? (peeled.get(root) ?? root) : root;
        if (idx < ordered.length && commit === ordered[idx]) {
          idx++;
          seen?.add(commit);
          return true;
        }
        if (seen) return seen.has(commit);
        if (++misses <= 8) {
          for (let k = 0; k < idx; k++) {
            if (ordered[k] === commit) return true;
          }
          return false;
        }
        seen = new Set<string>();
        for (let k = 0; k < idx; k++) seen.add(ordered[k]!);
        return seen.has(commit);
      };
      for (let pos = 0; pos < text.length;) {
        const nl = text.indexOf('\n', pos);
        if (nl < 0) return false;
        if (!checkRoot(text.slice(pos, nl))) return false;
        pos = nl + 1;
      }
      if (this.rawExtraRoot && !checkRoot(this.rawExtraRoot)) return false;
      if (idx !== ordered.length) return false;
      this.roots = [...ordered];
      this.rawRoots = undefined;
      this.rawExtraRoot = undefined;
      return true;
    }
    if (this.roots.length < ordered.length) return false;
    if (
      this.roots.length === ordered.length &&
      ordered.every((oid, index) => oid === this.roots[index])
    )
      return true;
    const peeled = new Map<string, string>();
    for (const ref of refs) {
      if (ref.objectType === 'tag' && ref.peeledType === 'commit' && ref.peeled)
        peeled.set(ref.target, ref.peeled);
    }
    if (!peeled.size) return false;
    const seen = new Set<string>();
    for (const root of this.roots) {
      const commit = peeled.get(root) ?? root;
      if (seen.has(commit)) continue;
      if (ordered[seen.size] !== commit) return false;
      seen.add(commit);
    }
    if (seen.size !== ordered.length) return false;
    this.roots = [...ordered];
    return true;
  }
  async page(expectedOffset: number, count: number, signal?: AbortSignal) {
    if (this.reading) throw new GitError('PAGE_BUSY', 'A history page is already loading');
    if (expectedOffset !== this.offset)
      throw new GitError('STALE_PAGE', 'History page offset changed; refresh history');
    if (!Number.isInteger(count) || count < 1 || count > 5000)
      throw new GitError('INVALID_PAGE', 'Page size must be between 1 and 5000');
    this.reading = true;
    this.demand = count + (expectedOffset + count <= this.cached.length ? 0 : 1);
    const abort = () =>
      this.stop(new GitError('CANCELLED', 'History loading cancelled; refresh to restart'));
    const timeout = setTimeout(
      () => this.stop(new GitError('TIMEOUT', 'History loading timed out; refresh to restart')),
      30000,
    );
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (signal?.aborted) abort();
      const needsMore = () => {
        this.demand = count + (expectedOffset + count <= this.cached.length ? 0 : 1);
        const cachedEnd =
          this.cached.length > 0 &&
          !this.cachedMore &&
          this.offset + this.buffer.length === this.cached.length;
        return this.buffer.length < this.demand && !cachedEnd && !this.done && !this.error;
      };
      while (needsMore()) {
        await new Promise<void>((resolve) => {
          this.changed = resolve;
          const resume = this.resume;
          this.resume = undefined;
          resume?.();
        });
      }
      if (this.error) throw this.error;
      const commits = this.buffer.splice(0, count);
      for (const commit of commits) this.bufferedBytes -= this.size(commit);
      const offset = this.offset;
      this.offset += commits.length;
      const hasMore =
        this.buffer.length > 0 ||
        (!this.done &&
          (this.offset <= this.cached.length && this.cached.length > 0
            ? this.offset < this.cached.length || this.cachedMore
            : true));
      return { cursor: this.id, offset, commits, hasMore };
    } finally {
      this.reading = false;
      // Read at most one next page while the UI lays out the current page.
      // Keep the same retained traversal and the existing byte limit.
      this.demand = 5001;
      if (this.buffer.length < this.demand) {
        const resume = this.resume;
        this.resume = undefined;
        resume?.();
      }
      this.changed = undefined;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }
  private stop(error: Error) {
    this.error ??= error;
    this.controller.abort();
    this.resume?.();
    this.resume = undefined;
    this.changed?.();
  }
  async close() {
    this.stop(new GitError('STALE_CURSOR', 'History has changed; refresh to restart'));
    await this.completion;
    this.buffer = [];
    this.cached = [];
    this.bufferedBytes = 0;
  }
}
