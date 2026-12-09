import { subscribeDesktopEvents } from './desktop-events.js';
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import fuzzysort from 'fuzzysort';
import { commandCatalog, commandIds, isCommandId, type CommandId } from './command-catalog.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { bindingFor, emptyKeymap, parseKeymap } from './keymap.js';
import { formatMessage, useMessages, type Messages } from './messages.js';
import type {
  Bindings,
  CommandPreferences,
  FileHistoryEntry,
  SaveWorkingFile,
  TrackedFileEntry,
} from '@openkraken/ipc-contract';
import { useRepositoryCommands, type PaletteItem } from './repository-commands.js';
import { useRepository, waitForBackground } from './store.js';

const FileComparisonDialog = lazy(() =>
  import('./file-comparison.js').then((module) => ({ default: module.FileComparisonDialog })),
);
const WorkingFileEditor = lazy(() =>
  import('./working-file-editor.js').then((module) => ({ default: module.WorkingFileEditor })),
);

const usageKey = 'openkraken.commandUsage.v1';
const halfLife = 14 * 24 * 60 * 60 * 1000;
type Usage = { weight: number; time: number };
type TrackedFileAction = 'history' | 'blame' | 'edit' | 'externalEditor';

function categoryLabel(category: string, messages: Messages): string {
  switch (category) {
    case 'All':
      return messages.categoryAll;
    case 'Settings':
      return messages.categorySettings;
    case 'Repository':
      return messages.categoryRepository;
    case 'AI':
      return messages.categoryAi;
    case 'Tabs':
      return messages.categoryTabs;
    case 'References':
      return messages.categoryReferences;
    case 'History':
      return messages.categoryHistory;
    case 'Working tree':
      return messages.categoryWorkingTree;
    case 'Integrations':
      return messages.categoryIntegrations;
    case 'Branches':
      return messages.categoryBranches;
    case 'Changed files':
      return messages.categoryChangedFiles;
    case 'Tracked files':
      return messages.categoryTrackedFiles;
    default:
      return category;
  }
}

class CommandRegistry {
  keymap: { bindings: Bindings; raw: string; error: string } = {
    bindings: {},
    raw: emptyKeymap,
    error: '',
  };
  ready = false;
  nativeReady = false;
  revision = 0;
  private initialization?: Promise<void>;
  private writes: Promise<void> = Promise.resolve();
  initialize() {
    return (this.initialization ??= this.loadPreferences());
  }
  private accept(state: CommandPreferences) {
    this.revision = state.revision;
    let bindings: Bindings = {};
    let error =
      state.warning === 'unsupported-version'
        ? 'Saved settings were written by a newer version of OpenKraken and are preserved read-only. Upgrade OpenKraken before saving changes.'
        : state.warning === 'unreadable'
          ? 'Saved settings cannot be read. Check the settings file and restart before saving changes.'
          : state.warning
            ? 'Saved settings could not be read. Default shortcuts are active; Apply will preserve a copy of damaged settings before repair.'
            : '';
    try {
      bindings = parseKeymap(state.keymap);
    } catch {
      error =
        'Saved keymap is invalid. Default shortcuts are active; repair the JSON or restore defaults.';
    }
    this.keymap = { bindings, raw: state.keymap, error };
    this.usage = new Map(Object.entries(state.usage) as [CommandId, Usage][]);
    this.changed();
  }
  private async loadPreferences() {
    try {
      let result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'commandPreferences',
      });
      if (result.kind !== 'commandPreferences')
        throw new Error('Command settings could not be read.');
      if (!result.state.initialized) {
        let raw = emptyKeymap;
        try {
          raw = localStorage.getItem('openkraken.keymap.v1')?.slice(0, 32768) ?? raw;
        } catch {
          /* Defaults remain available. */
        }
        result = await window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'commandPreferencesMigrate',
          keymap: raw,
          usage: Object.fromEntries(this.usage),
        });
        if (result.kind !== 'commandPreferences')
          throw new Error('Command settings could not be migrated.');
        try {
          localStorage.removeItem('openkraken.keymap.v1');
          localStorage.removeItem(usageKey);
        } catch {
          /* Main settings remain authoritative. */
        }
      }
      this.accept(result.state);
    } catch {
      this.keymap.error =
        'Command settings could not be loaded. Default shortcuts are active; restart to retry.';
    } finally {
      this.ready = true;
      this.changed();
    }
  }
  connectNative() {
    let alive = true;
    let inFlight = false;
    let sent = '';
    let retry: ReturnType<typeof setTimeout> | undefined;
    const context = () => ({
      revision: this.revision,
      available:
        this.ready && !document.querySelector('dialog[open]')
          ? commandIds.filter(
              (id) =>
                this.available(id) ||
                ((id === 'app.commands' || id === 'app.keybindings') &&
                  this.buttons.get(id)?.isConnected),
            )
          : [],
    });
    const sync = async () => {
      if (!alive || !this.ready || inFlight) return;
      const state = context();
      const serialized = JSON.stringify(state);
      if (serialized === sent) return;
      inFlight = true;
      try {
        const result = await window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'commandContext',
          ...state,
        });
        if (result.kind !== 'commandContext') throw new Error('Menu context unavailable.');
        sent = serialized;
        if (alive && !this.nativeReady) {
          this.nativeReady = true;
          this.changed();
        }
      } catch {
        if (alive)
          retry = setTimeout(() => {
            void sync();
          }, 250);
        return;
      } finally {
        inFlight = false;
      }
      if (alive && JSON.stringify(context()) !== sent) void sync();
    };
    const schedule = () =>
      queueMicrotask(() => {
        void sync();
      });
    const unsubscribe = this.subscribe(schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open', 'disabled'],
    });
    const unsubscribeEvents = subscribeDesktopEvents((event) => {
      if (event.type !== 'commandExecute' || event.revision !== this.revision) return;
      const target = document.activeElement;
      const typing =
        target instanceof Element &&
        !!target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, .xterm',
        );
      if (
        event.source === 'accelerator' &&
        typing &&
        event.command !== 'app.commands' &&
        event.command !== 'history.search'
      )
        return;
      this.execute(event.command);
    });
    schedule();
    return () => {
      alive = false;
      clearTimeout(retry);
      observer.disconnect();
      unsubscribe();
      unsubscribeEvents();
    };
  }
  buttons = new Map<CommandId, HTMLButtonElement>();
  actions = new Map<CommandId, { handler: () => void; enabled: boolean }>();
  listeners = new Set<() => void>();
  version = 0;
  usage = new Map<CommandId, Usage>();
  constructor() {
    try {
      const raw = localStorage.getItem(usageKey);
      if (!raw || raw.length > 32768) return;
      const data: unknown = JSON.parse(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      for (const [id, value] of Object.entries(data)) {
        if (!isCommandId(id) || !value || typeof value !== 'object') continue;
        if (
          'weight' in value &&
          'time' in value &&
          typeof value.weight === 'number' &&
          Number.isFinite(value.weight) &&
          value.weight >= 0 &&
          value.weight <= 1000 &&
          typeof value.time === 'number' &&
          Number.isFinite(value.time) &&
          value.time >= 0 &&
          value.time <= Date.now() + 300000
        )
          this.usage.set(id, { weight: value.weight, time: value.time });
      }
    } catch {
      /* A damaged usage history does not prevent commands from opening. */
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  changed = () => {
    this.version++;
    for (const listener of this.listeners) listener();
  };
  register(id: CommandId, button: HTMLButtonElement) {
    this.buttons.set(id, button);
    this.changed();
    return () => {
      if (this.buttons.get(id) === button) {
        this.buttons.delete(id);
        this.changed();
      }
    };
  }
  registerAction(id: CommandId, handler: () => void, enabled = true) {
    const entry = { handler, enabled };
    this.actions.set(id, entry);
    this.changed();
    return () => {
      if (this.actions.get(id) === entry) {
        this.actions.delete(id);
        this.changed();
      }
    };
  }
  shortcut(id: CommandId) {
    return bindingFor(this.keymap.bindings, id);
  }
  async refresh() {
    await this.writes;
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'commandPreferences',
      });
      if (result.kind !== 'commandPreferences') throw new Error('Settings unavailable.');
      this.accept(result.state);
    } catch {
      this.keymap.error = 'Command settings could not be read. Restart to retry.';
      this.changed();
    }
  }
  async saveBindings(raw: string) {
    parseKeymap(raw);
    await this.writes;
    const result = await window.openkraken.request({
      id: crypto.randomUUID(),
      method: 'commandKeymapSave',
      keymap: raw,
      revision: this.revision,
    });
    if (result.kind !== 'commandPreferences')
      throw new Error(
        result.kind === 'error' ? result.message : 'Command settings could not be saved.',
      );
    this.accept(result.state);
  }
  available(id: CommandId) {
    const button = this.buttons.get(id);
    if (button?.isConnected && !button.disabled) return true;
    return !!this.actions.get(id)?.enabled;
  }
  score(id: CommandId) {
    const usage = this.usage.get(id);
    return usage ? usage.weight * 2 ** (-Math.max(0, Date.now() - usage.time) / halfLife) : 0;
  }
  record(id: CommandId) {
    this.usage.set(id, { weight: Math.min(1000, this.score(id) + 1), time: Date.now() });
    if (this.ready) {
      this.writes = this.writes
        .catch(() => {})
        .then(async () => {
          const result = await window.openkraken.request({
            id: crypto.randomUUID(),
            method: 'commandInvoked',
            command: id,
          });
          if (result.kind === 'error') throw new Error(result.message);
        })
        .catch(() => {
          this.keymap.error =
            'Command usage could not be saved. This session still keeps its usage history.';
          this.changed();
        });
    }
    this.changed();
  }
  execute(id: CommandId) {
    if (!this.ready || document.querySelector('dialog[open]') || !this.available(id)) return false;
    const button = this.buttons.get(id);
    if (button?.isConnected && !button.disabled) {
      button.focus();
      button.click();
      return true;
    }
    const action = this.actions.get(id);
    if (action?.enabled) {
      this.record(id);
      action.handler();
      return true;
    }
    return false;
  }
}
const Context = createContext<CommandRegistry | null>(null);
function useCommands() {
  const value = useContext(Context);
  if (!value) throw new Error('Command provider missing.');
  return value;
}
export function CommandProvider({ children }: { children: ReactNode }) {
  const [registry] = useState(() => new CommandRegistry());
  useEffect(() => {
    const disconnect = registry.connectNative();
    void registry.initialize();
    return disconnect;
  }, [registry]);
  return <Context.Provider value={registry}>{children}</Context.Provider>;
}
export function useCommandAction(command: CommandId, handler: () => void, enabled = true) {
  const registry = useCommands();
  const callback = useRef(handler);
  callback.current = handler;
  useLayoutEffect(
    () => registry.registerAction(command, () => callback.current(), enabled),
    [registry, command, enabled],
  );
}
export function CommandButton({
  command,
  disabled,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { command: CommandId }) {
  const registry = useCommands();
  useSyncExternalStore(registry.subscribe, registry.snapshot);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (button.current) return registry.register(command, button.current);
  }, [registry, command, disabled]);
  return (
    <button
      {...props}
      ref={button}
      data-command={command}
      disabled={
        disabled ||
        ((!registry.ready || !registry.nativeReady) &&
          (command === 'app.commands' || command === 'app.keybindings'))
      }
      title={props.title ?? registry.shortcut(command) ?? undefined}
      onClick={(event) => {
        registry.record(command);
        onClick?.(event);
      }}
    />
  );
}

function TrackedFileInspectionHost({
  repoId,
  headOid,
  file,
  mode,
  returnFocusTo,
  onClose,
}: {
  repoId: string;
  headOid: string;
  file: TrackedFileEntry;
  mode: 'history' | 'blame';
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}) {
  const { messages } = useMessages();
  const statusDialog = useRef<HTMLDialogElement>(null);
  const [entry, setEntry] = useState<FileHistoryEntry | null>();
  const [error, setError] = useState('');

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setEntry(undefined);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'fileHistory',
        repoId,
        options: { commit: headOid, pathBytes: file.pathBytes, offset: 0, limit: 1 },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') {
          setError(result.message);
          return;
        }
        if (result.kind === 'fileHistory') {
          setEntry(result.page.entries[0] ?? null);
        }
      })
      .catch((reason: unknown) => {
        if (alive) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [repoId, headOid, file.pathBytes]);

  useDialogFocusRestore(statusDialog, {
    open: !entry,
    returnFocusTo,
  });

  if (entry) {
    return (
      <Suspense fallback={<p role="status">{messages.openingComparison}</p>}>
        <FileComparisonDialog
          key={`${repoId}:${entry.oid}:${entry.pathBytes}:${mode}`}
          repoId={repoId}
          options={{ commit: entry.oid, pathBytes: entry.pathBytes }}
          initialHistory={mode === 'history'}
          initialBlame={mode === 'blame'}
          returnFocusTo={returnFocusTo}
          onClose={onClose}
        />
      </Suspense>
    );
  }

  return (
    <dialog
      ref={statusDialog}
      className="reference-dialog"
      aria-label="File comparison"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2>{file.path}</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : entry === null ? (
        <p role="status">
          {formatMessage(messages.noCommittedHistoryForFile, { path: file.path })}
        </p>
      ) : (
        <p role="status" aria-live="polite">
          {messages.openingComparison}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" autoFocus onClick={onClose}>
          {messages.closeButton}
        </button>
      </div>
    </dialog>
  );
}

const domainTabs = ['All', 'Branches', 'Changed files', 'Tracked files'] as const;

function Palette({
  close,
  onTrackedFileAction,
}: {
  close: () => void;
  onTrackedFileAction: (file: TrackedFileEntry, action: TrackedFileAction) => void;
}) {
  const { messages } = useMessages();
  const registry = useCommands();
  useSyncExternalStore(registry.subscribe, registry.snapshot);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [selectedFile, setSelectedFile] = useState<TrackedFileEntry | null>(null);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState('');
  const restoreFocus = useRef(true);
  const snapshot = useRepository((state) => state.snapshot);
  const busy = useRepository((state) => !!state.busy);

  useDialogFocusRestore(dialog, {
    initialFocus: input,
    shouldRestore: () => restoreFocus.current,
  });

  // Reset tracked-file action picker if the repository closes or switches.
  const currentRepoId = snapshot?.repository.id;
  useEffect(() => {
    setSelectedFile(null);
  }, [currentRepoId]);

  const candidates = commandIds
    .filter(
      (id) =>
        id !== 'app.commands' && (category === 'All' || commandCatalog[id].category === category),
    )
    .map((id) => ({ id, ...commandCatalog[id] }));
  const matches = query.trim()
    ? fuzzysort
        .go(query.trim(), candidates, { keys: ['label', 'keywords'], threshold: 0.1, limit: 0 })
        .map((result) => ({ command: result.obj, score: result.score }))
    : candidates.map((command) => ({ command, score: 0 }));
  const ranked = matches.sort((a, b) => {
    if (query.trim() && Math.floor(a.score * 100) !== Math.floor(b.score * 100))
      return Math.floor(b.score * 100) - Math.floor(a.score * 100);
    return (
      registry.score(b.command.id) - registry.score(a.command.id) ||
      a.command.label.localeCompare(b.command.label)
    );
  });

  const repository = useRepositoryCommands(category, selectedFile ? '' : query, (file) => {
    setSelectedFile(file);
    setQuery('');
    setActive(0);
    setNotice('');
    queueMicrotask(() => input.current?.focus());
  });

  const fileActions = useMemo<PaletteItem[]>(() => {
    if (!selectedFile || !snapshot) return [];
    const hasHeadCommit = !!snapshot.repository.head.oid;
    const canEditWorking = !snapshot.repository.isBare && !busy;
    const allActions: { item: PaletteItem; keywords: string }[] = [
      {
        keywords: 'file history log revisions commits',
        item: {
          key: `tracked-action:history:${selectedFile.pathBytes}`,
          label: messages.trackedFileActionHistory,
          description: formatMessage(messages.trackedFileActionHistoryDesc, {
            path: selectedFile.path,
          }),
          available: hasHeadCommit,
          execute: () => {
            if (!useRepository.getState().snapshot?.repository.head.oid) return false;
            onTrackedFileAction(selectedFile, 'history');
            return true;
          },
        },
      },
      {
        keywords: 'blame annotate attribution lines authors',
        item: {
          key: `tracked-action:blame:${selectedFile.pathBytes}`,
          label: messages.trackedFileActionBlame,
          description: formatMessage(messages.trackedFileActionBlameDesc, {
            path: selectedFile.path,
          }),
          available: hasHeadCommit,
          execute: () => {
            if (!useRepository.getState().snapshot?.repository.head.oid) return false;
            onTrackedFileAction(selectedFile, 'blame');
            return true;
          },
        },
      },
      {
        keywords: 'edit working file built-in editor code',
        item: {
          key: `tracked-action:edit:${selectedFile.pathBytes}`,
          label: messages.trackedFileActionEdit,
          description: messages.trackedFileActionEditDesc,
          available: canEditWorking,
          execute: () => {
            const state = useRepository.getState();
            if (!state.snapshot || state.snapshot.repository.isBare || state.busy) return false;
            onTrackedFileAction(selectedFile, 'edit');
            return true;
          },
        },
      },
      {
        keywords: 'open external editor ide vscode code',
        item: {
          key: `tracked-action:external:${selectedFile.pathBytes}`,
          label: messages.trackedFileActionExternalEditor,
          description: formatMessage(messages.trackedFileActionExternalEditorDesc, {
            path: selectedFile.path,
          }),
          available: canEditWorking,
          execute: () => {
            const state = useRepository.getState();
            if (!state.snapshot || state.snapshot.repository.isBare || state.busy) return false;
            onTrackedFileAction(selectedFile, 'externalEditor');
            return true;
          },
        },
      },
    ];
    const term = query.trim();
    if (!term) return allActions.map((entry) => entry.item);
    return fuzzysort
      .go(term, allActions, {
        keys: ['item.label', 'item.description', 'keywords'],
        threshold: 0.1,
      })
      .map((result) => result.obj.item);
  }, [selectedFile, snapshot, busy, messages, query, onTrackedFileAction]);

  const repositoryDomain =
    category === 'Branches' || category === 'Changed files' || category === 'Tracked files';
  const results: PaletteItem[] = selectedFile
    ? fileActions
    : repositoryDomain
      ? repository.items
      : ranked.map(({ command }) => ({
          key: command.id,
          label: command.label,
          description: [categoryLabel(command.category, messages), registry.shortcut(command.id)]
            .filter(Boolean)
            .join(' · '),
          available: registry.available(command.id),
          execute: () => registry.execute(command.id),
        }));
  const index = Math.max(0, Math.min(active, results.length - 1));
  useEffect(() => {
    dialog.current
      ?.querySelector(`[data-command-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [index, query, category, selectedFile?.pathBytes, results[index]?.key]);

  const execute = (item: PaletteItem) => {
    if (!item.available) {
      setNotice(messages.commandUnavailableNotice);
      return;
    }
    if (item.keepOpen) {
      if (!item.execute()) setNotice(messages.commandNoLongerAvailableNotice);
      return;
    }
    dialog.current?.close();
    restoreFocus.current = false;
    if (item.execute()) close();
    else {
      restoreFocus.current = true;
      dialog.current?.showModal();
      setNotice(messages.commandNoLongerAvailableNotice);
    }
  };

  const leaveSelectedFile = () => {
    setSelectedFile(null);
    setQuery('');
    setActive(0);
    setNotice('');
    queueMicrotask(() => input.current?.focus());
  };

  const selectCategory = (next: string) => {
    setCategory(next);
    setSelectedFile(null);
    setNotice('');
    setActive(0);
  };

  return (
    <dialog
      ref={dialog}
      className="command-dialog"
      aria-label={messages.commandPaletteTitle}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>{messages.commandPaletteTitle}</h2>
      {selectedFile && (
        <div className="command-file-context">
          <button
            type="button"
            aria-label={messages.backToTrackedFiles}
            onClick={leaveSelectedFile}
          >
            {messages.backButton}
          </button>
          <strong>
            {formatMessage(messages.trackedFileActionsTitle, { path: selectedFile.path })}
          </strong>
        </div>
      )}
      <label>
        {messages.searchCommandsLabel}
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          value={query}
          maxLength={256}
          autoComplete="off"
          aria-controls="command-results"
          aria-activedescendant={results[index] ? `command-result-${index}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setNotice('');
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || (event.key === 'Enter' && event.repeat)) return;
            if (event.key === 'Backspace' && !query && selectedFile) {
              event.preventDefault();
              leaveSelectedFile();
              return;
            }
            if (event.key === 'ArrowDown') setActive(Math.min(results.length - 1, index + 1));
            else if (event.key === 'ArrowUp') setActive(Math.max(0, index - 1));
            else if (event.key === 'Home') setActive(0);
            else if (event.key === 'End') setActive(Math.max(0, results.length - 1));
            else if (event.key === 'Enter') {
              if (results[index]) execute(results[index]!);
            } else return;
            event.preventDefault();
          }}
        />
      </label>
      {!selectedFile && (
        <>
          <label>
            {messages.commandCategoryLabel}
            <select value={category} onChange={(event) => selectCategory(event.target.value)}>
              <option value="All">{messages.categoryAll}</option>
              {[...new Set(commandIds.map((id) => commandCatalog[id].category))].map((item) => (
                <option key={item} value={item}>
                  {categoryLabel(item, messages)}
                </option>
              ))}
              {repository.repoId && <option value="Branches">{messages.categoryBranches}</option>}
              {repository.repoId && (
                <option value="Changed files">{messages.categoryChangedFiles}</option>
              )}
              {repository.repoId && (
                <option value="Tracked files">{messages.categoryTrackedFiles}</option>
              )}
            </select>
          </label>
          {repository.repoId && (
            <div
              className="command-domain-tabs"
              role="tablist"
              aria-label={messages.commandDomainsLabel}
            >
              {domainTabs.map((domain, tabIndex) => {
                const selected = category === domain;
                return (
                  <button
                    key={domain}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => {
                      selectCategory(domain);
                      queueMicrotask(() => input.current?.focus());
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight') {
                        event.preventDefault();
                        const next = domainTabs[(tabIndex + 1) % domainTabs.length]!;
                        selectCategory(next);
                        (
                          event.currentTarget.parentElement?.children[
                            (tabIndex + 1) % domainTabs.length
                          ] as HTMLElement | undefined
                        )?.focus();
                      } else if (event.key === 'ArrowLeft') {
                        event.preventDefault();
                        const prevIndex = (tabIndex - 1 + domainTabs.length) % domainTabs.length;
                        selectCategory(domainTabs[prevIndex]!);
                        (
                          event.currentTarget.parentElement?.children[prevIndex] as
                            HTMLElement | undefined
                        )?.focus();
                      }
                    }}
                  >
                    {categoryLabel(domain, messages)}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      <div
        role="listbox"
        aria-label={messages.commandsListLabel}
        id="command-results"
        className="command-results"
      >
        {results.map((command, i) => (
          <div
            id={`command-result-${i}`}
            key={command.key}
            data-command-index={i}
            role="option"
            aria-label={command.label}
            aria-description={command.description}
            aria-selected={i === index}
            aria-disabled={!command.available}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setActive(i);
              execute(command);
            }}
          >
            <strong>{command.label}</strong>
            <span>
              {command.description}
              {!command.available ? ` · ${messages.commandUnavailableBadge}` : ''}
            </span>
          </div>
        ))}
      </div>
      {!selectedFile && repositoryDomain && repository.loading && (
        <p role="status" aria-live="polite">
          {messages.loadingTrackedFiles}
        </p>
      )}
      {!selectedFile && repositoryDomain && repository.error && (
        <p role="alert">{repository.error}</p>
      )}
      {!selectedFile &&
        repositoryDomain &&
        !repository.loading &&
        repository.total > results.length && (
          <p role="status" aria-live="polite">
            {repository.truncated
              ? formatMessage(messages.matchingSubsetCappedStatus, {
                  shown: results.length,
                  total: repository.total,
                  limit: repository.trackedCap.toLocaleString(),
                })
              : formatMessage(messages.matchingSubsetStatus, {
                  shown: results.length,
                  total: repository.total,
                })}
          </p>
        )}
      {!results.length && !repository.loading && !repository.error && (
        <p>
          {category === 'Tracked files' && !selectedFile && !query.trim()
            ? messages.noTrackedFiles
            : messages.noCommandsMatch}
        </p>
      )}
      {notice && (
        <p role="status" aria-live="polite">
          {notice}
        </p>
      )}
      <p className="muted">{messages.paletteHelp}</p>
      <button type="button" onClick={close}>
        {messages.closeButton}
      </button>
    </dialog>
  );
}

function KeymapEditor({ close }: { close: () => void }) {
  const { messages } = useMessages();
  const registry = useCommands();
  useSyncExternalStore(registry.subscribe, registry.snapshot);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(registry.keymap.raw);
  const [error, setError] = useState(registry.keymap.error);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  useDialogFocusRestore(dialog, { initialFocus: input });

  return (
    <dialog
      ref={dialog}
      className="command-dialog"
      aria-label={messages.keyboardShortcutsTitle}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>{messages.keyboardShortcutsTitle}</h2>
      <p>
        Map command IDs to shortcuts. Mod means Command on macOS and Control elsewhere. Missing
        entries inherit defaults; null disables a shortcut. Conflicts are checked on both platforms.
      </p>
      <p>
        Use native shortcut keys: letters A–Z, digits, F1–F24, or named punctuation (for example
        Comma). Shortcuts pause in dialogs. Other action shortcuts also pause while editing text.
      </p>
      <label>
        Keymap JSON
        <textarea
          ref={input}
          value={draft}
          maxLength={32768}
          rows={12}
          disabled={saving}
          spellCheck={false}
          onChange={(event) => {
            setDraft(event.target.value);
            setError('');
            setNotice('');
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" aria-live="polite">
          {notice}
        </p>
      )}
      <button
        type="button"
        disabled={saving}
        onClick={async () => {
          setSaving(true);
          try {
            await registry.saveBindings(draft);
            setDraft(registry.keymap.raw);
            setError('');
            setNotice(messages.keyboardShortcutsSaved);
          } catch (reason) {
            setError(
              reason instanceof Error ? reason.message : 'Keyboard shortcuts could not be saved.',
            );
            setNotice('');
          } finally {
            setSaving(false);
          }
        }}
      >
        {messages.applyButton}
      </button>
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          setDraft(emptyKeymap);
          setError('');
          setNotice('Apply to restore the default shortcuts.');
        }}
      >
        {messages.restoreDefaultsButton}
      </button>
      <button type="button" onClick={close}>
        {messages.closeButton}
      </button>
      <table>
        <caption>Active shortcuts</caption>
        <thead>
          <tr>
            <th>Command</th>
            <th>ID</th>
            <th>Shortcut</th>
          </tr>
        </thead>
        <tbody>
          {commandIds.map((id) => (
            <tr key={id}>
              <td>{commandCatalog[id].label}</td>
              <td>
                <code>{id}</code>
              </td>
              <td>{registry.shortcut(id) ?? 'Unbound'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </dialog>
  );
}

export function CommandControls() {
  const { messages } = useMessages();
  const registry = useCommands();
  const [opened, setOpened] = useState(false);
  const [editing, setEditing] = useState(false);
  const commandsOpener = useRef<HTMLButtonElement | null>(null);
  const keybindingsOpener = useRef<HTMLButtonElement | null>(null);
  const snapshot = useRepository((state) => state.snapshot);
  const busy = useRepository((state) => (state.syncing ? undefined : state.busy));
  const [inspectedFile, setInspectedFile] = useState<{
    repoId: string;
    headOid: string;
    file: TrackedFileEntry;
    mode: 'history' | 'blame';
  }>();
  const [editingFile, setEditingFile] = useState<{ repoId: string; file: TrackedFileEntry }>();
  const [editorError, setEditorError] = useState<string>();

  const activeRepoId = snapshot?.repository.id;
  useEffect(() => {
    setInspectedFile((current) => (current?.repoId === activeRepoId ? current : undefined));
    setEditingFile((current) => (current?.repoId === activeRepoId ? current : undefined));
    setEditorError(undefined);
  }, [activeRepoId]);

  const handleTrackedFileAction = (file: TrackedFileEntry, action: TrackedFileAction) => {
    const current = useRepository.getState().snapshot;
    if (!current) return;
    const repoId = current.repository.id;
    if (action === 'history' || action === 'blame') {
      const headOid = current.repository.head.oid;
      if (!headOid) return;
      setInspectedFile({ repoId, headOid, file, mode: action });
      return;
    }
    if (action === 'edit') {
      setEditorError(undefined);
      setEditingFile({ repoId, file });
      return;
    }
    useRepository.setState({ error: undefined });
    void window.openkraken
      .request({
        id: crypto.randomUUID(),
        method: 'openInExternalEditor',
        repoId,
        pathBytes: file.pathBytes,
      })
      .then((result) => {
        if (result.kind === 'error') useRepository.setState({ error: result.message });
      })
      .catch((reason: unknown) => {
        useRepository.setState({
          error: reason instanceof Error ? reason.message : String(reason),
        });
      });
  };

  const saveTrackedFile = async (repoId: string, options: SaveWorkingFile) => {
    if (useRepository.getState().syncing) await waitForBackground();
    if (useRepository.getState().snapshot?.repository.id !== repoId) return false;
    if (useRepository.getState().busy) return false;
    const id = crypto.randomUUID();
    let saved = false;
    useRepository.setState({ busy: id });
    setEditorError(undefined);
    try {
      const result = await window.openkraken.request({
        id,
        method: 'saveWorkingFile',
        repoId,
        options,
      });
      if (result.kind === 'error') throw new Error(result.message);
      if (result.kind === 'workingState') {
        useRepository.setState({ workingState: result.state });
        saved = true;
      }
    } catch (reason) {
      setEditorError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      useRepository.setState({ busy: undefined });
      if (useRepository.getState().snapshot?.repository.id === repoId)
        await useRepository.getState().refreshStatus(false);
    }
    return saved;
  };

  return (
    <>
      <CommandButton
        command="app.commands"
        onClick={(event) => {
          commandsOpener.current = event.currentTarget;
          setOpened(true);
        }}
      >
        {messages.commandsButton}
      </CommandButton>
      <CommandButton
        command="app.keybindings"
        onClick={async (event) => {
          keybindingsOpener.current = event.currentTarget;
          await registry.refresh();
          if (!document.querySelector('dialog[open]')) setEditing(true);
        }}
      >
        {messages.keybindingsButton}
      </CommandButton>
      {opened && (
        <Palette close={() => setOpened(false)} onTrackedFileAction={handleTrackedFileAction} />
      )}
      {editing && (
        <KeymapEditor
          close={() => {
            setEditing(false);
            queueMicrotask(() => {
              if (keybindingsOpener.current?.isConnected) keybindingsOpener.current.focus();
            });
          }}
        />
      )}
      {inspectedFile && (
        <TrackedFileInspectionHost
          repoId={inspectedFile.repoId}
          headOid={inspectedFile.headOid}
          file={inspectedFile.file}
          mode={inspectedFile.mode}
          returnFocusTo={commandsOpener.current}
          onClose={() => setInspectedFile(undefined)}
        />
      )}
      {editingFile && (
        <Suspense fallback={<p role="status">{messages.openingEditor}</p>}>
          <WorkingFileEditor
            key={`palette-edit:${editingFile.repoId}:${editingFile.file.pathBytes}`}
            repoId={editingFile.repoId}
            pathBytes={editingFile.file.pathBytes}
            busy={!!busy}
            error={editorError}
            returnFocusTo={commandsOpener.current}
            onClose={() => {
              setEditingFile(undefined);
              setEditorError(undefined);
            }}
            onSave={(options) => saveTrackedFile(editingFile.repoId, options)}
          />
        </Suspense>
      )}
    </>
  );
}
