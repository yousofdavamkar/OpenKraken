import { expect, test } from 'vitest';
import { parseCliLaunch, receiveCliLaunch, resolveCliLocalPath } from './src/cli-launch.js';
import { RepositoryLinks } from './src/repository-links.js';

test('resolveCliLocalPath resolves absolute, dot, and clean relative paths on POSIX', () => {
  expect(resolveCliLocalPath('/home/user/repo', '/work', 'linux')).toBe('/home/user/repo');
  expect(resolveCliLocalPath('/home/user/repo/', '/work', 'linux')).toBe('/home/user/repo/');
  expect(resolveCliLocalPath('.', '/work/my repo', 'linux')).toBe('/work/my repo');
  expect(resolveCliLocalPath('./', '/work/my repo', 'linux')).toBe('/work/my repo');
  expect(resolveCliLocalPath('./sub/project', '/work/base', 'linux')).toBe(
    '/work/base/sub/project',
  );
  expect(resolveCliLocalPath('nested/repo/', '/work/base', 'linux')).toBe('/work/base/nested/repo');
  expect(resolveCliLocalPath('/home/user/100% legit', '/work', 'linux')).toBe(
    '/home/user/100% legit',
  );
});

test('resolveCliLocalPath rejects traversal, UNC/device, schemes and control characters', () => {
  for (const bad of [
    '',
    '..',
    '../sibling',
    './../sibling',
    'sub/../other',
    '/tmp/../etc',
    '/tmp/./repo',
    '/tmp//repo',
    '//server/share',
    '/tmp/\\repo',
    'sub\\repo',
    '/tmp/\0repo',
    '/tmp/\nrepo',
    '/tmp/\u202erepo',
    'openkraken://login?token=secret',
    'https://example.test/repo',
    'file:///tmp/repo',
    'x'.repeat(16385),
  ]) {
    expect(resolveCliLocalPath(bad, '/work/base', 'linux'), bad).toBeNull();
  }
  expect(resolveCliLocalPath('.', '../bad-cwd', 'linux')).toBeNull();
});

test('resolveCliLocalPath enforces Windows drive, device, UNC and traversal rules', () => {
  expect(resolveCliLocalPath('C:\\Users\\Dev\\repo', 'D:\\work', 'win32')).toBe(
    'C:\\Users\\Dev\\repo',
  );
  expect(resolveCliLocalPath('.', 'D:\\work\\repo', 'win32')).toBe('D:\\work\\repo');
  expect(resolveCliLocalPath('.\\child', 'D:\\work', 'win32')).toBe('D:\\work\\child');
  for (const bad of [
    '\\\\host\\share',
    '\\\\?\\C:\\repo',
    '//host/share',
    'C:relative',
    'C:\\repo\\..\\other',
    '..\\other',
    'C:\\repo:stream',
    'C:\\NUL\\repo',
    'C:\\repo\\CON.txt',
    'C:\\repo.\\child',
    'C:\\repo \\child',
    'sub\\AUX\\repo',
  ]) {
    expect(resolveCliLocalPath(bad, 'D:\\work', 'win32'), bad).toBeNull();
  }
});

test('parseCliLaunch skips Electron flags and unpackaged app entry while keeping URIs and paths', () => {
  // Unpackaged launch with no target produces nothing.
  expect(
    parseCliLaunch({
      argv: ['/usr/bin/electron', '/repo/apps/desktop', '--user-data-dir=/tmp/profile'],
      workingDirectory: '/repo',
      platform: 'linux',
      isPackaged: false,
    }),
  ).toEqual([]);

  // Unpackaged launch with flags before and after the app entry plus a relative directory.
  expect(
    parseCliLaunch({
      argv: [
        '/usr/bin/electron',
        '--no-sandbox',
        '--user-data-dir',
        '/tmp/profile',
        '/repo/apps/desktop',
        '--enable-logging',
        './my-project',
      ],
      workingDirectory: '/home/dev',
      platform: 'linux',
      isPackaged: false,
    }),
  ).toEqual([{ kind: 'path', value: '/home/dev/my-project' }]);

  // Packaged launch accepts the first positional argument directly and supports `--`.
  expect(
    parseCliLaunch({
      argv: ['/opt/OpenKraken/openkraken', '--disable-gpu', '--', '-dash-repo'],
      workingDirectory: '/home/dev',
      platform: 'linux',
      isPackaged: true,
    }),
  ).toEqual([{ kind: 'path', value: '/home/dev/-dash-repo' }]);

  // URIs are never consumed as the unpackaged app entry or misinterpreted as relative paths.
  expect(
    parseCliLaunch({
      argv: [
        '/usr/bin/electron',
        '/repo/apps/desktop',
        'openkraken://login?token=secret',
        'https://example.test/evil',
      ],
      workingDirectory: '/home/dev',
      platform: 'linux',
      isPackaged: false,
    }),
  ).toEqual([{ kind: 'uri', value: 'openkraken://login?token=secret' }]);
});

test('receiveCliLaunch feeds RepositoryLinks consent flow without replacing reviewed targets', () => {
  let notifications = 0;
  const links = new RepositoryLinks('linux', () => {
    notifications++;
  });

  // Invalid URI and traversal paths create no proposal.
  expect(
    receiveCliLaunch(links, {
      argv: ['openkraken', 'openkraken://login?token=secret', '/tmp/../etc'],
      workingDirectory: '/home/dev',
      platform: 'linux',
      isPackaged: true,
    }),
  ).toBe(false);
  expect(links.read()).toBeNull();
  expect(notifications).toBe(0);

  // First valid CLI directory becomes a single pending proposal.
  expect(
    receiveCliLaunch(links, {
      argv: ['openkraken', '.'],
      workingDirectory: '/home/dev/first-repo',
      platform: 'linux',
      isPackaged: true,
    }),
  ).toBe(true);
  const pending = links.read()!;
  expect(pending.path).toBe('/home/dev/first-repo');
  expect(notifications).toBe(1);

  // A second CLI invocation cannot overwrite the unreviewed proposal.
  expect(
    receiveCliLaunch(links, {
      argv: ['openkraken', '/home/dev/second-repo'],
      workingDirectory: '/home/dev',
      platform: 'linux',
      isPackaged: true,
    }),
  ).toBe(false);
  expect(links.read()).toEqual(pending);
  expect(links.accept(pending.id)).toBe('/home/dev/first-repo');
  expect(links.read()).toBeNull();
});
