import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Result, Snapshot } from '@openkraken/ipc-contract';
import {
  ConflictPredictionScheduler,
  loadConflictPredictionSettings,
  resolvePredictionTarget,
  saveConflictPredictionSettings,
  type ConflictPredictionContext,
  type ConflictPredictionUpdate,
} from './src/conflict-prediction-scheduler.js';

const headOid = '1'.repeat(40);
const upstreamOid = '2'.repeat(40);
const featureOid = '3'.repeat(40);
const treeOid = '4'.repeat(40);
const repoId = 'a'.repeat(64);

function makeSnapshot(overrides?: Partial<Snapshot>): Snapshot {
  return {
    view: { hiddenRefs: [] },
    repository: {
      id: repoId,
      path: '/tmp/repo',
      gitDir: '/tmp/repo/.git',
      commonDir: '/tmp/repo/.git',
      isBare: false,
      isShallow: false,
      isSparse: false,
      head: { kind: 'branch', ref: 'refs/heads/main', oid: headOid },
      state: 'clean',
    },
    refs: [
      {
        name: 'refs/heads/main',
        shortName: 'main',
        kind: 'local',
        target: headOid,
        objectType: 'commit',
        peeledType: '',
        isHead: true,
        upstream: { ref: 'refs/remotes/origin/main', ahead: 1, behind: 1, gone: false },
      },
      {
        name: 'refs/remotes/origin/main',
        shortName: 'origin/main',
        kind: 'remote',
        target: upstreamOid,
        objectType: 'commit',
        peeledType: '',
        isHead: false,
      },
      {
        name: 'refs/heads/feature',
        shortName: 'feature',
        kind: 'local',
        target: featureOid,
        objectType: 'commit',
        peeledType: '',
        isHead: false,
      },
    ],
    status: { entries: [], ahead: 1, behind: 1, upstream: 'origin/main' },
    commits: [],
    hasMore: false,
    cursor: '00000000-0000-4000-8000-000000000001',
    elapsedMs: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe('conflict prediction settings and target resolution', () => {
  test('defaults to off per repository and persists valid selections', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    };

    expect(loadConflictPredictionSettings(repoId, storage)).toEqual({
      intervalSeconds: 0,
      targetRef: '',
    });

    saveConflictPredictionSettings(
      repoId,
      { intervalSeconds: 60, targetRef: 'refs/heads/feature' },
      storage,
    );
    expect(loadConflictPredictionSettings(repoId, storage)).toEqual({
      intervalSeconds: 60,
      targetRef: 'refs/heads/feature',
    });

    // Rejects invalid interval values gracefully back to Off (0).
    map.set(`openkraken.conflictPrediction.interval.${repoId}`, '13');
    expect(loadConflictPredictionSettings(repoId, storage).intervalSeconds).toBe(0);
  });

  test('resolves upstream automatically or uses explicit target branch', () => {
    const snapshot = makeSnapshot();
    expect(resolvePredictionTarget(snapshot, undefined, '')).toEqual({
      headOid,
      targetOid: upstreamOid,
      targetRef: 'refs/remotes/origin/main',
      targetLabel: 'origin/main',
      isUpstream: true,
    });
    expect(resolvePredictionTarget(snapshot, undefined, 'refs/heads/feature')).toEqual({
      headOid,
      targetOid: featureOid,
      targetRef: 'refs/heads/feature',
      targetLabel: 'feature',
      isUpstream: false,
    });
    expect(
      resolvePredictionTarget(
        makeSnapshot({
          repository: { ...snapshot.repository, isBare: true },
        }),
        undefined,
        '',
      ),
    ).toBeUndefined();
  });
});

describe('ConflictPredictionScheduler', () => {
  test('runs periodically, pauses for dialogs/busy/hidden, cancels on stop/hidden, and backs off on failures', async () => {
    vi.useFakeTimers();
    let seq = 0;
    const updates: ConflictPredictionUpdate[] = [];
    const context: ConflictPredictionContext = {
      snapshot: makeSnapshot(),
      dialogOpen: false,
      documentHidden: false,
    };

    const predict = vi.fn<
      (requestId: string, id: string, head: string, target: string) => Promise<Result>
    >(async () => ({
      kind: 'mergePrediction',
      prediction: { head: headOid, target: upstreamOid, tree: treeOid, clean: true, paths: [] },
    }));
    const cancel = vi.fn<(requestId: string) => Promise<void>>(async () => {});

    const scheduler = new ConflictPredictionScheduler({
      repoId,
      intervalSeconds: 60,
      targetRef: '',
      getContext: () => ({ ...context }),
      predict,
      cancel,
      onUpdate: (update) => updates.push(update),
      createId: () => `req-${++seq}`,
      now: () => 1700000000000,
    });

    // Immediate run on start.
    scheduler.start(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(predict).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)?.result?.prediction.clean).toBe(true);

    // Pause while dialog is open.
    context.dialogOpen = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(1);

    // Pause while foreground busy.
    context.dialogOpen = false;
    context.busy = 'fg-op';
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(1);

    // Runs again once idle and dialog closed.
    context.busy = undefined;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(2);

    // Exponential backoff on failure: 60s -> 120s -> 240s.
    predict.mockResolvedValueOnce({ kind: 'error', code: 'GIT_FAILED', message: 'locked' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(3);
    expect(scheduler.failureCount).toBe(1);
    expect(updates.at(-1)?.nextRetrySeconds).toBe(120);

    // Does not fire at 60s; fires at 120s and resets failure count on success.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(4);
    expect(scheduler.failureCount).toBe(0);

    // Cancel in-flight request when document becomes hidden, and resume when visible again.
    let resolveInFlight!: (result: Result) => void;
    predict.mockImplementationOnce(
      () =>
        new Promise<Result>((resolve) => {
          resolveInFlight = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(5);
    expect(scheduler.activeRequestId).toBe('req-5');

    context.documentHidden = true;
    scheduler.handleVisibilityChange(true);
    expect(cancel).toHaveBeenCalledWith('req-5');
    resolveInFlight({
      kind: 'mergePrediction',
      prediction: { head: headOid, target: upstreamOid, tree: treeOid, clean: false, paths: [] },
    });
    await vi.advanceTimersByTimeAsync(120_000);
    // Still paused while hidden and stale reply ignored.
    expect(predict).toHaveBeenCalledTimes(5);
    expect(updates.at(-1)?.result?.prediction.clean).toBe(true);

    // Becoming visible resumes periodic scheduling.
    context.documentHidden = false;
    scheduler.handleVisibilityChange(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(predict).toHaveBeenCalledTimes(6);

    // Stop cancels in-flight and halts future runs.
    predict.mockImplementationOnce(() => new Promise<Result>(() => {}));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(scheduler.activeRequestId).toBe('req-7');
    scheduler.stop();
    expect(cancel).toHaveBeenCalledWith('req-7');
    await vi.advanceTimersByTimeAsync(180_000);
    expect(predict).toHaveBeenCalledTimes(7);
  });
});
