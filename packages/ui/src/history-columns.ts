/** Resizable, reorderable and toggleable commit history columns. Graph and message stay visible. */
export const allColumnKeys = ['refs', 'graph', 'commit', 'message', 'author', 'date'] as const;
export type HistoryColumnKey = (typeof allColumnKeys)[number];
export const columnKeys = ['refs', 'commit', 'author', 'date'] as const;
export type ColumnKey = (typeof columnKeys)[number];
export type ColumnWidths = Record<ColumnKey, number>;
export interface ColumnLayout {
  widths: ColumnWidths;
  order: HistoryColumnKey[];
  hidden: ColumnKey[];
}

export const defaultColumnOrder: readonly HistoryColumnKey[] = [
  'refs',
  'graph',
  'commit',
  'message',
  'author',
  'date',
];

export const columnLabels: Record<ColumnKey, string> = {
  refs: 'Branch / tag',
  commit: 'Commit',
  author: 'Author',
  date: 'Date',
};
export const allColumnLabels: Record<HistoryColumnKey, string> = {
  refs: 'Branch / tag',
  graph: 'Graph',
  commit: 'Commit',
  message: 'Commit message',
  author: 'Author',
  date: 'Date',
};
export const columnHeadings: Record<HistoryColumnKey, string> = {
  refs: 'BRANCH / TAG',
  graph: 'GRAPH',
  commit: 'COMMIT',
  message: 'COMMIT MESSAGE',
  author: 'AUTHOR',
  date: 'DATE',
};

export const defaultColumnWidths: ColumnWidths = { refs: 130, commit: 80, author: 130, date: 90 };
export const columnLimits: Record<ColumnKey, { min: number; max: number }> = {
  refs: { min: 60, max: 480 },
  commit: { min: 56, max: 240 },
  author: { min: 60, max: 480 },
  date: { min: 60, max: 320 },
};
export const messageMinWidth = 160;
/** Keyboard resizing moves a column edge by this many pixels; Shift moves it further. */
export const columnStep = 10;

export function isColumnKey(value: unknown): value is ColumnKey {
  return typeof value === 'string' && (columnKeys as readonly string[]).includes(value);
}

export function isHistoryColumnKey(value: unknown): value is HistoryColumnKey {
  return typeof value === 'string' && (allColumnKeys as readonly string[]).includes(value);
}

export function isReorderableColumn(key: HistoryColumnKey): boolean {
  return key !== 'graph';
}

export function defaultColumnLayout(): ColumnLayout {
  return {
    widths: { ...defaultColumnWidths },
    order: [...defaultColumnOrder],
    hidden: [],
  };
}

export function clampColumn(key: ColumnKey, width: number) {
  const { min, max } = columnLimits[key];
  return Math.round(Math.min(max, Math.max(min, width)));
}

function sameOrder(a: readonly HistoryColumnKey[], b: readonly HistoryColumnKey[]) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function normalizeOrder(raw: unknown): HistoryColumnKey[] {
  if (!Array.isArray(raw) || raw.length !== allColumnKeys.length) return [...defaultColumnOrder];
  const seen = new Set<HistoryColumnKey>();
  const normalized: HistoryColumnKey[] = [];
  for (const item of raw) {
    if (!isHistoryColumnKey(item) || seen.has(item)) return [...defaultColumnOrder];
    seen.add(item);
    normalized.push(item);
  }
  return normalized;
}

function normalizeHidden(raw: unknown): ColumnKey[] {
  if (!Array.isArray(raw)) return [];
  const hidden = new Set<ColumnKey>();
  for (const item of raw) if (isColumnKey(item)) hidden.add(item);
  return columnKeys.filter((key) => hidden.has(key));
}

export function isDefaultColumnLayout(layout: ColumnLayout): boolean {
  return (
    columnKeys.every((key) => clampColumn(key, layout.widths[key]) === defaultColumnWidths[key]) &&
    sameOrder(layout.order, defaultColumnOrder) &&
    layout.hidden.length === 0
  );
}

export function visibleColumns(layout?: {
  order: readonly HistoryColumnKey[];
  hidden: readonly ColumnKey[];
}): HistoryColumnKey[] {
  const order = layout ? normalizeOrder(layout.order) : [...defaultColumnOrder];
  const hidden = new Set(layout ? normalizeHidden(layout.hidden) : []);
  return order.filter((key) => !isColumnKey(key) || !hidden.has(key));
}

export function toggleColumnVisibility(layout: ColumnLayout, key: ColumnKey): ColumnLayout {
  const hidden = new Set(layout.hidden);
  if (!hidden.delete(key)) hidden.add(key);
  return {
    ...layout,
    hidden: columnKeys.filter((item) => hidden.has(item)),
  };
}

export function moveColumn(
  order: readonly HistoryColumnKey[],
  hidden: readonly ColumnKey[],
  column: HistoryColumnKey,
  direction: -1 | 1,
): HistoryColumnKey[] {
  if (!isReorderableColumn(column)) return [...order];
  const normalized = normalizeOrder(order);
  const visible = visibleColumns({ order: normalized, hidden: [...hidden] });
  const currentIndex = visible.indexOf(column);
  const nextIndex = currentIndex + direction;
  if (currentIndex < 0 || nextIndex < 0 || nextIndex >= visible.length) return normalized;
  const neighbor = visible[nextIndex]!;
  const without = normalized.filter((item) => item !== column);
  const neighborIndex = without.indexOf(neighbor);
  without.splice(direction < 0 ? neighborIndex : neighborIndex + 1, 0, column);
  return without;
}

export function reorderColumn(
  order: readonly HistoryColumnKey[],
  source: HistoryColumnKey,
  target: HistoryColumnKey,
): HistoryColumnKey[] {
  const normalized = normalizeOrder(order);
  if (!isReorderableColumn(source) || source === target) return normalized;
  const sourceIndex = normalized.indexOf(source);
  const targetIndex = normalized.indexOf(target);
  if (sourceIndex < 0 || targetIndex < 0) return normalized;
  const next = [...normalized];
  next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, source);
  return next;
}

const storageKey = (repoId: string) => `openkraken.history-columns.v1.${repoId}`;

/** Reads saved widths, column order, and visibility. Missing or damaged fields fall back cleanly. */
export function loadColumnLayout(repoId: string, storage: Pick<Storage, 'getItem'>): ColumnLayout {
  let saved: unknown;
  try {
    saved = JSON.parse(storage.getItem(storageKey(repoId)) ?? 'null');
  } catch {
    saved = null;
  }
  const layout = defaultColumnLayout();
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    const record = saved as Record<string, unknown>;
    for (const key of columnKeys) {
      const value = record[key];
      if (typeof value === 'number' && Number.isFinite(value))
        layout.widths[key] = clampColumn(key, value);
    }
    if ('order' in record) layout.order = normalizeOrder(record.order);
    if ('hidden' in record) layout.hidden = normalizeHidden(record.hidden);
  }
  return layout;
}

/** Saves only fields that differ from defaults; returns false when storage is unavailable. */
export function saveColumnLayout(
  repoId: string,
  layout: ColumnLayout,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
) {
  const payload: Record<string, unknown> = {};
  for (const key of columnKeys) {
    const width = clampColumn(key, layout.widths[key]);
    if (width !== defaultColumnWidths[key]) payload[key] = width;
  }
  const order = normalizeOrder(layout.order);
  if (!sameOrder(order, defaultColumnOrder)) payload.order = order;
  const hidden = normalizeHidden(layout.hidden);
  if (hidden.length) payload.hidden = hidden;
  try {
    if (Object.keys(payload).length) storage.setItem(storageKey(repoId), JSON.stringify(payload));
    else storage.removeItem(storageKey(repoId));
    return true;
  } catch {
    return false;
  }
}

/** Reads saved widths. Missing, damaged or out-of-range values fall back per column. */
export function loadColumnWidths(repoId: string, storage: Pick<Storage, 'getItem'>): ColumnWidths {
  return loadColumnLayout(repoId, storage).widths;
}

/** Saves only columns that differ from their defaults; returns false when storage is unavailable. */
export function saveColumnWidths(
  repoId: string,
  widths: ColumnWidths,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
) {
  return saveColumnLayout(repoId, { widths, order: [...defaultColumnOrder], hidden: [] }, storage);
}

/** The CSS grid template shared by the column head and every row. */
export function gridColumns(
  widths: ColumnWidths,
  graphWidth: number,
  layout?: { order: readonly HistoryColumnKey[]; hidden: readonly ColumnKey[] },
) {
  return visibleColumns(layout)
    .map((key) =>
      key === 'graph'
        ? `${graphWidth}px`
        : key === 'message'
          ? `minmax(${messageMinWidth}px, 1fr)`
          : `${widths[key]}px`,
    )
    .join(' ');
}

export function totalColumnsWidth(
  widths: ColumnWidths,
  graphWidth: number,
  layout?: { order: readonly HistoryColumnKey[]; hidden: readonly ColumnKey[] },
) {
  // Includes the row's 10 px horizontal padding.
  return (
    visibleColumns(layout).reduce(
      (sum, key) =>
        sum + (key === 'graph' ? graphWidth : key === 'message' ? messageMinWidth : widths[key]),
      0,
    ) + 10
  );
}

/** Exact pixel offset of the graph column from the left edge of the scrolling row. */
export function graphColumnOffset(
  visible: readonly HistoryColumnKey[],
  widths: ColumnWidths,
  graphWidth: number,
  viewportWidth: number,
) {
  const graphIndex = visible.indexOf('graph');
  if (graphIndex <= 0) return 0;
  let fixedBefore = 0;
  let hasMessageBefore = false;
  for (let i = 0; i < graphIndex; i++) {
    const key = visible[i]!;
    if (key === 'message') hasMessageBefore = true;
    else if (key !== 'graph') fixedBefore += widths[key];
  }
  if (!hasMessageBefore) return fixedBefore;
  const fixedTotal = visible.reduce(
    (sum, key) => sum + (key === 'graph' ? graphWidth : key === 'message' ? 0 : widths[key]),
    0,
  );
  const rowWidth = Math.max(viewportWidth, fixedTotal + messageMinWidth + 10);
  const messageWidth = Math.max(messageMinWidth, rowWidth - fixedTotal);
  return fixedBefore + messageWidth;
}

/** The lane-to-badge connector renders only when Branch/tag immediately precedes Graph. */
export function hasRefConnector(visible: readonly HistoryColumnKey[]): boolean {
  const graphIndex = visible.indexOf('graph');
  return graphIndex > 0 && visible[graphIndex - 1] === 'refs';
}
