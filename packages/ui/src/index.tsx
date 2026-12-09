import { Welcome, completeWelcomeGuide } from './welcome.js';
import { Activity, ActivityToast } from './activity.js';
import { DiagnosticsControl } from './diagnostics.js';
import { UpdatesControl } from './updates.js';
import { RepositoryLinkControl } from './repository-link.js';
import { themeReady } from './theme.js';
import { CommandButton, CommandControls, CommandProvider } from './commands.js';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { MAX_TERMINAL_SESSIONS } from '@openkraken/ipc-contract';
import type { TerminalHandle, TerminalSession } from './terminal.js';
const TerminalPanel = lazy(() => import('./terminal.js'));
import { createRoot } from 'react-dom/client';
import { AvatarSettings } from './avatars.js';
import { Appearance } from './appearance.js';
import { ExternalToolsControl } from './external-tools.js';
import { PreferencesControl } from './preferences-dialog.js';
import {
  AiAssistantControl,
  AiExplainCommitButton,
  initializeAiAssistant,
} from './ai-assistant.js';
import {
  AgentStatusControl,
  AgentStatusFooterBadge,
  initializeAgentStatus,
} from './agent-status.js';
import { initializeUserPreferences } from './user-preferences.js';
import { useMessages } from './messages.js';
import { CrashReporting } from './crash-reporting.js';
import { reportRendererFailure } from './report-failure.js';
import { RepositorySync } from './repository-sync.js';
import { ConflictPredictionBadge } from './conflict-prediction.js';
import { WorkingTreePanel } from './working-tree.js';
import { History } from './history.js';
import { NewReferences } from './references.js';
import { GitProgress } from './git-progress.js';
import { CloneDialog } from './clone.js';
import { DiscoverDialog } from './discover.js';
import { Issues } from './issues.js';
import { JiraControl } from './jira.js';
import { PullRequests } from './pull-requests.js';
import { ProviderAccountsControl } from './providers.js';
import { SshKeysCommand } from './ssh-keys.js';
import { Authentication } from './authentication.js';
import { GitEditors } from './git-editor.js';
import { Stashes } from './stashes.js';
import { WorktreesControl } from './worktrees.js';
import { LfsControl } from './lfs.js';
import { GitFlowControl } from './gitflow.js';
import { SubmodulesControl } from './submodules.js';
import { Push } from './push.js';
import { Reset } from './reset.js';
import { Integration } from './integration.js';
import { InteractiveRebaseControl } from './interactive-rebase.js';
import { CommitFilesPanel } from './commit-files.js';
import { Pull } from './pull.js';
import { ManageRemotes } from './remotes.js';
import { ReferenceDropActions } from './reference-drop.js';
import { ReferenceSidebar } from './reference-sidebar.js';
import { RepositoryTabs } from './repository-tabs.js';
import { useRepository } from './store.js';
import './style.css';
function App() {
  const { language, messages } = useMessages();
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  useEffect(() => {
    void window.openkraken
      .request({ id: crypto.randomUUID(), method: 'updatesStarted' })
      .catch(() => {});
    void initializeUserPreferences();
    initializeAiAssistant();
    initializeAgentStatus();
  }, []);
  const snapshot = useRepository((s) => s.snapshot);
  const busy = useRepository((s) => (s.syncing ? undefined : s.busy));
  const paging = useRepository((s) => s.paging);
  const detail = useRepository((s) => s.detail);
  const setDetail = useRepository((s) => s.setDetail);
  const error = useRepository((s) => s.error);
  const run = useRepository((s) => s.run);
  const cancel = useRepository((s) => s.cancel);
  const [init, setInit] = useState(false);
  const repositoryOpen = !!snapshot;
  useEffect(() => {
    if (repositoryOpen) completeWelcomeGuide();
  }, [repositoryOpen]);
  const [clone, setClone] = useState(false);
  const openClone = () => {
    useRepository.setState({ error: undefined });
    setClone(true);
  };
  const [discover, setDiscover] = useState(false);
  const openDiscover = () => {
    useRepository.setState({ error: undefined });
    setDiscover(true);
  };
  const branchInput = useRef<HTMLInputElement>(null);
  const initLauncher = useRef<HTMLElement | null>(null);
  const beginInit = () => {
    initLauncher.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setInit(true);
    branchInput.current?.focus();
  };
  const [branch, setBranch] = useState('main');
  const [terminals, setTerminals] = useState<TerminalSession[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string>();
  const [terminalHidden, setTerminalHidden] = useState(false);
  const terminalCounter = useRef(0);
  const terminalHandle = useRef<TerminalHandle>(null);
  const hadTerminals = useRef(false);
  useEffect(() => {
    if (hadTerminals.current && terminals.length === 0) {
      const button = document.querySelector<HTMLButtonElement>(
        '[data-command="repository.terminal"]',
      );
      if (
        button &&
        !button.disabled &&
        (!document.activeElement || document.activeElement === document.body)
      ) {
        button.focus();
      }
    }
    hadTerminals.current = terminals.length > 0;
  }, [terminals.length]);
  const openNewTerminal = () => {
    if (!snapshot || terminals.length >= MAX_TERMINAL_SESSIONS) return;
    const nextNumber = ++terminalCounter.current;
    const session: TerminalSession = {
      id: crypto.randomUUID(),
      repoId: snapshot.repository.id,
      path: snapshot.repository.path,
      label: `Terminal ${nextNumber}`,
    };
    setTerminals((current) => [...current, session]);
    setActiveTerminalId(session.id);
    setTerminalHidden(false);
  };
  const closeTerminalSession = (sessionId: string) => {
    setTerminals((current) => {
      const index = current.findIndex((item) => item.id === sessionId);
      if (index < 0) return current;
      const remaining = current.filter((item) => item.id !== sessionId);
      if (!remaining.length) {
        terminalCounter.current = 0;
        setActiveTerminalId(undefined);
        setTerminalHidden(false);
      } else {
        setActiveTerminalId((active) =>
          active === sessionId ? remaining[Math.min(index, remaining.length - 1)]!.id : active,
        );
      }
      return remaining;
    });
  };
  async function chooseFolder(method: 'open' | 'init', launcher: Element | null) {
    const cursor = snapshot?.cursor;
    const id = crypto.randomUUID();
    await run(method === 'open' ? { id, method } : { id, method, branch });
    if (!(launcher instanceof HTMLElement)) return;
    // The picker can temporarily disable its launcher or remove the branch form.
    // Wait for React to enable the controls again, and respect any new focus.
    requestAnimationFrame(() => {
      if (
        useRepository.getState().snapshot?.cursor === cursor &&
        launcher.isConnected &&
        document.activeElement === document.body
      )
        launcher.focus();
    });
  }
  const open = () => void chooseFolder('open', document.activeElement);
  const head = snapshot?.repository.head;
  const repositoryName = snapshot?.repository.path.split(/[\\/]/).filter(Boolean).at(-1);
  return (
    <div className="app">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        {messages.skipToMainContent}
      </a>
      <header className="titlebar" aria-label={messages.titleBarLandmark}>
        <div className="brand" title="OpenKraken">
          <span className="brand-icon" aria-hidden="true">
            ◈
          </span>
          <span className="brand-name">OpenKraken</span>
        </div>
        <RepositoryTabs busy={!!busy} openNew={open} />
        <div className="titlebar-tools">
          <RepositoryLinkControl />
          <CommandControls />
          <Appearance />
          <ExternalToolsControl />
          <PreferencesControl />
          <AiAssistantControl />
          <AgentStatusControl />
          <CrashReporting />
          <Activity />
          <DiagnosticsControl />
          <UpdatesControl />
          <AvatarSettings />
          <ProviderAccountsControl />
        </div>
      </header>
      <div className="toolbar" role="toolbar" aria-label={messages.repositoryActionsToolbar}>
        <div className="toolbar-context">
          <div className="toolbar-picker">
            <small>{messages.toolbarRepository}</small>
            {snapshot ? (
              <h1 title={snapshot.repository.path}>{repositoryName}</h1>
            ) : (
              <strong>{messages.toolbarNoRepository}</strong>
            )}
          </div>
          {snapshot && (
            <div className="toolbar-picker">
              <small>{messages.toolbarBranch}</small>
              <strong className="head" data-testid="head">
                {head?.kind === 'branch'
                  ? head.ref.replace('refs/heads/', '')
                  : `${messages.toolbarDetached} · ${head?.oid.slice(0, 8)}`}
                {!head?.oid && ` · ${messages.toolbarUnborn}`}
              </strong>
            </div>
          )}
        </div>
        <div className="toolbar-primary">
          <Pull />
          <Push />
          <NewReferences />
          <Stashes />
          <CommandButton
            command="repository.terminal"
            disabled={!snapshot}
            onClick={() => {
              if (!terminals.length) openNewTerminal();
              else {
                setTerminalHidden(false);
                terminalHandle.current?.focus();
              }
            }}
          >
            {messages.terminalButton}
          </CommandButton>
          <span hidden>
            <CommandButton
              command="repository.terminalNew"
              tabIndex={-1}
              disabled={!snapshot || terminals.length >= MAX_TERMINAL_SESSIONS}
              onClick={openNewTerminal}
            >
              {messages.newTerminalButton}
            </CommandButton>
          </span>
          <span className="toolbar-separator" aria-hidden="true" />
          <Integration />
          <InteractiveRebaseControl />
          <Reset />
          <span className="toolbar-separator" aria-hidden="true" />
          <PullRequests />
          <Issues />
          <JiraControl />
        </div>
        <div className="toolbar-secondary">
          <ManageRemotes />
          <WorktreesControl key={`worktrees:${snapshot?.repository.id}`} />
          <SubmodulesControl key={`submodules:${snapshot?.repository.id}`} />
          <LfsControl key={`lfs:${snapshot?.repository.id}`} />
          <GitFlowControl key={`gitflow:${snapshot?.repository.id}`} />
          <CommandButton
            command="repository.openExternalEditor"
            disabled={!snapshot || !!busy}
            onClick={() => {
              if (!snapshot) return;
              useRepository.setState({ error: undefined });
              void window.openkraken
                .request({
                  id: crypto.randomUUID(),
                  method: 'openInExternalEditor',
                  repoId: snapshot.repository.id,
                })
                .then((result) => {
                  if (result.kind === 'error') useRepository.setState({ error: result.message });
                })
                .catch((reason: unknown) => {
                  useRepository.setState({
                    error: reason instanceof Error ? reason.message : String(reason),
                  });
                });
            }}
          >
            {messages.openInEditorButton}
          </CommandButton>
          <CommandButton command="repository.clone" disabled={!!busy} onClick={openClone}>
            {messages.cloneButton}
          </CommandButton>
          <CommandButton command="repository.open" onClick={open} disabled={!!busy}>
            {messages.openRepositoryToolbar}
          </CommandButton>
          <CommandButton command="repository.discover" onClick={openDiscover} disabled={!!busy}>
            {messages.scanFolderToolbar}
          </CommandButton>
          <CommandButton
            command="repository.init"
            onClick={() => (init ? setInit(false) : beginInit())}
            disabled={!!busy}
          >
            {messages.initializeButton}
          </CommandButton>
          {snapshot && (
            <CommandButton
              command="repository.refresh"
              onClick={() =>
                void run({
                  id: crypto.randomUUID(),
                  method: 'refresh',
                  repoId: snapshot.repository.id,
                })
              }
              disabled={!!busy}
            >
              {messages.refreshButton}
            </CommandButton>
          )}
          {(busy || paging) && (
            <button onClick={() => void cancel()}>{messages.cancelButton}</button>
          )}
        </div>
      </div>
      {clone && <CloneDialog close={() => setClone(false)} />}
      {discover && <DiscoverDialog onClose={() => setDiscover(false)} />}
      <GitProgress />
      <Authentication />
      <GitEditors />
      <SshKeysCommand />
      <ReferenceDropActions key={snapshot?.repository.id} />
      {init && (
        <form
          className="init-form"
          onSubmit={(event) => {
            event.preventDefault();
            setInit(false);
            void chooseFolder('init', initLauncher.current);
          }}
        >
          <label>
            {messages.initialBranchLabel}{' '}
            <input
              ref={branchInput}
              autoFocus
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              required
              maxLength={200}
            />
          </label>
          <button disabled={!!busy}>{messages.chooseFolderAndInitialize}</button>
          <button
            type="button"
            onClick={() => {
              setInit(false);
              initLauncher.current?.focus();
            }}
          >
            {messages.cancelInitialization}
          </button>
        </form>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {snapshot ? (
        <>
          <RepositorySync />
          <main id="main-content" tabIndex={-1} aria-label={messages.mainWorkspaceLandmark}>
            <ReferenceSidebar />
            <section className="history" aria-label={messages.historyHeading}>
              <div className="panel-title">
                <h2>{messages.historyHeading}</h2>
                <span id="history-commit-count" data-testid="commit-count">
                  {snapshot.commits.length.toLocaleString()} {messages.commitsSuffix}
                  {snapshot.hasMore ? ` · ${messages.moreAvailable}` : ''}
                </span>
              </div>
              <History />
            </section>
            <aside className="status" aria-label={messages.workingTreeAndDetailsLandmark}>
              {detail && (
                <section className="commit-detail" aria-label={messages.commitDetailsRegion}>
                  <button onClick={() => setDetail()}>{messages.closeDetailsButton}</button>
                  <h2>{detail.summary}</h2>
                  <code>{detail.oid}</code>
                  <p>
                    {detail.author.name} {detail.author.email}
                  </p>
                  <pre>{detail.body}</pre>
                  {/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(detail.oid) && (
                    <>
                      <AiExplainCommitButton
                        key={`ai-explain:${snapshot.repository.id}:${detail.oid}`}
                        repoId={snapshot.repository.id}
                        oid={detail.oid}
                      />
                      <CommitFilesPanel
                        key={`${snapshot.repository.id}:${detail.oid}`}
                        repoId={snapshot.repository.id}
                        oid={detail.oid}
                      />
                    </>
                  )}
                </section>
              )}

              <WorkingTreePanel key={snapshot.repository.id} />
            </aside>
          </main>
          {terminals.length > 0 && (
            <Suspense
              fallback={
                <div role="status" aria-live="polite">
                  {messages.loadingTerminal}
                </div>
              }
            >
              <TerminalPanel
                ref={terminalHandle}
                sessions={terminals}
                activeSessionId={activeTerminalId ?? terminals[0]!.id}
                canCreate={!!snapshot && terminals.length < MAX_TERMINAL_SESSIONS}
                hidden={terminalHidden}
                onSelect={(sessionId) => {
                  setActiveTerminalId(sessionId);
                  setTerminalHidden(false);
                }}
                onNew={openNewTerminal}
                onHide={() => setTerminalHidden(true)}
                onCloseSession={closeTerminalSession}
              />
            </Suspense>
          )}
          <footer aria-label={messages.statusBarLandmark}>
            <span>
              {snapshot.repository.state === 'clean'
                ? messages.statusReady
                : snapshot.repository.state}
              {snapshot.repository.isShallow ? ` · ${messages.statusShallowHistory}` : ''}
              {snapshot.repository.isSparse ? ` · ${messages.statusSparseCheckout}` : ''}
            </span>
            <ConflictPredictionBadge />
            <AgentStatusFooterBadge />
            <span>
              {snapshot.status.upstream
                ? `${snapshot.status.upstream} · ↑${snapshot.status.ahead} ↓${snapshot.status.behind}`
                : messages.statusLocalRepository}
            </span>
          </footer>
        </>
      ) : (
        <Welcome
          actions={{
            open,
            clone: openClone,
            init: beginInit,
            discover: openDiscover,
          }}
          busy={!!busy}
        />
      )}
      <ActivityToast />
      {busy && (
        <div className="activity" role="status" aria-live="polite">
          {messages.readingRepository}
        </div>
      )}
    </div>
  );
}
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  componentDidCatch() {
    reportRendererFailure('unhandled-exception');
  }
  render() {
    return this.state.error ? (
      <div role="alert" className="error">
        Unable to display repository: {this.state.error}
        <button onClick={() => location.reload()}>Reload</button>
      </div>
    ) : (
      this.props.children
    );
  }
}
const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  void themeReady.then(() => {
    root.render(
      <ErrorBoundary>
        <CommandProvider>
          <App />
        </CommandProvider>
      </ErrorBoundary>,
    );
  });
  // The desktop checks this after document load. Theme reads can finish later.
  container.setAttribute('data-openkraken-entry-loaded', '');
}
