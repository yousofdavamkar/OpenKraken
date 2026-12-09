import { expect, test } from 'vitest';
import { requestSchema, serviceRequestSchema } from './src/index.js';

test('external tool, preference, and tab reorder IPC requests are strict and main-only', () => {
  const repoId = 'a'.repeat(64);
  const pathBytes = Buffer.from('README.md').toString('base64');
  const validRequests = [
    { id: crypto.randomUUID(), method: 'externalToolsRead' },
    {
      id: crypto.randomUUID(),
      method: 'externalToolsSave',
      revision: 0,
      editor: { kind: 'preset', id: 'code' },
      diff: { kind: 'preset', id: 'meld' },
    },
    { id: crypto.randomUUID(), method: 'externalToolsPickExecutable', tool: 'editor' },
    { id: crypto.randomUUID(), method: 'openInExternalEditor', repoId },
    { id: crypto.randomUUID(), method: 'openInExternalEditor', repoId, pathBytes },
    { id: crypto.randomUUID(), method: 'openInExternalDiff', repoId, pathBytes, side: 'worktree' },
    { id: crypto.randomUUID(), method: 'userPreferencesRead' },
    {
      id: crypto.randomUUID(),
      method: 'userPreferencesSave',
      revision: 0,
      reopenLastTabOnLaunch: true,
      autoFetchInterval: 15,
    },
    {
      id: crypto.randomUUID(),
      method: 'repoPreferencesSave',
      repoId,
      patch: { autoFetchInterval: 5 },
    },
    {
      id: crypto.randomUUID(),
      method: 'repositoryTabReorder',
      order: [repoId, 'b'.repeat(64)],
    },
  ];

  for (const request of validRequests) {
    expect(requestSchema.safeParse(request).success, request.method).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success, request.method).toBe(false);
    // Strict schemas must reject arbitrary extra properties like shell commands or paths.
    expect(
      requestSchema.safeParse({ ...request, command: 'rm -rf /', shell: true }).success,
      `${request.method} extra`,
    ).toBe(false);
  }

  // Reject invalid editor preset, invalid interval, control chars in custom path, and invalid repoId.
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'externalToolsSave',
      revision: 0,
      editor: { kind: 'preset', id: 'sh -c evil' },
      diff: { kind: 'auto' },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'externalToolsSave',
      revision: 0,
      editor: { kind: 'custom', path: '/usr/bin/code\0--evil' },
      diff: { kind: 'auto' },
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'userPreferencesSave',
      revision: 0,
      reopenLastTabOnLaunch: false,
      autoFetchInterval: 99,
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'openInExternalEditor',
      repoId: 'not-a-sha256',
    }).success,
  ).toBe(false);
});
