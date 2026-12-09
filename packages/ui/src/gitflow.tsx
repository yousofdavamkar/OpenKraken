import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import type {
  GitFlowBranch,
  GitFlowConfig,
  GitFlowFinishOptions,
  GitFlowFinishPreview,
  GitFlowKind,
  GitFlowMergeMode,
  GitFlowState,
  GitFlowTagType,
} from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useRepository, waitForBackground } from './store.js';

interface FinishSelection {
  branch: GitFlowBranch;
  mergeMode: GitFlowMergeMode;
  deleteBranch: boolean;
  createTag: boolean;
  tagType: GitFlowTagType;
  tagMessage: string;
}

const kindLabels: Record<GitFlowKind, string> = {
  feature: 'feature',
  release: 'release',
  hotfix: 'hotfix',
};

function GitFlowDialog({ repoId, close }: { repoId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previewSeq = useRef(0);
  const [state, setState] = useState<GitFlowState>();
  const [pending, setPending] = useState(false);
  const [previewPending, setPreviewPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [configuring, setConfiguring] = useState(false);
  const [initConfig, setInitConfig] = useState<GitFlowConfig>({
    master: 'main',
    develop: 'develop',
    feature: 'feature/',
    release: 'release/',
    hotfix: 'hotfix/',
    support: 'support/',
    versiontag: '',
  });
  const [initReview, setInitReview] = useState(false);

  const [startKind, setStartKind] = useState<GitFlowKind>('feature');
  const [startName, setStartName] = useState('');

  const [finishSelection, setFinishSelection] = useState<FinishSelection>();
  const [finishPreview, setFinishPreview] = useState<GitFlowFinishPreview>();

  const load = async () => {
    setPending(true);
    setError('');
    setInitReview(false);
    setFinishSelection(undefined);
    setFinishPreview(undefined);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'gitFlowState',
        repoId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'gitFlowState') {
        setState(result.state);
        setInitConfig(result.state.config);
        setConfiguring(!result.state.initialized);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  };

  useDialogFocusRestore(dialog);
  useEffect(() => {
    void load();
  }, []);

  const requestPreview = async (selection: FinishSelection) => {
    const seq = ++previewSeq.current;
    setPreviewPending(true);
    setError('');
    setFinishPreview(undefined);
    try {
      const options: GitFlowFinishOptions = {
        kind: selection.branch.kind,
        name: selection.branch.name,
        mergeMode: selection.mergeMode,
        deleteBranch: selection.deleteBranch,
        createTag: selection.branch.kind !== 'feature' && selection.createTag,
        tagType: selection.tagType,
        ...(selection.branch.kind !== 'feature' &&
        selection.createTag &&
        selection.tagType === 'annotated' &&
        selection.tagMessage.trim()
          ? { tagMessage: selection.tagMessage.trim() }
          : {}),
      };
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'gitFlowFinishPreview',
        repoId,
        options,
      });
      if (seq !== previewSeq.current) return;
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'gitFlowFinishPreview') setFinishPreview(result.preview);
    } catch (reason) {
      if (seq === previewSeq.current)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (seq === previewSeq.current) setPreviewPending(false);
    }
  };

  const openFinish = (branch: GitFlowBranch) => {
    setError('');
    setNotice('');
    const selection: FinishSelection = {
      branch,
      mergeMode: 'no-ff',
      deleteBranch: true,
      createTag: branch.kind !== 'feature',
      tagType: 'annotated',
      tagMessage:
        branch.kind === 'release'
          ? `Release ${branch.name}`
          : branch.kind === 'hotfix'
            ? `Hotfix ${branch.name}`
            : '',
    };
    setFinishSelection(selection);
    void requestPreview(selection);
  };

  const updateFinishSelection = (patch: Partial<FinishSelection>) => {
    if (!finishSelection) return;
    const next = { ...finishSelection, ...patch };
    setFinishSelection(next);
    void requestPreview(next);
  };

  const runMutation = async (execute: (id: string) => Promise<void>) => {
    setPending(true);
    setError('');
    setNotice('');
    let id: string | undefined;
    try {
      if (useRepository.getState().syncing) await waitForBackground();
      if (useRepository.getState().snapshot?.repository.id !== repoId) return;
      if (useRepository.getState().busy)
        throw new Error('Wait for the current operation to finish');
      id = crypto.randomUUID();
      useRepository.setState({ busy: id });
      await execute(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (id && useRepository.getState().busy === id) useRepository.setState({ busy: undefined });
      if (id && useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().run({ id: crypto.randomUUID(), method: 'refresh', repoId });
      setPending(false);
    }
  };

  const confirmInit = () =>
    runMutation(async (id) => {
      if (!state) return;
      const result = await window.openkraken.request({
        id,
        method: 'gitFlowInit',
        repoId,
        options: {
          revision: state.revision,
          config: {
            master: initConfig.master.trim(),
            develop: initConfig.develop.trim(),
            feature: initConfig.feature,
            release: initConfig.release,
            hotfix: initConfig.hotfix,
            support: initConfig.support,
            versiontag: initConfig.versiontag,
          },
        },
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'gitFlowState') {
        setState(result.state);
        setInitConfig(result.state.config);
        setInitReview(false);
        setConfiguring(false);
        setNotice(
          `Git-Flow initialized (${result.state.config.master} / ${result.state.config.develop}).`,
        );
      }
    });

  const submitStart = () =>
    runMutation(async (id) => {
      if (!state) return;
      const trimmed = startName.trim();
      if (!trimmed) return;
      const result = await window.openkraken.request({
        id,
        method: 'gitFlowStart',
        repoId,
        options: {
          revision: state.revision,
          kind: startKind,
          name: trimmed,
        },
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'gitFlowState') {
        const created = `${result.state.config[startKind]}${trimmed}`;
        setState(result.state);
        setStartName('');
        setNotice(`Started and switched to '${created}'.`);
      }
    });

  const confirmFinish = () =>
    runMutation(async (id) => {
      if (!finishPreview) return;
      const result = await window.openkraken.request({
        id,
        method: 'gitFlowFinish',
        repoId,
        token: finishPreview.token,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'gitFlowFinished') {
        setState(result.state);
        setFinishSelection(undefined);
        setFinishPreview(undefined);
        if (result.conflicted) setError(result.summary);
        else setNotice(result.summary);
      }
    });

  const showConfigForm = !!state && (!state.initialized || configuring);
  const startBase = state && (startKind === 'hotfix' ? state.config.master : state.config.develop);
  const startPrefix = state ? state.config[startKind] : '';
  const masterWillCreate = state ? !state.localBranches.includes(initConfig.master.trim()) : false;
  const developWillCreate = state
    ? !state.localBranches.includes(initConfig.develop.trim())
    : false;

  const branchGroups: { title: string; items: GitFlowBranch[] }[] = state
    ? [
        { title: 'Features', items: state.features },
        { title: 'Releases', items: state.releases },
        { title: 'Hotfixes', items: state.hotfixes },
      ]
    : [];

  return (
    <dialog
      ref={dialog}
      className="reference-dialog gitflow-dialog"
      aria-label="Git-Flow"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <h2>Git-Flow</h2>
      <p>
        Manage Git-Flow branches using native Git branches, merges, tags, and repository-local{' '}
        <code>gitflow.*</code> configuration.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!state && (
        <p role="status">
          {pending ? 'Inspecting Git-Flow configuration…' : 'Git-Flow state could not be loaded.'}
        </p>
      )}
      {state && !state.hasCommits && (
        <p role="alert">Create an initial commit before initializing Git-Flow.</p>
      )}
      {state?.operationInProgress && (
        <p role="alert">
          A Git operation is currently in progress. Resolve, continue, or abort it from the working
          tree panel before running Git-Flow actions.
        </p>
      )}
      {state?.dirtyTracked && !state.operationInProgress && (
        <p role="status">
          Commit or stash tracked working-tree changes before starting or finishing a Git-Flow
          branch.
        </p>
      )}

      {showConfigForm && state && (
        <>
          {!initReview ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setError('');
                setInitReview(true);
              }}
            >
              <fieldset disabled={pending || !state.hasCommits || state.operationInProgress}>
                <legend>
                  {state.initialized ? 'Update Git-Flow configuration' : 'Initialize Git-Flow'}
                </legend>
                <div className="gitflow-grid">
                  <label>
                    Production branch
                    <input
                      required
                      maxLength={256}
                      value={initConfig.master}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, master: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Develop branch
                    <input
                      required
                      maxLength={256}
                      value={initConfig.develop}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, develop: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Feature prefix
                    <input
                      required
                      maxLength={128}
                      value={initConfig.feature}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, feature: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Release prefix
                    <input
                      required
                      maxLength={128}
                      value={initConfig.release}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, release: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Hotfix prefix
                    <input
                      required
                      maxLength={128}
                      value={initConfig.hotfix}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, hotfix: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Support prefix
                    <input
                      required
                      maxLength={128}
                      value={initConfig.support}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, support: event.target.value }))
                      }
                    />
                  </label>
                  <label>
                    Version tag prefix
                    <input
                      maxLength={128}
                      placeholder="(optional, e.g. v)"
                      value={initConfig.versiontag}
                      onChange={(event) =>
                        setInitConfig((current) => ({ ...current, versiontag: event.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className="dialog-actions">
                  <button
                    disabled={
                      pending ||
                      !state.hasCommits ||
                      state.operationInProgress ||
                      !initConfig.master.trim() ||
                      !initConfig.develop.trim()
                    }
                  >
                    Review initialization
                  </button>
                  {state.initialized && (
                    <button type="button" onClick={() => setConfiguring(false)}>
                      Cancel configuration
                    </button>
                  )}
                </div>
              </fieldset>
            </form>
          ) : (
            <fieldset disabled={pending} aria-label="Review Git-Flow initialization">
              <legend>Confirm Git-Flow initialization</legend>
              <p>
                The following repository-local Git config values will be saved and missing base
                branches will be created:
              </p>
              <ul aria-label="Initialization plan">
                <li>
                  Production branch: <code>{initConfig.master.trim()}</code> (
                  {masterWillCreate ? 'will be created at HEAD' : 'existing branch'})
                </li>
                <li>
                  Develop branch: <code>{initConfig.develop.trim()}</code> (
                  {developWillCreate
                    ? `will be created from ${initConfig.master.trim()}`
                    : 'existing branch'}
                  )
                </li>
                <li>
                  Prefixes: feature <code>{initConfig.feature}</code>, release{' '}
                  <code>{initConfig.release}</code>, hotfix <code>{initConfig.hotfix}</code>,
                  support <code>{initConfig.support}</code>, version tag{' '}
                  <code>{initConfig.versiontag || '(none)'}</code>
                </li>
              </ul>
              <div className="dialog-actions">
                <button onClick={() => void confirmInit()}>Confirm initialize Git-Flow</button>
                <button type="button" onClick={() => setInitReview(false)}>
                  Back
                </button>
              </div>
            </fieldset>
          )}
        </>
      )}

      {state && state.initialized && !configuring && (
        <>
          <section className="gitflow-summary" aria-label="Git-Flow configuration">
            <p>
              Production: <code>{state.config.master}</code> · Develop:{' '}
              <code>{state.config.develop}</code> · Tag prefix:{' '}
              <code>{state.config.versiontag || '(none)'}</code>
            </p>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setInitConfig(state.config);
                setInitReview(false);
                setConfiguring(true);
              }}
            >
              Configure Git-Flow
            </button>
          </section>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitStart();
            }}
          >
            <fieldset
              disabled={pending || state.dirtyTracked || state.operationInProgress}
              aria-label="Start Git-Flow branch"
            >
              <legend>Start branch</legend>
              <div className="gitflow-start-row">
                <label>
                  Branch type
                  <select
                    value={startKind}
                    onChange={(event) => setStartKind(event.target.value as GitFlowKind)}
                  >
                    <option value="feature">Feature</option>
                    <option value="release">Release</option>
                    <option value="hotfix">Hotfix</option>
                  </select>
                </label>
                <label>
                  Branch name
                  <input
                    required
                    maxLength={256}
                    placeholder={startKind === 'feature' ? 'my-feature' : '1.0.0'}
                    value={startName}
                    onChange={(event) => setStartName(event.target.value)}
                  />
                </label>
              </div>
              <p className="muted">
                Creates <code>{`${startPrefix}${startName.trim() || '<name>'}`}</code> from{' '}
                <code>{startBase}</code> and switches to it.
              </p>
              <button disabled={!startName.trim()}>Start {kindLabels[startKind]}</button>
            </fieldset>
          </form>

          {finishSelection && (
            <fieldset disabled={pending} aria-label="Review Git-Flow finish">
              <legend>Finish {finishSelection.branch.branch}</legend>
              <div className="gitflow-grid">
                <label>
                  Merge mode
                  <select
                    disabled={pending}
                    value={finishSelection.mergeMode}
                    onChange={(event) =>
                      updateFinishSelection({
                        mergeMode: event.target.value as GitFlowMergeMode,
                      })
                    }
                  >
                    <option value="no-ff">Always create a merge commit (--no-ff)</option>
                    <option value="ff">Fast-forward when possible (--ff)</option>
                    <option value="squash">Squash commits (--squash)</option>
                  </select>
                </label>
                <label className="gitflow-checkbox">
                  <input
                    type="checkbox"
                    checked={finishSelection.deleteBranch}
                    onChange={(event) =>
                      updateFinishSelection({ deleteBranch: event.target.checked })
                    }
                  />{' '}
                  Delete branch after finish
                </label>
                {finishSelection.branch.kind !== 'feature' && (
                  <>
                    <label className="gitflow-checkbox">
                      <input
                        type="checkbox"
                        checked={finishSelection.createTag}
                        onChange={(event) =>
                          updateFinishSelection({ createTag: event.target.checked })
                        }
                      />{' '}
                      Create version tag (
                      <code>
                        {state.config.versiontag}
                        {finishSelection.branch.name}
                      </code>
                      )
                    </label>
                    {finishSelection.createTag && (
                      <>
                        <label>
                          Tag type
                          <select
                            value={finishSelection.tagType}
                            onChange={(event) =>
                              updateFinishSelection({
                                tagType: event.target.value as GitFlowTagType,
                              })
                            }
                          >
                            <option value="annotated">Annotated tag</option>
                            <option value="lightweight">Lightweight tag</option>
                          </select>
                        </label>
                        {finishSelection.tagType === 'annotated' && (
                          <label>
                            Tag message
                            <input
                              maxLength={4096}
                              value={finishSelection.tagMessage}
                              onChange={(event) =>
                                updateFinishSelection({ tagMessage: event.target.value })
                              }
                            />
                          </label>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>

              {previewPending && <p role="status">Preparing finish preview…</p>}
              {finishPreview && (
                <>
                  <h4>Planned steps</h4>
                  <ol aria-label="Planned Git-Flow steps">
                    {finishPreview.steps.map((step, index) => (
                      <li key={index}>
                        <span>{step.description}</span>
                        {!!step.predictedConflicts?.length && (
                          <ul aria-label="Predicted conflicts">
                            {step.predictedConflicts.map((path) => (
                              <li key={path} className="conflict">
                                Conflict predicted: {path}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ol>
                  {finishPreview.hasPredictedConflicts && (
                    <p role="alert">
                      Git predicts merge conflicts. Finishing will stop at the conflicted merge so
                      you can resolve or abort it in the working tree panel without deleting the
                      branch.
                    </p>
                  )}
                </>
              )}
              <div className="dialog-actions">
                <button
                  disabled={pending || previewPending || !finishPreview}
                  onClick={() => void confirmFinish()}
                >
                  Confirm finish {kindLabels[finishSelection.branch.kind]}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    previewSeq.current++;
                    setFinishSelection(undefined);
                    setFinishPreview(undefined);
                    setError('');
                  }}
                >
                  Cancel finish
                </button>
              </div>
            </fieldset>
          )}

          <section aria-label="Active Git-Flow branches" className="gitflow-branches">
            {branchGroups.map((group) => (
              <div key={group.title} className="gitflow-group">
                <h3>
                  {group.title} ({group.items.length})
                </h3>
                {!group.items.length ? (
                  <p className="muted">No active {group.title.toLowerCase()}.</p>
                ) : (
                  <ul aria-label={`Active ${group.title.toLowerCase()}`}>
                    {group.items.map((item) => (
                      <li key={item.ref} className="gitflow-branch-row">
                        <div className="gitflow-branch-info">
                          <strong>{item.branch}</strong>
                          <code>{item.oid.slice(0, 12)}</code>
                          {item.current && <span className="badge branch">HEAD</span>}
                        </div>
                        <button
                          type="button"
                          disabled={pending || state.dirtyTracked || state.operationInProgress}
                          aria-label={`Finish ${item.branch}`}
                          onClick={() => openFinish(item)}
                        >
                          Finish
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </section>
        </>
      )}

      <div className="dialog-actions">
        <button type="button" disabled={pending} onClick={() => void load()}>
          Refresh
        </button>
        <button type="button" disabled={pending} onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}

export function GitFlowControl() {
  const { messages } = useMessages();
  const { snapshot, busy, syncing } = useRepository();
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommandButton
        command="repository.gitflow"
        disabled={!snapshot || snapshot.repository.isBare || (!!busy && !syncing)}
        onClick={() => setOpen(true)}
      >
        {messages.gitFlowButton}
      </CommandButton>
      {open && snapshot && (
        <GitFlowDialog repoId={snapshot.repository.id} close={() => setOpen(false)} />
      )}
    </>
  );
}
