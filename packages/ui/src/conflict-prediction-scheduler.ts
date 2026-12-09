import type {
  MergePrediction,
  Ref,
  Result,
  Snapshot,
  WorkingState,
} from '@openkraken/ipc-contract';

export const CONFLICT_PREDICTION_INTERVALS = [0, 60, 300, 900] as const;
export type ConflictPredictionInterval = (typeof CONFLICT_PREDICTION_INTERVALS)[number];

export interface ConflictPredictionSettings {
  intervalSeconds: ConflictPredictionInterval;
  /** Empty string means auto-follow the current HEAD branch's upstream. */
  targetRef: string;
}

export interface PredictionTarget {
  headOid: string;
  targetOid: string;
  targetRef: string;
  targetLabel: string;
  isUpstream: boolean;
}

export interface ConflictPredictionResult {
  repoId: string;
  targetRef: string;
  targetLabel: string;
  prediction: MergePrediction;
  checkedAt: number;
}

export interface ConflictPredictionUpdate {
  checking: boolean;
  resolvedTarget?: PredictionTarget;
  result?: ConflictPredictionResult;
  error?: string;
  nextRetrySeconds?: number;
}

export interface ConflictPredictionContext {
  snapshot?: Snapshot;
  workingState?: WorkingState;
  busy?: string;
  syncing?: string;
  paging?: string;
  searching?: string;
  dialogOpen: boolean;
  documentHidden: boolean;
}

export interface ConflictPredictionSchedulerDeps {
  repoId: string;
  intervalSeconds: ConflictPredictionInterval;
  targetRef: string;
  getContext: () => ConflictPredictionContext;
  predict: (requestId: string, repoId: string, head: string, target: string) => Promise<Result>;
  cancel: (requestId: string) => Promise<void>;
  onUpdate: (update: ConflictPredictionUpdate) => void;
  now?: () => number;
  createId?: () => string;
}

const intervalKey = (repoId: string) => `openkraken.conflictPrediction.interval.${repoId}`;
const targetKey = (repoId: string) => `openkraken.conflictPrediction.target.${repoId}`;

export function loadConflictPredictionSettings(
  repoId: string,
  storage?: Pick<Storage, 'getItem'>,
): ConflictPredictionSettings {
  try {
    const store = storage ?? globalThis.localStorage;
    const rawInterval = Number(store?.getItem(intervalKey(repoId)));
    const intervalSeconds = (CONFLICT_PREDICTION_INTERVALS as readonly number[]).includes(
      rawInterval,
    )
      ? (rawInterval as ConflictPredictionInterval)
      : 0;
    const rawTarget = store?.getItem(targetKey(repoId)) ?? '';
    const targetRef = rawTarget.length <= 1024 ? rawTarget : '';
    return { intervalSeconds, targetRef };
  } catch {
    return { intervalSeconds: 0, targetRef: '' };
  }
}

export function saveConflictPredictionSettings(
  repoId: string,
  settings: ConflictPredictionSettings,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(intervalKey(repoId), String(settings.intervalSeconds));
    if (settings.targetRef) store?.setItem(targetKey(repoId), settings.targetRef);
    else store?.removeItem(targetKey(repoId));
  } catch {
    /* Session setting still applies. */
  }
}

function refCommitOid(ref: Ref): string | undefined {
  if (ref.objectType === 'commit') return ref.target;
  if (ref.peeledType === 'commit') return ref.peeled;
  return undefined;
}

export function listComparisonTargets(snapshot: Snapshot | undefined): Ref[] {
  if (!snapshot) return [];
  return snapshot.refs.filter(
    (ref) => (ref.kind === 'local' || ref.kind === 'remote') && !ref.isHead && !!refCommitOid(ref),
  );
}

export function resolvePredictionTarget(
  snapshot: Snapshot | undefined,
  workingState: WorkingState | undefined,
  selectedTarget: string,
): PredictionTarget | undefined {
  if (!snapshot || snapshot.repository.isBare) return undefined;
  const headOid = workingState?.head.oid ?? snapshot.repository.head.oid;
  if (!headOid) return undefined;

  if (selectedTarget) {
    const match = snapshot.refs.find((ref) => ref.name === selectedTarget);
    const targetOid = match ? refCommitOid(match) : undefined;
    if (!match || !targetOid) return undefined;
    return {
      headOid,
      targetOid,
      targetRef: match.name,
      targetLabel: match.shortName,
      isUpstream: false,
    };
  }

  const headRef = snapshot.refs.find((ref) => ref.isHead && ref.kind === 'local');
  let upstreamRef: Ref | undefined;
  if (headRef?.upstream && !headRef.upstream.gone) {
    const wanted = headRef.upstream.ref;
    upstreamRef = snapshot.refs.find((ref) => ref.name === wanted || ref.shortName === wanted);
  }
  if (!upstreamRef && snapshot.status.upstream) {
    const wanted = snapshot.status.upstream;
    upstreamRef = snapshot.refs.find(
      (ref) =>
        ref.shortName === wanted ||
        ref.name === `refs/remotes/${wanted}` ||
        ref.name === `refs/heads/${wanted}`,
    );
  }
  const targetOid = upstreamRef ? refCommitOid(upstreamRef) : undefined;
  if (!upstreamRef || !targetOid) return undefined;
  return {
    headOid,
    targetOid,
    targetRef: upstreamRef.name,
    targetLabel: upstreamRef.shortName,
    isUpstream: true,
  };
}

export class ConflictPredictionScheduler {
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlightId?: string;
  private failures = 0;
  private lastResult?: ConflictPredictionResult;

  constructor(private deps: ConflictPredictionSchedulerDeps) {}

  get failureCount() {
    return this.failures;
  }

  get activeRequestId() {
    return this.inFlightId;
  }

  delaySeconds() {
    if (!this.deps.intervalSeconds) return 0;
    return Math.min(3600, this.deps.intervalSeconds * 2 ** this.failures);
  }

  start(runImmediately = true) {
    if (this.stopped || !this.deps.intervalSeconds) return;
    if (runImmediately) void this.tick(false);
    else this.schedule();
  }

  triggerNow() {
    if (this.stopped || !this.deps.intervalSeconds) return;
    this.clearTimer();
    this.failures = 0;
    void this.tick(true);
  }

  handleVisibilityChange(hidden: boolean) {
    if (this.stopped || !this.deps.intervalSeconds) return;
    if (hidden) {
      this.clearTimer();
      this.cancelInFlight();
      this.deps.onUpdate({
        checking: false,
        result: this.lastResult,
      });
    } else if (!this.timer && !this.inFlightId) {
      this.schedule();
    }
  }

  stop() {
    this.stopped = true;
    this.clearTimer();
    this.cancelInFlight();
  }

  private clearTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private cancelInFlight() {
    if (!this.inFlightId) return;
    const id = this.inFlightId;
    this.inFlightId = undefined;
    void this.deps.cancel(id).catch(() => {});
  }

  private schedule() {
    if (this.stopped || !this.deps.intervalSeconds) return;
    if (this.deps.getContext().documentHidden) return;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick(false);
    }, this.delaySeconds() * 1000);
  }

  private async tick(manual: boolean) {
    if (this.stopped || this.inFlightId || !this.deps.intervalSeconds) return;
    this.clearTimer();
    const ctx = this.deps.getContext();
    if (ctx.documentHidden) return;
    if (!ctx.snapshot || ctx.snapshot.repository.id !== this.deps.repoId) return;

    const operationActive =
      ctx.snapshot.repository.state !== 'clean' ||
      (!!ctx.workingState?.operation && ctx.workingState.operation.kind !== 'none');

    if (
      operationActive ||
      ctx.busy ||
      ctx.paging ||
      ctx.searching ||
      (!manual && (ctx.syncing || ctx.dialogOpen))
    ) {
      this.schedule();
      return;
    }

    const target = resolvePredictionTarget(ctx.snapshot, ctx.workingState, this.deps.targetRef);
    if (!target) {
      this.lastResult = undefined;
      this.deps.onUpdate({
        checking: false,
        resolvedTarget: undefined,
        result: undefined,
        error: undefined,
        nextRetrySeconds: undefined,
      });
      this.schedule();
      return;
    }

    const requestId = this.deps.createId ? this.deps.createId() : crypto.randomUUID();
    this.inFlightId = requestId;
    this.deps.onUpdate({
      checking: true,
      resolvedTarget: target,
      result: this.lastResult,
    });

    try {
      const reply = await this.deps.predict(
        requestId,
        this.deps.repoId,
        target.headOid,
        target.targetOid,
      );
      if (this.stopped || this.inFlightId !== requestId) return;
      const latest = this.deps.getContext();
      if (latest.snapshot?.repository.id !== this.deps.repoId) return;

      if (reply.kind === 'cancelled') {
        this.deps.onUpdate({
          checking: false,
          resolvedTarget: target,
          result: this.lastResult,
        });
        return;
      }
      if (reply.kind === 'error') throw new Error(reply.message);
      if (reply.kind !== 'mergePrediction')
        throw new Error('Unexpected response from merge prediction.');

      this.failures = 0;
      const result: ConflictPredictionResult = {
        repoId: this.deps.repoId,
        targetRef: target.targetRef,
        targetLabel: target.targetLabel,
        prediction: reply.prediction,
        checkedAt: (this.deps.now ?? Date.now)(),
      };
      this.lastResult = result;
      this.deps.onUpdate({
        checking: false,
        resolvedTarget: target,
        result,
        error: undefined,
        nextRetrySeconds: undefined,
      });
    } catch (reason) {
      if (this.stopped || this.inFlightId !== requestId) return;
      this.failures = Math.min(this.failures + 1, 6);
      const nextRetrySeconds = this.delaySeconds();
      this.deps.onUpdate({
        checking: false,
        resolvedTarget: target,
        result: this.lastResult,
        error: reason instanceof Error ? reason.message : String(reason),
        nextRetrySeconds,
      });
    } finally {
      if (this.inFlightId === requestId) this.inFlightId = undefined;
      if (!this.stopped && !this.deps.getContext().documentHidden) this.schedule();
    }
  }
}
