import { useEffect, useMemo, useState } from 'react';
import fuzzysort from 'fuzzysort';
import { MAX_TRACKED_FILES, type TrackedFileEntry } from '@openkraken/ipc-contract';
import { soloRefView } from './history-model.js';
import { formatMessage, useMessages } from './messages.js';
import { useRepository } from './store.js';

export interface PaletteItem {
  key: string;
  label: string;
  description: string;
  available: boolean;
  keepOpen?: boolean;
  execute: () => boolean;
}

export function diffButtonId(repoId: string, side: 'index' | 'worktree', pathBytes: string) {
  return `file-diff-${repoId}-${side}-${pathBytes}`;
}

type Target =
  | { kind: 'branch'; name: string; search: string }
  | { kind: 'file'; side: 'worktree' | 'index'; pathBytes: string; search: string };

type PreparedTrackedFile = {
  file: TrackedFileEntry;
  prepared: ReturnType<typeof fuzzysort.prepare>;
};

const limit = 50;

export function useTrackedFiles(repoId: string | undefined, active: boolean) {
  const [state, setState] = useState<{
    repoId?: string;
    files: PreparedTrackedFile[];
    truncated: boolean;
    loading: boolean;
    error: string;
  }>({
    files: [],
    truncated: false,
    loading: false,
    error: '',
  });

  useEffect(() => {
    if (!repoId || !active) {
      setState({ files: [], truncated: false, loading: false, error: '' });
      return;
    }
    const id = crypto.randomUUID();
    let alive = true;
    setState({ repoId, files: [], truncated: false, loading: true, error: '' });
    void window.openkraken
      .request({ id, method: 'trackedFiles', repoId })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') {
          setState({ repoId, files: [], truncated: false, loading: false, error: result.message });
          return;
        }
        if (result.kind === 'trackedFiles') {
          const files = result.files.map((file) => ({
            file,
            prepared: fuzzysort.prepare(file.path),
          }));
          setState({
            repoId,
            files,
            truncated: result.truncated,
            loading: false,
            error: '',
          });
        }
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({
          repoId,
          files: [],
          truncated: false,
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [repoId, active]);

  return state;
}

export function useRepositoryCommands(
  category: string,
  query: string,
  onSelectTrackedFile?: (file: TrackedFileEntry) => void,
) {
  const { messages } = useMessages();
  const repoId = useRepository((state) => state.snapshot?.repository.id);
  const refs = useRepository((state) =>
    category === 'Branches' ? state.snapshot?.refs : undefined,
  );
  const entries = useRepository((state) =>
    category === 'Changed files'
      ? (state.workingState?.status ?? state.snapshot?.status)?.entries
      : undefined,
  );
  const busy = useRepository((state) => !!state.busy);
  const tracked = useTrackedFiles(repoId, category === 'Tracked files');

  const candidates = useMemo(() => {
    const targets: Target[] = [];
    for (const ref of refs ?? []) {
      if ((ref.kind === 'local' || ref.kind === 'remote') && ref.objectType === 'commit')
        targets.push({ kind: 'branch', name: ref.name, search: ref.shortName });
    }
    for (const entry of entries ?? []) {
      if (entry.kind === 'untracked' || entry.worktree !== '.')
        targets.push({
          kind: 'file',
          side: 'worktree',
          pathBytes: entry.pathBytes,
          search: entry.path,
        });
      if (entry.kind !== 'untracked' && entry.index !== '.')
        targets.push({
          kind: 'file',
          side: 'index',
          pathBytes: entry.pathBytes,
          search: entry.path,
        });
    }
    return targets;
  }, [refs, entries]);

  const { targets, total } = useMemo(() => {
    if (category === 'Tracked files') return { targets: [] as Target[], total: 0 };
    const term = query.trim();
    if (!term) return { targets: candidates.slice(0, limit), total: candidates.length };
    const matches = fuzzysort.go(term, candidates, {
      key: (target) =>
        target.kind === 'branch' && term.startsWith('refs/') ? target.name : target.search,
      limit,
      threshold: 0.1,
    });
    return { targets: matches.map((match) => match.obj), total: matches.total };
  }, [category, candidates, query]);

  const trackedMatches = useMemo(() => {
    if (category !== 'Tracked files') return { files: [] as TrackedFileEntry[], total: 0 };
    const term = query.trim();
    if (!term)
      return {
        files: tracked.files.slice(0, limit).map((item) => item.file),
        total: tracked.files.length,
      };
    const matches = fuzzysort.go(term, tracked.files, {
      key: 'prepared',
      limit,
      threshold: 0.1,
    });
    return { files: matches.map((match) => match.obj.file), total: matches.total };
  }, [category, tracked.files, query]);

  if (!repoId)
    return {
      items: [] as PaletteItem[],
      total: 0,
      repoId,
      loading: false,
      error: '',
      truncated: false,
      trackedCap: MAX_TRACKED_FILES,
    };

  if (category === 'Tracked files') {
    const items: PaletteItem[] = trackedMatches.files.map((file) => ({
      key: `tracked:${file.pathBytes}`,
      label: file.path,
      description: messages.trackedFileDescription,
      available: true,
      keepOpen: true,
      execute: () => {
        if (useRepository.getState().snapshot?.repository.id !== repoId) return false;
        onSelectTrackedFile?.(file);
        return true;
      },
    }));
    return {
      items,
      total: trackedMatches.total,
      repoId,
      loading: tracked.loading,
      error: tracked.error,
      truncated: tracked.truncated,
      trackedCap: MAX_TRACKED_FILES,
    };
  }

  const items: PaletteItem[] = targets.map((target) => {
    if (target.kind === 'branch')
      return {
        key: target.name,
        label: formatMessage(messages.showOnlyInGraph, { name: target.search }),
        description: target.name,
        available: !busy,
        execute: () => {
          const { snapshot, busy, setView } = useRepository.getState();
          if (
            !snapshot ||
            snapshot.repository.id !== repoId ||
            busy ||
            !snapshot.refs.some((ref) => ref.name === target.name && ref.objectType === 'commit')
          )
            return false;
          document.getElementById('commit-history')?.focus();
          if (snapshot.view.soloRef !== target.name)
            void setView(soloRefView(snapshot.view, target.name));
          return true;
        },
      };
    const id = diffButtonId(repoId, target.side, target.pathBytes);
    return {
      key: id,
      label: formatMessage(
        target.side === 'index' ? messages.viewStagedFile : messages.viewUnstagedFile,
        { path: target.search },
      ),
      description: messages.workingTreeChanges,
      available: !busy,
      execute: () => {
        if (useRepository.getState().snapshot?.repository.id !== repoId) return false;
        const button = document.getElementById(id);
        if (!(button instanceof HTMLButtonElement) || button.disabled) return false;
        button.focus();
        button.click();
        return true;
      },
    };
  });
  return {
    items,
    total,
    repoId,
    loading: false,
    error: '',
    truncated: false,
    trackedCap: MAX_TRACKED_FILES,
  };
}
