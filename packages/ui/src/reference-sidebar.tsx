import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react';
import { defaultRangeExtractor, measureElement, useVirtualizer } from '@tanstack/react-virtual';
import type { Ref, Snapshot, WorkingState } from '@openkraken/ipc-contract';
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
import { RefControls } from './ref-controls.js';
import {
  executeReference,
  ReferenceActions,
  ReferenceDialog,
  type ReferenceReview,
} from './references.js';
import { referenceDragProps } from './reference-drop.js';
import { blockStart, blockLength, groupReferences, referenceGroups } from './reference-list.js';
import { useRepository } from './store.js';
import { useMessages } from './messages.js';

// Estimates match the one-line rows and collapsible headings; measured heights replace them.
const headingHeightEstimate = 28;
const rowHeightEstimate = 26;
type ReviewHandler = (review: ReferenceReview) => void;
type ReferenceMenuHandler = (reference: Ref, point?: MenuPoint) => void;
type Collapse = { collapsed: ReadonlySet<Ref['kind']>; toggle: (kind: Ref['kind']) => void };

function ReferenceRow({
  reference,
  snapshot,
  busy,
  onReview,
  onContextMenu,
}: {
  onReview: ReviewHandler;
  onContextMenu: ReferenceMenuHandler;
  reference: Ref;
  snapshot: Snapshot;
  busy: boolean;
}) {
  return (
    <div
      className={`ref ${reference.isHead ? 'current' : ''} ${snapshot.view.hiddenRefs.includes(reference.name) ? 'hidden-ref' : ''}`}
      data-reference-name={reference.name}
      {...referenceDragProps(reference, snapshot.repository.id, busy)}
      title={`${reference.name}\n${reference.target}`}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(reference, pointerMenuPoint(event));
      }}
      onKeyDown={(event) => {
        if (!isContextMenuKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        onContextMenu(reference, elementMenuPoint(event.currentTarget));
      }}
    >
      <div className="ref-label">
        <span>
          {reference.isHead ? '● ' : ''}
          {reference.shortName}
        </span>
        {reference.upstream && (
          <small>
            {reference.upstream.gone
              ? 'gone'
              : `↑${reference.upstream.ahead} ↓${reference.upstream.behind}`}
          </small>
        )}
      </div>
      <div className="ref-actions">
        <RefControls reference={reference} />
        <ReferenceActions reference={reference} onReview={onReview} />
      </div>
    </div>
  );
}

function SectionHeading({
  kind,
  title,
  count,
  collapse,
}: {
  kind: Ref['kind'];
  title: string;
  count: number;
  collapse: Collapse;
}) {
  // The heading is named by its title; the toggle also reads out the count.
  return (
    <h3 className="ref-section-heading" aria-label={title}>
      <button
        type="button"
        aria-expanded={!collapse.collapsed.has(kind)}
        onClick={() => collapse.toggle(kind)}
      >
        {title}
        <span className="ref-section-count">{count.toLocaleString()}</span>
      </button>
    </h3>
  );
}

function VirtualReferences({
  snapshot,
  busy,
  reviewedName,
  onFilterFocus,
  onReview,
  onContextMenu,
  collapse,
}: {
  snapshot: Snapshot;
  busy: boolean;
  reviewedName?: string;
  onFilterFocus: () => void;
  onReview: ReviewHandler;
  onContextMenu: ReferenceMenuHandler;
  collapse: Collapse;
}) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const list = useMemo(
    () => groupReferences(snapshot.refs, query, collapse.collapsed),
    [snapshot.refs, query, collapse.collapsed],
  );
  const retain = reviewedName ?? focused;
  const focusedBlock = useMemo(() => (retain ? list.focusedBlock(retain) : -1), [list, retain]);
  const listGenRef = useRef(0);
  const prevListRef = useRef(list);
  if (prevListRef.current !== list) {
    prevListRef.current = list;
    listGenRef.current++;
  }
  const listKeyBase = listGenRef.current * 1048576;
  const getItemKey = useCallback((index: number) => listKeyBase + index, [listKeyBase]);
  const estimatedHeights = useRef(new Map<Ref['kind'], number>());
  const estimateBlockSize = useCallback(
    (index: number) => {
      const section = list.section(index)!;
      if (section.collapsed) return headingHeightEstimate;
      const rowHeight = estimatedHeights.current.size
        ? (estimatedHeights.current.get(section.kind) ?? rowHeightEstimate)
        : rowHeightEstimate;
      const heading = index === section.firstBlock && section.title ? headingHeightEstimate : 0;
      return heading + blockLength(section, index) * rowHeight;
    },
    [list],
  );
  const measureBlockElement = useCallback(
    (
      element: Element,
      entry: ResizeObserverEntry | undefined,
      instance: Parameters<typeof measureElement>[2],
    ) => {
      const index = instance.indexFromElement(element);
      // Avoid forcing a synchronous reflow during React commit when ResizeObserver will
      // deliver borderBoxSize from the browser's single layout pass before paint.
      if (!entry && typeof ResizeObserver !== 'undefined') {
        return (
          instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? estimateBlockSize(index)
        );
      }
      const height = measureElement(element, entry, instance);
      const section = list.section(index);
      if (section && height > 0) {
        const heading = index === section.firstBlock && section.title ? headingHeightEstimate : 0;
        const refHeight = (height - heading) / blockLength(section, index);
        if (!section.collapsed && refHeight > 0)
          estimatedHeights.current.set(section.kind, refHeight);
      }
      return height;
    },
    [estimateBlockSize, list],
  );
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const base = defaultRangeExtractor(range);
      if (focusedBlock < 0 || base.includes(focusedBlock)) return base;
      return [...base, focusedBlock].sort((a, b) => a - b);
    },
    [focusedBlock],
  );
  const initialRect = useMemo(
    () => ({
      width: 240,
      height: typeof window !== 'undefined' ? Math.max(320, window.innerHeight - 280) : 520,
    }),
    [],
  );
  const virtual = useVirtualizer({
    count: list.blocks,
    getScrollElement: () => scroll.current,
    getItemKey,
    estimateSize: estimateBlockSize,
    measureElement: measureBlockElement,
    initialRect,
    overscan: 1,
    // A focused action or its modal must survive scrolling offscreen.
    rangeExtractor,
  });
  // One element measures all grid rows in a block. The controls share a parent
  // so React can preserve focus when a ref moves to another block.
  const cells: ReactElement[] = [];
  let track = 1;
  let previousEnd = 0;
  for (const item of virtual.getVirtualItems()) {
    const gap = item.start - previousEnd;
    if (gap > 0) {
      cells.push(
        <div
          key={'gap-' + item.key}
          aria-hidden="true"
          style={{ gridRow: track++, height: gap }}
        />,
      );
    }
    const firstTrack = track;
    const section = list.section(item.index)!;
    const start = blockStart(section, item.index);
    const end = start + blockLength(section, item.index);
    if (item.index === section.firstBlock && section.title)
      cells.push(
        <div key={section.title} style={{ gridRow: track++ }}>
          <SectionHeading
            kind={section.kind}
            title={section.title}
            count={section.total}
            collapse={collapse}
          />
        </div>,
      );
    for (let index = start; index < end; index++) {
      const reference = list.refs[index]!;
      cells.push(
        <div
          key={reference.name}
          style={{ gridRow: track++ }}
          role="listitem"
          aria-posinset={section.firstPosition + index - section.from}
          aria-setsize={list.listed}
        >
          <ReferenceRow
            reference={reference}
            snapshot={snapshot}
            busy={busy}
            onReview={onReview}
            onContextMenu={onContextMenu}
          />
        </div>,
      );
    }
    cells.push(
      <div
        key={'measure-' + item.key}
        aria-hidden="true"
        ref={virtual.measureElement}
        data-index={item.index}
        style={{ gridRow: firstTrack + ' / ' + track, pointerEvents: 'none' }}
      />,
    );
    previousEnd = item.end;
  }
  return (
    <>
      <label className="reference-filter">
        Filter references
        <input
          value={query}
          onFocus={onFilterFocus}
          maxLength={1000}
          onChange={(event) => {
            setQuery(event.target.value);
            scroll.current?.scrollTo(0, 0);
          }}
        />
      </label>
      <p className="reference-match-count" role="status">
        {list.count.toLocaleString()} matching references
      </p>
      <div
        className="reference-scroll"
        ref={scroll}
        role="list"
        aria-label="Reference list"
        tabIndex={0}
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) {
            const row = event.target.closest<HTMLElement>('[data-reference-name]');
            setFocused(row?.dataset.referenceName);
          }
        }}
        onBlurCapture={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          )
            setFocused(undefined);
        }}
      >
        <div className="reference-grid" style={{ height: virtual.getTotalSize() }}>
          {cells}
        </div>
      </div>
    </>
  );
}

export function ReferenceSidebar() {
  const snapshot = useRepository((s) => s.snapshot);
  const busy = useRepository((s) => !!s.busy && !s.syncing);
  return (
    snapshot && <RepositorySidebar key={snapshot.repository.id} snapshot={snapshot} busy={busy} />
  );
}

function RepositorySidebar({ snapshot, busy }: { snapshot: Snapshot; busy: boolean }) {
  const aside = useRef<HTMLElement>(null);
  const [review, setReview] = useState<ReferenceReview>();
  const [integration, setIntegration] = useState<{
    snapshot: Snapshot;
    state: WorkingState;
    selected: string;
    initialKind: 'merge' | 'rebase';
  }>();
  const [menuError, setMenuError] = useState<string>();
  const present = useMemo(
    () => !review || snapshot.refs.some((ref) => ref.name === review.reference.name),
    [snapshot.refs, review],
  );
  if (!present) setReview(undefined);
  function closeReview() {
    aside.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close();
    if (review) {
      const row = aside.current?.querySelector(
        `[data-reference-name="${CSS.escape(review.reference.name)}"]`,
      );
      row
        ?.querySelector<HTMLButtonElement>(`[data-review-action="${review.action}"]`)
        ?.focus({ preventScroll: true });
    }
    setReview(undefined);
  }
  const openReferenceMenu: ReferenceMenuHandler = (reference, point) => {
    const repoId = snapshot.repository.id;
    const { workingState } = useRepository.getState();
    const target = referenceContextTarget(reference, snapshot, workingState, busy);
    void openContextMenu(target, point).then((action) => {
      if (!action) return;
      const current = useRepository.getState();
      const liveBusy = current.syncing ? false : !!current.busy;
      if (!current.snapshot || current.snapshot.repository.id !== repoId || liveBusy) return;
      const liveRef = current.snapshot.refs.find((item) => item.name === reference.name);
      if (!liveRef) return;
      if (action === 'reference.checkout') {
        if (liveRef.kind !== 'local' || liveRef.isHead || current.snapshot.repository.isBare)
          return;
        setMenuError(undefined);
        void executeReference(repoId, {
          action: 'checkoutBranch',
          name: liveRef.shortName,
          expected: liveRef.target,
        }).catch((error: unknown) =>
          setMenuError(error instanceof Error ? error.message : String(error)),
        );
        return;
      }
      if (action === 'reference.mergeIntoHead' || action === 'reference.rebaseHeadOnto') {
        const ws = current.workingState;
        if (
          current.snapshot.repository.isBare ||
          !ws?.head.oid ||
          (ws.operation && ws.operation.kind !== 'none') ||
          liveRef.isHead ||
          liveRef.kind === 'stash'
        )
          return;
        setIntegration({
          snapshot: current.snapshot,
          state: ws,
          selected: liveRef.peeled ?? liveRef.target,
          initialKind: action === 'reference.mergeIntoHead' ? 'merge' : 'rebase',
        });
        return;
      }
      if (action === 'reference.rename') {
        if (liveRef.kind === 'local') setReview({ action: 'renameBranch', reference: liveRef });
        return;
      }
      if (action === 'reference.setUpstream') {
        if (liveRef.kind === 'local') setReview({ action: 'setUpstream', reference: liveRef });
        return;
      }
      if (action === 'reference.delete') {
        if (liveRef.kind === 'local' && !liveRef.isHead)
          setReview({ action: 'deleteBranch', reference: liveRef });
        else if (liveRef.kind === 'tag') setReview({ action: 'deleteTag', reference: liveRef });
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
  };
  const [collapsed, setCollapsed] = useState<ReadonlySet<Ref['kind']>>(new Set());
  const collapse: Collapse = {
    collapsed,
    toggle: (kind) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(kind)) next.add(kind);
        return next;
      }),
  };
  const { messages } = useMessages();
  // Once the user enters the filter, keep it available across ref refreshes.
  const [filterUsed, setFilterUsed] = useState(false);
  const large = snapshot.refs.length >= 100 || filterUsed;
  return (
    <aside
      ref={aside}
      className={`refs${large ? ' virtualized-refs' : ''}`}
      aria-label={messages.referencesLandmark}
    >
      <h2>
        {messages.referencesHeading} <span>{snapshot.refs.length}</span>
      </h2>
      {menuError && (
        <p role="alert" className="error">
          {menuError}
        </p>
      )}
      {(snapshot.view.hiddenRefs.length > 0 ||
        snapshot.view.soloRef ||
        snapshot.view.pinnedRef) && (
        <div className="view-summary" aria-label="Active graph view">
          {snapshot.view.hiddenRefs.length > 0 && (
            <p>{snapshot.view.hiddenRefs.length} hidden refs</p>
          )}
          {snapshot.view.soloRef && <p>Solo: {snapshot.view.soloRef}</p>}
          {snapshot.view.pinnedRef && <p>Pinned: {snapshot.view.pinnedRef}</p>}
          <button
            disabled={busy}
            onClick={() => void useRepository.getState().setView({ hiddenRefs: [] })}
          >
            Reset graph view
          </button>
        </div>
      )}
      {large ? (
        <VirtualReferences
          snapshot={snapshot}
          busy={busy}
          reviewedName={review?.reference.name}
          onFilterFocus={() => setFilterUsed(true)}
          onReview={setReview}
          onContextMenu={openReferenceMenu}
          collapse={collapse}
        />
      ) : (
        referenceGroups.map(([kind, title]) => {
          const refs = snapshot.refs.filter((ref) => ref.kind === kind);
          return refs.length ? (
            <section key={kind}>
              <SectionHeading kind={kind} title={title} count={refs.length} collapse={collapse} />
              <div hidden={collapsed.has(kind)}>
                {refs.map((reference) => (
                  <ReferenceRow
                    key={reference.name}
                    reference={reference}
                    snapshot={snapshot}
                    busy={busy}
                    onReview={setReview}
                    onContextMenu={openReferenceMenu}
                  />
                ))}
              </div>
            </section>
          ) : null;
        })
      )}
      {review && present && (
        <ReferenceDialog
          action={review.action}
          reference={review.reference}
          target={review.reference.target}
          close={closeReview}
        />
      )}
      {integration && (
        <IntegrationDialog {...integration} close={() => setIntegration(undefined)} />
      )}
    </aside>
  );
}
