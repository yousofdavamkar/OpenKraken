import { expect, test } from 'vitest';
import type { Ref } from '@openkraken/ipc-contract';
import {
  blockLength,
  blockStart,
  createReferenceGroupCollector,
  groupReferences,
} from './src/reference-list.js';

const prefixes = {
  local: 'heads/',
  remote: 'remotes/origin/',
  tag: 'tags/',
  stash: '',
  other: 'notes/',
};
function reference(kind: Ref['kind'], shortName: string): Ref {
  return {
    kind,
    shortName,
    name: 'refs/' + prefixes[kind] + shortName,
    target: 'a'.repeat(40),
    objectType: 'commit',
    peeledType: '',
    isHead: false,
  };
}

test('sidebar positions, headings and focus follow group order across noncontiguous ranges', () => {
  const local = reference('local', 'topic');
  const remote = reference('remote', 'topic');
  const tags = Array.from({ length: 6 }, (_, i) => reference('tag', 'topic-' + i));
  const notes = [reference('other', 'left'), reference('other', 'right')];
  const stash = reference('stash', 'stash');
  const refs = [notes[0]!, tags[0]!, remote, ...tags.slice(1), stash, local, notes[1]!];
  for (const query of ['', '  TOPIC  ', 'absent']) {
    const list = groupReferences(refs, query);
    const expected = [local, remote, ...tags, stash, ...notes].filter((ref) =>
      ref.name.includes(query.trim().toLowerCase()),
    );
    if (!query) expect(list.refs).toBe(refs);
    const headings = [];
    const ordered: Ref[] = [];
    for (let i = 0; i < list.blocks; i++) {
      const span = list.section(i)!;
      if (i === span.firstBlock && span.title) headings.push(span.title);
      const start = blockStart(span, i);
      for (let index = start; index < start + blockLength(span, i); index++) {
        const ref = list.refs[index]!;
        ordered.push(ref);
        expect(span.firstPosition + index - span.from).toBe(ordered.length);
        expect(list.focusedBlock(ref.name)).toBe(i);
      }
    }
    expect(ordered).toEqual(expected);
    expect(list.count).toBe(expected.length);
    expect(headings).toEqual(
      query === ''
        ? ['Branches', 'Remotes', 'Tags', 'Stashes', 'Other refs']
        : expected.length
          ? ['Branches', 'Remotes', 'Tags']
          : [],
    );
    expect(list.section(-1)).toBeUndefined();
    expect(list.section(list.blocks)).toBeUndefined();
    expect(list.focusedBlock('refs/missing')).toBe(-1);
  }
});

test('a collapsed section keeps one heading block and leaves list positions to expanded ones', () => {
  const local = [reference('local', 'a'), reference('local', 'b')];
  const tags = Array.from({ length: 6 }, (_, i) => reference('tag', 'v' + i));
  const remote = reference('remote', 'main');
  const refs = [...local, tags[0]!, remote, ...tags.slice(1)];
  const list = groupReferences(refs, '', new Set(['tag']));
  const spans = Array.from({ length: list.blocks }, (_, i) => list.section(i)!);
  expect(spans.map((span) => [span.kind, span.title, span.collapsed ?? false])).toEqual([
    ['local', 'Branches', false],
    ['remote', 'Remotes', false],
    ['tag', 'Tags', true],
  ]);
  const tagSpan = spans[2]!;
  expect(blockLength(tagSpan, 2)).toBe(0);
  expect(tagSpan.total).toBe(6);
  expect(list.count).toBe(9);
  expect(list.listed).toBe(3);
  expect(list.focusedBlock(tags[3]!.name)).toBe(-1);
  expect(list.focusedBlock(remote.name)).toBe(1);
  expect(groupReferences(refs, 'absent', new Set(['tag'])).blocks).toBe(0);
});

test('createReferenceGroupCollector matches groupReferences and populates the frozen default cache', () => {
  const local = [reference('local', 'a'), reference('local', 'b')];
  const remote = [reference('remote', 'origin/a'), reference('remote', 'origin/b')];
  const tags = Array.from({ length: 11 }, (_, i) => reference('tag', 'v' + i));
  const stash = reference('stash', 'stash');
  const other = [reference('other', 'n1'), reference('other', 'n2')];
  const refs = Object.freeze([
    other[0]!,
    tags[0]!,
    local[0]!,
    ...tags.slice(1, 5),
    remote[0]!,
    stash,
    local[1]!,
    remote[1]!,
    ...tags.slice(5),
    other[1]!,
  ]);
  const collector = createReferenceGroupCollector();
  for (const ref of refs) collector.add(ref);
  const collected = collector.commit(refs);

  // Calling groupReferences with empty query & collapsed hits the committed cache.
  expect(groupReferences(refs, '')).toBe(collected);

  const baseline = groupReferences([...refs], '');
  expect(collected.count).toBe(baseline.count);
  expect(collected.listed).toBe(baseline.listed);
  expect(collected.blocks).toBe(baseline.blocks);
  for (let i = 0; i < baseline.blocks; i++) {
    expect(collected.section(i)).toEqual(baseline.section(i));
  }
  for (const ref of refs) {
    expect(collected.focusedBlock(ref.name)).toBe(baseline.focusedBlock(ref.name));
  }
});
