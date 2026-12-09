import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';

const mocks = vi.hoisted(() => {
  type FakeMenu = {
    template: MenuItemConstructorOptions[];
    popup: ReturnType<typeof vi.fn>;
    closePopup: ReturnType<typeof vi.fn>;
  };
  const menus: FakeMenu[] = [];
  const writeText = vi.fn();
  const buildFromTemplate = vi.fn((template: MenuItemConstructorOptions[]) => {
    const menu: FakeMenu = {
      template,
      popup: vi.fn(),
      closePopup: vi.fn(),
    };
    menus.push(menu);
    return menu;
  });
  return { menus, writeText, buildFromTemplate };
});

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: mocks.buildFromTemplate },
  clipboard: { writeText: mocks.writeText },
}));

import {
  contextMenuActionSchema,
  contextMenuRequestSchema,
  contextMenuResultSchema,
  requestSchema,
  resultSchema,
  serviceRequestSchema,
  type ContextMenuTarget,
} from '../../packages/ipc-contract/src/index.js';
import { buildContextMenuTemplate, ContextMenuController } from './src/context-menu.js';

const requestId = '00000000-0000-4000-8000-000000000001';
const oid = 'a'.repeat(40);

function flattenItems(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  const result: MenuItemConstructorOptions[] = [];
  for (const item of items) {
    result.push(item);
    if (Array.isArray(item.submenu)) result.push(...flattenItems(item.submenu));
  }
  return result;
}

function fakeWindow(size: [number, number] = [1280, 820]) {
  const windowListeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const contentsListeners = new Map<string, ((...args: unknown[]) => void)[]>();
  let destroyed = false;
  const win = {
    isDestroyed: () => destroyed,
    getContentSize: () => size,
    on: (event: string, listener: (...args: unknown[]) => void) => {
      windowListeners.set(event, [...(windowListeners.get(event) ?? []), listener]);
    },
    webContents: {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        contentsListeners.set(event, [...(contentsListeners.get(event) ?? []), listener]);
      },
    },
  };
  return {
    window: win as unknown as BrowserWindow,
    emitWindow: (event: string, ...args: unknown[]) => {
      if (event === 'closed') destroyed = true;
      for (const listener of windowListeners.get(event) ?? []) listener(...args);
    },
    emitContents: (event: string, ...args: unknown[]) => {
      for (const listener of contentsListeners.get(event) ?? []) listener(...args);
    },
  };
}

beforeEach(() => {
  mocks.menus.length = 0;
  mocks.writeText.mockReset();
  mocks.buildFromTemplate.mockClear();
});

describe('contextMenu IPC schemas', () => {
  const validTargets: ContextMenuTarget[] = [
    {
      kind: 'commit',
      oid,
      isHead: true,
      hasParent: true,
      canCreateRef: true,
      canIntegrate: true,
      canReset: true,
      canRebase: true,
    },
    {
      kind: 'reference',
      refKind: 'local',
      refName: 'refs/heads/main',
      isHead: true,
      isLocal: true,
      canCheckout: false,
      canIntegrate: false,
      canRename: true,
      canDelete: false,
      canSetUpstream: true,
      canToggleView: true,
      canPin: true,
      isHidden: false,
      isSolo: false,
      isPinned: false,
    },
    {
      kind: 'workingFile',
      path: 'src/index.ts',
      side: 'worktree',
      canResolve: false,
      canStage: true,
      canUnstage: false,
      canViewDiff: true,
      canCompare: true,
      canEdit: true,
      canDiscard: true,
    },
    {
      kind: 'commitFile',
      oid,
      path: 'README.md',
      hasParent: true,
      canBlame: true,
    },
  ];

  test('accepts strict typed targets on main IPC and never allows them in Git service IPC', () => {
    for (const target of validTargets) {
      const request = { id: requestId, method: 'contextMenu' as const, target, x: 120, y: 240 };
      expect(contextMenuRequestSchema.safeParse(request).success).toBe(true);
      expect(requestSchema.safeParse(request).success).toBe(true);
      expect(serviceRequestSchema.safeParse(request).success).toBe(false);
    }
    expect(resultSchema.safeParse({ kind: 'contextMenu', action: 'commit.copySha' }).success).toBe(
      true,
    );
    expect(resultSchema.safeParse({ kind: 'contextMenu', action: null }).success).toBe(true);
  });

  test('rejects arbitrary labels, commands, extra keys, control chars, and invalid coordinates', () => {
    const commitTarget = validTargets[0]!;
    for (const invalid of [
      { id: requestId, method: 'contextMenu', target: { ...commitTarget, label: 'Run shell' } },
      { id: requestId, method: 'contextMenu', target: { ...commitTarget, command: 'rm -rf' } },
      { id: requestId, method: 'contextMenu', target: { ...commitTarget, oid: 'HEAD' } },
      { id: requestId, method: 'contextMenu', target: commitTarget, items: [{ label: 'Evil' }] },
      { id: requestId, method: 'contextMenu', target: commitTarget, x: -1 },
      { id: requestId, method: 'contextMenu', target: commitTarget, y: 12.5 },
      { id: requestId, method: 'contextMenu', target: commitTarget, x: 99999 },
      {
        id: requestId,
        method: 'contextMenu',
        target: { ...validTargets[1]!, refName: 'refs/heads/bad\nname' },
      },
      {
        id: requestId,
        method: 'contextMenu',
        target: { ...validTargets[2]!, path: 'file\0name' },
      },
      {
        id: requestId,
        method: 'contextMenu',
        target: { ...validTargets[3]!, path: 'a'.repeat(4097) },
      },
    ]) {
      expect(requestSchema.safeParse(invalid).success).toBe(false);
    }

    expect(contextMenuActionSchema.safeParse('shell.exec').success).toBe(false);
    expect(
      contextMenuResultSchema.safeParse({
        kind: 'contextMenu',
        action: 'commit.copySha',
        extra: true,
      }).success,
    ).toBe(false);
  });
});

describe('buildContextMenuTemplate', () => {
  test('commit menu exposes allowlisted actions with Reset submenu and static labels', () => {
    const selected: string[] = [];
    const template = buildContextMenuTemplate(
      {
        kind: 'commit',
        oid,
        isHead: false,
        hasParent: true,
        canCreateRef: true,
        canIntegrate: false,
        canReset: true,
        canRebase: false,
      },
      (action) => selected.push(action),
    );
    const byId = new Map(flattenItems(template).map((item) => [item.id, item]));
    expect(byId.get('commit.viewDetails')?.enabled).toBe(true);
    expect(byId.get('commit.copySha')?.enabled).toBe(true);
    expect(byId.get('commit.createBranch')?.enabled).toBe(true);
    expect(byId.get('commit.createTag')?.enabled).toBe(true);
    expect(byId.get('commit.cherryPick')?.enabled).toBe(false);
    expect(byId.get('commit.revert')?.enabled).toBe(false);
    expect(byId.get('commit.resetSoft')?.enabled).toBe(true);
    expect(byId.get('commit.resetMixed')?.enabled).toBe(true);
    expect(byId.get('commit.resetHard')?.enabled).toBe(true);
    expect(byId.get('commit.interactiveRebase')?.enabled).toBe(false);
    // Labels never interpolate untrusted OIDs or renderer text.
    for (const item of flattenItems(template)) {
      if (item.label) expect(item.label).not.toContain(oid);
    }
    byId.get('commit.cherryPick')?.click?.({} as never, undefined, {} as never);
    byId.get('commit.resetHard')?.click?.({} as never, undefined, {} as never);
    expect(selected).toEqual(['commit.resetHard']);
  });

  test('reference menu enforces target invariants even if capability flags are over-permissive', () => {
    const headTemplate = buildContextMenuTemplate(
      {
        kind: 'reference',
        refKind: 'local',
        refName: 'refs/heads/main',
        isHead: true,
        isLocal: true,
        canCheckout: true,
        canIntegrate: true,
        canRename: true,
        canDelete: true,
        canSetUpstream: true,
        canToggleView: true,
        canPin: true,
        isHidden: false,
        isSolo: true,
        isPinned: false,
      },
      () => {},
    );
    const headById = new Map(flattenItems(headTemplate).map((item) => [item.id, item]));
    expect(headById.get('reference.checkout')?.enabled).toBe(false);
    expect(headById.get('reference.mergeIntoHead')?.enabled).toBe(false);
    expect(headById.get('reference.rebaseHeadOnto')?.enabled).toBe(false);
    expect(headById.get('reference.delete')?.enabled).toBe(false);
    expect(headById.get('reference.rename')?.enabled).toBe(true);
    expect(headById.get('reference.setUpstream')?.enabled).toBe(true);
    expect(headById.get('reference.toggleSolo')).toMatchObject({ type: 'checkbox', checked: true });

    const tagTemplate = buildContextMenuTemplate(
      {
        kind: 'reference',
        refKind: 'tag',
        refName: 'refs/tags/v1.0',
        isHead: false,
        isLocal: false,
        canCheckout: true,
        canIntegrate: true,
        canRename: true,
        canDelete: true,
        canSetUpstream: true,
        canToggleView: true,
        canPin: true,
        isHidden: true,
        isSolo: false,
        isPinned: false,
      },
      () => {},
    );
    const tagById = new Map(flattenItems(tagTemplate).map((item) => [item.id, item]));
    expect(tagById.get('reference.checkout')?.enabled).toBe(false);
    expect(tagById.get('reference.rename')?.enabled).toBe(false);
    expect(tagById.get('reference.setUpstream')?.enabled).toBe(false);
    expect(tagById.get('reference.delete')).toMatchObject({ label: 'Delete tag…', enabled: true });
    expect(tagById.get('reference.toggleHide')).toMatchObject({ type: 'checkbox', checked: true });

    const stashTemplate = buildContextMenuTemplate(
      {
        kind: 'reference',
        refKind: 'stash',
        refName: 'refs/stash',
        isHead: false,
        isLocal: false,
        canCheckout: true,
        canIntegrate: true,
        canRename: true,
        canDelete: true,
        canSetUpstream: true,
        canToggleView: true,
        canPin: true,
        isHidden: false,
        isSolo: false,
        isPinned: false,
      },
      () => {},
    );
    const stashById = new Map(flattenItems(stashTemplate).map((item) => [item.id, item]));
    expect(stashById.get('reference.mergeIntoHead')?.enabled).toBe(false);
    expect(stashById.get('reference.rebaseHeadOnto')?.enabled).toBe(false);
    expect(stashById.get('reference.togglePin')?.enabled).toBe(false);
    expect(stashById.get('reference.delete')?.enabled).toBe(false);
  });

  test('workingFile and commitFile menus isolate staged vs unstaged actions', () => {
    const unstaged = new Map(
      flattenItems(
        buildContextMenuTemplate(
          {
            kind: 'workingFile',
            path: 'app.ts',
            side: 'worktree',
            canResolve: true,
            canStage: true,
            canUnstage: true,
            canViewDiff: true,
            canCompare: true,
            canEdit: false,
            canDiscard: false,
          },
          () => {},
        ),
      ).map((item) => [item.id, item]),
    );
    expect(unstaged.has('workingFile.resolve')).toBe(true);
    expect(unstaged.has('workingFile.stage')).toBe(true);
    expect(unstaged.has('workingFile.unstage')).toBe(false);
    expect(unstaged.get('workingFile.discard')?.enabled).toBe(false);
    expect(unstaged.get('workingFile.copyPath')?.enabled).toBe(true);

    const staged = new Map(
      flattenItems(
        buildContextMenuTemplate(
          {
            kind: 'workingFile',
            path: 'app.ts',
            side: 'index',
            canResolve: true,
            canStage: true,
            canUnstage: true,
            canViewDiff: true,
            canCompare: true,
            canEdit: true,
            canDiscard: true,
          },
          () => {},
        ),
      ).map((item) => [item.id, item]),
    );
    expect(staged.has('workingFile.unstage')).toBe(true);
    expect(staged.has('workingFile.stage')).toBe(false);
    expect(staged.has('workingFile.discard')).toBe(false);
    expect(staged.has('workingFile.resolve')).toBe(false);

    const commitFile = new Map(
      flattenItems(
        buildContextMenuTemplate(
          { kind: 'commitFile', oid, path: 'deleted.ts', hasParent: true, canBlame: false },
          () => {},
        ),
      ).map((item) => [item.id, item]),
    );
    expect(commitFile.get('commitFile.compare')?.enabled).toBe(true);
    expect(commitFile.get('commitFile.fileHistory')?.enabled).toBe(true);
    expect(commitFile.get('commitFile.blame')?.enabled).toBe(false);
    expect(commitFile.get('commitFile.copyPath')?.enabled).toBe(true);
  });
});

describe('ContextMenuController', () => {
  test('resolves selected action, writes clipboard only for copy actions, and clamps coordinates', async () => {
    const { window } = fakeWindow([1000, 700]);
    const controller = new ContextMenuController(window, mocks.writeText);
    const promise = controller.show(
      requestId,
      {
        kind: 'commit',
        oid,
        isHead: true,
        hasParent: false,
        canCreateRef: true,
        canIntegrate: true,
        canReset: true,
        canRebase: true,
      },
      { x: 1500, y: 900 },
    );
    const menu = mocks.menus[0]!;
    expect(menu.popup).toHaveBeenCalledWith(
      expect.objectContaining({ window, x: 1000, y: 700, callback: expect.any(Function) }),
    );
    const options = menu.popup.mock.calls[0]![0] as { callback: () => void };
    // Simulate platforms where menu-will-close fires immediately before click on the same turn.
    options.callback();
    const copyItem = flattenItems(menu.template).find((item) => item.id === 'commit.copySha')!;
    copyItem.click?.({} as never, undefined, {} as never);
    expect(await promise).toBe('commit.copySha');
    expect(mocks.writeText).toHaveBeenCalledWith(oid);
  });

  test('resolves null on dismissal, replacement, cancellation, or window close', async () => {
    const { window, emitWindow } = fakeWindow();
    const controller = new ContextMenuController(window, mocks.writeText);
    const target: ContextMenuTarget = {
      kind: 'commitFile',
      oid,
      path: 'src/a.ts',
      hasParent: true,
      canBlame: true,
    };

    // Dismissal via callback alone.
    const dismissed = controller.show('00000000-0000-4000-8000-000000000010', target);
    const firstPopup = mocks.menus[0]!.popup.mock.calls[0]![0] as { callback: () => void };
    firstPopup.callback();
    expect(await dismissed).toBeNull();
    expect(mocks.writeText).not.toHaveBeenCalled();

    // Opening a new menu closes the prior popup.
    const replaced = controller.show('00000000-0000-4000-8000-000000000011', target);
    const next = controller.show('00000000-0000-4000-8000-000000000012', target);
    expect(await replaced).toBeNull();
    expect(mocks.menus[1]!.closePopup).toHaveBeenCalledWith(window);

    // Explicit cancellation closes popup and resolves null.
    controller.cancel('00000000-0000-4000-8000-000000000012');
    expect(await next).toBeNull();
    expect(mocks.menus[2]!.closePopup).toHaveBeenCalledWith(window);

    // Window close dismisses active popup and subsequent calls return null.
    const onClose = controller.show('00000000-0000-4000-8000-000000000013', target);
    emitWindow('closed');
    expect(await onClose).toBeNull();
    expect(await controller.show('00000000-0000-4000-8000-000000000014', target)).toBeNull();
  });
});
