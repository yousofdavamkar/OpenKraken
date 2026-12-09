import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { GraphRow } from '@openkraken/graph';
import { paintGraph, ROW_HEIGHT, LANE_WIDTH, GRAPH_PADDING } from '@openkraken/graph/canvas';
import {
  locateRow,
  navigationTarget,
  refsByTarget,
  refNavigationTargets,
  type DisplayCommit,
} from './history-model.js';
import { AuthorAvatar, useAvatars, useVisibleAvatars } from './avatars.js';
import { CommandButton } from './commands.js';
import { useRepository } from './store.js';
import { useMessages } from './messages.js';
import { useTheme } from './theme.js';
import { CommitBadges, CommitReferencesDialog } from './commit-references.js';
import {
  elementMenuPoint,
  isContextMenuKey,
  openContextMenu,
  pointerMenuPoint,
  referenceContextTarget,
  toggleHideRef,
  togglePinRef,
  toggleSoloRef,
  type MenuPoint,
} from './context-menu.js';
import { IntegrationDialog } from './integration.js';
import { RebaseDialog } from './interactive-rebase.js';
import { executeReference, ReferenceDialog } from './references.js';
import { ResetDialog } from './reset.js';
import { GraphMinimap, loadMinimapVisible, saveMinimapVisible } from './graph-minimap.js';
import type {
  Ref,
  ResetSelection,
  Snapshot,
  StartOperation,
  WorkingState,
} from '@openkraken/ipc-contract';
import {
  allColumnLabels,
  clampColumn,
  columnHeadings,
  columnKeys,
  columnLabels,
  columnLimits,
  columnStep,
  defaultColumnLayout,
  defaultColumnWidths,
  graphColumnOffset,
  gridColumns,
  hasRefConnector,
  isColumnKey,
  isDefaultColumnLayout,
  isHistoryColumnKey,
  isReorderableColumn,
  loadColumnLayout,
  moveColumn,
  reorderColumn,
  saveColumnLayout,
  toggleColumnVisibility,
  totalColumnsWidth,
  visibleColumns,
  type ColumnKey,
  type ColumnLayout,
  type HistoryColumnKey,
} from './history-columns.js';
import { saveRepoPreference, useUserPreferences } from './user-preferences.js';
const noRefs: Ref[] = [];
const noEmails: string[] = [];
const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

function hitTestColumnHeader(
  container: HTMLDivElement | null,
  clientX: number,
): HistoryColumnKey | undefined {
  if (!container) return undefined;
  const headers = [...container.querySelectorAll<HTMLElement>('[data-column-key]')];
  if (!headers.length) return undefined;
  for (const header of headers) {
    const rect = header.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right) {
      const key = header.dataset.columnKey;
      if (isHistoryColumnKey(key)) return key;
    }
  }
  const first = headers[0]!;
  const last = headers[headers.length - 1]!;
  const edgeKey =
    clientX < first.getBoundingClientRect().left ? first.dataset.columnKey : last.dataset.columnKey;
  return isHistoryColumnKey(edgeKey) ? edgeKey : undefined;
}

/** A vertical separator that resizes the column before it, by pointer or keyboard. */
function ColumnResizer({
  column,
  width,
  onResize,
  onCommit,
}: {
  column: ColumnKey;
  width: number;
  onResize: (width: number) => void;
  onCommit: () => void;
}) {
  const drag = useRef<{ x: number; width: number }>(undefined);
  const { min, max } = columnLimits[column];
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${columnLabels[column]} column`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className="column-resizer"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.width + event.clientX - drag.current.x);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = undefined;
        onCommit();
      }}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        drag.current = undefined;
        onCommit();
      }}
      onDoubleClick={() => {
        onResize(defaultColumnWidths[column]);
        onCommit();
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? columnStep * 5 : columnStep;
        const next =
          event.key === 'ArrowLeft'
            ? width - step
            : event.key === 'ArrowRight'
              ? width + step
              : event.key === 'Home'
                ? defaultColumnWidths[column]
                : undefined;
        if (next === undefined) return;
        event.preventDefault();
        onResize(next);
        onCommit();
      }}
    />
  );
}
const dateFormatter = new Intl.DateTimeFormat();
const CommitRow = memo(function CommitRow({
  commit,
  index,
  start,
  rowRefs,
  lane,
  isSelected,
  isDimmed,
  columns,
  visible,
  graphOffset,
  showRefConnector,
  graphColors,
  onRowClick,
  onRowDoubleClick,
  onRowContextMenu,
  onOpenRefs,
  onBadgeContextMenu,
}: {
  commit: DisplayCommit;
  index: number;
  start: number;
  rowRefs: readonly Ref[];
  lane: GraphRow | undefined;
  isSelected: boolean;
  isDimmed: boolean;
  columns: string;
  visible: readonly HistoryColumnKey[];
  graphOffset: number;
  showRefConnector: boolean;
  graphColors: readonly string[];
  onRowClick: (commit: DisplayCommit, index: number, mode: 'single' | 'toggle' | 'range') => void;
  onRowDoubleClick: (commit: DisplayCommit) => void;
  onRowContextMenu: (
    commit: DisplayCommit,
    index: number,
    isSelected: boolean,
    point: MenuPoint,
  ) => void;
  onOpenRefs: (oid: string, opener: HTMLButtonElement) => void;
  onBadgeContextMenu: (reference: Ref, point?: MenuPoint) => void;
}) {
  const connected = !!lane && (rowRefs.length > 0 || commit.isStash);
  const openRefs = useCallback(
    (opener: HTMLButtonElement) => onOpenRefs(commit.oid, opener),
    [onOpenRefs, commit.oid],
  );
  return (
    <div
      id={`commit-row-${index}`}
      className={`commit-row graph-columns ${isSelected ? 'selected' : ''} ${isDimmed ? 'dimmed' : ''}`}
      role="row"
      aria-selected={isSelected}
      aria-rowindex={index + 1}
      data-oid={commit.oid}
      data-column={lane?.column}
      style={
        {
          transform: `translateY(${start}px)`,
          gridTemplateColumns: columns,
          '--lane': lane ? graphColors[lane.colorIndex % graphColors.length] : undefined,
        } as CSSProperties
      }
      onClick={(event) => {
        onRowClick(
          commit,
          index,
          event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'single',
        );
      }}
      onDoubleClick={() => onRowDoubleClick(commit)}
      onContextMenu={(event) => {
        if (commit.kind !== 'commit') return;
        event.preventDefault();
        onRowContextMenu(commit, index, isSelected, pointerMenuPoint(event));
      }}
    >
      {visible.map((column) => {
        if (column === 'refs')
          return (
            <span key="refs" role="gridcell" className="commit-refs">
              {rowRefs.length > 0 && (
                <CommitBadges
                  refs={rowRefs}
                  oid={commit.oid}
                  open={openRefs}
                  onBadgeContextMenu={onBadgeContextMenu}
                />
              )}
              {commit.isStash && <b className="badge">stash</b>}
            </span>
          );
        if (column === 'graph')
          return (
            <span key="graph" role="gridcell" className="graph-description column-graph">
              {connected && showRefConnector && (
                <span
                  className="ref-connector"
                  aria-hidden="true"
                  style={{
                    left: graphOffset - 6,
                    width: 6 + GRAPH_PADDING + lane.column * LANE_WIDTH,
                  }}
                />
              )}
              <span className="sr-only">
                {commit.kind !== 'commit'
                  ? commit.kind
                  : commit.isStash
                    ? 'Stash'
                    : commit.parents.length > 1
                      ? `Merge of ${commit.parents.length} parents`
                      : `${commit.parents.length} parent`}
              </span>
            </span>
          );
        if (column === 'commit')
          return (
            <code key="commit" role="gridcell">
              {commit.kind === 'commit' ? commit.oid.slice(0, 8) : commit.kind.toUpperCase()}
            </code>
          );
        if (column === 'message')
          return (
            <span key="message" role="gridcell" className="commit-subject" title={commit.body}>
              {commit.summary || '(empty message)'}
            </span>
          );
        if (column === 'author')
          return (
            <span key="author" role="gridcell" className="author" title={commit.author.email}>
              <AuthorAvatar name={commit.author.name} email={commit.author.email} />
              {commit.author.name}
            </span>
          );
        return (
          <time key="date" role="gridcell">
            {commit.kind === 'commit' ? dateFormatter.format(commit.author.time * 1000) : ''}
          </time>
        );
      })}
    </div>
  );
});
export function History() {
  const { messages } = useMessages();
  const theme = useTheme();
  const graphColors = useMemo(
    () => [
      theme.colors.graph1,
      theme.colors.graph2,
      theme.colors.graph3,
      theme.colors.graph4,
      theme.colors.graph5,
      theme.colors.graph6,
      theme.colors.graph7,
      theme.colors.graph8,
      theme.colors.graph9,
      theme.colors.graph10,
    ],
    [theme.colors],
  );
  const snapshot = useRepository((s) => s.snapshot);
  const rows = useRepository((s) => s.rows);
  const layout = useRepository((s) => s.layout);
  const passages = useRepository((s) => s.passages);
  const maxColumns = useRepository((s) => s.maxColumns);
  const query = useRepository((s) => s.query);
  const matches = useRepository((s) => s.matches);
  const selection = useRepository((s) => s.selection);
  const paging = useRepository((s) => s.paging);
  const busy = useRepository((s) => (s.syncing ? undefined : s.busy));
  const searchResults = useRepository((s) => s.searchResults);
  const searching = useRepository((s) => s.searching);
  const searchTruncated = useRepository((s) => s.searchTruncated);
  const viewport = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    search = useRef<HTMLInputElement>(null),
    columnHead = useRef<HTMLDivElement>(null),
    columnsAnchor = useRef<HTMLDivElement>(null),
    columnsButton = useRef<HTMLButtonElement>(null),
    headerButtons = useRef(new Map<HistoryColumnKey, HTMLButtonElement>()),
    columnDrag = useRef<{ source: HistoryColumnKey; startX: number; active: boolean }>(undefined);
  const [bounds, setBounds] = useState(() => ({
    width: typeof window !== 'undefined' ? Math.max(500, window.innerWidth - 540) : 500,
    height: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 290) : 400,
  }));
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const pendingBounds = useRef(false);
  pendingBounds.current = false;
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [dragColumn, setDragColumn] = useState<{
    source: HistoryColumnKey;
    over?: HistoryColumnKey;
    active: boolean;
  }>();
  const [showMinimap, setShowMinimap] = useState(() => {
    const store = storage();
    return store ? loadMinimapVisible(store) : false;
  });
  const [references, setReferences] = useState<{
    repoId: string;
    oid: string;
    opener: HTMLButtonElement;
  }>();
  const [refDialog, setRefDialog] = useState<{
    repoId: string;
    action:
      'createBranch' | 'createTag' | 'renameBranch' | 'setUpstream' | 'deleteBranch' | 'deleteTag';
    target: string;
    reference?: Ref;
  }>();
  const [integrationDialog, setIntegrationDialog] = useState<{
    repoId: string;
    snapshot: Snapshot;
    state: WorkingState;
    selected: string;
    initialKind: StartOperation['kind'];
  }>();
  const [resetDialog, setResetDialog] = useState<{
    repoId: string;
    snapshot: Snapshot;
    selected: string;
    initialMode: ResetSelection['mode'];
  }>();
  const [rebaseDialog, setRebaseDialog] = useState<{
    repoId: string;
    snapshot: Snapshot;
    selected: string;
  }>();
  const [menuError, setMenuError] = useState<string>();
  const repoId = snapshot?.repository.id;
  useEffect(() => {
    setReferences((current) => (current?.repoId === repoId ? current : undefined));
    setRefDialog((current) => (current?.repoId === repoId ? current : undefined));
    setIntegrationDialog((current) => (current?.repoId === repoId ? current : undefined));
    setResetDialog((current) => (current?.repoId === repoId ? current : undefined));
    setRebaseDialog((current) => (current?.repoId === repoId ? current : undefined));
    setMenuError(undefined);
    setColumnsOpen(false);
  }, [repoId]);
  useEffect(() => {
    if (!columnsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !columnsAnchor.current?.contains(event.target))
        setColumnsOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setColumnsOpen(false);
      columnsButton.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [columnsOpen]);
  const closeReferences = () => {
    setReferences(undefined);
    if (references?.opener.isConnected) references.opener.focus({ preventScroll: true });
    else viewport.current?.focus({ preventScroll: true });
  };
  const userPreferences = useUserPreferences();
  const savedColumns = repoId ? userPreferences.repoPreferences[repoId]?.historyColumns : undefined;
  const resolveColumnLayout = (
    id: string | undefined,
    saved: Partial<Record<ColumnKey, number>> | null | undefined,
  ) => {
    if (!id) return defaultColumnLayout();
    const store = storage();
    const loaded = store ? loadColumnLayout(id, store) : defaultColumnLayout();
    if (saved) {
      const nextWidths = { ...loaded.widths };
      for (const key of columnKeys) {
        const value = saved[key];
        if (typeof value === 'number' && Number.isFinite(value))
          nextWidths[key] = clampColumn(key, value);
      }
      loaded.widths = nextWidths;
    }
    return loaded;
  };
  const sameColumnLayout = (a: ColumnLayout, b: ColumnLayout) =>
    a.order.length === b.order.length &&
    a.order.every((key, i) => key === b.order[i]) &&
    a.hidden.length === b.hidden.length &&
    a.hidden.every((key, i) => key === b.hidden[i]) &&
    columnKeys.every((key) => a.widths[key] === b.widths[key]);
  const [columnLayout, setColumnLayout] = useState<ColumnLayout>(() =>
    resolveColumnLayout(repoId, savedColumns),
  );
  const columnLayoutRef = useRef(columnLayout);
  columnLayoutRef.current = columnLayout;
  const editedRepoRef = useRef<string | undefined>(undefined);
  const previousRepoRef = useRef<string | undefined>(repoId);
  useLayoutEffect(() => {
    if (previousRepoRef.current !== repoId) {
      previousRepoRef.current = repoId;
      editedRepoRef.current = undefined;
    }
    if (repoId && editedRepoRef.current === repoId) return;
    const loaded = resolveColumnLayout(repoId, savedColumns);
    if (sameColumnLayout(columnLayoutRef.current, loaded)) return;
    columnLayoutRef.current = loaded;
    setColumnLayout(loaded);
  }, [repoId, savedColumns]);
  const persistColumnWidths = (widthsToSave: ColumnLayout['widths']) => {
    if (!repoId) return;
    const patch = Object.fromEntries(
      columnKeys
        .filter((key) => widthsToSave[key] !== defaultColumnWidths[key])
        .map((key) => [key, clampColumn(key, widthsToSave[key])]),
    );
    void saveRepoPreference(repoId, {
      historyColumns: Object.keys(patch).length ? patch : null,
    }).catch(() => {});
  };
  const commitColumns = () => {
    if (!repoId) return;
    editedRepoRef.current = repoId;
    const store = storage();
    if (store) saveColumnLayout(repoId, columnLayoutRef.current, store);
    persistColumnWidths(columnLayoutRef.current.widths);
  };
  const applyColumnLayout = (next: ColumnLayout) => {
    if (repoId) editedRepoRef.current = repoId;
    columnLayoutRef.current = next;
    setColumnLayout(next);
    const store = storage();
    if (repoId && store) saveColumnLayout(repoId, next, store);
    persistColumnWidths(next.widths);
  };
  const resize = (column: ColumnKey, width: number) => {
    if (repoId) editedRepoRef.current = repoId;
    setColumnLayout((current) => {
      const next = {
        ...current,
        widths: { ...current.widths, [column]: clampColumn(column, width) },
      };
      columnLayoutRef.current = next;
      return next;
    });
  };
  const reorder = (source: HistoryColumnKey, target: HistoryColumnKey) => {
    const nextOrder = reorderColumn(columnLayoutRef.current.order, source, target);
    applyColumnLayout({ ...columnLayoutRef.current, order: nextOrder });
  };
  const move = (column: HistoryColumnKey, direction: -1 | 1) => {
    const nextOrder = moveColumn(
      columnLayoutRef.current.order,
      columnLayoutRef.current.hidden,
      column,
      direction,
    );
    applyColumnLayout({ ...columnLayoutRef.current, order: nextOrder });
    requestAnimationFrame(() => headerButtons.current.get(column)?.focus({ preventScroll: true }));
  };
  const visible = useMemo(() => visibleColumns(columnLayout), [columnLayout]);
  const widths = columnLayout.widths;
  const graphWidth = Math.max(80, maxColumns * LANE_WIDTH + GRAPH_PADDING * 2);
  const totalWidth = totalColumnsWidth(widths, graphWidth, columnLayout);
  const columns = gridColumns(widths, graphWidth, columnLayout);
  const graphOffset = graphColumnOffset(visible, widths, graphWidth, bounds.width);
  const showRefConnector = hasRefConnector(visible);
  // The Canvas covers only the graph column, positioned at its offset from the row start.
  const graphScroll = Math.max(0, scroll.left - graphOffset);
  const canvasLeft = Math.max(0, graphOffset - scroll.left);
  const canvasWidth = Math.min(
    Math.max(0, bounds.width - canvasLeft),
    Math.max(0, graphWidth - graphScroll),
  );
  const initialHistoryRect = useMemo(
    () => ({
      width: typeof window !== 'undefined' ? Math.max(500, window.innerWidth - 540) : 700,
      height: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 290) : 500,
    }),
    [],
  );
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => ROW_HEIGHT,
    initialRect: initialHistoryRect,
    overscan: 6,
  });
  const virtualItems = virtual.getVirtualItems();
  const avatarsEnabled = useAvatars((s) => s.enabled);
  useVisibleAvatars(
    avatarsEnabled ? virtualItems.map((item) => rows[item.index]!.author.email) : noEmails,
  );
  const selected = useMemo(() => new Set(selection.selected), [selection.selected]);
  const matching = useMemo(() => (matches ? new Set(matches) : undefined), [matches]);
  const commitRefs = useMemo(
    () => (snapshot ? refsByTarget(snapshot.refs, snapshot.view) : undefined),
    [snapshot?.refs, snapshot?.view],
  );
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const update = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (boundsRef.current.width === width && boundsRef.current.height === height) return;
      pendingBounds.current = true;
      setBounds({ width, height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (pendingBounds.current) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    paintGraph(ctx, layout, {
      width: canvasWidth,
      height: bounds.height,
      scrollTop: scroll.top,
      scrollLeft: graphScroll,
      dpr: devicePixelRatio,
      matches: matching,
      selected,
      synthetic: (index) => rows[index]!.kind !== 'commit',
      passages,
      colors: graphColors,
      background: theme.colors.background,
    });
  }, [
    layout,
    bounds,
    canvasWidth,
    graphScroll,
    scroll.top,
    matching,
    selected,
    rows,
    passages,
    graphColors,
    theme.colors.background,
  ]);
  useLayoutEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        performance.mark('repository-painted');
        if (performance.getEntriesByName('repository-open-start').length)
          performance.measure(
            'repository-first-paint',
            'repository-open-start',
            'repository-painted',
          );
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [snapshot?.cursor]);
  const focused = useMemo(
    () => locateRow(rows, selection.focus, selection.focusIndex),
    [rows, selection.focus, selection.focusIndex],
  );
  useEffect(() => {
    if (focused > 0 || (focused === 0 && (viewport.current?.scrollTop ?? 0) > 0))
      virtual.scrollToIndex(focused, { align: 'auto' });
  }, [focused, selection.focus, snapshot?.cursor]);
  function selectSearchResult(index: number) {
    if (index < 0) return;
    // A repeated selection keeps the same focus ID, so the focus effect will not scroll.
    if (index === focused) virtual.scrollToIndex(index, { align: 'auto' });
    useRepository.getState().select(rows[index]!.oid, 'single', index);
  }
  function openCommitMenu(commit: DisplayCommit, point?: MenuPoint) {
    if (!snapshot || commit.kind !== 'commit') return;
    const currentRepoId = snapshot.repository.id;
    const ws = useRepository.getState().workingState;
    const canOperate =
      !busy &&
      !snapshot.repository.isBare &&
      !!ws?.head.oid &&
      (!ws.operation || ws.operation.kind === 'none');
    void openContextMenu(
      {
        kind: 'commit',
        oid: commit.oid,
        isHead: snapshot.repository.head.oid === commit.oid,
        hasParent: commit.parents.length > 0,
        canCreateRef: !busy,
        canIntegrate: canOperate,
        canReset: canOperate,
        canRebase: canOperate,
      },
      point,
    ).then((action) => {
      if (!action) return;
      const current = useRepository.getState();
      if (!current.snapshot || current.snapshot.repository.id !== currentRepoId) return;
      const liveBusy = current.syncing ? false : !!current.busy;
      if (action === 'commit.viewDetails') {
        current.setDetail(commit);
        return;
      }
      if (action === 'commit.copySha' || liveBusy) return;
      if (action === 'commit.createBranch') {
        setRefDialog({ repoId: currentRepoId, action: 'createBranch', target: commit.oid });
        return;
      }
      if (action === 'commit.createTag') {
        setRefDialog({ repoId: currentRepoId, action: 'createTag', target: commit.oid });
        return;
      }
      const liveWs = current.workingState;
      const liveCanOperate =
        !current.snapshot.repository.isBare &&
        !!liveWs?.head.oid &&
        (!liveWs.operation || liveWs.operation.kind === 'none');
      if (!liveCanOperate || !liveWs) return;
      if (action === 'commit.cherryPick' || action === 'commit.revert') {
        setIntegrationDialog({
          repoId: currentRepoId,
          snapshot: current.snapshot,
          state: liveWs,
          selected: commit.oid,
          initialKind: action === 'commit.cherryPick' ? 'cherry-pick' : 'revert',
        });
        return;
      }
      if (
        action === 'commit.resetSoft' ||
        action === 'commit.resetMixed' ||
        action === 'commit.resetHard'
      ) {
        setResetDialog({
          repoId: currentRepoId,
          snapshot: current.snapshot,
          selected: commit.oid,
          initialMode:
            action === 'commit.resetHard'
              ? 'hard'
              : action === 'commit.resetMixed'
                ? 'mixed'
                : 'soft',
        });
        return;
      }
      if (action === 'commit.interactiveRebase') {
        setRebaseDialog({
          repoId: currentRepoId,
          snapshot: current.snapshot,
          selected: commit.oid,
        });
      }
    });
  }
  function openBadgeMenu(reference: Ref, point?: MenuPoint) {
    if (!snapshot) return;
    const currentRepoId = snapshot.repository.id;
    const ws = useRepository.getState().workingState;
    const target = referenceContextTarget(reference, snapshot, ws, !!busy);
    void openContextMenu(target, point).then((action) => {
      if (!action) return;
      const current = useRepository.getState();
      const liveBusy = current.syncing ? false : !!current.busy;
      if (!current.snapshot || current.snapshot.repository.id !== currentRepoId || liveBusy) return;
      const liveRef = current.snapshot.refs.find((item) => item.name === reference.name);
      if (!liveRef) return;
      if (action === 'reference.checkout') {
        if (liveRef.kind !== 'local' || liveRef.isHead || current.snapshot.repository.isBare)
          return;
        setMenuError(undefined);
        void executeReference(currentRepoId, {
          action: 'checkoutBranch',
          name: liveRef.shortName,
          expected: liveRef.target,
        }).catch((error: unknown) =>
          setMenuError(error instanceof Error ? error.message : String(error)),
        );
        return;
      }
      if (action === 'reference.mergeIntoHead' || action === 'reference.rebaseHeadOnto') {
        const liveWs = current.workingState;
        if (
          current.snapshot.repository.isBare ||
          !liveWs?.head.oid ||
          (liveWs.operation && liveWs.operation.kind !== 'none') ||
          liveRef.isHead ||
          liveRef.kind === 'stash'
        )
          return;
        setIntegrationDialog({
          repoId: currentRepoId,
          snapshot: current.snapshot,
          state: liveWs,
          selected: liveRef.peeled ?? liveRef.target,
          initialKind: action === 'reference.mergeIntoHead' ? 'merge' : 'rebase',
        });
        return;
      }
      if (action === 'reference.rename') {
        if (liveRef.kind === 'local')
          setRefDialog({
            repoId: currentRepoId,
            action: 'renameBranch',
            target: liveRef.target,
            reference: liveRef,
          });
        return;
      }
      if (action === 'reference.setUpstream') {
        if (liveRef.kind === 'local')
          setRefDialog({
            repoId: currentRepoId,
            action: 'setUpstream',
            target: liveRef.target,
            reference: liveRef,
          });
        return;
      }
      if (action === 'reference.delete') {
        if (liveRef.kind === 'local' && !liveRef.isHead)
          setRefDialog({
            repoId: currentRepoId,
            action: 'deleteBranch',
            target: liveRef.target,
            reference: liveRef,
          });
        else if (liveRef.kind === 'tag')
          setRefDialog({
            repoId: currentRepoId,
            action: 'deleteTag',
            target: liveRef.target,
            reference: liveRef,
          });
        return;
      }
      if (action === 'reference.toggleHide') {
        void current.setView(toggleHideRef(current.snapshot.view, liveRef.name));
        return;
      }
      if (action === 'reference.toggleSolo') {
        void current.setView(toggleSoloRef(current.snapshot.view, liveRef.name));
        return;
      }
      if (action === 'reference.togglePin' && liveRef.kind !== 'stash') {
        void current.setView(togglePinRef(current.snapshot.view, liveRef.name));
      }
    });
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!snapshot || event.nativeEvent.isComposing) return;
    if (isContextMenuKey(event)) {
      const commit = focused >= 0 ? rows[focused] : undefined;
      if (commit?.kind === 'commit') {
        event.preventDefault();
        openCommitMenu(commit, elementMenuPoint(document.getElementById(`commit-row-${focused}`)));
      }
      return;
    }
    // Search hands focus here on Enter or Escape while the key may still be held.
    if (event.repeat && (event.key === 'Enter' || event.key === 'Escape')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      useRepository.setState({ selection: { ...selection, selected: rows.map((r) => r.oid) } });
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      useRepository.setState({ selection: { ...selection, selected: [] } });
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      useRepository.getState().setDetail(rows[focused]);
      return;
    }
    if (event.key.length === 1 && (event.altKey || event.ctrlKey || event.metaKey)) return;
    let navigationKey = event.key;
    if (navigationKey.toLowerCase() === 'j') navigationKey = 'ArrowDown';
    if (navigationKey.toLowerCase() === 'k') navigationKey = 'ArrowUp';
    const refs = event.key.toLowerCase() === 'h' ? refNavigationTargets(snapshot, rows) : undefined;
    const target = navigationTarget(rows, focused, navigationKey, event.shiftKey, {
      ...refs,
      pageRows: Math.max(1, Math.floor(bounds.height / ROW_HEIGHT)),
      hasMore: snapshot.hasMore,
    });
    if (target !== undefined) {
      event.preventDefault();
      if ((target === focused || target === selection.focus) && focused >= 0)
        virtual.scrollToIndex(focused, { align: 'auto' });
      void useRepository.getState().navigate(target);
    }
  }
  const repoIdRef = useRef(repoId);
  repoIdRef.current = repoId;
  const openCommitMenuRef = useRef(openCommitMenu);
  openCommitMenuRef.current = openCommitMenu;
  const openBadgeMenuRef = useRef(openBadgeMenu);
  openBadgeMenuRef.current = openBadgeMenu;
  const handleRowClick = useCallback(
    (commit: DisplayCommit, index: number, mode: 'single' | 'toggle' | 'range') => {
      useRepository.getState().select(commit.oid, mode, index);
      viewport.current?.focus({ preventScroll: true });
    },
    [],
  );
  const handleRowDoubleClick = useCallback((commit: DisplayCommit) => {
    useRepository.getState().setDetail(commit);
  }, []);
  const handleRowContextMenu = useCallback(
    (commit: DisplayCommit, index: number, isSelected: boolean, point: MenuPoint) => {
      if (!isSelected) useRepository.getState().select(commit.oid, 'single', index);
      openCommitMenuRef.current(commit, point);
    },
    [],
  );
  const handleOpenRefs = useCallback((oid: string, opener: HTMLButtonElement) => {
    const currentRepoId = repoIdRef.current;
    if (currentRepoId) setReferences({ repoId: currentRepoId, oid, opener });
  }, []);
  const handleBadgeContextMenu = useCallback((reference: Ref, point?: MenuPoint) => {
    openBadgeMenuRef.current(reference, point);
  }, []);
  const activeVisible = virtualItems.some((item) => item.index === focused);
  return (
    <>
      <div className="history-search">
        <CommandButton
          command="history.search"
          onClick={() => {
            search.current?.focus();
            search.current?.select();
          }}
        >
          Find commits
        </CommandButton>
        <input
          ref={search}
          aria-label={messages.searchCommitsLabel}
          placeholder="Search loaded history…"
          value={query}
          maxLength={200}
          onChange={(event) => void useRepository.getState().search(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return;
            if (event.key === 'Escape') {
              void useRepository.getState().search('');
              viewport.current?.focus();
            }
            if (event.key === 'Enter' && matches?.length) {
              selectSearchResult(rows.findIndex((row) => matching?.has(row.oid)));
              viewport.current?.focus();
            }
          }}
        />
        <span role="status" aria-live="polite">
          {query.trim() ? `${matches?.length ?? 0} loaded matches` : ''}
        </span>
        {query.trim() && (
          <button
            disabled={!!busy && !searching}
            onClick={() => {
              const store = useRepository.getState();
              void (searching ? store.cancelSearch() : store.searchAll());
            }}
            onKeyDown={(event) => {
              if (event.repeat && event.key === 'Enter') event.preventDefault();
            }}
          >
            {searching ? messages.cancelSearchButton : messages.searchAllHistoryButton}
          </button>
        )}
        <div className="column-options-anchor" ref={columnsAnchor}>
          <button
            ref={columnsButton}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={columnsOpen}
            onClick={() => setColumnsOpen((open) => !open)}
          >
            Columns
          </button>
          {columnsOpen && (
            <div className="column-options-popover" role="dialog" aria-label="History columns">
              <p className="column-options-heading">Visible columns</p>
              {columnKeys.map((key) => (
                <label key={key} className="column-option">
                  <input
                    type="checkbox"
                    checked={!columnLayout.hidden.includes(key)}
                    onChange={() => applyColumnLayout(toggleColumnVisibility(columnLayout, key))}
                  />
                  {columnLabels[key]}
                </label>
              ))}
              <p className="column-options-hint">Drag headers or press Alt+← / Alt+→ to reorder.</p>
              <button
                type="button"
                disabled={isDefaultColumnLayout(columnLayout)}
                onClick={() => applyColumnLayout(defaultColumnLayout())}
              >
                Reset columns
              </button>
            </div>
          )}
        </div>
        <CommandButton
          command="history.minimap"
          aria-pressed={showMinimap}
          onClick={() => {
            setShowMinimap((current) => {
              const next = !current;
              const store = storage();
              if (store) saveMinimapVisible(next, store);
              return next;
            });
          }}
        >
          Minimap
        </CommandButton>
      </div>
      {menuError && (
        <p role="alert" className="error">
          {menuError}
        </p>
      )}
      {searchResults && (
        <div className="search-results" aria-label="All history results">
          <p>
            Commit ID or literal message/author matches · {searchResults.length}
            {searchTruncated ? '+' : ''} results
          </p>
          {!searchResults.length && <p>No matches in repository history.</p>}
          {searchResults.map((commit) => (
            <button
              key={commit.oid}
              onClick={() => {
                useRepository.getState().setDetail(commit);
                selectSearchResult(rows.findIndex((row) => row.oid === commit.oid));
              }}
            >
              <code>{commit.oid.slice(0, 8)}</code> {commit.summary}
            </button>
          ))}
        </div>
      )}
      <div
        ref={columnHead}
        className="column-head graph-columns"
        style={{
          gridTemplateColumns: columns,
          minWidth: totalWidth,
          transform: `translateX(${-scroll.left}px)`,
        }}
      >
        {visible.map((column) => {
          const resizable = isColumnKey(column);
          const reorderable = isReorderableColumn(column);
          const dragging = dragColumn?.active && dragColumn.source === column;
          const dropTarget =
            dragColumn?.active && dragColumn.over === column && dragColumn.source !== column;
          return (
            <span
              key={column}
              data-column-key={column}
              className={`column-title column-${column}${dragging ? ' dragging' : ''}${dropTarget ? ' drop-target' : ''}`}
            >
              {reorderable ? (
                <button
                  type="button"
                  ref={(element) => {
                    if (element) headerButtons.current.set(column, element);
                    else headerButtons.current.delete(column);
                  }}
                  className="column-header-button"
                  aria-label={`${allColumnLabels[column]} column`}
                  title="Drag or press Alt+Left / Alt+Right to reorder"
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    columnDrag.current = { source: column, startX: event.clientX, active: false };
                  }}
                  onPointerMove={(event) => {
                    const current = columnDrag.current;
                    if (!current) return;
                    if (!current.active && Math.abs(event.clientX - current.startX) < 5) return;
                    current.active = true;
                    const over = hitTestColumnHeader(columnHead.current, event.clientX);
                    setDragColumn({ source: current.source, over, active: true });
                  }}
                  onPointerUp={(event) => {
                    const current = columnDrag.current;
                    columnDrag.current = undefined;
                    if (current?.active) {
                      const over = hitTestColumnHeader(columnHead.current, event.clientX);
                      if (over && over !== current.source) reorder(current.source, over);
                    }
                    setDragColumn(undefined);
                  }}
                  onLostPointerCapture={() => {
                    columnDrag.current = undefined;
                    setDragColumn(undefined);
                  }}
                  onKeyDown={(event) => {
                    if (!event.altKey) return;
                    if (event.key === 'ArrowLeft') {
                      event.preventDefault();
                      move(column, -1);
                    } else if (event.key === 'ArrowRight') {
                      event.preventDefault();
                      move(column, 1);
                    }
                  }}
                >
                  {columnHeadings[column]}
                </button>
              ) : (
                columnHeadings[column]
              )}
              {resizable && (
                <ColumnResizer
                  column={column}
                  width={widths[column]}
                  onResize={(width) => resize(column, width)}
                  onCommit={commitColumns}
                />
              )}
            </span>
          );
        })}
      </div>
      <div className="graph-viewport">
        <div className="graph-viewport-stage">
          <canvas
            ref={canvas}
            data-testid="commit-graph"
            aria-hidden="true"
            className="graph-canvas"
            style={{ left: canvasLeft, width: canvasWidth, height: bounds.height }}
          />
          <div
            id="commit-history"
            className="history-scroll"
            ref={viewport}
            role="grid"
            aria-label="Commit history"
            tabIndex={0}
            aria-describedby="history-commit-count"
            aria-rowcount={snapshot?.hasMore ? -1 : rows.length}
            aria-colcount={visible.length}
            aria-multiselectable="true"
            aria-activedescendant={activeVisible ? `commit-row-${focused}` : undefined}
            onKeyDown={keyDown}
            onScroll={(event) => {
              const element = event.currentTarget;
              setScroll({ top: element.scrollTop, left: element.scrollLeft });
              if (
                element.scrollTop > 0 &&
                element.scrollHeight - element.scrollTop - element.clientHeight < 280 &&
                !paging &&
                !busy &&
                !useRepository.getState().error
              )
                void useRepository.getState().loadMore();
            }}
          >
            <div
              className="history-space"
              style={{ height: virtual.getTotalSize(), minWidth: totalWidth }}
            >
              {virtualItems.map((item) => {
                const commit = rows[item.index]!;
                return (
                  <CommitRow
                    key={commit.oid}
                    commit={commit}
                    index={item.index}
                    start={item.start}
                    rowRefs={commitRefs?.get(commit.oid) ?? noRefs}
                    lane={layout[item.index]}
                    isSelected={selected.has(commit.oid)}
                    isDimmed={Boolean(matching && !matching.has(commit.oid))}
                    columns={columns}
                    visible={visible}
                    graphOffset={graphOffset}
                    showRefConnector={showRefConnector}
                    graphColors={graphColors}
                    onRowClick={handleRowClick}
                    onRowDoubleClick={handleRowDoubleClick}
                    onRowContextMenu={handleRowContextMenu}
                    onOpenRefs={handleOpenRefs}
                    onBadgeContextMenu={handleBadgeContextMenu}
                  />
                );
              })}
            </div>
            {!rows.length && (
              <p className="empty">
                No commits yet. This repository is ready for its first commit.
              </p>
            )}
          </div>
        </div>
        {showMinimap && (
          <GraphMinimap
            layout={layout}
            maxColumns={maxColumns}
            viewportHeight={bounds.height}
            scrollTop={scroll.top}
            colors={graphColors}
            accent={theme.colors.accent}
            selected={selected}
            matches={matching}
            onScrollTo={(top) => {
              if (viewport.current) viewport.current.scrollTop = top;
            }}
          />
        )}
      </div>
      <div className="history-bottom">
        <span>
          {selection.selected.length} selected · ↑↓ navigate · Shift+↑↓ ancestry · h HEAD · Enter
          details
        </span>
        {snapshot?.hasMore ? (
          <button
            disabled={!!paging || !!busy}
            onClick={() => void useRepository.getState().loadMore()}
          >
            {paging ? 'Loading…' : messages.loadMoreCommitsButton}
          </button>
        ) : (
          <span>End of history</span>
        )}
      </div>
      {references && references.repoId === repoId && (
        <CommitReferencesDialog
          key={references.oid}
          oid={references.oid}
          refs={commitRefs?.get(references.oid) ?? noRefs}
          close={closeReferences}
        />
      )}
      {refDialog && refDialog.repoId === repoId && (
        <ReferenceDialog
          action={refDialog.action}
          target={refDialog.target}
          reference={refDialog.reference}
          close={() => setRefDialog(undefined)}
        />
      )}
      {integrationDialog && integrationDialog.repoId === repoId && (
        <IntegrationDialog
          snapshot={integrationDialog.snapshot}
          state={integrationDialog.state}
          selected={integrationDialog.selected}
          initialKind={integrationDialog.initialKind}
          close={() => setIntegrationDialog(undefined)}
        />
      )}
      {resetDialog && resetDialog.repoId === repoId && (
        <ResetDialog
          snapshot={resetDialog.snapshot}
          selected={resetDialog.selected}
          initialMode={resetDialog.initialMode}
          close={() => setResetDialog(undefined)}
        />
      )}
      {rebaseDialog && rebaseDialog.repoId === repoId && (
        <RebaseDialog
          snapshot={rebaseDialog.snapshot}
          selected={rebaseDialog.selected}
          close={() => setRebaseDialog(undefined)}
        />
      )}
    </>
  );
}
