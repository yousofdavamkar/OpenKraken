import { createHash } from 'node:crypto';
import {
  formatGitLabSuggestion,
  providerMergeRequestPositionSchema,
  providerPatchLines,
  type ProviderMergeInlinePosition,
  type ProviderMergeRequestFile,
  type ProviderMergeRequestPosition,
  type ProviderPatchLine,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';

export { formatGitLabSuggestion };

export type GitLabLineRangePayload = {
  start: {
    lineCode: string;
    type: 'old' | 'new';
    oldLine?: number | null;
    newLine?: number | null;
  };
  end: {
    lineCode: string;
    type: 'old' | 'new';
    oldLine?: number | null;
    newLine?: number | null;
  };
};

export function gitlabLineCode(path: string, oldCursor: number, newCursor: number) {
  const digest = createHash('sha1').update(path).digest('hex');
  return `${digest}_${oldCursor}_${newCursor}`;
}

function findMatchingRow(
  rows: [number, ProviderPatchLine][],
  oldLine: number | null,
  newLine: number | null,
) {
  return rows.find(([, entry]) => entry.oldLine === oldLine && entry.newLine === newLine);
}

export function resolveGitLabInlineTarget(
  file: ProviderMergeRequestFile | undefined,
  position: ProviderMergeInlinePosition,
): { text: string; lineRange?: GitLabLineRangePayload } {
  if (!file)
    throw new ProviderError(
      'PROVIDER_COMMENT_TARGET',
      'The selected file is not uniquely present on this diff page. Refresh files before commenting.',
    );
  if (position.kind === 'file') {
    return { text: '' };
  }
  if (!file.patch || file.patchTruncated || file.collapsed || file.tooLarge)
    throw new ProviderError(
      'PROVIDER_COMMENT_TARGET',
      'A complete text patch is required for this location. Refresh files before commenting.',
    );
  const rows = [...providerPatchLines(file.patch).entries()];
  if (!position.range) {
    const matched = findMatchingRow(rows, position.oldLine, position.newLine);
    if (!matched)
      throw new ProviderError(
        'PROVIDER_COMMENT_TARGET',
        'This line is not present in the current text patch. Select a line again.',
      );
    return { text: matched[1].text };
  }
  const { start, end } = position.range;
  const startMatch = findMatchingRow(rows, start.oldLine, start.newLine);
  const endMatch = findMatchingRow(rows, end.oldLine, end.newLine);
  if (
    !startMatch ||
    !endMatch ||
    startMatch[0] > endMatch[0] ||
    startMatch[1].hunkIndex !== endMatch[1].hunkIndex ||
    position.oldLine !== end.oldLine ||
    position.newLine !== end.newLine
  )
    throw new ProviderError(
      'PROVIDER_COMMENT_TARGET',
      'The selected line range is not valid within a single complete text hunk. Select lines again.',
    );
  const selectedRows = rows
    .filter(([rowNo]) => rowNo >= startMatch[0] && rowNo <= endMatch[0])
    .map(([, entry]) => entry.text);
  const codePath = position.newPath;
  const lineRange: GitLabLineRangePayload = {
    start: {
      lineCode: gitlabLineCode(codePath, startMatch[1].oldCursor, startMatch[1].newCursor),
      type: start.side,
      ...(start.oldLine !== null ? { oldLine: start.oldLine } : {}),
      ...(start.newLine !== null ? { newLine: start.newLine } : {}),
    },
    end: {
      lineCode: gitlabLineCode(codePath, endMatch[1].oldCursor, endMatch[1].newCursor),
      type: end.side,
      ...(end.oldLine !== null ? { oldLine: end.oldLine } : {}),
      ...(end.newLine !== null ? { newLine: end.newLine } : {}),
    },
  };
  return { text: selectedRows.join('\n'), lineRange };
}

export function buildGitLabPositionPayload(
  position: ProviderMergeInlinePosition,
  lineRange?: GitLabLineRangePayload,
): Record<string, unknown> {
  if (position.kind === 'file') {
    return {
      positionType: 'file',
      baseSha: position.revision.base,
      headSha: position.revision.head,
      startSha: position.revision.start,
      oldPath: position.oldPath,
      newPath: position.newPath,
    };
  }
  return {
    positionType: 'text',
    baseSha: position.revision.base,
    headSha: position.revision.head,
    startSha: position.revision.start,
    oldPath: position.oldPath,
    newPath: position.newPath,
    ...(position.oldLine === null ? {} : { oldLine: String(position.oldLine) }),
    ...(position.newLine === null ? {} : { newLine: String(position.newLine) }),
    ...(lineRange ? { lineRange } : {}),
  };
}

export function matchesGitLabInlineAck(
  actual: ProviderMergeRequestPosition | null,
  expected: ProviderMergeInlinePosition,
) {
  if (!actual) return false;
  if (expected.kind === 'file') {
    return (
      JSON.stringify(actual) ===
      JSON.stringify(
        providerMergeRequestPositionSchema.parse({
          kind: 'file',
          revision: expected.revision,
          oldPath: expected.oldPath,
          newPath: expected.newPath,
        }),
      )
    );
  }
  if (actual.kind !== 'text') return false;
  if (
    JSON.stringify(actual.revision) !== JSON.stringify(expected.revision) ||
    actual.oldPath !== expected.oldPath ||
    actual.newPath !== expected.newPath ||
    actual.oldLine !== expected.oldLine ||
    actual.newLine !== expected.newLine
  )
    return false;
  if (!expected.range) return actual.range === null;
  if (!actual.range) return false;
  return (
    actual.range.start.side === expected.range.start.side &&
    actual.range.start.oldLine === expected.range.start.oldLine &&
    actual.range.start.newLine === expected.range.start.newLine &&
    actual.range.end.side === expected.range.end.side &&
    actual.range.end.oldLine === expected.range.end.oldLine &&
    actual.range.end.newLine === expected.range.end.newLine
  );
}
