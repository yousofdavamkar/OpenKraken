import { useLayoutEffect, useRef } from 'react';
import type { GraphRow } from '@openkraken/graph';
import { ROW_HEIGHT, palette } from '@openkraken/graph/canvas';

export const MINIMAP_WIDTH = 64;
export const MIN_THUMB_HEIGHT = 18;
const MINIMAP_STORAGE_KEY = 'openkraken.history-minimap.v1';

export function loadMinimapVisible(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(MINIMAP_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMinimapVisible(
  visible: boolean,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
): boolean {
  try {
    if (visible) storage.setItem(MINIMAP_STORAGE_KEY, '1');
    else storage.removeItem(MINIMAP_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export interface MinimapMetrics {
  totalRows: number;
  rowHeight: number;
  viewportHeight: number;
  scrollTop: number;
  railHeight: number;
}

export interface MinimapThumb {
  top: number;
  height: number;
  maxScrollTop: number;
  trackRange: number;
}

export function minimapThumb(metrics: MinimapMetrics): MinimapThumb {
  const { totalRows, rowHeight, viewportHeight, scrollTop, railHeight } = metrics;
  const totalHeight = Math.max(0, totalRows * rowHeight);
  const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
  if (totalRows <= 0 || railHeight <= 0)
    return { top: 0, height: 0, maxScrollTop: 0, trackRange: 0 };
  if (maxScrollTop <= 0) return { top: 0, height: railHeight, maxScrollTop: 0, trackRange: 0 };
  const height = Math.min(
    railHeight,
    Math.max(MIN_THUMB_HEIGHT, (viewportHeight / totalHeight) * railHeight),
  );
  const trackRange = Math.max(0, railHeight - height);
  const progress = Math.min(1, Math.max(0, scrollTop / maxScrollTop));
  return { top: progress * trackRange, height, maxScrollTop, trackRange };
}

export function minimapScrollForY(y: number, metrics: MinimapMetrics): number {
  const thumb = minimapThumb(metrics);
  if (thumb.maxScrollTop <= 0 || thumb.trackRange <= 0) return 0;
  const desiredTop = Math.min(thumb.trackRange, Math.max(0, y - thumb.height / 2));
  return Math.round((desiredTop / thumb.trackRange) * thumb.maxScrollTop);
}

export function minimapDragScroll(
  startScrollTop: number,
  deltaY: number,
  metrics: MinimapMetrics,
): number {
  const thumb = minimapThumb(metrics);
  if (thumb.maxScrollTop <= 0 || thumb.trackRange <= 0) return 0;
  const next = startScrollTop + (deltaY / thumb.trackRange) * thumb.maxScrollTop;
  return Math.round(Math.min(thumb.maxScrollTop, Math.max(0, next)));
}

export function minimapKeyScroll(
  key: string,
  metrics: Pick<MinimapMetrics, 'totalRows' | 'rowHeight' | 'viewportHeight' | 'scrollTop'>,
): number | undefined {
  const totalHeight = Math.max(0, metrics.totalRows * metrics.rowHeight);
  const maxScrollTop = Math.max(0, totalHeight - metrics.viewportHeight);
  const lineStep = metrics.rowHeight * 3;
  const pageStep = Math.max(metrics.rowHeight, metrics.viewportHeight - metrics.rowHeight);
  if (key === 'ArrowDown') return Math.min(maxScrollTop, Math.round(metrics.scrollTop + lineStep));
  if (key === 'ArrowUp') return Math.max(0, Math.round(metrics.scrollTop - lineStep));
  if (key === 'PageDown') return Math.min(maxScrollTop, Math.round(metrics.scrollTop + pageStep));
  if (key === 'PageUp') return Math.max(0, Math.round(metrics.scrollTop - pageStep));
  if (key === 'Home') return 0;
  if (key === 'End') return maxScrollTop;
  return undefined;
}

export function paintMinimap(
  ctx: CanvasRenderingContext2D,
  rows: readonly GraphRow[],
  options: {
    width: number;
    height: number;
    maxColumns: number;
    dpr: number;
    colors?: readonly string[];
    accent?: string;
    selected?: ReadonlySet<string>;
    matches?: ReadonlySet<string>;
  },
) {
  const { width, height, dpr } = options;
  if (width <= 0 || height <= 0) return;
  const colors = options.colors?.length ? options.colors : palette;
  const pixelWidth = Math.ceil(width * dpr);
  const pixelHeight = Math.ceil(height * dpr);
  if (ctx.canvas.width !== pixelWidth) ctx.canvas.width = pixelWidth;
  if (ctx.canvas.height !== pixelHeight) ctx.canvas.height = pixelHeight;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!rows.length) return;

  const padX = 6;
  const matchGutter = 6;
  const usableWidth = Math.max(1, width - padX * 2 - matchGutter);
  const cols = Math.max(1, options.maxColumns);
  const stepX = cols <= 1 ? 0 : Math.min(7, usableWidth / (cols - 1));
  const xFor = (column: number) => padX + Math.min(column, cols - 1) * stepX;
  const yFor = (index: number) => ((index + 0.5) / rows.length) * height;
  const accent = options.accent ?? colors[0]!;

  const detailed = rows.length <= Math.ceil(height * 2);
  if (detailed) {
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const y = yFor(i);
      const nextY = i + 1 < rows.length ? yFor(i + 1) : height;
      const dimmed = !!options.matches && !options.matches.has(row.oid);
      ctx.globalAlpha = dimmed ? 0.22 : 0.85;
      for (const edge of row.edges) {
        if (edge.kind === 'pass') continue;
        const x1 = xFor(edge.from);
        const x2 = xFor(edge.to);
        const y1 =
          edge.kind === 'start' || edge.kind === 'merge-in' || edge.kind === 'branch-out'
            ? y
            : i > 0
              ? (yFor(i - 1) + y) / 2
              : 0;
        const y2 = edge.kind === 'end' ? y : (y + nextY) / 2;
        ctx.strokeStyle = colors[edge.colorIndex % colors.length]!;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.fillStyle = colors[row.colorIndex % colors.length]!;
      ctx.beginPath();
      ctx.arc(xFor(row.column), y, options.selected?.has(row.oid) ? 2.4 : 1.5, 0, Math.PI * 2);
      ctx.fill();
      if (options.selected?.has(row.oid)) {
        ctx.globalAlpha = 0.28;
        ctx.fillStyle = accent;
        ctx.fillRect(0, Math.max(0, y - 1.5), width, 3);
      }
      if (options.matches?.has(row.oid)) {
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = accent;
        ctx.fillRect(width - 4, Math.max(0, y - 1), 3, 2);
      }
    }
    ctx.globalAlpha = 1;
    return;
  }

  // Bounded O(height) bucketed overview for large repositories (12k+ commits).
  const buckets = Math.max(1, Math.ceil(height));
  const checkSelected = !!options.selected?.size;
  const checkMatches = !!options.matches;
  for (let py = 0; py < buckets; py++) {
    const start = Math.floor((py / buckets) * rows.length);
    const end = Math.max(start + 1, Math.floor(((py + 1) / buckets) * rows.length));
    const span = end - start;
    const stride = Math.max(1, Math.ceil(span / 8));
    let hasMatch = false;
    let hasSelected = false;
    if (checkSelected || checkMatches) {
      for (let i = start; i < end; i++) {
        const oid = rows[i]!.oid;
        if (checkMatches && options.matches!.has(oid)) hasMatch = true;
        if (checkSelected && options.selected!.has(oid)) hasSelected = true;
        if ((!checkMatches || hasMatch) && (!checkSelected || hasSelected)) break;
      }
    }
    const paintedCols = new Set<number>();
    for (let i = start; i < end; i += stride) {
      const row = rows[i]!;
      if (paintedCols.has(row.column)) continue;
      paintedCols.add(row.column);
      ctx.globalAlpha = checkMatches && !hasMatch ? 0.2 : 0.8;
      ctx.fillStyle = colors[row.colorIndex % colors.length]!;
      ctx.fillRect(Math.round(xFor(row.column)) - 1, py, 2.5, 1.5);
    }
    if (hasSelected) {
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = accent;
      ctx.fillRect(0, py, width, 2);
    }
    if (hasMatch) {
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = accent;
      ctx.fillRect(width - 4, py, 3, 2);
    }
  }
  ctx.globalAlpha = 1;
}

export function GraphMinimap({
  layout,
  maxColumns,
  viewportHeight,
  scrollTop,
  colors,
  accent,
  selected,
  matches,
  onScrollTo,
}: {
  layout: readonly GraphRow[];
  maxColumns: number;
  viewportHeight: number;
  scrollTop: number;
  colors: readonly string[];
  accent: string;
  selected?: ReadonlySet<string>;
  matches?: ReadonlySet<string>;
  onScrollTo: (scrollTop: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ startY: number; startScrollTop: number }>(undefined);
  const railHeight = Math.max(0, viewportHeight);
  const metrics: MinimapMetrics = {
    totalRows: layout.length,
    rowHeight: ROW_HEIGHT,
    viewportHeight,
    scrollTop,
    railHeight,
  };
  const thumb = minimapThumb(metrics);

  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    paintMinimap(ctx, layout, {
      width: MINIMAP_WIDTH,
      height: railHeight,
      maxColumns,
      dpr: devicePixelRatio,
      colors,
      accent,
      selected,
      matches,
    });
  }, [layout, railHeight, maxColumns, colors, accent, selected, matches]);

  const currentRow = layout.length
    ? Math.min(layout.length, Math.floor(scrollTop / ROW_HEIGHT) + 1)
    : 0;

  return (
    <div
      className="graph-minimap"
      data-testid="graph-minimap"
      role="slider"
      tabIndex={0}
      aria-label="Graph minimap"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={thumb.maxScrollTop}
      aria-valuenow={Math.round(Math.min(thumb.maxScrollTop, Math.max(0, scrollTop)))}
      aria-valuetext={
        layout.length
          ? `Row ${currentRow.toLocaleString()} of ${layout.length.toLocaleString()}`
          : 'Empty graph'
      }
      style={{ width: MINIMAP_WIDTH, height: railHeight }}
      onPointerDown={(event) => {
        if (event.button !== 0 || thumb.maxScrollTop <= 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        const rect = event.currentTarget.getBoundingClientRect();
        const localY = event.clientY - rect.top;
        const onThumb = localY >= thumb.top && localY <= thumb.top + thumb.height;
        if (onThumb) {
          drag.current = { startY: event.clientY, startScrollTop: scrollTop };
        } else {
          const next = minimapScrollForY(localY, metrics);
          onScrollTo(next);
          drag.current = { startY: event.clientY, startScrollTop: next };
        }
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        onScrollTo(
          minimapDragScroll(
            drag.current.startScrollTop,
            event.clientY - drag.current.startY,
            metrics,
          ),
        );
      }}
      onPointerUp={() => {
        drag.current = undefined;
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
      onKeyDown={(event) => {
        const next = minimapKeyScroll(event.key, metrics);
        if (next === undefined) return;
        event.preventDefault();
        onScrollTo(next);
      }}
    >
      <canvas
        ref={canvas}
        aria-hidden="true"
        className="graph-minimap-canvas"
        style={{ width: MINIMAP_WIDTH, height: railHeight }}
      />
      {thumb.height > 0 && (
        <div
          className="graph-minimap-thumb"
          data-testid="graph-minimap-thumb"
          aria-hidden="true"
          style={{ transform: `translateY(${thumb.top}px)`, height: thumb.height }}
        />
      )}
    </div>
  );
}
