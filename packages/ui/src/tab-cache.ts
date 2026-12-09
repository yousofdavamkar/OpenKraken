import type { Commit, Snapshot, WorkingState } from '@openkraken/ipc-contract';
import type { GraphPassage, GraphRow } from '@openkraken/graph';
import type { DisplayCommit, Selection } from './history-model.js';

/** Maximum number of inactive repository tab snapshots retained in memory. */
export const MAX_CACHED_TABS = 10;

export interface CachedTabSnapshot {
  snapshot: Snapshot;
  workingState?: WorkingState;
  rows: DisplayCommit[];
  layout: GraphRow[];
  passages: GraphPassage[][];
  maxColumns: number;
  selection: Selection;
  query: string;
  matches?: string[];
  detail?: Commit | DisplayCommit;
  cachedAt: number;
}

/**
 * Bounded LRU cache of inactive repository tab snapshots so switching back to a recently
 * open tab can paint immediately while a background refresh reconciles external changes.
 */
export class TabSnapshotCache<T = CachedTabSnapshot> {
  private readonly entries = new Map<string, T>();

  constructor(readonly maxEntries: number = MAX_CACHED_TABS) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1)
      throw new Error('TabSnapshotCache maxEntries must be a positive integer.');
  }

  get size(): number {
    return this.entries.size;
  }

  has(repoId: string): boolean {
    return this.entries.has(repoId);
  }

  /** Returns the cached snapshot and promotes it to most-recently-used. */
  get(repoId: string): T | undefined {
    const entry = this.entries.get(repoId);
    if (entry === undefined) return undefined;
    this.entries.delete(repoId);
    this.entries.set(repoId, entry);
    return entry;
  }

  /** Reads without changing eviction order. */
  peek(repoId: string): T | undefined {
    return this.entries.get(repoId);
  }

  /** Stores or updates a tab snapshot and evicts least-recently-used entries past capacity. */
  set(repoId: string, entry: T): string[] {
    this.entries.delete(repoId);
    this.entries.set(repoId, entry);
    const evicted: string[] = [];
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      evicted.push(oldest);
    }
    return evicted;
  }

  delete(repoId: string): boolean {
    return this.entries.delete(repoId);
  }

  /** Drops an entry when external changes or errors make the cached snapshot unusable. */
  invalidate(repoId: string): boolean {
    return this.entries.delete(repoId);
  }

  clear(): void {
    this.entries.clear();
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }
}
