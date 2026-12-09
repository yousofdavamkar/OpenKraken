import { editorTheme } from './editor-theme.js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { providerPatchLines, type ProviderPatchLine } from '@openkraken/ipc-contract';
import { DiscussionNotes } from './merge-request-discussions.js';
import {
  MergeDiscussionActionDialog,
  type MergeDiscussionIntent,
} from './merge-discussion-actions.js';
import type {
  ProviderMergeInlinePosition,
  ProviderMergeRequestFile,
  ProviderMergeRequestFilesOptions,
  ProviderMergeRequestVersion,
} from '@openkraken/ipc-contract';
import { pollNumberedPages, useProviderPoll } from './provider-polling.js';

type RowAnchor = ProviderPatchLine & { row: number };
type MergePatchComment = {
  oldLine: number | null;
  newLine: number | null;
  range?: NonNullable<ProviderMergeInlinePosition['range']>;
  suggestionLines?: string[];
};
function rangeEndFor(entry: RowAnchor) {
  return {
    side: (entry.newLine !== null ? 'new' : 'old') as 'old' | 'new',
    oldLine: entry.oldLine,
    newLine: entry.newLine,
  };
}
function MergePatch({
  text,
  commentable,
  onComment,
}: {
  text: string;
  commentable: boolean;
  onComment: (selection: MergePatchComment) => void;
}) {
  const [rows, setRows] = useState<Map<number, RowAnchor>>(() => new Map());
  const [selection, setSelection] = useState<{ start: RowAnchor; end: RowAnchor }>();
  const [pinnedStart, setPinnedStart] = useState<RowAnchor>();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    setSelection(undefined);
    setPinnedStart(undefined);
    const parsed = providerPatchLines(text);
    const anchors = new Map<number, RowAnchor>();
    for (const [row, entry] of parsed.entries()) anchors.set(row, { ...entry, row });
    setRows(anchors);
    const document = EditorState.create({ doc: text });
    const decorations = [];
    for (let i = 1; i <= document.doc.lines; i++) {
      const line = document.doc.line(i);
      const kind = line.text.startsWith('@@')
        ? 'hunk'
        : line.text.startsWith('+')
          ? 'added'
          : line.text.startsWith('-')
            ? 'removed'
            : undefined;
      if (kind) decorations.push(Decoration.line({ class: `pr-patch-${kind}` }).range(line.from));
    }
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorView.updateListener.of((update) => {
            if (!update.selectionSet) return;
            const range = update.state.selection.main;
            const fromNo = update.state.doc.lineAt(range.from).number;
            const toNo = update.state.doc.lineAt(range.to).number;
            const headNo = update.state.doc.lineAt(range.head).number;
            const start = anchors.get(fromNo);
            const end = anchors.get(toNo);
            if (start && end && start.hunkIndex === end.hunkIndex) {
              setSelection({ start, end });
            } else {
              const single = anchors.get(headNo);
              setSelection(single ? { start: single, end: single } : undefined);
            }
          }),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ 'aria-label': 'Provider patch', tabindex: '0' }),
          lineNumbers(),
          keymap.of(defaultKeymap),
          EditorView.decorations.of(Decoration.set(decorations)),
          editorTheme('300px'),
        ],
      }),
    });
    return () => view.destroy();
  }, [text]);
  const anchor = selection?.end;
  const effectiveStart =
    pinnedStart &&
    anchor &&
    pinnedStart.hunkIndex === anchor.hunkIndex &&
    pinnedStart.row !== anchor.row
      ? pinnedStart.row < anchor.row
        ? pinnedStart
        : anchor
      : selection && selection.start.row !== selection.end.row
        ? selection.start
        : undefined;
  const effectiveEnd =
    pinnedStart &&
    anchor &&
    pinnedStart.hunkIndex === anchor.hunkIndex &&
    pinnedStart.row !== anchor.row
      ? pinnedStart.row < anchor.row
        ? anchor
        : pinnedStart
      : anchor;
  const isRange = !!effectiveStart && !!effectiveEnd && effectiveStart.row < effectiveEnd.row;
  const collectSuggestionLines = (fromRow: number, toRow: number) => {
    const collected: string[] = [];
    for (let rowNo = fromRow; rowNo <= toRow; rowNo++) {
      const entry = rows.get(rowNo);
      if (entry && entry.newLine !== null) collected.push(entry.text);
    }
    return collected;
  };
  return (
    <>
      <div ref={host} className="pr-patch" />
      {commentable &&
        (anchor ? (
          <>
            {isRange && effectiveStart && effectiveEnd ? (
              <p>
                Selected range:{' '}
                {effectiveStart.newLine !== null
                  ? `new line ${effectiveStart.newLine}`
                  : `old line ${effectiveStart.oldLine}`}{' '}
                →{' '}
                {effectiveEnd.newLine !== null
                  ? `new line ${effectiveEnd.newLine}`
                  : `old line ${effectiveEnd.oldLine}`}
              </p>
            ) : (
              <p>
                Selected {anchor.oldLine !== null && `old line ${anchor.oldLine}`}
                {anchor.oldLine !== null && anchor.newLine !== null && ' · '}
                {anchor.newLine !== null && `new line ${anchor.newLine}`}
              </p>
            )}
            <div className="dialog-actions">
              <button
                onClick={() => {
                  if (isRange && effectiveStart && effectiveEnd) {
                    onComment({
                      oldLine: effectiveEnd.oldLine,
                      newLine: effectiveEnd.newLine,
                      range: {
                        start: rangeEndFor(effectiveStart),
                        end: rangeEndFor(effectiveEnd),
                      },
                      suggestionLines: collectSuggestionLines(effectiveStart.row, effectiveEnd.row),
                    });
                  } else {
                    onComment({
                      oldLine: anchor.oldLine,
                      newLine: anchor.newLine,
                      suggestionLines: anchor.newLine !== null ? [anchor.text] : undefined,
                    });
                  }
                }}
              >
                {isRange ? 'Comment on selected lines' : 'Comment on selected line'}
              </button>
              {pinnedStart ? (
                <button type="button" onClick={() => setPinnedStart(undefined)}>
                  Clear range start
                </button>
              ) : (
                <button type="button" onClick={() => setPinnedStart(anchor)}>
                  Start range here
                </button>
              )}
            </div>
          </>
        ) : (
          <p>Select a line in a complete text hunk to comment.</p>
        ))}
    </>
  );
}

export function MergeRequestFiles({
  accountId,
  repository,
  number,
  revision,
  origin,
}: Omit<ProviderMergeRequestFilesOptions, 'page'> & { accountId: string; origin: string }) {
  const [action, setAction] = useState<MergeDiscussionIntent>();
  const filePages = useRef(new Map<string, number>());
  const [files, setFiles] = useState<ProviderMergeRequestFile[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string>();
  const [active, setActive] = useState(0);
  const [versions, setVersions] = useState<ProviderMergeRequestVersion[]>();
  const [versionsPending, setVersionsPending] = useState(false);
  const [versionsError, setVersionsError] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string>('latest');
  const [historicalVersion, setHistoricalVersion] = useState<{
    version: ProviderMergeRequestVersion;
    files: ProviderMergeRequestFile[];
  }>();
  const listId = useId();
  const scroll = useRef<HTMLDivElement>(null);
  const restoreScroll = useRef<number | undefined>(undefined);
  const { base, head, start } = revision;
  const viewingHistorical = selectedVersionId !== 'latest';
  const displayedFiles = viewingHistorical ? (historicalVersion?.files ?? []) : files;
  useLayoutEffect(() => {
    if (restoreScroll.current !== undefined && scroll.current)
      scroll.current.scrollTop = restoreScroll.current;
    restoreScroll.current = undefined;
  }, [files]);
  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerMergeRequestFiles',
        accountId,
        options: { repository, number, revision: { base, head, start }, page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') {
          setError(result.message);
          if (result.code === 'STALE_PROVIDER_MERGE') {
            setFiles([]);
            setSelected(undefined);
            setNext(null);
          }
        } else if (result.kind === 'providerMergeRequestFiles') {
          if (page === 1) filePages.current.clear();
          for (const file of result.page.files) filePages.current.set(file.path, page);
          setFiles((current) => {
            const unique = new Map((page === 1 ? [] : current).map((file) => [file.path, file]));
            for (const file of result.page.files) unique.set(file.path, file);
            return [...unique.values()];
          });
          setNext(result.page.nextPage);
          setLimited(result.page.limited);
        }
      })
      .catch(() => {
        if (alive) setError('Changed files could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [accountId, repository, number, base, head, start, page, attempt]);
  useProviderPoll(
    pending || !!action || viewingHistorical,
    `${number}/${base}/${head}/${start}/${page}/${attempt}`,
    async (read) => {
      const currentPath = files[active]?.path;
      const top = Math.floor((scroll.current?.scrollTop ?? 0) / 42);
      const anchor = files[top]?.path;
      const offset = (scroll.current?.scrollTop ?? 0) % 42;
      const refreshedPages = new Map<string, number>();
      const result = await pollNumberedPages(
        page,
        async (page) => {
          const result = await read({
            method: 'providerMergeRequestFiles',
            accountId,
            options: { repository, number, revision: { base, head, start }, page },
          });
          if (result.kind !== 'providerMergeRequestFiles')
            throw new Error('Changed files could not be refreshed.');
          for (const file of result.page.files) refreshedPages.set(file.path, page);
          return { ...result.page, items: result.page.files };
        },
        (file) => file.path,
      );
      return {
        commit: () => {
          filePages.current = refreshedPages;
          const index = result.items.findIndex((file) => file.path === currentPath);
          const anchorIndex = result.items.findIndex((file) => file.path === anchor);
          restoreScroll.current =
            anchorIndex >= 0 ? anchorIndex * 42 + offset : scroll.current?.scrollTop;
          setFiles(result.items);
          setNext(result.nextPage);
          setLimited(result.limited);
          setError('');
          setActive(index >= 0 ? index : Math.max(0, Math.min(active, result.items.length - 1)));
          if (!result.items.some((file) => file.path === selected)) setSelected(undefined);
        },
      };
    },
  );
  const loadVersions = async () => {
    if (versionsPending) return;
    setVersionsPending(true);
    setVersionsError('');
    try {
      const response = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerMergeRequestVersions',
        accountId,
        options: { repository, number },
      });
      if (response.kind === 'providerMergeRequestVersions') {
        setVersions(response.versions.versions);
      } else if (response.kind === 'error') {
        setVersionsError(response.message);
      }
    } catch {
      setVersionsError('Diff versions could not be loaded.');
    } finally {
      setVersionsPending(false);
    }
  };
  const selectVersion = async (value: string) => {
    setSelectedVersionId(value);
    setSelected(undefined);
    setActive(0);
    setVersionsError('');
    if (value === 'latest') {
      setHistoricalVersion(undefined);
      return;
    }
    const versionId = Number(value);
    if (!Number.isSafeInteger(versionId) || versionId <= 0) return;
    setVersionsPending(true);
    setHistoricalVersion(undefined);
    try {
      const response = await window.openkraken.request({
        id: crypto.randomUUID(),
        method: 'providerMergeRequestVersionFiles',
        accountId,
        options: { repository, number, versionId },
      });
      if (response.kind === 'providerMergeRequestVersionFiles') {
        setHistoricalVersion(response.diff);
      } else if (response.kind === 'error') {
        setVersionsError(response.message);
      }
    } catch {
      setVersionsError('Historical diff version could not be loaded.');
    } finally {
      setVersionsPending(false);
    }
  };
  const virtual = useVirtualizer({
    count: displayedFiles.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 42,
    overscan: 3,
    rangeExtractor: (range) =>
      [
        ...new Set([...defaultRangeExtractor(range), ...(displayedFiles[active] ? [active] : [])]),
      ].sort((a, b) => a - b),
  });
  const file = displayedFiles.find((file) => file.path === selected);
  return (
    <section aria-label="Merge-request files">
      <div className="dialog-actions">
        <button type="button" disabled={versionsPending} onClick={() => void loadVersions()}>
          {versions ? 'Refresh diff versions' : 'Load diff versions'}
        </button>
        {versions && (
          <label>
            Diff version
            <select
              aria-label="Diff version"
              disabled={versionsPending}
              value={selectedVersionId}
              onChange={(event) => void selectVersion(event.target.value)}
            >
              <option value="latest">Latest diff (current)</option>
              {versions.map((entry) => (
                <option key={entry.id} value={String(entry.id)}>
                  Version #{entry.id} · {entry.head.slice(0, 8)} ·{' '}
                  {new Date(entry.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {versionsError && <p role="alert">{versionsError}</p>}
      {viewingHistorical && historicalVersion && (
        <p role="status">
          Viewing historical diff version #{historicalVersion.version.id} (read-only) · Head{' '}
          <code>{historicalVersion.version.head.slice(0, 8)}</code> · Base{' '}
          <code>{historicalVersion.version.base.slice(0, 8)}</code>
        </p>
      )}
      <p role="status">
        {displayedFiles.length} files loaded{pending || versionsPending ? ' · Loading…' : ''}
      </p>
      <div
        ref={scroll}
        className="pr-files"
        role="listbox"
        aria-label="Changed files"
        tabIndex={0}
        aria-activedescendant={displayedFiles[active] ? `${listId}-${active}` : undefined}
        onKeyDown={(event) => {
          let index = active;
          if (event.key === 'ArrowDown') index++;
          else if (event.key === 'ArrowUp') index--;
          else if (event.key === 'Home') index = 0;
          else if (event.key === 'End') index = displayedFiles.length - 1;
          else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (displayedFiles[active]) setSelected(displayedFiles[active].path);
            return;
          } else return;
          event.preventDefault();
          index = Math.max(0, Math.min(index, displayedFiles.length - 1));
          setActive(index);
          virtual.scrollToIndex(index);
        }}
      >
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const entry = displayedFiles[item.index]!;
            return (
              <div
                key={entry.path}
                id={`${listId}-${item.index}`}
                role="option"
                className="pr-file"
                title={entry.path}
                aria-selected={selected === entry.path}
                aria-posinset={item.index + 1}
                aria-setsize={displayedFiles.length}
                data-active={active === item.index}
                onClick={() => {
                  setActive(item.index);
                  setSelected(entry.path);
                  scroll.current?.focus();
                }}
                style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
              >
                {entry.status} · {entry.path}
                {entry.generated ? ' · Generated' : ''}
              </div>
            );
          })}
        </div>
      </div>
      {error && !viewingHistorical && (
        <p role="alert">
          {error}{' '}
          <button disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
            Retry files
          </button>
        </p>
      )}
      {!viewingHistorical && next !== null && !error && (
        <button disabled={pending} onClick={() => setPage(next)}>
          Load more files
        </button>
      )}
      {!viewingHistorical && limited && (
        <p>Showing at most 3,000 files. Further files may be omitted.</p>
      )}
      <p>GitLab may omit files and patches that exceed its configured diff limits.</p>
      {!viewingHistorical && (
        <button
          disabled={pending}
          onClick={() => {
            setPage(1);
            setAttempt((value) => value + 1);
            setNext(null);
            setActive(0);
            scroll.current?.scrollTo(0, 0);
          }}
        >
          Refresh files
        </button>
      )}
      {file && (
        <section aria-label="Selected file patch">
          <h4>{file.path}</h4>
          {file.previousPath && <p>Previously: {file.previousPath}</p>}
          <p>
            File mode: {file.oldMode} → {file.newMode}
          </p>
          {!viewingHistorical && (
            <button
              type="button"
              onClick={() =>
                setAction({
                  action: 'inline',
                  page: filePages.current.get(file.path) ?? 1,
                  position: {
                    kind: 'file',
                    revision,
                    oldPath: file.previousPath ?? file.path,
                    newPath: file.path,
                    oldLine: null,
                    newLine: null,
                  },
                })
              }
            >
              Comment on file
            </button>
          )}
          {file.collapsed && <p>GitLab collapsed this patch.</p>}
          {file.tooLarge && <p>GitLab omitted this patch because it exceeds its size limit.</p>}
          {file.patch === null ? (
            <p>No text diff was supplied. Binary or mode-only changes may have no text patch.</p>
          ) : (
            <MergePatch
              key={`${selectedVersionId}:${file.path}`}
              text={file.patch}
              commentable={
                !viewingHistorical && !file.patchTruncated && !file.collapsed && !file.tooLarge
              }
              onComment={(picked) =>
                setAction({
                  action: 'inline',
                  page: filePages.current.get(file.path) ?? 1,
                  suggestionLines: picked.suggestionLines,
                  position: {
                    revision,
                    oldPath: file.previousPath ?? file.path,
                    newPath: file.path,
                    oldLine: picked.oldLine,
                    newLine: picked.newLine,
                    ...(picked.range ? { range: picked.range } : {}),
                  },
                })
              }
            />
          )}
          {file.patchTruncated && <p>This patch exceeds the display limit and is truncated.</p>}
        </section>
      )}
      {action && (
        <MergeDiscussionActionDialog
          accountId={accountId}
          repository={repository}
          number={number}
          origin={origin}
          intent={action}
          renderDiscussion={(discussion) => (
            <DiscussionNotes key={discussion.id} discussion={discussion} revision={revision} />
          )}
          close={() => setAction(undefined)}
        />
      )}
    </section>
  );
}
