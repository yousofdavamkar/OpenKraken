import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GraphEngine } from '../graph/src/engine.js';
import type { GraphRequest } from '../graph/src/engine.js';
import { encodeSnapshotBodies, type Result, type Snapshot } from '@openkraken/ipc-contract';
import { MAX_CACHED_TABS, TabSnapshotCache } from './src/tab-cache.js';

vi.mock('./src/graph-client.js', () => ({
  GraphClient: class {
    failed = false;
    private engine = new GraphEngine(true);
    close() {}
    async request(request: GraphRequest) {
      return this.engine.handle({ ...request, id: 1 });
    }
  },
}));

import { clearTabCache, hasCachedTab, useRepository } from './src/store.js';

test('TabSnapshotCache enforces bounded LRU eviction and recency promotion', () => {
  expect(() => new TabSnapshotCache(0)).toThrow();
  const cache = new TabSnapshotCache<string>(3);

  expect(cache.set('a', 'A')).toEqual([]);
  expect(cache.set('b', 'B')).toEqual([]);
  expect(cache.set('c', 'C')).toEqual([]);
  expect(cache.keys()).toEqual(['a', 'b', 'c']);

  // Peek does not change LRU order, whereas get promotes 'a'.
  expect(cache.peek('a')).toBe('A');
  expect(cache.keys()).toEqual(['a', 'b', 'c']);
  expect(cache.get('a')).toBe('A');
  expect(cache.keys()).toEqual(['b', 'c', 'a']);

  // Adding 'd' evicts 'b' (least recently used).
  expect(cache.set('d', 'D')).toEqual(['b']);
  expect(cache.has('b')).toBe(false);
  expect(cache.keys()).toEqual(['c', 'a', 'd']);

  expect(cache.invalidate('a')).toBe(true);
  expect(cache.invalidate('missing')).toBe(false);
  expect(cache.size).toBe(2);
  cache.clear();
  expect(cache.size).toBe(0);
});

test('TabSnapshotCache defaults to max 10 tabs', () => {
  const cache = new TabSnapshotCache<number>();
  expect(cache.maxEntries).toBe(MAX_CACHED_TABS);
  expect(MAX_CACHED_TABS).toBe(10);
  for (let i = 0; i < 15; i++) cache.set(`repo-${i}`, i);
  expect(cache.size).toBe(10);
  expect(cache.keys()).toEqual(Array.from({ length: 10 }, (_, i) => `repo-${i + 5}`));
});

function snapshotFor(idDigit: string, summary: string): Snapshot {
  const oid = idDigit.repeat(40);
  const sig = { name: 'Dev', email: 'dev@example.test', time: 1, tzOffsetMin: 0 };
  return {
    view: { hiddenRefs: [] },
    cursor: crypto.randomUUID(),
    repository: {
      id: idDigit.repeat(64),
      path: `/repos/${idDigit}`,
      gitDir: `/repos/${idDigit}/.git`,
      commonDir: `/repos/${idDigit}/.git`,
      isBare: false,
      isShallow: false,
      isSparse: false,
      head: { kind: 'branch', ref: 'refs/heads/main', oid },
      state: 'clean',
    },
    commits: [
      { oid, parents: [], summary, body: summary, author: sig, committer: sig, isStash: false },
    ],
    refs: [],
    status: { entries: [], ahead: 0, behind: 0 },
    hasMore: false,
    elapsedMs: 1,
  };
}

const requestMock = vi.fn<(request: unknown) => Promise<Result>>();

beforeEach(() => {
  clearTabCache();
  useRepository.setState(useRepository.getInitialState(), true);
  requestMock.mockReset();
  vi.stubGlobal('window', {
    openkraken: {
      request: async (input: unknown, format?: string) => {
        const result = await requestMock(input);
        return format === 'snapshot-bodies' ? encodeSnapshotBodies(result) : result;
      },
      cancel: vi.fn(async () => {}),
    },
  });
});

afterEach(() => {
  clearTabCache();
  vi.unstubAllGlobals();
});

test('switchTab paints cached inactive tab immediately and reconciles or rolls back in background', async () => {
  const alpha = snapshotFor('a', 'Alpha initial');
  const beta = snapshotFor('b', 'Beta initial');

  requestMock.mockResolvedValueOnce({ kind: 'snapshot', snapshot: alpha });
  await useRepository.getState().run({ id: crypto.randomUUID(), method: 'open' });
  expect(useRepository.getState().snapshot?.repository.id).toBe(alpha.repository.id);

  requestMock.mockResolvedValueOnce({ kind: 'snapshot', snapshot: beta });
  await useRepository.getState().run({ id: crypto.randomUUID(), method: 'open' });
  expect(useRepository.getState().snapshot?.repository.id).toBe(beta.repository.id);
  expect(hasCachedTab(alpha.repository.id)).toBe(true);

  // Switch back to alpha with a deferred background refresh: cached alpha paints immediately.
  let resolveRefresh!: (result: Result) => void;
  requestMock.mockReturnValueOnce(
    new Promise<Result>((resolve) => {
      resolveRefresh = resolve;
    }),
  );
  const switching = useRepository.getState().switchTab(alpha.repository.id);
  expect(useRepository.getState().snapshot?.repository.id).toBe(alpha.repository.id);
  expect(useRepository.getState().rows[0]?.summary).toBe('Alpha initial');
  expect(useRepository.getState().syncing).toBeDefined();
  expect(hasCachedTab(beta.repository.id)).toBe(true);

  // Background refresh delivers updated commit from external change.
  const alphaUpdated = snapshotFor('a', 'Alpha updated externally');
  resolveRefresh({ kind: 'snapshot', snapshot: alphaUpdated });
  await switching;
  expect(useRepository.getState().rows[0]?.summary).toBe('Alpha updated externally');
  expect(useRepository.getState().syncing).toBeUndefined();

  // If a cached tab fails to reopen in the background, rollback restores the active tab and evicts it.
  requestMock.mockResolvedValueOnce({
    kind: 'error',
    code: 'NOT_REPOSITORY',
    message: 'Repository disappeared',
  });
  await useRepository.getState().switchTab(beta.repository.id);
  expect(useRepository.getState().snapshot?.repository.id).toBe(alpha.repository.id);
  expect(useRepository.getState().error).toBe('Repository disappeared');
  expect(hasCachedTab(beta.repository.id)).toBe(false);
});
