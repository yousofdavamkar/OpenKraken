import { expect, test } from 'vitest';
import { requestSchema } from '@openkraken/ipc-contract';
import { DiscoveredRepositories } from './src/discovered-repositories.js';

test('DiscoveredRepositories issues opaque session IDs and never accepts forged or stale tokens', () => {
  const store = new DiscoveredRepositories();
  const root = '/tmp/workspace';
  const first = store.record(root, [
    '/tmp/workspace',
    '/tmp/workspace/alpha',
    '/tmp/workspace/team/beta',
  ]);
  expect(first.root).toBe(root);
  expect(first.repositories).toHaveLength(3);
  expect(
    first.repositories.map((repo) => ({ name: repo.name, relativePath: repo.relativePath })),
  ).toEqual([
    { name: 'workspace', relativePath: '.' },
    { name: 'alpha', relativePath: 'alpha' },
    { name: 'beta', relativePath: 'team/beta' },
  ]);

  const betaId = first.repositories[2]!.id;
  expect(store.resolve(betaId)).toBe('/tmp/workspace/team/beta');
  expect(store.resolve(crypto.randomUUID())).toBeUndefined();

  // A subsequent scan invalidates IDs from earlier scans.
  const second = store.record('/tmp/other', ['/tmp/other/gamma']);
  expect(store.resolve(betaId)).toBeUndefined();
  expect(store.resolve(second.repositories[0]!.id)).toBe('/tmp/other/gamma');

  // clear() revokes all IDs immediately.
  store.clear();
  expect(store.resolve(second.repositories[0]!.id)).toBeUndefined();
});

test('discovery IPC schemas reject renderer-supplied paths and require opaque UUID discovery IDs', () => {
  expect(requestSchema.safeParse({ id: crypto.randomUUID(), method: 'discover' }).success).toBe(
    true,
  );
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'discover',
      path: '/etc',
    }).success,
  ).toBe(false);

  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'openDiscoveredRepository',
      discoveryId: crypto.randomUUID(),
    }).success,
  ).toBe(true);
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'openDiscoveredRepository',
      discoveryId: '/tmp/arbitrary/path',
    }).success,
  ).toBe(false);
  expect(
    requestSchema.safeParse({
      id: crypto.randomUUID(),
      method: 'openDiscoveredRepository',
      discoveryId: crypto.randomUUID(),
      path: '/tmp/arbitrary/path',
    }).success,
  ).toBe(false);
});
