import type { KeyboardEvent, MouseEvent } from 'react';
import type {
  ContextMenuAction,
  ContextMenuTarget,
  GraphView,
  Ref,
  Snapshot,
  WorkingState,
} from '@openkraken/ipc-contract';
import { soloRefView } from './history-model.js';

export interface MenuPoint {
  x: number;
  y: number;
}

export function isContextMenuKey(event: KeyboardEvent): boolean {
  return (
    !event.nativeEvent.isComposing &&
    !event.repeat &&
    (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
  );
}

export function pointerMenuPoint(event: MouseEvent): MenuPoint {
  return {
    x: Math.max(0, Math.round(event.clientX)),
    y: Math.max(0, Math.round(event.clientY)),
  };
}

export function elementMenuPoint(element: Element | null): MenuPoint | undefined {
  if (!element) return undefined;
  const rect = element.getBoundingClientRect();
  return {
    x: Math.max(0, Math.round(rect.left + Math.min(rect.width / 2, 160))),
    y: Math.max(0, Math.round(rect.top + rect.height / 2)),
  };
}

export async function openContextMenu(
  target: ContextMenuTarget,
  point?: MenuPoint,
): Promise<ContextMenuAction | null> {
  try {
    const result = await window.openkraken.request({
      id: crypto.randomUUID(),
      method: 'contextMenu',
      target,
      ...(point ? { x: point.x, y: point.y } : {}),
    });
    return result.kind === 'contextMenu' ? result.action : null;
  } catch {
    return null;
  }
}

export function toggleHideRef(view: GraphView, name: string): GraphView {
  const hidden = view.hiddenRefs.includes(name);
  const solo = view.soloRef === name;
  const pinned = view.pinnedRef === name;
  return {
    ...view,
    hiddenRefs: hidden ? view.hiddenRefs.filter((r) => r !== name) : [...view.hiddenRefs, name],
    soloRef: solo ? undefined : view.soloRef,
    pinnedRef: !hidden && pinned ? undefined : view.pinnedRef,
  };
}

export function toggleSoloRef(view: GraphView, name: string): GraphView {
  return view.soloRef === name
    ? {
        ...view,
        soloRef: undefined,
        hiddenRefs: view.hiddenRefs.filter((ref) => ref !== name),
      }
    : soloRefView(view, name);
}

export function togglePinRef(view: GraphView, name: string): GraphView {
  const solo = view.soloRef === name;
  const pinned = view.pinnedRef === name;
  return {
    ...view,
    pinnedRef: pinned ? undefined : name,
    hiddenRefs: view.hiddenRefs.filter((r) => r !== name),
    soloRef: view.soloRef && !solo ? undefined : view.soloRef,
  };
}

export function referenceContextTarget(
  reference: Ref,
  snapshot: Snapshot,
  workingState: WorkingState | undefined,
  busy: boolean,
): Extract<ContextMenuTarget, { kind: 'reference' }> {
  const isCommitTarget = reference.objectType === 'commit' || reference.peeledType === 'commit';
  const isLocal = reference.kind === 'local';
  const canOperate =
    !busy &&
    !snapshot.repository.isBare &&
    !!workingState?.head.oid &&
    (!workingState.operation || workingState.operation.kind === 'none');
  return {
    kind: 'reference',
    refKind: reference.kind,
    refName: reference.name,
    isHead: reference.isHead,
    isLocal,
    canCheckout: !busy && isLocal && !reference.isHead && !snapshot.repository.isBare,
    canIntegrate: canOperate && isCommitTarget && !reference.isHead && reference.kind !== 'stash',
    canRename: !busy && isLocal,
    canDelete: !busy && ((isLocal && !reference.isHead) || reference.kind === 'tag'),
    canSetUpstream: !busy && isLocal,
    canToggleView: !busy && isCommitTarget,
    canPin: !busy && isCommitTarget && reference.kind !== 'stash',
    isHidden: snapshot.view.hiddenRefs.includes(reference.name),
    isSolo: snapshot.view.soloRef === reference.name,
    isPinned: snapshot.view.pinnedRef === reference.name,
  };
}
