import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, stat, writeFile, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { Ref, Repository, Snapshot, Worktree } from '@openkraken/ipc-contract';
import type { subscribe, AsyncSubscription } from '@parcel/watcher';
import { runGit, type RunOptions } from './runner.js';
import { Worktrees } from './worktrees.js';
import { RepositoryQueue } from './queue.js';
export type RefreshDomain =
  | 'status'
  | 'refs'
  | 'graph'
  | 'stash'
  | 'worktrees'
  | 'worktreeStatus'
  | 'operationState'
  | 'config'
  | 'remotes';
export interface WatchEvent {
  repoId: string;
  domains: RefreshDomain[];
  mode: 'native' | 'polling';
}
function within(root: string, path: string) {
  const name = relative(root, path);
  return !isAbsolute(name) && name !== '..' && !name.startsWith(`..${sep}`)
    ? name.split(sep).join('/')
    : undefined;
}
export function classifyPath(repo: Repository, path: string): RefreshDomain[] {
  for (const root of [...new Set([repo.gitDir, repo.commonDir])].sort(
    (a, b) => b.length - a.length,
  )) {
    const name = within(root, path);
    if (name === undefined) continue;
    if (
      name.endsWith('.lock') ||
      name.startsWith('objects/') ||
      name.startsWith('openkraken-watch-')
    )
      return [];
    if (name === 'index') return ['status'];
    if (
      name === 'HEAD' ||
      name === 'packed-refs' ||
      name === 'FETCH_HEAD' ||
      name.startsWith('refs/heads/') ||
      name.startsWith('refs/remotes/')
    )
      return ['refs', 'graph'];
    if (name.startsWith('refs/tags/')) return ['refs'];
    if (name === 'refs/stash' || name === 'logs/refs/stash') return ['stash', 'graph'];
    if (name === 'worktrees' || name.startsWith('worktrees/')) return ['worktrees'];
    if (
      /^(MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_LOG|rebase-merge|rebase-apply|sequencer)(\/|$)/.test(
        name,
      )
    )
      return ['operationState'];
    if (name === 'config' || name === 'config.worktree') return ['config', 'remotes'];
    if (name === 'info/exclude' || name === 'info/sparse-checkout') return ['status'];
    if (name === 'shallow' || name.startsWith('refs/')) return ['refs', 'graph'];
    return [];
  }
  return !repo.isBare && within(repo.path, path) !== undefined ? ['status'] : [];
}
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
function snapshotReferenceLine(ref: Ref) {
  const upstream = ref.upstream;
  if (!upstream) return `${ref.name}\0${ref.target}\0\0`;
  let track = '';
  if (upstream.gone) track = '[gone]';
  else if (upstream.ahead || upstream.behind) {
    const counts = [];
    if (upstream.ahead) counts.push(`ahead ${upstream.ahead}`);
    if (upstream.behind) counts.push(`behind ${upstream.behind}`);
    track = '[' + counts.join(', ') + ']';
  }
  return `${ref.name}\0${ref.target}\0${upstream.ref}\0${track}`;
}
function* snapshotReferenceLines(refs: readonly Ref[]) {
  for (let i = 0; i < refs.length; i++) yield snapshotReferenceLine(refs[i]!);
}
function captureReferenceSnapshot(refs: readonly Ref[]) {
  const names = new Array<string>(refs.length);
  const targets = new Array<string>(refs.length);
  let upstreamLines: Map<number, string> | undefined;
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!;
    names[i] = ref.name;
    targets[i] = ref.target;
    if (ref.upstream) {
      upstreamLines ??= new Map();
      upstreamLines.set(i, snapshotReferenceLine(ref));
    }
  }
  return function* () {
    for (let i = 0; i < names.length; i++) {
      yield upstreamLines?.get(i) ?? `${names[i]!}\0${targets[i]!}\0\0`;
    }
  };
}

function referenceHashes(lines: Iterable<string>, nativeBytes?: Buffer) {
  // Preserve native byte identity for names which cannot round-trip through UTF-8.
  const all = createHash('sha256');
  if (nativeBytes) all.update(nativeBytes);
  const graph = createHash('sha256');
  let allText = '',
    graphText = '',
    stash = '';
  for (const line of lines) {
    if (!line) continue;
    if (!nativeBytes) allText += line + '\n';
    if (!line.startsWith('refs/tags/')) graphText += line + '\n';
    if (line.startsWith('refs/stash\0')) stash = line;
    if (allText.length >= 65536) {
      all.update(allText);
      allText = '';
    }
    if (graphText.length >= 65536) {
      graph.update(graphText);
      graphText = '';
    }
  }
  return {
    all: all.update(allText).digest('hex'),
    graph: graph.update(graphText).digest('hex'),
    stash: digest(stash),
  };
}
/** Native notifications are hints. Git determines whether observable state actually changed. */
export class RepositoryWatcher {
  mode: 'native' | 'polling' = 'polling';
  private subscriptions: AsyncSubscription[] = [];
  private checkoutSubscriptions = new Map<string, AsyncSubscription>();
  private subscribe?: typeof subscribe;
  private otherWorktrees: Worktree[] = [];
  private unavailablePoll?: ReturnType<typeof setInterval>;
  private processPool = new RepositoryQueue(3);
  private controller = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private paused = 0;
  private closed = false;
  private baseline?: Record<RefreshDomain, string>;
  private refreshedRefs?: string;
  private checkedRefs?: string;
  private refRefreshRequested = false;
  private initialBaseline?: () => Record<RefreshDomain, string>;
  private checking?: Promise<void>;
  private starting?: Promise<void>;
  private priming?: Promise<Snapshot>;
  private primed = false;
  private again = false;
  private probe?: { path: string; observed: () => void };
  constructor(
    private git: string,
    readonly repo: Repository,
    private notify: (event: WatchEvent) => void,
    private options: { subscribe?: typeof subscribe; selfTestMs?: number } = {},
  ) {}
  private emit(domains: RefreshDomain[]) {
    if (!this.closed) this.notify({ repoId: this.repo.id, domains, mode: this.mode });
  }
  async primeSnapshot(read: () => Promise<Snapshot>): Promise<Snapshot> {
    return this.primeObservedSnapshot(async () => {
      const statusHash = await this.readStatusHash().catch(() => {
        if (!this.closed) this.fallback();
        return undefined;
      });
      if (this.closed) throw new Error('Watcher closed before snapshot');
      return { snapshot: await read(), statusHash };
    });
  }

  async primeObservedSnapshot(
    read: () => Promise<{ snapshot: Snapshot; statusHash?: string }>,
  ): Promise<Snapshot> {
    if (this.closed || this.primed || this.baseline || this.checking || this.starting)
      throw new Error('Only a fresh watcher can prime a snapshot');
    this.primed = true;
    this.priming = (async () => {
      // Finish every other baseline read before the snapshot. Running those
      // reads alongside it could accept state newer than the displayed snapshot.
      const metadata = await this.captureMetadata().catch(() => undefined);
      if (this.closed) throw new Error('Watcher closed before snapshot');
      if (!metadata) this.fallback();
      const { snapshot, statusHash } = await read();
      if (!this.closed && metadata && statusHash) {
        if (snapshot.refs.length >= 10000) {
          // Keep the captured values independent of both Git and the returned snapshot.
          const lines = captureReferenceSnapshot(snapshot.refs);
          const worktrees = structuredClone(snapshot.worktrees);
          this.initialBaseline = () =>
            this.hashes(referenceHashes(lines()), metadata, statusHash, worktrees);
        } else {
          this.baseline = this.hashes(
            referenceHashes(snapshotReferenceLines(snapshot.refs)),
            metadata,
            statusHash,
            snapshot.worktrees,
          );
        }
      }
      return snapshot;
    })();
    try {
      return await this.priming;
    } finally {
      this.priming = undefined;
    }
  }
  private run(args: string[], options: RunOptions) {
    return this.processPool.run(false, () => runGit(this.git, args, options), options.signal);
  }
  private async syncCheckouts() {
    if (this.closed || this.mode !== 'native' || !this.subscribe) return;
    const paths = new Set(
      this.otherWorktrees
        .filter((entry) => entry.available && !entry.bare)
        .map((entry) => entry.path),
    );
    for (const [path, subscription] of this.checkoutSubscriptions) {
      if (paths.has(path)) continue;
      this.checkoutSubscriptions.delete(path);
      await subscription.unsubscribe();
    }
    for (const path of paths) {
      if (this.closed || this.mode !== 'native') return;
      if (this.checkoutSubscriptions.has(path)) continue;
      const subscription = await this.subscribe(
        path,
        (error, events) => {
          if (this.closed) return;
          if (error) return this.fallback();
          if (events.some((event) => within(path, event.path) !== undefined)) this.schedule(300);
        },
        { ignore: [this.repo.gitDir, this.repo.commonDir] },
      );
      if (this.closed || this.mode !== 'native') {
        await subscription.unsubscribe();
        return;
      }
      this.checkoutSubscriptions.set(path, subscription);
      this.again = true; // Recheck edits made between the fingerprint and subscription.
    }
    if (this.otherWorktrees.some((entry) => !entry.available)) {
      this.unavailablePoll ??= setInterval(() => {
        void this.check();
      }, 750);
    } else {
      clearInterval(this.unavailablePoll);
      this.unavailablePoll = undefined;
    }
  }
  private releaseCheckouts() {
    const subscriptions = [...this.checkoutSubscriptions.values()];
    this.checkoutSubscriptions.clear();
    clearInterval(this.unavailablePoll);
    this.unavailablePoll = undefined;
    return Promise.allSettled(subscriptions.map((subscription) => subscription.unsubscribe()));
  }
  private async metadata(path: string, depth = 0): Promise<string> {
    try {
      const info = await stat(path);
      if (info.isDirectory()) {
        if (depth > 2) return '';
        const names = (await readdir(path)).filter((name) => !name.endsWith('.lock')).sort();
        return JSON.stringify(
          await Promise.all(
            names.map(async (name) => [name, await this.metadata(join(path, name), depth + 1)]),
          ),
        );
      }
      // State/config files are small; cap reads of unusual repository-supplied metadata.
      return info.size <= 1024 * 1024
        ? digest(await readFile(path))
        : `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  }
  private async readStatusHash() {
    if (this.repo.isBare) return digest('');
    const result = await this.run(
      ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--renames'],
      {
        cwd: this.repo.path,
        signal: this.controller.signal,
        timeoutMs: 10000,
      },
    );
    return digest(result.stdout);
  }

  private readWorktrees() {
    return stat(join(this.repo.commonDir, 'worktrees')).then(
      () =>
        new Worktrees(
          this.repo,
          (args, options) => this.run(args, { timeoutMs: 10000, ...options }),
          new Map(),
        ).list(this.controller.signal),
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
  }

  private async captureMetadata() {
    const [head, operation, config, shallow, fetch] = await Promise.all([
      this.metadata(join(this.repo.gitDir, 'HEAD')),
      Promise.all(
        [
          'MERGE_HEAD',
          'CHERRY_PICK_HEAD',
          'REVERT_HEAD',
          'BISECT_LOG',
          'rebase-merge',
          'rebase-apply',
          'sequencer',
        ].map((name) => this.metadata(join(this.repo.gitDir, name))),
      ),
      Promise.all(
        [join(this.repo.commonDir, 'config'), join(this.repo.gitDir, 'config.worktree')].map((p) =>
          this.metadata(p),
        ),
      ),
      this.metadata(join(this.repo.commonDir, 'shallow')),
      this.metadata(join(this.repo.gitDir, 'FETCH_HEAD')),
    ]);
    return { head, operation, config, shallow, fetch };
  }
  observeRefSnapshot(refs: readonly Ref[]) {
    if (this.closed) return;
    const displayed = referenceHashes(snapshotReferenceLines(refs)).all;
    if (displayed !== this.refreshedRefs) this.refRefreshRequested = false;
    this.refreshedRefs = displayed;
    if (displayed !== this.checkedRefs && !this.refRefreshRequested) this.schedule(120);
  }
  private async fingerprint() {
    const [refs, metadata, statusHash, worktrees] = await Promise.all([
      this.run(
        ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track)'],
        {
          cwd: this.repo.path,
          signal: this.controller.signal,
          timeoutMs: 10000,
        },
      ),
      this.captureMetadata(),
      this.readStatusHash(),
      this.readWorktrees(),
    ]);
    const text = refs.stdout.toString();
    const refsHash = referenceHashes(text.split('\n'), refs.stdout);
    return {
      domains: this.hashes(refsHash, metadata, statusHash, worktrees),
      // A displayed name is UTF-8 text. The native change detector still uses raw bytes.
      displayRefs: text.includes('\uFFFD') ? digest(text) : refsHash.all,
    };
  }
  private hashes(
    refs: ReturnType<typeof referenceHashes>,
    metadata: Awaited<ReturnType<RepositoryWatcher['captureMetadata']>>,
    statusHash: string,
    worktrees: Snapshot['worktrees'],
  ): Record<RefreshDomain, string> {
    const { head, operation, config, shallow, fetch } = metadata;
    this.otherWorktrees = worktrees?.entries.filter((entry) => !entry.current) ?? [];
    return {
      status: statusHash,
      refs: digest(refs.all + head + fetch),
      graph: digest(refs.graph + head + shallow),
      stash: refs.stash,
      worktrees: worktrees?.revision ?? '',
      worktreeStatus: digest(
        JSON.stringify(
          this.otherWorktrees.map((entry) => [
            entry.id,
            entry.available,
            entry.changedFiles,
            entry.problem,
          ]),
        ),
      ),
      operationState: digest(JSON.stringify(operation)),
      config: digest(JSON.stringify(config)),
      remotes: digest(JSON.stringify(config)),
    };
  }
  async start() {
    await (this.starting ??= this.startNative());
    this.emit([]);
  }
  private async startNative() {
    const hasBaseline = !!(this.initialBaseline || this.baseline);
    // A primed snapshot can be compared after subscription. Still check if binding stalls.
    if (hasBaseline) this.schedule(120);
    else await this.check();
    if (this.closed) return;
    try {
      const subscribe = this.options.subscribe ?? (await import('@parcel/watcher')).subscribe;
      this.subscribe = subscribe;
      const roots = [
        ...new Set([
          ...(this.repo.isBare ? [] : [this.repo.path]),
          this.repo.gitDir,
          this.repo.commonDir,
        ]),
      ];
      for (const root of roots) {
        if (this.closed) return;
        const isWorktree = root === this.repo.path && !this.repo.isBare;
        const subscription = await subscribe(
          root,
          (error, events) => {
            if (this.closed) return;
            if (error) {
              this.fallback();
              return;
            }
            let delay = Infinity;
            for (const event of events) {
              if (event.path === this.probe?.path) this.probe.observed();
              const domains = classifyPath(this.repo, event.path);
              if (domains.length) delay = Math.min(delay, isWorktree ? 300 : 120);
            }
            if (Number.isFinite(delay)) this.schedule(delay);
          },
          {
            ignore: isWorktree
              ? [this.repo.gitDir, this.repo.commonDir, join(this.repo.path, '.git')]
              : [join(root, 'objects'), join(root, 'logs/HEAD')],
          },
        );
        if (this.closed) {
          await subscription.unsubscribe();
          return;
        }
        this.subscriptions.push(subscription);
      }
      if (this.closed) return;
      const path = join(this.repo.gitDir, `openkraken-watch-${randomUUID()}`);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const seen = new Promise<boolean>((resolve) => {
        this.probe = { path, observed: () => resolve(true) };
        timer = setTimeout(() => resolve(false), this.options.selfTestMs ?? 1000);
      });
      let working = false;
      try {
        await writeFile(path, '', { flag: 'wx', mode: 0o600 });
        working = await seen;
      } finally {
        clearTimeout(timer);
        this.probe = undefined;
        await rm(path, { force: true });
      }
      if (working) {
        this.mode = 'native';
        this.emit([]);
      } else {
        this.fallback();
      }
    } catch {
      if (!this.closed) this.fallback();
    }
    if (!this.closed && (hasBaseline || this.mode === 'native')) {
      clearTimeout(this.timer);
      this.timer = undefined;
      await this.checking;
      await this.check(); // Compare after binding, even if a slow binding already triggered a read.
    }
  }
  private fallback() {
    if (this.closed) return;
    this.mode = 'polling';
    void this.releaseCheckouts();
    void Promise.allSettled(this.subscriptions.splice(0).map((s) => s.unsubscribe()));
    if (!this.poll)
      this.poll = setInterval(() => {
        void this.check();
      }, 750);
    this.emit([]);
  }
  private schedule(delay: number) {
    if (this.closed || this.paused || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check();
    }, delay);
  }
  pause() {
    this.paused++;
  }
  resume() {
    this.paused = Math.max(0, this.paused - 1);
    if (!this.paused) this.schedule(120);
  }
  async check(): Promise<void> {
    await this.priming?.catch(() => undefined);
    if (this.closed || this.paused) return;
    if (this.checking) {
      this.again = true;
      return this.checking;
    }
    this.checking = (async () => {
      try {
        if (this.initialBaseline) {
          this.baseline = this.initialBaseline();
          this.initialBaseline = undefined;
        }
        const displayed = this.refreshedRefs;
        const { domains: next, displayRefs } = await this.fingerprint();
        if (this.closed || this.paused) return;
        await this.syncCheckouts();
        if (this.closed || this.paused) return;
        const changed = this.baseline
          ? (Object.keys(next) as RefreshDomain[]).filter(
              (key) => next[key] !== this.baseline![key],
            )
          : [];
        if (displayRefs !== this.checkedRefs) this.refRefreshRequested = false;
        this.checkedRefs = displayRefs;
        // A refresh can display an intermediate ref list even when two watcher reads agree.
        // Only compare a snapshot that was already displayed when this read started.
        if (displayed !== this.refreshedRefs) this.again = true;
        else if (displayed && displayed !== displayRefs && !this.refRefreshRequested) {
          if (!changed.includes('refs')) changed.push('refs');
          this.refRefreshRequested = true;
        }
        this.baseline = next;
        if (changed.length) this.emit(changed);
      } catch {
        if (!this.closed) this.fallback();
      }
    })();
    try {
      await this.checking;
    } finally {
      this.checking = undefined;
      if (this.again) {
        this.again = false;
        this.schedule(120);
      }
    }
  }
  async close() {
    this.closed = true;
    this.initialBaseline = undefined;
    this.controller.abort();
    clearTimeout(this.timer);
    clearInterval(this.poll);
    this.probe?.observed();
    await Promise.allSettled(this.subscriptions.splice(0).map((s) => s.unsubscribe()));
    await this.releaseCheckouts();
    await this.checking;
    await this.starting;
    await this.priming?.catch(() => undefined);
  }
}
