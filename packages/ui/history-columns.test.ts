import { expect, test } from 'vitest';
import {
  clampColumn,
  defaultColumnLayout,
  defaultColumnOrder,
  defaultColumnWidths,
  graphColumnOffset,
  gridColumns,
  hasRefConnector,
  isDefaultColumnLayout,
  loadColumnLayout,
  loadColumnWidths,
  moveColumn,
  reorderColumn,
  saveColumnLayout,
  saveColumnWidths,
  toggleColumnVisibility,
  totalColumnsWidth,
  visibleColumns,
} from './src/history-columns.js';

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
const repo = 'a'.repeat(64);

test('defaults reproduce the previous fixed layout', () => {
  expect(gridColumns(defaultColumnWidths, 100)).toBe(
    '130px 100px 80px minmax(160px, 1fr) 130px 90px',
  );
  expect(totalColumnsWidth(defaultColumnWidths, 100)).toBe(130 + 100 + 470);
  expect(graphColumnOffset(defaultColumnOrder, defaultColumnWidths, 100, 900)).toBe(130);
  expect(hasRefConnector(defaultColumnOrder)).toBe(true);
});

test('widths round-trip per repository, clamp to limits and store only changes', () => {
  const storage = memory();
  expect(loadColumnWidths(repo, storage)).toEqual(defaultColumnWidths);
  expect(saveColumnWidths(repo, { ...defaultColumnWidths, author: 241.6 }, storage)).toBe(true);
  expect(JSON.parse(storage.values.get(`openkraken.history-columns.v1.${repo}`)!)).toEqual({
    author: 242,
  });
  expect(loadColumnWidths(repo, storage).author).toBe(242);
  expect(loadColumnWidths('b'.repeat(64), storage)).toEqual(defaultColumnWidths);
  saveColumnWidths(repo, defaultColumnWidths, storage);
  expect(storage.values.size).toBe(0);
  expect(clampColumn('commit', 5)).toBe(56);
  expect(clampColumn('refs', 9000)).toBe(480);
});

test('damaged or unavailable storage falls back to defaults', () => {
  const storage = memory();
  for (const raw of ['{', '[1]', '"x"', '{"refs":"wide","date":1e9,"commit":-4}']) {
    storage.values.set(`openkraken.history-columns.v1.${repo}`, raw);
    const widths = loadColumnWidths(repo, storage);
    expect(widths.refs).toBe(130);
    if (raw.includes('date')) expect(widths).toMatchObject({ date: 320, commit: 56 });
  }
  const failing = {
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {},
  };
  expect(saveColumnWidths(repo, { ...defaultColumnWidths, date: 100 }, failing)).toBe(false);
});

test('column order and visibility persist per repository and reset removes stored state', () => {
  const storage = memory();
  const initial = defaultColumnLayout();
  expect(isDefaultColumnLayout(initial)).toBe(true);

  const reordered = {
    ...toggleColumnVisibility(initial, 'date'),
    order: reorderColumn(initial.order, 'author', 'commit'),
    widths: { ...initial.widths, author: 185 },
  };
  expect(reordered.order).toEqual(['refs', 'graph', 'author', 'commit', 'message', 'date']);
  expect(reordered.hidden).toEqual(['date']);
  expect(isDefaultColumnLayout(reordered)).toBe(false);

  expect(saveColumnLayout(repo, reordered, storage)).toBe(true);
  expect(loadColumnLayout(repo, storage)).toEqual(reordered);
  expect(loadColumnLayout('b'.repeat(64), storage)).toEqual(defaultColumnLayout());

  expect(visibleColumns(reordered)).toEqual(['refs', 'graph', 'author', 'commit', 'message']);
  expect(gridColumns(reordered.widths, 100, reordered)).toBe(
    '130px 100px 185px 80px minmax(160px, 1fr)',
  );
  expect(totalColumnsWidth(reordered.widths, 100, reordered)).toBe(130 + 100 + 185 + 80 + 160 + 10);

  saveColumnLayout(repo, defaultColumnLayout(), storage);
  expect(storage.values.size).toBe(0);
});

test('damaged order or illegal hidden columns fall back safely without hiding graph or message', () => {
  const storage = memory();
  storage.values.set(
    `openkraken.history-columns.v1.${repo}`,
    JSON.stringify({
      order: ['graph', 'graph', 'commit'],
      hidden: ['graph', 'message', 'date', 'unknown', 'date'],
    }),
  );
  const loaded = loadColumnLayout(repo, storage);
  expect(loaded.order).toEqual(defaultColumnOrder);
  expect(loaded.hidden).toEqual(['date']);
  expect(visibleColumns(loaded)).toEqual(['refs', 'graph', 'commit', 'message', 'author']);
});

test('keyboard move skips hidden neighbors and graph offset tracks columns before graph', () => {
  // Hide author: visible order is [refs, graph, commit, message, date].
  const movedLeft = moveColumn(defaultColumnOrder, ['author'], 'date', -1);
  expect(visibleColumns({ order: movedLeft, hidden: ['author'] })).toEqual([
    'refs',
    'graph',
    'commit',
    'date',
    'message',
  ]);
  // Moving refs right swaps past graph so graph becomes first.
  const graphFirst = moveColumn(defaultColumnOrder, [], 'refs', 1);
  expect(graphFirst).toEqual(['graph', 'refs', 'commit', 'message', 'author', 'date']);
  expect(graphColumnOffset(graphFirst, defaultColumnWidths, 100, 900)).toBe(0);
  expect(hasRefConnector(graphFirst)).toBe(false);

  // Hiding refs moves graph to offset 0 and omits ref connector.
  const withoutRefs = visibleColumns({ order: defaultColumnOrder, hidden: ['refs'] });
  expect(withoutRefs[0]).toBe('graph');
  expect(graphColumnOffset(withoutRefs, defaultColumnWidths, 100, 900)).toBe(0);
  expect(hasRefConnector(withoutRefs)).toBe(false);

  // Graph itself does not move via moveColumn or reorderColumn.
  expect(moveColumn(defaultColumnOrder, [], 'graph', 1)).toEqual(defaultColumnOrder);
  expect(reorderColumn(defaultColumnOrder, 'graph', 'date')).toEqual(defaultColumnOrder);

  // When message is moved before graph, graph offset accounts for the flexible track width.
  const messageFirst = reorderColumn(defaultColumnOrder, 'message', 'refs');
  expect(messageFirst).toEqual(['message', 'refs', 'graph', 'commit', 'author', 'date']);
  expect(graphColumnOffset(messageFirst, defaultColumnWidths, 100, 900)).toBe(
    900 - (130 + 100 + 80 + 130 + 90) + 130,
  );
  expect(hasRefConnector(messageFirst)).toBe(true);
});
