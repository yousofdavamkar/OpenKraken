import { subscribeDesktopEvents } from './desktop-events.js';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { MAX_TERMINAL_SESSIONS } from '@openkraken/ipc-contract';
import { restoreElementFocus } from './dialog-focus.js';
import { getTheme, subscribeTheme } from './theme.js';
import '@xterm/xterm/css/xterm.css';

export interface TerminalSession {
  id: string;
  repoId: string;
  path: string;
  label: string;
}
export interface TerminalHandle {
  focus: () => void;
}
interface ShellProgress {
  phase: 'unavailable' | 'prompt' | 'ready' | 'running' | 'finished';
  exitCode?: number;
}
interface SessionRuntimeState {
  status: string;
  shell?: string;
  ended: boolean;
  error: string;
  progress: ShellProgress;
}
const initialRuntimeState: SessionRuntimeState = {
  status: 'Starting…',
  ended: false,
  error: '',
  progress: { phase: 'unavailable' },
};
function describeProgress({ phase, exitCode }: ShellProgress): string {
  if (phase === 'prompt')
    return `Prompt${exitCode === undefined ? '' : ` · last exit ${exitCode}`}`;
  if (phase === 'running') return 'Command running';
  if (phase === 'ready')
    return `Ready for command${exitCode === undefined ? '' : ` · last exit ${exitCode}`}`;
  if (phase === 'finished')
    return `Command finished${exitCode === undefined ? '' : ` · exit ${exitCode}`}`;
  return 'Shell integration unavailable';
}

function TerminalTabView({
  session,
  active,
  panelHidden,
  onFocusControls,
  onStateChange,
  registerHandle,
}: {
  session: TerminalSession;
  active: boolean;
  panelHidden: boolean;
  onFocusControls: () => void;
  onStateChange: (
    sessionId: string,
    updater: (previous: SessionRuntimeState) => SessionRuntimeState,
  ) => void;
  registerHandle: (sessionId: string, handle: TerminalHandle | null) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const view = useRef<Terminal>(undefined);
  const fit = useRef<() => void>(undefined);
  const activeRef = useRef(active);
  activeRef.current = active;
  const panelHiddenRef = useRef(panelHidden);
  panelHiddenRef.current = panelHidden;
  const onFocusControlsRef = useRef(onFocusControls);
  onFocusControlsRef.current = onFocusControls;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  useEffect(() => {
    registerHandle(session.id, { focus: () => view.current?.focus() });
    return () => registerHandle(session.id, null);
  }, [registerHandle, session.id]);

  useEffect(() => {
    let alive = true;
    let exited = false;
    let inputQueue = Promise.resolve();
    let queuedCharacters = 0;
    const update = (updater: (previous: SessionRuntimeState) => SessionRuntimeState) => {
      if (alive) onStateChangeRef.current(session.id, updater);
    };
    const theme = () => {
      const colors = getTheme().colors;
      return {
        background: colors.editorBackground,
        foreground: colors.editorText,
        cursor: colors.text,
        selectionBackground: colors.selectedBackground,
      };
    };
    const terminal = new Terminal({
      theme: theme(),
      fontFamily: 'monospace',
      fontSize: 13,
      scrollback: 5000,
      screenReaderMode: true,
      disableStdin: true,
    });
    // Shell output is untrusted. These markers describe display state only;
    // native process exit remains the authority for session lifecycle.
    const markers = terminal.parser.registerOscHandler(133, (data) => {
      if (!alive || exited) return true;
      // Fish adds display parameters such as click_events and cmdline_url.
      // Recognize the marker without retaining, decoding or acting on those values.
      const marker = /^([ABC])(?:;[a-zA-Z_][a-zA-Z0-9_]*=[^;\p{Cc}]*)*$/u.exec(data)?.[1];
      if (marker) {
        const phase = marker === 'A' ? 'prompt' : marker === 'B' ? 'ready' : 'running';
        update((previous) => ({ ...previous, progress: { ...previous.progress, phase } }));
        return true;
      }
      if (data === 'D') {
        update((previous) => ({ ...previous, progress: { phase: 'finished' } }));
        return true;
      }
      if (/^D;-?\d{1,10}$/.test(data)) {
        const exitCode = Number(data.slice(2));
        if (exitCode >= -2147483648 && exitCode <= 2147483647) {
          update((previous) => ({ ...previous, progress: { phase: 'finished', exitCode } }));
          return true;
        }
      }
      return false;
    });
    const sizing = new FitAddon();
    terminal.loadAddon(sizing);
    terminal.open(element.current!);
    terminal.textarea!.setAttribute('aria-label', 'Terminal input');
    terminal.textarea!.setAttribute('aria-description', 'Press F6 to focus terminal controls.');
    view.current = terminal;
    const resize = () => {
      if (!element.current?.clientWidth || !element.current.clientHeight) return;
      const size = sizing.proposeDimensions();
      if (size)
        terminal.resize(
          Math.max(2, Math.min(500, size.cols)),
          Math.max(1, Math.min(500, size.rows)),
        );
    };
    fit.current = resize;
    resize();
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.key === 'F6') {
        if (event.type === 'keydown') onFocusControlsRef.current();
        return false;
      }
      return true;
    });
    const unsubscribe = subscribeDesktopEvents((event) => {
      if (
        (event.type !== 'terminalData' && event.type !== 'terminalExit') ||
        event.id !== session.id ||
        !alive
      )
        return;
      if (event.type === 'terminalData') {
        terminal.write(event.data, () => {
          if (alive)
            void window.openkraken.request({
              id: crypto.randomUUID(),
              method: 'terminalAck',
              sessionId: session.id,
              sequence: event.sequence,
            });
        });
      } else {
        exited = true;
        terminal.options.disableStdin = true;
        update((previous) => ({
          ...previous,
          ended: true,
          progress: { phase: 'unavailable' },
          status:
            event.exitCode === null ? 'Terminal stopped' : `Exited with code ${event.exitCode}`,
        }));
      }
    });
    const input = terminal.onData((data) => {
      if (queuedCharacters + data.length > 1048576) {
        update((previous) => ({
          ...previous,
          error: 'Terminal input is too large. Paste a smaller block.',
        }));
        return;
      }
      queuedCharacters += data.length;
      inputQueue = inputQueue
        .then(async () => {
          let remaining = data;
          while (alive && remaining.length) {
            let length = Math.min(8192, remaining.length);
            if (length < remaining.length && /[\uD800-\uDBFF]/.test(remaining[length - 1]!))
              length--;
            const result = await window.openkraken.request({
              id: crypto.randomUUID(),
              method: 'terminalInput',
              sessionId: session.id,
              data: remaining.slice(0, length),
            });
            if (result.kind === 'error') throw new Error(result.message);
            remaining = remaining.slice(length);
          }
        })
        .catch((reason) => {
          update((previous) => ({
            ...previous,
            error: reason instanceof Error ? reason.message : 'Terminal input failed.',
          }));
        })
        .finally(() => {
          queuedCharacters -= data.length;
        });
    });
    const dimensions = terminal.onResize(({ cols, rows }) => {
      if (!terminal.options.disableStdin)
        void window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'terminalResize',
          sessionId: session.id,
          cols,
          rows,
        });
    });
    const observer = new ResizeObserver(resize);
    observer.observe(element.current!);
    const unsubscribeTheme = subscribeTheme(() => {
      terminal.options.theme = theme();
    });
    void window.openkraken
      .request({
        id: crypto.randomUUID(),
        method: 'terminalOpen',
        sessionId: session.id,
        repoId: session.repoId,
        cols: terminal.cols,
        rows: terminal.rows,
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind !== 'terminalOpened')
          throw new Error(result.kind === 'error' ? result.message : 'Terminal could not start.');
        if (exited) return;
        update((previous) => ({
          ...previous,
          shell: result.shell,
          status: `Running · ${result.shell}`,
        }));
        terminal.options.disableStdin = false;
        resize();
        if (activeRef.current && !panelHiddenRef.current) terminal.focus();
      })
      .catch((reason) => {
        if (!alive) return;
        update((previous) => ({
          ...previous,
          ended: true,
          status: 'Terminal unavailable',
          error: reason instanceof Error ? reason.message : 'Terminal could not start.',
        }));
      });
    return () => {
      alive = false;
      unsubscribe();
      unsubscribeTheme();
      observer.disconnect();
      input.dispose();
      dimensions.dispose();
      markers.dispose();
      terminal.dispose();
      view.current = undefined;
      fit.current = undefined;
      void window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'terminalClose',
        sessionId: session.id,
      });
    };
  }, [session.id, session.repoId]);

  useEffect(() => {
    if (!active || panelHidden) return;
    fit.current?.();
    view.current?.focus();
  }, [active, panelHidden]);

  return (
    <div
      ref={element}
      role="tabpanel"
      id={`terminal-tabpanel-${session.id}`}
      aria-labelledby={`terminal-tab-${session.id}`}
      className="terminal-screen"
      hidden={!active}
    />
  );
}

export default function TerminalPanel({
  ref,
  sessions,
  activeSessionId,
  canCreate,
  hidden,
  onSelect,
  onNew,
  onHide,
  onCloseSession,
}: {
  ref?: Ref<TerminalHandle>;
  sessions: TerminalSession[];
  activeSessionId: string;
  canCreate: boolean;
  hidden: boolean;
  onSelect: (sessionId: string) => void;
  onNew: () => void;
  onHide: () => void;
  onCloseSession: (sessionId: string) => void;
}) {
  const hideButton = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const handles = useRef(new Map<string, TerminalHandle>());
  const [runtimeStates, setRuntimeStates] = useState<Record<string, SessionRuntimeState>>({});
  const [confirmSessionId, setConfirmSessionId] = useState<string>();
  const [closing, setClosing] = useState(false);

  const activeSession = sessions.find((item) => item.id === activeSessionId) ?? sessions[0]!;
  const activeIdRef = useRef(activeSession.id);
  activeIdRef.current = activeSession.id;

  useImperativeHandle(
    ref,
    () => ({ focus: () => handles.current.get(activeIdRef.current)?.focus() }),
    [],
  );

  const registerHandle = useCallback((sessionId: string, handle: TerminalHandle | null) => {
    if (handle) handles.current.set(sessionId, handle);
    else handles.current.delete(sessionId);
  }, []);

  const handleStateChange = useCallback(
    (sessionId: string, updater: (previous: SessionRuntimeState) => SessionRuntimeState) => {
      setRuntimeStates((previous) => {
        const current = previous[sessionId] ?? initialRuntimeState;
        return { ...previous, [sessionId]: updater(current) };
      });
    },
    [],
  );

  const focusControls = useCallback(() => {
    hideButton.current?.focus();
  }, []);

  const activeState = runtimeStates[activeSession.id] ?? initialRuntimeState;
  const anyRunning = sessions.some((item) => !(runtimeStates[item.id]?.ended ?? false));

  useEffect(() => {
    if (!anyRunning) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [anyRunning]);

  const confirmTarget = confirmSessionId
    ? sessions.find((item) => item.id === confirmSessionId)
    : undefined;

  const confirmTrigger = useRef<HTMLElement | null>(null);
  const requestClose = (sessionId: string) => {
    const state = runtimeStates[sessionId] ?? initialRuntimeState;
    if (state.ended) {
      onCloseSession(sessionId);
      return;
    }
    confirmTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmSessionId(sessionId);
    confirmation.current?.showModal();
  };

  const closeConfirmed = async () => {
    const targetId = confirmSessionId;
    if (!targetId) return;
    setClosing(true);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'terminalClose',
        sessionId: targetId,
      });
      if (result.kind === 'error') throw new Error(result.message);
      confirmation.current?.close();
      setConfirmSessionId(undefined);
      setClosing(false);
      onCloseSession(targetId);
    } catch (reason) {
      handleStateChange(targetId, (previous) => ({
        ...previous,
        error: reason instanceof Error ? reason.message : 'Terminal could not close.',
      }));
      setClosing(false);
    }
  };

  return (
    <section className="terminal-panel" aria-label="Terminal" hidden={hidden}>
      <div className="terminal-toolbar">
        <strong>Terminal</strong>
        <div className="terminal-tabs" role="tablist" aria-label="Terminal sessions">
          {sessions.map((item, index) => {
            const itemState = runtimeStates[item.id] ?? initialRuntimeState;
            const isActive = item.id === activeSession.id;
            return (
              <div key={item.id} className={`terminal-tab${isActive ? ' active' : ''}`}>
                <button
                  type="button"
                  role="tab"
                  id={`terminal-tab-${item.id}`}
                  aria-selected={isActive}
                  aria-controls={`terminal-tabpanel-${item.id}`}
                  className="terminal-tab-select"
                  title={`${item.label} · ${item.path}`}
                  onClick={() => onSelect(item.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowRight') {
                      event.preventDefault();
                      onSelect(sessions[(index + 1) % sessions.length]!.id);
                    } else if (event.key === 'ArrowLeft') {
                      event.preventDefault();
                      onSelect(sessions[(index - 1 + sessions.length) % sessions.length]!.id);
                    } else if (event.key === 'Home') {
                      event.preventDefault();
                      onSelect(sessions[0]!.id);
                    } else if (event.key === 'End') {
                      event.preventDefault();
                      onSelect(sessions[sessions.length - 1]!.id);
                    }
                  }}
                >
                  <span>{item.label}</span>
                  {itemState.shell && (
                    <small className="terminal-tab-shell">{itemState.shell}</small>
                  )}
                </button>
                <button
                  type="button"
                  className="terminal-tab-close"
                  aria-label={`Close ${item.label}`}
                  onClick={() => requestClose(item.id)}
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="terminal-tab-new"
            aria-label="New terminal"
            title={
              canCreate ? 'New terminal' : `Maximum ${MAX_TERMINAL_SESSIONS} terminal sessions open`
            }
            disabled={!canCreate}
            onClick={onNew}
          >
            +
          </button>
        </div>
        <span className="terminal-path" title={activeSession.path}>
          {activeSession.path}
        </span>
        <span role="status" aria-live="polite">
          {activeState.status}
        </span>
        <span aria-label="Shell integration" aria-live="polite">
          {describeProgress(activeState.progress)}
        </span>
        <button ref={hideButton} onClick={onHide}>
          Hide terminal
        </button>
        <button onClick={() => requestClose(activeSession.id)}>Close terminal</button>
      </div>
      {activeState.error && <p role="alert">{activeState.error}</p>}
      <div className="terminal-screens">
        {sessions.map((item) => (
          <TerminalTabView
            key={item.id}
            session={item}
            active={item.id === activeSession.id}
            panelHidden={hidden}
            onFocusControls={focusControls}
            onStateChange={handleStateChange}
            registerHandle={registerHandle}
          />
        ))}
      </div>
      <dialog
        ref={confirmation}
        className="reference-dialog"
        aria-label="Close terminal?"
        onCancel={(event) => {
          if (closing) {
            event.preventDefault();
            return;
          }
          event.preventDefault();
          confirmation.current?.close();
          setConfirmSessionId(undefined);
          if (confirmTrigger.current?.isConnected) restoreElementFocus(confirmTrigger.current);
          else handles.current.get(activeIdRef.current)?.focus();
        }}
      >
        <h2>Close terminal?</h2>
        <p>
          {confirmTarget && sessions.length > 1
            ? `This ends ${confirmTarget.label} and may stop commands running in it.`
            : 'This ends the shell and may stop commands running in it.'}
        </p>
        <div className="dialog-actions">
          <button
            disabled={closing}
            onClick={() => {
              confirmation.current?.close();
              setConfirmSessionId(undefined);
              handles.current.get(activeIdRef.current)?.focus();
            }}
          >
            Keep open
          </button>
          <button disabled={closing} onClick={() => void closeConfirmed()}>
            End session
          </button>
        </div>
      </dialog>
    </section>
  );
}
