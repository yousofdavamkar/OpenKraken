import { expect, test, vi } from 'vitest';
import type { GraphRow } from '@openkraken/graph';
import {
  loadMinimapVisible,
  MIN_THUMB_HEIGHT,
  minimapDragScroll,
  minimapKeyScroll,
  minimapScrollForY,
  minimapThumb,
  paintMinimap,
  saveMinimapVisible,
} from './src/graph-minimap.js';

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

function makeRows(count: number): GraphRow[] {
  return Array.from({ length: count }, (_, index) => ({
    oid: index.toString(16).padStart(40, '0'),
    rowIndex: index,
    column: index % 3,
    colorIndex: index % 4,
    edges:
      index + 1 < count
        ? [
            {
              from: index % 3,
              to: (index + 1) % 3,
              colorIndex: index % 4,
              kind: 'start',
              dashed: false,
              target: (index + 1).toString(16).padStart(40, '0'),
            },
          ]
        : [],
  }));
}

function mockCanvasContext() {
  const calls: string[] = [];
  const canvas = { width: 0, height: 0 };
  const ctx = {
    canvas,
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    strokeStyle: '',
    fillStyle: '',
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(() => calls.push('stroke')),
    arc: vi.fn(),
    fill: vi.fn(() => calls.push('fill')),
    fillRect: vi.fn(() => calls.push('fillRect')),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, raw: ctx, canvas, calls };
}

test('minimap visibility defaults to false and persists cleanly', () => {
  const storage = memory();
  expect(loadMinimapVisible(storage)).toBe(false);
  expect(saveMinimapVisible(true, storage)).toBe(true);
  expect(loadMinimapVisible(storage)).toBe(true);
  expect(saveMinimapVisible(false, storage)).toBe(true);
  expect(loadMinimapVisible(storage)).toBe(false);
  expect(storage.values.size).toBe(0);

  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  expect(loadMinimapVisible(broken)).toBe(false);
  expect(saveMinimapVisible(true, broken)).toBe(false);
});

test('minimapThumb scales, clamps minimum height on 12k rows, and tracks scroll position', () => {
  expect(
    minimapThumb({
      totalRows: 0,
      rowHeight: 28,
      viewportHeight: 400,
      scrollTop: 0,
      railHeight: 400,
    }),
  ).toEqual({ top: 0, height: 0, maxScrollTop: 0, trackRange: 0 });

  expect(
    minimapThumb({
      totalRows: 5,
      rowHeight: 28,
      viewportHeight: 400,
      scrollTop: 0,
      railHeight: 400,
    }),
  ).toEqual({ top: 0, height: 400, maxScrollTop: 0, trackRange: 0 });

  const largeTop = minimapThumb({
    totalRows: 12000,
    rowHeight: 28,
    viewportHeight: 400,
    scrollTop: 0,
    railHeight: 400,
  });
  expect(largeTop.height).toBe(MIN_THUMB_HEIGHT);
  expect(largeTop.top).toBe(0);
  expect(largeTop.maxScrollTop).toBe(12000 * 28 - 400);

  const largeBottom = minimapThumb({
    totalRows: 12000,
    rowHeight: 28,
    viewportHeight: 400,
    scrollTop: largeTop.maxScrollTop,
    railHeight: 400,
  });
  expect(largeBottom.top).toBeCloseTo(400 - MIN_THUMB_HEIGHT, 4);
});

test('pointer click, drag, and keyboard navigation compute bounded scroll positions', () => {
  const metrics = {
    totalRows: 1000,
    rowHeight: 28,
    viewportHeight: 400,
    scrollTop: 0,
    railHeight: 400,
  };
  const maxScroll = 1000 * 28 - 400;
  expect(minimapScrollForY(0, metrics)).toBe(0);
  expect(minimapScrollForY(400, metrics)).toBe(maxScroll);
  expect(minimapScrollForY(200, metrics)).toBe(Math.round(maxScroll / 2));

  expect(minimapDragScroll(0, 5000, metrics)).toBe(maxScroll);
  expect(minimapDragScroll(maxScroll, -5000, metrics)).toBe(0);
  expect(minimapDragScroll(0, (400 - MIN_THUMB_HEIGHT) / 2, metrics)).toBe(
    Math.round(maxScroll / 2),
  );

  expect(minimapKeyScroll('ArrowDown', metrics)).toBe(84);
  expect(minimapKeyScroll('ArrowUp', { ...metrics, scrollTop: 100 })).toBe(16);
  expect(minimapKeyScroll('ArrowUp', metrics)).toBe(0);
  expect(minimapKeyScroll('PageDown', metrics)).toBe(372);
  expect(minimapKeyScroll('PageUp', { ...metrics, scrollTop: 500 })).toBe(128);
  expect(minimapKeyScroll('End', metrics)).toBe(maxScroll);
  expect(minimapKeyScroll('Home', { ...metrics, scrollTop: 1200 })).toBe(0);
  expect(minimapKeyScroll('KeyA', metrics)).toBeUndefined();
});

test('paintMinimap renders detailed small graphs and bounded bucketed 12k-row graphs', () => {
  const small = mockCanvasContext();
  const smallRows = makeRows(12);
  paintMinimap(small.ctx, smallRows, {
    width: 64,
    height: 300,
    maxColumns: 3,
    dpr: 2,
    selected: new Set([smallRows[0]!.oid]),
    matches: new Set([smallRows[2]!.oid]),
  });
  expect(small.canvas).toEqual({ width: 128, height: 600 });
  expect(small.raw.fill).toHaveBeenCalledTimes(12);
  expect(small.raw.stroke).toHaveBeenCalled();
  expect(small.raw.fillRect).toHaveBeenCalled();

  const large = mockCanvasContext();
  const largeRows = makeRows(12000);
  paintMinimap(large.ctx, largeRows, {
    width: 64,
    height: 400,
    maxColumns: 3,
    dpr: 1,
    selected: new Set([largeRows[100]!.oid]),
    matches: new Set([largeRows[500]!.oid]),
  });
  expect(large.canvas).toEqual({ width: 64, height: 400 });
  // Bucketed rendering stays bounded (<= 400 * 10 rects instead of 12,000+ draws).
  expect(large.raw.fillRect.mock.calls.length).toBeGreaterThan(400);
  expect(large.raw.fillRect.mock.calls.length).toBeLessThan(4000);
});
