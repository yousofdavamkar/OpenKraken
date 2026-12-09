import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { paintGraph, ROW_HEIGHT, LANE_WIDTH, GRAPH_PADDING } from '@openkraken/graph/canvas';
import {
  locateRow,
  navigationTarget,
  refsByTarget,
  refNavigationTargets,
} from './history-model.js';
import { AuthorAvatar, useVisibleAvatars } from './avatars.js';
import { CommandButton } from './commands.js';
import { useRepository } from './store.js';
import { useTheme } from './theme.js';
import { CommitBadges, CommitReferencesDialog } from './commit-references.js';
import type { Ref } from '@openkraken/ipc-contract';
import {
  clampColumn,
  columnKeys,
  columnLabels,
  columnLimits,
  columnStep,
  defaultColumnWidths,
  gridColumns,
  loadColumnWidths,
  saveColumnWidths,
  totalColumnsWidth,
  type ColumnKey,
  type ColumnWidths,
} from './history-columns.js';
import { saveRepoPreference, useUserPreferences } from './user-preferences.js';
const noRefs: Ref[] = [];
const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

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
export function History() {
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
  const state = useRepository();
  const {
    snapshot,
    rows,
    layout,
    passages,
    maxColumns,
    query,
    matches,
    selection,
    paging,
    busy: active,
    syncing,
    searchResults,
    searching,
    searchTruncated,
  } = state;
  const busy = syncing ? undefined : active;
  const viewport = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [bounds, setBounds] = useState({ width: 500, height: 400 });
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [references, setReferences] = useState<{
    repoId: string;
    oid: string;
    opener: HTMLButtonElement;
  }>();
  useEffect(() => {
    setReferences((current) => (current?.repoId === snapshot?.repository.id ? current : undefined));
  }, [snapshot?.repository.id]);
  const closeReferences = () => {
    setReferences(undefined);
    if (references?.opener.isConnected) references.opener.focus({ preventScroll: true });
    else viewport.current?.focus({ preventScroll: true });
  };
  const repoId = snapshot?.repository.id;
  const userPreferences = useUserPreferences();
  const savedColumns = repoId ? userPreferences.repoPreferences[repoId]?.historyColumns : undefined;
  const [widths, setWidths] = useState<ColumnWidths>(defaultColumnWidths);
  const widthsRef = useRef(widths);
  const editedRepoRef = useRef<string | undefined>(undefined);
  const previousRepoRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (previousRepoRef.current !== repoId) {
      previousRepoRef.current = repoId;
      editedRepoRef.current = undefined;
    }
    if (!repoId) {
      widthsRef.current = defaultColumnWidths;
      setWidths(defaultColumnWidths);
      return;
    }
    if (editedRepoRef.current === repoId) return;
    if (savedColumns) {
      const next = { ...defaultColumnWidths };
      for (const key of columnKeys) {
        const value = savedColumns[key];
        if (typeof value === 'number' && Number.isFinite(value))
          next[key] = clampColumn(key, value);
      }
      widthsRef.current = next;
      setWidths(next);
      return;
    }
    const store = storage();
    const loaded = store ? loadColumnWidths(repoId, store) : defaultColumnWidths;
    widthsRef.current = loaded;
    setWidths(loaded);
  }, [repoId, savedColumns]);
  const resize = (column: ColumnKey, width: number) => {
    editedRepoRef.current = repoId;
    const next = { ...widthsRef.current, [column]: clampColumn(column, width) };
    widthsRef.current = next;
    setWidths(next);
  };
  const commitWidths = () => {
    if (!repoId) return;
    editedRepoRef.current = repoId;
    const current = widthsRef.current;
    const store = storage();
    if (store) saveColumnWidths(repoId, current, store);
    const patch = Object.fromEntries(
      columnKeys
        .filter((key) => current[key] !== defaultColumnWidths[key])
        .map((key) => [key, clampColumn(key, current[key])]),
    );
    void saveRepoPreference(repoId, {
      historyColumns: Object.keys(patch).length ? patch : null,
    }).catch(() => {});
  };
  const REFS_WIDTH = widths.refs;
  const graphWidth = Math.max(80, maxColumns * LANE_WIDTH + GRAPH_PADDING * 2);
  const totalWidth = totalColumnsWidth(widths, graphWidth);
  const columns = gridColumns(widths, graphWidth);
  // The Canvas covers only the graph column, which starts after the reference column.
  const graphScroll = Math.max(0, scroll.left - REFS_WIDTH);
  const canvasLeft = Math.max(0, REFS_WIDTH - scroll.left);
  const canvasWidth = Math.min(
    Math.max(0, bounds.width - canvasLeft),
    Math.max(0, graphWidth - graphScroll),
  );
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });
  useVisibleAvatars(virtual.getVirtualItems().map((item) => rows[item.index]!.author.email));
  const selected = useMemo(() => new Set(selection.selected), [selection.selected]);
  const matching = useMemo(() => (matches ? new Set(matches) : undefined), [matches]);
  const commitRefs = useMemo(
    () => (snapshot ? refsByTarget(snapshot.refs, snapshot.view) : undefined),
    [snapshot?.refs, snapshot?.view],
  );
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const update = () => setBounds({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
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
    if (focused >= 0) virtual.scrollToIndex(focused, { align: 'auto' });
  }, [focused, selection.focus, snapshot?.cursor]);
  function selectSearchResult(index: number) {
    if (index < 0) return;
    // A repeated selection keeps the same focus ID, so the focus effect will not scroll.
    if (index === focused) virtual.scrollToIndex(index, { align: 'auto' });
    state.select(rows[index]!.oid, 'single', index);
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!snapshot || event.nativeEvent.isComposing) return;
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
      state.setDetail(rows[focused]);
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
      void state.navigate(target);
    }
  }
  const activeVisible = virtual.getVirtualItems().some((item) => item.index === focused);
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
          aria-label="Search commits"
          placeholder="Search loaded history…"
          value={query}
          maxLength={200}
          onChange={(event) => void state.search(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return;
            if (event.key === 'Escape') {
              void state.search('');
              viewport.current?.focus();
            }
            if (event.key === 'Enter' && matches?.length) {
              selectSearchResult(rows.findIndex((row) => matching?.has(row.oid)));
              viewport.current?.focus();
            }
          }}
        />
        <span aria-live="polite">
          {query.trim() ? `${matches?.length ?? 0} loaded matches` : ''}
        </span>
        {query.trim() && (
          <button
            disabled={!!busy && !searching}
            onClick={() => void (searching ? state.cancelSearch() : state.searchAll())}
            onKeyDown={(event) => {
              if (event.repeat && event.key === 'Enter') event.preventDefault();
            }}
          >
            {searching ? 'Cancel search' : 'Search all history'}
          </button>
        )}
      </div>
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
                state.setDetail(commit);
                selectSearchResult(rows.findIndex((row) => row.oid === commit.oid));
              }}
            >
              <code>{commit.oid.slice(0, 8)}</code> {commit.summary}
            </button>
          ))}
        </div>
      )}
      <div
        className="column-head graph-columns"
        style={{
          gridTemplateColumns: columns,
          minWidth: totalWidth,
          transform: `translateX(${-scroll.left}px)`,
        }}
      >
        {(
          [
            ['refs', 'BRANCH / TAG'],
            [undefined, 'GRAPH'],
            ['commit', 'COMMIT'],
            [undefined, 'COMMIT MESSAGE'],
            ['author', 'AUTHOR'],
            ['date', 'DATE'],
          ] as const
        ).map(([column, label]) => (
          <span key={label} className="column-title">
            {label}
            {column && (
              <ColumnResizer
                column={column}
                width={widths[column]}
                onResize={(width) => resize(column, width)}
                onCommit={commitWidths}
              />
            )}
          </span>
        ))}
      </div>
      <div className="graph-viewport">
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
          aria-colcount={6}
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
              !state.error
            )
              void state.loadMore();
          }}
        >
          <div
            className="history-space"
            style={{ height: virtual.getTotalSize(), minWidth: totalWidth }}
          >
            {virtual.getVirtualItems().map((item) => {
              const commit = rows[item.index]!;
              const rowRefs = commitRefs?.get(commit.oid) ?? noRefs;
              const lane = layout[item.index];
              const connected = !!lane && (rowRefs.length > 0 || commit.isStash);
              return (
                <div
                  id={`commit-row-${item.index}`}
                  className={`commit-row graph-columns ${selected.has(commit.oid) ? 'selected' : ''} ${matching && !matching.has(commit.oid) ? 'dimmed' : ''}`}
                  key={commit.oid}
                  role="row"
                  aria-selected={selected.has(commit.oid)}
                  aria-rowindex={item.index + 1}
                  data-oid={commit.oid}
                  data-column={layout[item.index]?.column}
                  style={
                    {
                      transform: `translateY(${item.start}px)`,
                      gridTemplateColumns: columns,
                      '--lane': lane
                        ? graphColors[lane.colorIndex % graphColors.length]
                        : undefined,
                    } as CSSProperties
                  }
                  onClick={(event) => {
                    state.select(
                      commit.oid,
                      event.shiftKey
                        ? 'range'
                        : event.ctrlKey || event.metaKey
                          ? 'toggle'
                          : 'single',
                      item.index,
                    );
                    viewport.current?.focus({ preventScroll: true });
                  }}
                  onDoubleClick={() => state.setDetail(commit)}
                >
                  <span role="gridcell" className="commit-refs">
                    <CommitBadges
                      refs={rowRefs}
                      oid={commit.oid}
                      open={(opener) => {
                        if (snapshot)
                          setReferences({
                            repoId: snapshot.repository.id,
                            oid: commit.oid,
                            opener,
                          });
                      }}
                    />
                    {commit.isStash && <b className="badge">stash</b>}
                  </span>
                  <span role="gridcell" className="graph-description">
                    {connected && (
                      <span
                        className="ref-connector"
                        aria-hidden="true"
                        style={{
                          left: REFS_WIDTH - 6,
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
                  <code role="gridcell">
                    {commit.kind === 'commit' ? commit.oid.slice(0, 8) : commit.kind.toUpperCase()}
                  </code>
                  <span role="gridcell" className="commit-subject" title={commit.body}>
                    {commit.summary || '(empty message)'}
                  </span>
                  <span role="gridcell" className="author" title={commit.author.email}>
                    <AuthorAvatar name={commit.author.name} email={commit.author.email} />
                    {commit.author.name}
                  </span>
                  <time role="gridcell">
                    {commit.kind === 'commit'
                      ? dateFormatter.format(commit.author.time * 1000)
                      : ''}
                  </time>
                </div>
              );
            })}
          </div>
          {!rows.length && (
            <p className="empty">No commits yet. This repository is ready for its first commit.</p>
          )}
        </div>
      </div>
      <div className="history-bottom">
        <span>
          {selection.selected.length} selected · ↑↓ navigate · Shift+↑↓ ancestry · h HEAD · Enter
          details
        </span>
        {snapshot?.hasMore ? (
          <button disabled={!!paging || !!busy} onClick={() => void state.loadMore()}>
            {paging ? 'Loading…' : 'Load more commits'}
          </button>
        ) : (
          <span>End of history</span>
        )}
      </div>
      {references && references.repoId === snapshot?.repository.id && (
        <CommitReferencesDialog
          key={references.oid}
          oid={references.oid}
          refs={commitRefs?.get(references.oid) ?? noRefs}
          close={closeReferences}
        />
      )}
    </>
  );
}
