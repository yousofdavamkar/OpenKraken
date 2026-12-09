import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { protection } from '../../tests/provider-protection.js';
import { ActivityLog } from './src/activity-log.js';
import { AiService } from './src/ai-service.js';
import { AiVault } from './src/ai-vault.js';
import { AppSettings } from './src/app-settings.js';
import { Diagnostics } from './src/diagnostics.js';
import { detectUnsupportedFutureVersion } from './src/profile-version.js';
import { RepositoryTabStore } from './src/repository-tabs.js';
import { Updates } from './src/updates.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  while (temporaryDirectories.length) {
    const dir = temporaryDirectories.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(dir);
  return dir;
}

describe('Forward-version profile schema compatibility & non-destructive migration', () => {
  test('detectUnsupportedFutureVersion identifies only future integer schema versions', () => {
    expect(detectUnsupportedFutureVersion({ version: 99 }, 1)).toBe(99);
    expect(detectUnsupportedFutureVersion({ schemaVersion: 2 }, 1, 'schemaVersion')).toBe(2);
    expect(detectUnsupportedFutureVersion({ version: 1 }, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion({ version: 0 }, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion({ version: -1 }, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion({ version: 1.5 }, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion({ version: '99' }, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion(null, 1)).toBeNull();
    expect(detectUnsupportedFutureVersion([99], 1)).toBeNull();
  });

  test('AppSettings detects version: 99, runs in safe default read-only mode, and never overwrites or destroys the newer file', async () => {
    const profile = await makeTempDir('ok-settings-v99-');
    const settingsPath = join(profile, 'settings.json');
    const futurePayload = JSON.stringify(
      {
        version: 99,
        futureFeatureFlag: { nested: ['keep-my-data'] },
        revision: 42,
        appearance: { mode: 'light' },
        preferences: { defaultCommitMessageTemplate: 'future-template' },
      },
      null,
      2,
    );
    await writeFile(settingsPath, futurePayload, { mode: 0o600 });

    const settings = new AppSettings(profile);
    const commands = await settings.read();
    expect(commands.warning).toBe('unsupported-version');
    expect(JSON.parse(commands.keymap)).toEqual({ version: 1, bindings: {} });
    expect(commands.revision).toBe(0);

    const appearance = await settings.readAppearance();
    expect(appearance.warning).toBe('unsupported-version');
    expect(appearance.mode).toBe('dark');

    const tools = await settings.readExternalTools();
    expect(tools.warning).toBe('unsupported-version');

    const preferences = await settings.readPreferences();
    expect(preferences.warning).toBe('unsupported-version');

    const ai = await settings.readAiSettings();
    expect(ai.warning).toBe('unsupported-version');
    expect(ai.enabled).toBe(false);

    const agentStatus = await settings.readAgentStatusSettings();
    expect(agentStatus.warning).toBe('unsupported-version');
    expect(agentStatus.enabled).toBe(false);

    // Every mutating operation must refuse to clobber the newer profile file.
    const validKeymap = JSON.stringify({ version: 1, bindings: {} });
    await expect(settings.save(validKeymap, 0)).rejects.toThrow(/newer version of OpenKraken/i);
    await expect(settings.saveAppearance('dark', 0, null)).rejects.toThrow(
      /newer version of OpenKraken/i,
    );
    await expect(settings.saveExternalTools({ kind: 'auto' }, { kind: 'auto' }, 0)).rejects.toThrow(
      /newer version of OpenKraken/i,
    );
    await expect(settings.savePreferences(true, 15, 0)).rejects.toThrow(
      /newer version of OpenKraken/i,
    );
    await expect(
      settings.saveRepoPreferences('a'.repeat(64), { autoFetchInterval: 15 }),
    ).rejects.toThrow(/newer version of OpenKraken/i);
    await expect(
      settings.saveAiSettings(
        {
          enabled: true,
          provider: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
        0,
      ),
    ).rejects.toThrow(/newer version of OpenKraken/i);
    await expect(settings.saveAgentStatusSettings(true, 0)).rejects.toThrow(
      /newer version of OpenKraken/i,
    );

    // Non-throwing background/migration helpers must also leave the file untouched.
    const migrated = await settings.migrate(validKeymap, {});
    expect(migrated.warning).toBe('unsupported-version');
    const migratedPrefs = await settings.migratePreferences({
      reopenLastTabOnLaunch: true,
      autoFetchInterval: 5,
      repoPreferences: {},
    });
    expect(migratedPrefs.warning).toBe('unsupported-version');
    const recorded = await settings.record('repository.open');
    expect(recorded.warning).toBe('unsupported-version');

    // AiService.saveConfig must also fail BEFORE writing any API key to AiVault.
    const aiVault = new AiVault(profile, protection());
    const aiService = new AiService(settings, aiVault, { fetchFn: fetch });
    await expect(
      aiService.saveConfig({
        revision: 0,
        enabled: true,
        provider: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-must-not-be-written',
      }),
    ).rejects.toThrow(/newer version of OpenKraken/i);
    expect(await aiVault.has()).toBe(false);

    await settings.idle();

    // Exact original file contents preserved in-place with zero extra/corrupt files created.
    expect(await readFile(settingsPath, 'utf8')).toBe(futurePayload);
    expect(await readdir(profile)).toEqual(['settings.json']);
  });

  test('RepositoryTabStore detects version: 99, surfaces unsupported-version warning, and never overwrites repository-tabs.json', async () => {
    const profile = await makeTempDir('ok-tabs-v99-');
    const tabsPath = join(profile, 'repository-tabs.json');
    const futurePayload = JSON.stringify(
      {
        version: 99,
        tabs: [
          {
            id: 'a'.repeat(64),
            path: '/future/repo',
            workspaceGroup: 'work',
            lastOpenedAt: 1_900_000_000_000,
          },
        ],
      },
      null,
      2,
    );
    await writeFile(tabsPath, futurePayload, { mode: 0o600 });

    const store = new RepositoryTabStore(profile);
    const state = await store.read();
    expect(state).toEqual({
      tabs: [],
      active: null,
      warning: 'unsupported-version',
    });

    // Mutating operations must keep repository-tabs.json byte-for-byte intact.
    const afterOpened = await store.opened('/tmp/some-other-repo');
    expect(afterOpened.warning).toBe('unsupported-version');
    const afterClose = await store.close('a'.repeat(64));
    expect(afterClose.warning).toBe('unsupported-version');
    const afterReorder = await store.reorder(['a'.repeat(64)]);
    expect(afterReorder.warning).toBe('unsupported-version');
    await store.idle();

    expect(await readFile(tabsPath, 'utf8')).toBe(futurePayload);
    expect(await readdir(profile)).toEqual(['repository-tabs.json']);
  });

  test('ActivityLog detects version: 99, keeps safe empty read-only view, and preserves activity.json untouched', async () => {
    const profile = await makeTempDir('ok-activity-v99-');
    const activityPath = join(profile, 'activity.json');
    const futurePayload = JSON.stringify(
      {
        version: 99,
        entries: [{ id: 'future-entry', kind: 'future-op', outcome: 'running' }],
      },
      null,
      2,
    );
    await writeFile(activityPath, futurePayload, { mode: 0o600 });

    const log = new ActivityLog(profile, () => {});
    const initial = await log.read();
    expect(initial).toEqual({
      entries: [],
      warning: 'unsupported-version',
    });

    // Tracking a request must still execute cleanly without overwriting activity.json.
    const tracked = await log.track(
      {
        id: '11111111-1111-4111-8111-111111111111',
        method: 'fetch',
        repoId: 'a'.repeat(64),
        name: 'origin',
      },
      async () => ({ kind: 'ok' }) as never,
    );
    expect(tracked).toEqual({ kind: 'ok' });

    await expect(log.clear()).rejects.toThrow();
    await log.idle();

    expect(await readFile(activityPath, 'utf8')).toBe(futurePayload);
    expect(await readdir(profile)).toEqual(['activity.json']);
  });

  test('Diagnostics detects version: 99 segment file and preserves it untouched across reads, failures, and clears', async () => {
    const dir = await makeTempDir('ok-diag-v99-');
    const segmentPath = join(dir, 'diagnostics-0.json');
    const futurePayload = JSON.stringify(
      {
        version: 99,
        entries: [{ id: 'future-diag-1', type: 'futureTelemetry' }],
      },
      null,
      2,
    );
    await writeFile(segmentPath, futurePayload, { mode: 0o600 });

    const diagnostics = new Diagnostics(dir, {
      version: '0.1.0',
      platform: process.platform,
      arch: process.arch,
    });
    diagnostics.failure('git', 'unexpected');
    const state = await diagnostics.read();
    expect(state.warning).toBe('unsupported-version');
    expect(state.entries).toEqual([]);

    await expect(diagnostics.clear()).rejects.toThrow();
    await diagnostics.close();

    expect(await readFile(segmentPath, 'utf8')).toBe(futurePayload);
    expect(await readdir(dir)).toEqual(['diagnostics-0.json']);
  });

  test('Updates detects schemaVersion: 99 in watermark, automatic checks, and rollback notice without overwriting files', async () => {
    const keys = generateKeyPairSync('ed25519');
    const configuration = {
      feed: 'https://updates.example.test/stable/release.json',
      publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    };
    const runtime = { version: '0.1.0', platform: 'linux', arch: 'x64' };

    // 1. Future watermark file (trusted-release.json).
    const watermarkDir = await makeTempDir('ok-updates-watermark-v99-');
    const watermarkPath = join(watermarkDir, 'trusted-release.json');
    const futureWatermark = JSON.stringify({
      schemaVersion: 99,
      channel: 'stable',
      sequence: 500,
      futureKey: 'preserve-me',
    });
    await writeFile(watermarkPath, futureWatermark, { mode: 0o600 });

    const updaterWatermark = new Updates(watermarkDir, configuration, runtime);
    const watermarkCheck = await updaterWatermark.check();
    expect(watermarkCheck.error).toBe('unsupported-version');
    await updaterWatermark.close();
    expect(await readFile(watermarkPath, 'utf8')).toBe(futureWatermark);

    // 2. Future automatic checks file (automatic-checks.json).
    const autoDir = await makeTempDir('ok-updates-auto-v99-');
    const autoPath = join(autoDir, 'automatic-checks.json');
    const futureAuto = JSON.stringify({
      schemaVersion: 99,
      enabled: true,
      revision: 12,
      cadenceHours: 6,
    });
    await writeFile(autoPath, futureAuto, { mode: 0o600 });

    const updaterAuto = new Updates(autoDir, configuration, runtime);
    const autoState = await updaterAuto.read();
    expect(autoState.automatic.warning).toBe('unsupported-version');
    expect(autoState.automatic.enabled).toBe(false);
    await expect(updaterAuto.setAutomatic(true, null)).rejects.toThrow();
    await updaterAuto.close();
    expect(await readFile(autoPath, 'utf8')).toBe(futureAuto);

    // 3. Future rollback notice file (rollback-notice.json).
    const noticeDir = await makeTempDir('ok-updates-notice-v99-');
    const noticePath = join(noticeDir, 'rollback-notice.json');
    const futureNotice = JSON.stringify({
      schemaVersion: 99,
      restoredFrom: '2.0.0',
      reason: 'future-format',
    });
    await mkdir(noticeDir, { recursive: true, mode: 0o700 });
    await writeFile(noticePath, futureNotice, { mode: 0o600 });

    const updaterNotice = new Updates(noticeDir, configuration, runtime);
    const noticeState = await updaterNotice.read();
    expect(noticeState.recovery).toBeNull();
    await updaterNotice.close();
    expect(await readFile(noticePath, 'utf8')).toBe(futureNotice);
  });
});
