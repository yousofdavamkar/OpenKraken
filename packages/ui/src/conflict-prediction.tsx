import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { create } from 'zustand';
import {
  CONFLICT_PREDICTION_INTERVALS,
  ConflictPredictionScheduler,
  listComparisonTargets,
  loadConflictPredictionSettings,
  resolvePredictionTarget,
  saveConflictPredictionSettings,
  type ConflictPredictionInterval,
  type ConflictPredictionResult,
  type PredictionTarget,
} from './conflict-prediction-scheduler.js';
import { useRepository } from './store.js';

interface ConflictPredictionStore {
  repoId?: string;
  enabled: boolean;
  checking: boolean;
  resolvedTarget?: PredictionTarget;
  result?: ConflictPredictionResult;
  error?: string;
  nextRetrySeconds?: number;
  triggerNow?: () => void;
}

const useConflictPrediction = create<ConflictPredictionStore>(() => ({
  enabled: false,
  checking: false,
}));

function formatIntervalOption(seconds: ConflictPredictionInterval): string {
  if (!seconds) return 'Off';
  if (seconds < 60) return `Every ${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return `Every ${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
}

export function ConflictPredictionControl({ repoId }: { repoId: string }) {
  const snapshot = useRepository((store) => store.snapshot);
  const workingState = useRepository((store) => store.workingState);
  const initial = loadConflictPredictionSettings(repoId);
  const [intervalSeconds, setIntervalSeconds] = useState<ConflictPredictionInterval>(
    initial.intervalSeconds,
  );
  const [targetRef, setTargetRef] = useState(initial.targetRef);

  const upstreamTarget = useMemo(
    () => (intervalSeconds > 0 ? resolvePredictionTarget(snapshot, workingState, '') : undefined),
    [intervalSeconds, snapshot, workingState],
  );
  const targets = useMemo(
    () => (intervalSeconds > 0 ? listComparisonTargets(snapshot) : []),
    [intervalSeconds, snapshot],
  );

  useEffect(() => {
    if (!intervalSeconds) {
      useConflictPrediction.setState({
        repoId,
        enabled: false,
        checking: false,
        resolvedTarget: undefined,
        result: undefined,
        error: undefined,
        nextRetrySeconds: undefined,
        triggerNow: undefined,
      });
      return;
    }

    const scheduler = new ConflictPredictionScheduler({
      repoId,
      intervalSeconds,
      targetRef,
      getContext: () => {
        const state = useRepository.getState();
        return {
          snapshot: state.snapshot,
          workingState: state.workingState,
          busy: state.busy,
          syncing: state.syncing,
          paging: state.paging,
          searching: state.searching,
          dialogOpen: !!document.querySelector('dialog[open]'),
          documentHidden: document.hidden,
        };
      },
      predict: (requestId, id, head, target) =>
        window.openkraken.request({
          id: requestId,
          method: 'mergePrediction',
          repoId: id,
          head,
          target,
        }),
      cancel: (requestId) => window.openkraken.cancel(requestId),
      onUpdate: (update) => {
        useConflictPrediction.setState({
          repoId,
          enabled: true,
          ...update,
        });
      },
    });

    useConflictPrediction.setState({
      repoId,
      enabled: true,
      checking: false,
      resolvedTarget: resolvePredictionTarget(
        useRepository.getState().snapshot,
        useRepository.getState().workingState,
        targetRef,
      ),
      result: undefined,
      error: undefined,
      nextRetrySeconds: undefined,
      triggerNow: () => scheduler.triggerNow(),
    });

    const onVisibilityChange = () => scheduler.handleVisibilityChange(document.hidden);
    document.addEventListener('visibilitychange', onVisibilityChange);
    scheduler.start(true);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      scheduler.stop();
      if (useConflictPrediction.getState().repoId === repoId) {
        useConflictPrediction.setState({
          enabled: false,
          checking: false,
          resolvedTarget: undefined,
          result: undefined,
          error: undefined,
          nextRetrySeconds: undefined,
          triggerNow: undefined,
        });
      }
    };
  }, [repoId, intervalSeconds, targetRef]);

  return (
    <>
      <label>
        Conflict prediction{' '}
        <select
          aria-label="Conflict prediction"
          value={intervalSeconds}
          onChange={(event) => {
            const next = Number(event.target.value) as ConflictPredictionInterval;
            setIntervalSeconds(next);
            saveConflictPredictionSettings(repoId, { intervalSeconds: next, targetRef });
          }}
        >
          {CONFLICT_PREDICTION_INTERVALS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {formatIntervalOption(seconds)}
            </option>
          ))}
        </select>
      </label>
      {intervalSeconds > 0 && (
        <label>
          Compare with{' '}
          <select
            aria-label="Conflict prediction target"
            value={targetRef}
            onChange={(event) => {
              const nextTarget = event.target.value;
              setTargetRef(nextTarget);
              saveConflictPredictionSettings(repoId, {
                intervalSeconds,
                targetRef: nextTarget,
              });
            }}
          >
            <option value="">
              {upstreamTarget ? `Upstream (${upstreamTarget.targetLabel})` : 'Upstream (none)'}
            </option>
            {targets.map((ref) => (
              <option key={ref.name} value={ref.name}>
                {ref.shortName}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

function ConflictPredictionDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { result, checking, error, nextRetrySeconds, triggerNow } = useConflictPrediction();

  useDialogFocusRestore(dialog);

  return (
    <dialog
      ref={dialog}
      className="reference-dialog"
      aria-label="Predicted merge conflicts"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>Predicted merge conflicts</h2>
      {result ? (
        <>
          <p>
            Comparison target: <strong>{result.targetLabel}</strong> (
            <code>{result.prediction.target.slice(0, 12)}</code>) against HEAD{' '}
            <code>{result.prediction.head.slice(0, 12)}</code>.
          </p>
          <p>
            {result.prediction.clean
              ? `Clean merge predicted with ${result.targetLabel}.`
              : `Git predicts merge conflicts with ${result.targetLabel}.`}
          </p>
          {!result.prediction.clean &&
            (result.prediction.paths.length > 0 ? (
              <ul aria-label="Predicted conflicting files">
                {result.prediction.paths.map((file) => (
                  <li key={file.pathBytes} className="conflict">
                    {file.path}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="conflict">
                Git reported a directory or rename conflict without individual file paths.
              </p>
            ))}
          <p className="muted">
            Last checked{' '}
            <time dateTime={new Date(result.checkedAt).toISOString()}>
              {new Date(result.checkedAt).toLocaleTimeString()}
            </time>
            . Read-only merge-tree check on committed trees; working-tree edits are not included.
          </p>
        </>
      ) : (
        <p>No completed conflict prediction is available yet.</p>
      )}
      {checking && <p role="status">Checking for merge conflicts…</p>}
      {error && (
        <p role="alert" className="error">
          Conflict prediction failed: {error}
          {nextRetrySeconds ? ` Retrying in ${nextRetrySeconds} seconds.` : ''}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={checking || !triggerNow} onClick={() => triggerNow?.()}>
          Check now
        </button>
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}

export function ConflictPredictionBadge() {
  const snapshot = useRepository((store) => store.snapshot);
  const { repoId, enabled, checking, resolvedTarget, result, error, nextRetrySeconds } =
    useConflictPrediction();
  const [open, setOpen] = useState(false);

  if (!snapshot || !enabled || repoId !== snapshot.repository.id) return null;

  let badge: React.ReactNode;
  if (result) {
    const count = result.prediction.paths.length;
    const label = result.prediction.clean
      ? `Clean merge with ${result.targetLabel}`
      : count > 0
        ? `Predicted conflicts (${count} ${count === 1 ? 'file' : 'files'}) with ${result.targetLabel}`
        : `Predicted conflicts with ${result.targetLabel}`;
    badge = (
      <button
        type="button"
        className={`prediction-badge ${result.prediction.clean ? 'prediction-clean' : 'prediction-conflict'}`}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
    );
  } else if (checking && resolvedTarget) {
    badge = (
      <span className="prediction-status">Checking merge with {resolvedTarget.targetLabel}…</span>
    );
  } else if (error) {
    badge = (
      <button
        type="button"
        className="prediction-badge prediction-warning"
        onClick={() => setOpen(true)}
      >
        Conflict check paused{nextRetrySeconds ? ` · retry in ${nextRetrySeconds}s` : ''}
      </button>
    );
  } else {
    badge = <span className="prediction-status">No target for conflict prediction</span>;
  }

  return (
    <>
      {badge}
      {open && <ConflictPredictionDialog close={() => setOpen(false)} />}
    </>
  );
}
