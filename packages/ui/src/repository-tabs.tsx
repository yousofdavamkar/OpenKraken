import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CommandId, RepositoryTab, RepositoryTabsState } from '@openkraken/ipc-contract';
import { CommandButton } from './commands.js';
import { useRepository } from './store.js';
import { useMessages } from './messages.js';
import { initializeUserPreferences } from './user-preferences.js';

const maxClosed = 16;
const directSelectCommands = [
  'tabs.select1',
  'tabs.select2',
  'tabs.select3',
  'tabs.select4',
  'tabs.select5',
  'tabs.select6',
  'tabs.select7',
  'tabs.select8',
  'tabs.select9',
] as const satisfies readonly CommandId[];

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const warnings: Record<NonNullable<RepositoryTabsState['warning']>, string> = {
  unreadable: 'Saved tabs could not be read. Tabs from this session will not be restored.',
  corrupt: 'Saved tabs were damaged and have been reset. A copy is kept in the profile.',
  unsaved: 'Tabs could not be saved. They may not be restored after a restart.',
  'unsupported-version':
    'Saved tabs were written by a newer version of OpenKraken and are preserved read-only.',
};

/**
 * One tab per repository opened in this window. The main process records each opened
 * repository and lists the saved tabs again after a restart; selecting a tab reopens its
 * repository by id only, so the renderer never supplies a path.
 */
export function RepositoryTabs({ busy, openNew }: { busy: boolean; openNew: () => void }) {
  const snapshot = useRepository((s) => s.snapshot);
  const switchTab = useRepository((s) => s.switchTab);
  const evictTab = useRepository((s) => s.evictTab);
  const [tabs, setTabs] = useState<RepositoryTab[]>([]);
  const [warning, setWarning] = useState<RepositoryTabsState['warning']>(null);
  // Tabs closed in this session, most recent last, for Reopen closed tab.
  const [closed, setClosed] = useState<RepositoryTab[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const suppressClickRef = useRef(false);
  const active = snapshot?.repository.id;
  const activePath = snapshot?.repository.path;

  const select = (repoId: string) => {
    const state = useRepository.getState();
    if (repoId === state.snapshot?.repository.id) return;
    if (state.busy && !state.syncing) return;
    void switchTab(repoId);
  };

  useEffect(() => {
    let current = true;
    void Promise.all([
      window.openkraken.request({ id: crypto.randomUUID(), method: 'repositoryTabsRead' }),
      initializeUserPreferences(),
    ])
      .then(([result, preferences]) => {
        if (!current || result.kind !== 'repositoryTabs') return;
        const { state } = result;
        setWarning(state.warning);
        setTabs((opened) => [
          ...state.tabs,
          ...opened.filter((tab) => !state.tabs.some((saved) => saved.repoId === tab.repoId)),
        ]);
        // Default off: saved tabs wait for explicit selection unless the user opted in.
        if (
          preferences.reopenLastTabOnLaunch &&
          state.active &&
          state.tabs.some((tab) => tab.repoId === state.active) &&
          !useRepository.getState().snapshot &&
          !useRepository.getState().busy
        ) {
          void useRepository.getState().switchTab(state.active);
        }
      })
      .catch(() => {
        if (current) setWarning('unreadable');
      });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (!active || tabs.length <= 1) return;
    document
      .querySelector(`.repo-tab-select[aria-current="page"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs]);

  useEffect(() => {
    if (!active || !activePath) return;
    setTabs((current) =>
      current.some((tab) => tab.repoId === active)
        ? current
        : [...current, { repoId: active, name: nameOf(activePath), path: activePath }],
    );
  }, [active, activePath]);

  const close = async (repoId: string) => {
    const index = tabs.findIndex((tab) => tab.repoId === repoId);
    if (index < 0) return;
    evictTab(repoId);
    const remaining = tabs.filter((tab) => tab.repoId !== repoId);
    setTabs(remaining);
    setClosed((current) =>
      [...current.filter((tab) => tab.repoId !== repoId), tabs[index]!].slice(-maxClosed),
    );
    if (repoId === active) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) select(next.repoId);
    }
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'repositoryTabClose',
        repoId,
      });
      if (result.kind === 'repositoryTabs') setWarning(result.state.warning);
    } catch {
      setWarning('unsaved');
    }
  };

  const reorder = async (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const from = tabs.findIndex((tab) => tab.repoId === sourceId);
    const to = tabs.findIndex((tab) => tab.repoId === targetId);
    if (from < 0 || to < 0 || from === to) return;
    const reordered = [...tabs];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    setTabs(reordered);
    try {
      const result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'repositoryTabReorder',
        order: reordered.map((tab) => tab.repoId),
      });
      if (result.kind === 'repositoryTabs') setWarning(result.state.warning);
    } catch {
      setWarning('unsaved');
    }
  };

  const startPointerDrag = (sourceId: string, startEvent: ReactPointerEvent<HTMLElement>) => {
    if (busy || tabs.length < 2 || startEvent.button !== 0) return;
    if (startEvent.target instanceof HTMLElement && startEvent.target.closest('.repo-tab-close'))
      return;
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    let activeDrag = false;
    let currentTarget: string | null = null;

    const hitTab = (clientX: number): string | null => {
      const strip = navRef.current;
      if (!strip) return null;
      const items = [...strip.querySelectorAll<HTMLElement>('[data-repo-id]')];
      for (const item of items) {
        const rect = item.getBoundingClientRect();
        if (clientX >= rect.left && clientX <= rect.right) return item.dataset.repoId ?? null;
      }
      if (!items.length) return null;
      const first = items[0]!;
      const last = items.at(-1)!;
      if (clientX < first.getBoundingClientRect().left) return first.dataset.repoId ?? null;
      if (clientX > last.getBoundingClientRect().right) return last.dataset.repoId ?? null;
      return null;
    };

    const onMove = (event: PointerEvent) => {
      if (!activeDrag) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < 6) return;
        activeDrag = true;
        setDraggingId(sourceId);
      }
      const target = hitTab(event.clientX);
      currentTarget = target && target !== sourceId ? target : null;
      setDropTargetId(currentTarget);
    };

    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setDraggingId(null);
      setDropTargetId(null);
      if (activeDrag) {
        suppressClickRef.current = true;
        queueMicrotask(() => {
          suppressClickRef.current = false;
        });
        if (commit && currentTarget && currentTarget !== sourceId)
          void reorder(sourceId, currentTarget);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const activeIndex = tabs.findIndex((tab) => tab.repoId === active);
  const cycle = (step: number) => {
    if (tabs.length < 2) return;
    const from = activeIndex < 0 ? (step > 0 ? -1 : 0) : activeIndex;
    select(tabs[(from + step + tabs.length) % tabs.length]!.repoId);
  };
  const reopen = () => {
    const tab = closed.at(-1);
    if (!tab) return;
    setClosed(closed.slice(0, -1));
    setTabs((current) =>
      current.some((item) => item.repoId === tab.repoId) ? current : [...current, tab],
    );
    select(tab.repoId);
  };

  const { messages } = useMessages();
  return (
    <nav ref={navRef} className="repo-tabs" aria-label={messages.repositoryTabsNav}>
      {/* Keyboard and palette targets for the tab commands; they are not tab stops. */}
      <span hidden>
        <CommandButton
          command="tabs.close"
          tabIndex={-1}
          disabled={busy || activeIndex < 0 || tabs.length < 2}
          onClick={() => active && void close(active)}
        >
          Close tab
        </CommandButton>
        <CommandButton
          command="tabs.next"
          tabIndex={-1}
          disabled={busy || tabs.length < 2}
          onClick={() => cycle(1)}
        >
          Next tab
        </CommandButton>
        <CommandButton
          command="tabs.previous"
          tabIndex={-1}
          disabled={busy || tabs.length < 2}
          onClick={() => cycle(-1)}
        >
          Previous tab
        </CommandButton>
        <CommandButton
          command="tabs.reopen"
          tabIndex={-1}
          disabled={busy || closed.length === 0}
          onClick={reopen}
        >
          Reopen closed tab
        </CommandButton>
        {directSelectCommands.map((command, index) => (
          <CommandButton
            key={command}
            command={command}
            tabIndex={-1}
            disabled={busy || index >= tabs.length}
            onClick={() => {
              const target = tabs[index];
              if (target) select(target.repoId);
            }}
          >
            Switch to tab {index + 1}
          </CommandButton>
        ))}
      </span>
      {tabs.length === 0 && <span className="repo-tab active">New Tab</span>}
      {tabs.map((tab) => {
        const current = tab.repoId === active;
        const dragging = tab.repoId === draggingId;
        const dropTarget = tab.repoId === dropTargetId && draggingId !== tab.repoId;
        return (
          <span
            key={tab.repoId}
            data-repo-id={tab.repoId}
            className={`repo-tab${current ? ' active' : ''}${dragging ? ' dragging' : ''}${dropTarget ? ' drop-target' : ''}`}
            title={tab.path}
            onPointerDown={(event) => startPointerDrag(tab.repoId, event)}
          >
            <button
              type="button"
              className="repo-tab-select"
              aria-current={current ? 'page' : undefined}
              aria-label={`Repository tab ${tab.name}`}
              disabled={busy && !current}
              onClick={() => {
                if (suppressClickRef.current) return;
                select(tab.repoId);
              }}
            >
              <span className="repo-tab-icon" aria-hidden="true" />
              {tab.name}
            </button>
            {(tabs.length > 1 || !current) && (
              <button
                type="button"
                className="repo-tab-close"
                aria-label={`Close tab ${tab.name}`}
                disabled={busy}
                onClick={() => void close(tab.repoId)}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      <CommandButton
        command="tabs.new"
        type="button"
        className="repo-tab-new"
        aria-label="New tab"
        disabled={busy}
        onClick={openNew}
      >
        +
      </CommandButton>
      {warning && (
        <span className="repo-tabs-warning" role="status" title={warnings[warning]}>
          <span aria-hidden="true">!</span>
          <span className="sr-only">{warnings[warning]}</span>
        </span>
      )}
    </nav>
  );
}
