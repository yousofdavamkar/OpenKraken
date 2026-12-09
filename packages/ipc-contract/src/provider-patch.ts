export type ProviderPatchLine = {
  oldLine: number | null;
  newLine: number | null;
  text: string;
  hunkIndex: number;
  oldCursor: number;
  newCursor: number;
};

/** Complete unified hunks only; row numbers refer to the displayed patch, not the file. */
export function providerPatchLines(text: string) {
  const anchors = new Map<number, ProviderPatchLine>();
  let oldLine = 0,
    newLine = 0,
    oldRemaining = 0,
    newRemaining = 0,
    hunkIndex = -1;
  let seen = false,
    mayMark = false;
  const rows = text.split('\n');
  const invalid = () => new Map<number, ProviderPatchLine>();
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@[^\n]*$/.exec(row);
    if (header) {
      if (oldRemaining || newRemaining) return invalid();
      const [oldStart, oldCount, newStart, newCount] = [
        Number(header[1]),
        Number(header[2] ?? 1),
        Number(header[3]),
        Number(header[4] ?? 1),
      ] as const;
      if (
        ![
          oldStart,
          oldCount,
          newStart,
          newCount,
          oldStart + Math.max(oldCount, 1),
          newStart + Math.max(newCount, 1),
        ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
        (oldCount > 0 && oldStart === 0) ||
        (newCount > 0 && newStart === 0) ||
        (seen &&
          (oldStart + (oldCount === 0 ? 1 : 0) < oldLine ||
            newStart + (newCount === 0 ? 1 : 0) < newLine))
      )
        return invalid();
      oldLine = oldStart + (oldCount === 0 ? 1 : 0);
      newLine = newStart + (newCount === 0 ? 1 : 0);
      oldRemaining = oldCount;
      newRemaining = newCount;
      hunkIndex++;
      seen = true;
      mayMark = false;
      continue;
    }
    if (row === '' && index === rows.length - 1) continue;
    if (/^\\ No newline at end of file\r?$/.test(row) && mayMark) {
      mayMark = false;
      continue;
    }
    if (!seen) return invalid();
    if (row.startsWith('-') && oldRemaining > 0) {
      const currentOld = oldLine++;
      anchors.set(index + 1, {
        oldLine: currentOld,
        newLine: null,
        text: row,
        hunkIndex,
        oldCursor: currentOld,
        newCursor: newLine,
      });
      oldRemaining--;
    } else if (row.startsWith('+') && newRemaining > 0) {
      const currentNew = newLine++;
      anchors.set(index + 1, {
        oldLine: null,
        newLine: currentNew,
        text: row,
        hunkIndex,
        oldCursor: oldLine,
        newCursor: currentNew,
      });
      newRemaining--;
    } else if (row.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
      const currentOld = oldLine++;
      const currentNew = newLine++;
      anchors.set(index + 1, {
        oldLine: currentOld,
        newLine: currentNew,
        text: row,
        hunkIndex,
        oldCursor: currentOld,
        newCursor: currentNew,
      });
      oldRemaining--;
      newRemaining--;
    } else return invalid();
    mayMark = true;
  }
  return oldRemaining || newRemaining ? invalid() : anchors;
}

const diffHeaderLine =
  /^(?:diff --git |index |old mode |new mode |deleted file mode |new file mode |copy from |copy to |rename from |rename to |similarity index |dissimilarity index |--- |\+\+\+ )/;

/** Single-file unified diff parser allowing standard git diff headers before the first hunk. */
export function bitbucketPatchLines(text: string) {
  const rows = text.split('\n');
  let offset = 0;
  while (offset < rows.length && !rows[offset]!.startsWith('@@ ')) {
    if (!diffHeaderLine.test(rows[offset]!))
      return new Map<number, { oldLine: number | null; newLine: number | null; text: string }>();
    offset++;
  }
  if (offset >= rows.length)
    return new Map<number, { oldLine: number | null; newLine: number | null; text: string }>();
  const hunks = providerPatchLines(rows.slice(offset).join('\n'));
  const shifted = new Map<
    number,
    { oldLine: number | null; newLine: number | null; text: string }
  >();
  for (const [row, value] of hunks) shifted.set(row + offset, value);
  return shifted;
}

/** Build a literal GitLab suggestion fenced block, widening the fence if content has backticks. */
export function formatGitLabSuggestion(lines: string[], linesAbove = 0, linesBelow = 0) {
  const safeAbove = Math.max(0, Math.floor(linesAbove));
  const safeBelow = Math.max(0, Math.floor(linesBelow));
  const cleaned = lines.map((line) => line.replace(/^[ +]/, '').replace(/\r$/, ''));
  const content = cleaned.join('\n');
  let longest = 2;
  for (const match of content.matchAll(/`+/g)) {
    if (match[0].length > longest) longest = match[0].length;
  }
  const fence = '`'.repeat(longest + 1);
  return `${fence}suggestion:-${safeAbove}+${safeBelow}\n${content}\n${fence}`;
}
