import { afterEach, expect, test } from 'vitest';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppSettings } from './src/app-settings.js';

let profile: string;
afterEach(async () => {
  if (profile) await rm(profile, { recursive: true, force: true });
});

test('AppSettings persists external tools and user preferences atomically across restarts', async () => {
  profile = await mkdtemp(join(tmpdir(), 'ok-app-settings-'));
  const first = new AppSettings(profile);

  expect(await first.readExternalTools()).toEqual({
    revision: 0,
    editor: { kind: 'auto' },
    diff: { kind: 'auto' },
    warning: null,
  });
  expect(await first.readPreferences()).toEqual({
    revision: 0,
    reopenLastTabOnLaunch: false,
    autoFetchInterval: 0,
    language: 'system',
    repoPreferences: {},
    initialized: false,
    warning: null,
  });

  const savedTools = await first.saveExternalTools(
    { kind: 'preset', id: 'code' },
    { kind: 'preset', id: 'meld' },
    0,
  );
  expect(savedTools.revision).toBe(1);
  // Stale revision is rejected.
  await expect(first.saveExternalTools({ kind: 'auto' }, { kind: 'auto' }, 0)).rejects.toThrow(
    /changed/,
  );

  const savedPrefs = await first.savePreferences(true, 15, 0, 'es');
  expect(savedPrefs).toMatchObject({
    revision: 1,
    reopenLastTabOnLaunch: true,
    autoFetchInterval: 15,
    language: 'es',
    initialized: true,
    warning: null,
  });

  const repoId = 'a'.repeat(64);
  const withRepo = await first.saveRepoPreferences(repoId, {
    autoFetchInterval: 5,
    historyColumns: { author: 200 },
  });
  expect(withRepo.repoPreferences[repoId]).toEqual({
    autoFetchInterval: 5,
    historyColumns: { author: 200 },
  });
  await first.idle();

  if (process.platform !== 'win32')
    expect((await stat(join(profile, 'settings.json'))).mode & 0o777).toBe(0o600);

  // Reload in a fresh AppSettings instance.
  const second = new AppSettings(profile);
  expect(await second.readExternalTools()).toEqual({
    revision: 1,
    editor: { kind: 'preset', id: 'code' },
    diff: { kind: 'preset', id: 'meld' },
    warning: null,
  });
  expect(await second.readPreferences()).toEqual({
    revision: 2,
    reopenLastTabOnLaunch: true,
    autoFetchInterval: 15,
    language: 'es',
    repoPreferences: {
      [repoId]: { autoFetchInterval: 5, historyColumns: { author: 200 } },
    },
    initialized: true,
    warning: null,
  });

  // Saving externalTools or preferences never marks commands as initialized.
  expect((await second.read()).initialized).toBe(false);
});

test('AppSettings migrates legacy preferences once and preserves corrupt settings backups', async () => {
  profile = await mkdtemp(join(tmpdir(), 'ok-app-settings-migrate-'));
  const repoId = 'b'.repeat(64);
  const store = new AppSettings(profile);

  const migrated = await store.migratePreferences({
    reopenLastTabOnLaunch: true,
    autoFetchInterval: 30,
    repoPreferences: { [repoId]: { autoFetchInterval: 15 } },
  });
  expect(migrated).toMatchObject({
    reopenLastTabOnLaunch: true,
    autoFetchInterval: 30,
    repoPreferences: { [repoId]: { autoFetchInterval: 15 } },
    initialized: true,
  });

  // Second migration is a no-op.
  const second = await store.migratePreferences({
    reopenLastTabOnLaunch: false,
    autoFetchInterval: 0,
    repoPreferences: {},
  });
  expect(second.reopenLastTabOnLaunch).toBe(true);
  expect(second.repoPreferences[repoId]?.autoFetchInterval).toBe(15);

  // Corrupt settings file is preserved untouched until explicit repair save.
  const damagedDir = await mkdtemp(join(tmpdir(), 'ok-app-settings-corrupt-'));
  try {
    await writeFile(join(damagedDir, 'settings.json'), '{broken json');
    const broken = new AppSettings(damagedDir);
    const read = await broken.readPreferences();
    expect(read.warning).toBe('corrupt');
    await broken.migratePreferences({ repoPreferences: {} });
    expect(await readFile(join(damagedDir, 'settings.json'), 'utf8')).toBe('{broken json');

    const repaired = await broken.savePreferences(true, 5, 0);
    expect(repaired.warning).toBeNull();
    expect(repaired.reopenLastTabOnLaunch).toBe(true);
    const backups = (await readdir(damagedDir)).filter((name) =>
      name.startsWith('settings.corrupt-'),
    );
    expect(backups).toHaveLength(1);
    expect(await readFile(join(damagedDir, backups[0]!), 'utf8')).toBe('{broken json');
  } finally {
    await rm(damagedDir, { recursive: true, force: true });
  }
});

test('AppSettings loads legacy preferences without a language field as system', async () => {
  profile = await mkdtemp(join(tmpdir(), 'ok-app-settings-legacy-lang-'));
  await writeFile(
    join(profile, 'settings.json'),
    JSON.stringify({
      version: 1,
      preferences: {
        revision: 3,
        reopenLastTabOnLaunch: true,
        autoFetchInterval: 5,
        repoPreferences: {},
      },
    }),
  );
  const store = new AppSettings(profile);
  expect(await store.readPreferences()).toEqual({
    revision: 3,
    reopenLastTabOnLaunch: true,
    autoFetchInterval: 5,
    language: 'system',
    repoPreferences: {},
    initialized: true,
    warning: null,
  });
});
