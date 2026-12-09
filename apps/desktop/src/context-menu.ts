import { Menu, clipboard, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import {
  isContextMenuActionForTarget,
  type ContextMenuAction,
  type ContextMenuTarget,
} from '@openkraken/ipc-contract';

export function buildContextMenuTemplate(
  target: ContextMenuTarget,
  onSelect: (action: ContextMenuAction) => void,
): MenuItemConstructorOptions[] {
  const item = (
    action: ContextMenuAction,
    label: string,
    enabled: boolean,
    extra?: { type: 'checkbox'; checked: boolean },
  ): MenuItemConstructorOptions => ({
    id: action,
    label,
    enabled,
    ...(extra ?? {}),
    click: () => {
      if (enabled) onSelect(action);
    },
  });

  if (target.kind === 'commit') {
    return [
      item('commit.viewDetails', 'View commit details', true),
      item('commit.copySha', 'Copy commit SHA', true),
      { type: 'separator' },
      item('commit.createBranch', 'Create branch…', target.canCreateRef),
      item('commit.createTag', 'Create tag…', target.canCreateRef),
      { type: 'separator' },
      item('commit.cherryPick', 'Cherry-pick commit…', target.canIntegrate),
      item('commit.revert', 'Revert commit…', target.canIntegrate),
      {
        id: 'commit.reset',
        label: 'Reset current branch to here',
        enabled: target.canReset,
        submenu: [
          item('commit.resetSoft', 'Soft — keep staged and working changes', target.canReset),
          item('commit.resetMixed', 'Mixed — reset staging, keep working files', target.canReset),
          item('commit.resetHard', 'Hard — replace staging and working files', target.canReset),
        ],
      },
      item('commit.interactiveRebase', 'Interactive rebase from here…', target.canRebase),
    ];
  }

  if (target.kind === 'reference') {
    const isLocalBranch = target.refKind === 'local' && target.isLocal;
    const canCheckout = isLocalBranch && !target.isHead && target.canCheckout;
    const canIntegrate = target.canIntegrate && !target.isHead && target.refKind !== 'stash';
    const canRename = isLocalBranch && target.canRename;
    const canSetUpstream = isLocalBranch && target.canSetUpstream;
    const canDelete =
      ((isLocalBranch && !target.isHead) || target.refKind === 'tag') && target.canDelete;
    const canPin = target.canToggleView && target.refKind !== 'stash' && target.canPin;
    return [
      item('reference.checkout', 'Checkout', canCheckout),
      item('reference.mergeIntoHead', 'Merge into HEAD…', canIntegrate),
      item('reference.rebaseHeadOnto', 'Rebase HEAD onto…', canIntegrate),
      { type: 'separator' },
      item('reference.rename', 'Rename branch…', canRename),
      item('reference.setUpstream', 'Set upstream…', canSetUpstream),
      item(
        'reference.delete',
        target.refKind === 'tag' ? 'Delete tag…' : 'Delete branch…',
        canDelete,
      ),
      { type: 'separator' },
      item('reference.toggleHide', 'Hide', target.canToggleView, {
        type: 'checkbox',
        checked: target.isHidden,
      }),
      item('reference.toggleSolo', 'Solo', target.canToggleView, {
        type: 'checkbox',
        checked: target.isSolo,
      }),
      item('reference.togglePin', 'Pin', canPin, {
        type: 'checkbox',
        checked: target.isPinned,
      }),
    ];
  }

  if (target.kind === 'workingFile') {
    const isWorktree = target.side === 'worktree';
    const entries: MenuItemConstructorOptions[] = [];
    if (isWorktree && target.canResolve)
      entries.push(item('workingFile.resolve', 'Resolve conflicts…', true));
    entries.push(
      isWorktree
        ? item('workingFile.stage', 'Stage file', target.canStage)
        : item('workingFile.unstage', 'Unstage file', target.canUnstage),
      { type: 'separator' },
      item('workingFile.viewDiff', 'View diff…', target.canViewDiff),
      item('workingFile.compare', 'Full comparison…', target.canCompare),
      item('workingFile.edit', 'Edit file…', target.canEdit),
    );
    if (isWorktree) {
      entries.push(
        { type: 'separator' },
        item('workingFile.discard', 'Discard changes…', target.canDiscard),
      );
    }
    entries.push({ type: 'separator' }, item('workingFile.copyPath', 'Copy path', true));
    return entries;
  }

  return [
    item('commitFile.compare', 'Compare file…', true),
    item('commitFile.fileHistory', 'File history…', true),
    item('commitFile.blame', 'Blame…', target.canBlame),
    { type: 'separator' },
    item('commitFile.copyPath', 'Copy path', true),
  ];
}

function clipboardTextForAction(
  target: ContextMenuTarget,
  action: ContextMenuAction,
): string | undefined {
  if (action === 'commit.copySha' && target.kind === 'commit') return target.oid;
  if (action === 'workingFile.copyPath' && target.kind === 'workingFile') return target.path;
  if (action === 'commitFile.copyPath' && target.kind === 'commitFile') return target.path;
  return undefined;
}

export class ContextMenuController {
  private active?: {
    id: string;
    menu: Menu;
    settle: (action: ContextMenuAction | null) => void;
  };
  constructor(
    private window: BrowserWindow,
    private writeClipboard: (text: string) => void = (text) => clipboard.writeText(text),
  ) {
    window.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame) this.dismiss();
    });
    window.webContents.on('render-process-gone', () => this.dismiss());
    window.on('closed', () => this.dismiss());
  }
  cancel(id: string) {
    if (this.active?.id === id) this.dismiss();
  }
  dismiss() {
    const current = this.active;
    if (!current) return;
    this.active = undefined;
    try {
      if (!this.window.isDestroyed()) current.menu.closePopup(this.window);
    } catch {
      /* Menu may already be closed. */
    }
    current.settle(null);
  }
  show(
    id: string,
    target: ContextMenuTarget,
    coordinates?: { x?: number; y?: number },
  ): Promise<ContextMenuAction | null> {
    if (this.window.isDestroyed()) return Promise.resolve(null);
    this.dismiss();
    return new Promise<ContextMenuAction | null>((resolve) => {
      let settled = false;
      let closeTimer: ReturnType<typeof setImmediate> | undefined;
      const settle = (action: ContextMenuAction | null) => {
        if (settled) return;
        settled = true;
        if (closeTimer) clearImmediate(closeTimer);
        if (this.active?.id === id) this.active = undefined;
        resolve(action);
      };
      const template = buildContextMenuTemplate(target, (action) => {
        if (!isContextMenuActionForTarget(target.kind, action)) {
          settle(null);
          return;
        }
        const text = clipboardTextForAction(target, action);
        if (text !== undefined) this.writeClipboard(text);
        settle(action);
      });
      const menu = Menu.buildFromTemplate(template);
      this.active = { id, menu, settle };
      const [width, height] = this.window.getContentSize();
      const x =
        coordinates?.x !== undefined
          ? Math.max(0, Math.min(Math.max(0, width ?? coordinates.x), Math.round(coordinates.x)))
          : undefined;
      const y =
        coordinates?.y !== undefined
          ? Math.max(0, Math.min(Math.max(0, height ?? coordinates.y), Math.round(coordinates.y)))
          : undefined;
      try {
        menu.popup({
          window: this.window,
          ...(x !== undefined ? { x } : {}),
          ...(y !== undefined ? { y } : {}),
          callback: () => {
            // Defer dismissal one tick so a native item click fired right after
            // menu-will-close still resolves with the chosen action.
            closeTimer = setImmediate(() => settle(null));
          },
        });
      } catch {
        settle(null);
      }
    });
  }
}
