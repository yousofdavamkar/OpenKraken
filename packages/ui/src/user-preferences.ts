import { useSyncExternalStore } from 'react';
import {
  autoFetchIntervals,
  maxRepoPreferencesEntries,
  type AutoFetchInterval,
  type HistoryColumnWidthsPatch,
  type RepoPreferencesEntry,
  type RepoPreferencesMap,
  type UiLanguage,
  type UserPreferencesState,
} from '@openkraken/ipc-contract';
import { clampColumn, columnKeys, defaultColumnWidths } from './history-columns.js';

const autoFetchPrefix = 'openkraken.autoFetch.';
const historyColumnsPrefix = 'openkraken.history-columns.v1.';
const reopenLastTabKey = 'openkraken.reopenLastTabOnLaunch';
const repoIdPattern = /^[0-9a-f]{64}$/;

const defaultState: UserPreferencesState = {
  revision: 0,
  reopenLastTabOnLaunch: false,
  autoFetchInterval: 0,
  language: 'system',
  repoPreferences: {},
  initialized: false,
  warning: null,
};

let current: UserPreferencesState = defaultState;
let loaded = false;
let initialization: Promise<UserPreferencesState> | undefined;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function isAutoFetchInterval(value: number): value is AutoFetchInterval {
  return (autoFetchIntervals as readonly number[]).includes(value);
}

/** Collects legacy localStorage preferences once for migration into main settings.json. */
export function collectLegacyPreferences(storage: Pick<Storage, 'length' | 'key' | 'getItem'>): {
  reopenLastTabOnLaunch?: boolean;
  repoPreferences: RepoPreferencesMap;
  migratedKeys: string[];
} {
  const repoPreferences: RepoPreferencesMap = {};
  const migratedKeys: string[] = [];
  let reopenLastTabOnLaunch: boolean | undefined;

  try {
    const rawReopen = storage.getItem(reopenLastTabKey);
    if (rawReopen === 'true' || rawReopen === 'false') {
      reopenLastTabOnLaunch = rawReopen === 'true';
      migratedKeys.push(reopenLastTabKey);
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      if (key.startsWith(autoFetchPrefix)) {
        const repoId = key.slice(autoFetchPrefix.length);
        migratedKeys.push(key);
        if (!repoIdPattern.test(repoId)) continue;
        const minutes = Number(storage.getItem(key));
        if (!isAutoFetchInterval(minutes)) continue;
        if (
          !(repoId in repoPreferences) &&
          Object.keys(repoPreferences).length >= maxRepoPreferencesEntries
        )
          continue;
        repoPreferences[repoId] = { ...repoPreferences[repoId], autoFetchInterval: minutes };
      } else if (key.startsWith(historyColumnsPrefix)) {
        const repoId = key.slice(historyColumnsPrefix.length);
        migratedKeys.push(key);
        if (!repoIdPattern.test(repoId)) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(storage.getItem(key) ?? 'null');
        } catch {
          parsed = null;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        const patch: HistoryColumnWidthsPatch = {};
        for (const col of columnKeys) {
          const val = (parsed as Record<string, unknown>)[col];
          if (typeof val === 'number' && Number.isFinite(val)) {
            const clamped = clampColumn(col, val);
            if (clamped !== defaultColumnWidths[col]) patch[col] = clamped;
          }
        }
        if (!Object.keys(patch).length) continue;
        if (
          !(repoId in repoPreferences) &&
          Object.keys(repoPreferences).length >= maxRepoPreferencesEntries
        )
          continue;
        repoPreferences[repoId] = { ...repoPreferences[repoId], historyColumns: patch };
      }
    }
  } catch {
    /* Ignore inaccessible localStorage during migration. */
  }
  return { reopenLastTabOnLaunch, repoPreferences, migratedKeys };
}

export function acceptUserPreferences(state: UserPreferencesState) {
  current = state;
  loaded = true;
  notify();
}

export function getUserPreferences(): UserPreferencesState {
  return current;
}

export function isUserPreferencesLoaded(): boolean {
  return loaded;
}

export function initializeUserPreferences(): Promise<UserPreferencesState> {
  if (initialization) return initialization;
  initialization = (async () => {
    try {
      let result = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'userPreferencesRead',
      });
      if (result.kind !== 'userPreferences') return current;
      if (!result.state.initialized && !result.state.warning) {
        let collected: ReturnType<typeof collectLegacyPreferences> = {
          repoPreferences: {},
          migratedKeys: [],
        };
        try {
          collected = collectLegacyPreferences(window.localStorage);
        } catch {
          /* Ignore storage errors. */
        }
        const migrated = await window.openkraken.request({
          id: crypto.randomUUID(),
          method: 'userPreferencesMigrate',
          ...(collected.reopenLastTabOnLaunch !== undefined
            ? { reopenLastTabOnLaunch: collected.reopenLastTabOnLaunch }
            : {}),
          repoPreferences: collected.repoPreferences,
        });
        if (migrated.kind === 'userPreferences') {
          result = migrated;
          try {
            for (const key of collected.migratedKeys) window.localStorage.removeItem(key);
          } catch {
            /* Main settings remain authoritative. */
          }
        }
      }
      acceptUserPreferences(result.state);
    } catch {
      loaded = true;
      notify();
    }
    return current;
  })();
  return initialization;
}

export async function refreshUserPreferences(): Promise<UserPreferencesState> {
  const result = await window.openkraken.request({
    id: crypto.randomUUID(),
    method: 'userPreferencesRead',
  });
  if (result.kind !== 'userPreferences')
    throw new Error(result.kind === 'error' ? result.message : 'Preferences could not be loaded.');
  acceptUserPreferences(result.state);
  return result.state;
}

export async function saveUserPreferences(input: {
  reopenLastTabOnLaunch: boolean;
  autoFetchInterval: AutoFetchInterval;
  language?: UiLanguage;
  revision: number;
}): Promise<UserPreferencesState> {
  const result = await window.openkraken.request({
    id: crypto.randomUUID(),
    method: 'userPreferencesSave',
    ...input,
  });
  if (result.kind !== 'userPreferences')
    throw new Error(result.kind === 'error' ? result.message : 'Preferences could not be saved.');
  acceptUserPreferences(result.state);
  return result.state;
}

const pendingRepoPatches = new Map<string, RepoPreferencesEntry>();
let repoSaveChain: Promise<UserPreferencesState | null> = Promise.resolve(null);

export function saveRepoPreference(
  repoId: string,
  patch: RepoPreferencesEntry,
): Promise<UserPreferencesState | null> {
  const merged: RepoPreferencesEntry = { ...pendingRepoPatches.get(repoId), ...patch };
  pendingRepoPatches.set(repoId, merged);
  const run = async (): Promise<UserPreferencesState | null> => {
    const nextPatch = pendingRepoPatches.get(repoId);
    if (!nextPatch) return current;
    pendingRepoPatches.delete(repoId);
    const result = await window.openkraken.request({
      id: crypto.randomUUID(),
      method: 'repoPreferencesSave',
      repoId,
      patch: nextPatch,
    });
    if (result.kind !== 'userPreferences') return null;
    acceptUserPreferences(result.state);
    return result.state;
  };
  repoSaveChain = repoSaveChain.catch(() => null).then(run);
  return repoSaveChain;
}

export function subscribeUserPreferences(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUserPreferences(): UserPreferencesState {
  return useSyncExternalStore(subscribeUserPreferences, getUserPreferences);
}
