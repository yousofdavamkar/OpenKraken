import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { detectUnsupportedFutureVersion } from './profile-version.js';
import {
  agentStatusSettingsSchema,
  aiSettingsSchema,
  commandUsageSchema,
  appearanceSettingsSchema,
  defaultAiBaseUrls,
  defaultAiModels,
  externalToolsSettingsSchema,
  maxRepoPreferencesEntries,
  repoPreferencesEntrySchema,
  repoPreferencesMapSchema,
  userPreferencesSettingsSchema,
  type AgentStatusSettings,
  type AiProvider,
  type AiSettings,
  type AppearanceSettings,
  type AutoFetchInterval,
  type ExternalDiffSelection,
  type ExternalEditorSelection,
  type ExternalToolsSettings,
  type RepoPreferencesEntry,
  type RepoPreferencesMap,
  type UiLanguage,
  type UserPreferencesSettings,
  type UserPreferencesState,
  type UserTheme,
  emptyKeymap,
  parseKeymap,
  type CommandId,
  type CommandPreferences,
  type CommandUsage,
} from '@openkraken/ipc-contract';
const diskSchema = z
  .object({
    version: z.literal(1),
    commands: z
      .object({
        revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        keymap: z.string().max(32768),
        usage: commandUsageSchema,
      })
      .strict()
      .optional(),
    appearance: appearanceSettingsSchema.optional(),
    externalTools: externalToolsSettingsSchema.optional(),
    preferences: userPreferencesSettingsSchema.optional(),
    ai: aiSettingsSchema.optional(),
    agentStatus: agentStatusSettingsSchema.optional(),
  })
  .strict();
const halfLife = 14 * 24 * 60 * 60 * 1000;
// A legacy keymap may expand to six JSON bytes per UTF-16 code unit.
const maxSettingsBytes = 256 * 1024;
export class AppSettings {
  private appearance: AppearanceSettings = { revision: 0, mode: 'dark', custom: null };
  private externalTools: ExternalToolsSettings = {
    revision: 0,
    editor: { kind: 'auto' },
    diff: { kind: 'auto' },
  };
  private externalToolsSaved = false;
  private preferences: UserPreferencesSettings = {
    revision: 0,
    reopenLastTabOnLaunch: false,
    autoFetchInterval: 0,
    language: 'system',
    repoPreferences: {},
  };
  private preferencesInitialized = false;
  private ai: AiSettings = {
    revision: 0,
    enabled: false,
    provider: 'openai-compatible',
    baseUrl: defaultAiBaseUrls['openai-compatible'],
    model: defaultAiModels['openai-compatible'],
  };
  private aiSaved = false;
  private agentStatus: AgentStatusSettings = {
    revision: 0,
    enabled: false,
  };
  private agentStatusSaved = false;
  private file: string;
  private source: string | null = null;
  private state: CommandPreferences = {
    revision: 0,
    keymap: emptyKeymap,
    usage: {},
    initialized: false,
    warning: null,
  };
  private ready: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private directory: string) {
    this.file = join(directory, 'settings.json');
    this.ready = this.load();
  }
  private async readSource() {
    try {
      const info = await lstat(this.file);
      if (!info.isFile() || info.size > maxSettingsBytes)
        throw new Error('Unsupported settings file.');
      return await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  private async load() {
    try {
      this.source = await this.readSource();
      if (this.source === null) return;
      this.state.initialized = true;
      try {
        const parsed: unknown = JSON.parse(this.source);
        if (detectUnsupportedFutureVersion(parsed, 1) !== null) {
          this.state.warning = 'unsupported-version';
          this.preferencesInitialized = true;
          return;
        }
        const disk = diskSchema.parse(parsed);
        for (const id of Object.keys(disk.commands?.usage ?? {}) as CommandId[])
          if (disk.commands!.usage[id]!.time > Date.now() + 300000) delete disk.commands!.usage[id];
        this.appearance = disk.appearance ?? this.appearance;
        if (disk.externalTools) {
          this.externalTools = disk.externalTools;
          this.externalToolsSaved = true;
        }
        if (disk.preferences) {
          this.preferences = disk.preferences;
          this.preferencesInitialized = true;
        }
        if (disk.ai) {
          this.ai = disk.ai;
          this.aiSaved = true;
        }
        if (disk.agentStatus) {
          this.agentStatus = disk.agentStatus;
          this.agentStatusSaved = true;
        }
        this.state = {
          ...this.state,
          ...disk.commands,
          initialized: !!disk.commands,
          warning: null,
        };
      } catch {
        this.state.warning = 'corrupt';
      }
    } catch {
      this.state = { ...this.state, initialized: true, warning: 'unreadable' };
      this.preferencesInitialized = true;
    }
  }
  private enqueue<T>(work: () => Promise<T>) {
    const next = this.writes
      .catch(() => {})
      .then(async () => {
        await this.ready;
        return work();
      });
    this.writes = next;
    return next;
  }
  async read() {
    await this.ready;
    await this.writes.catch(() => {});
    return structuredClone(this.state);
  }
  async readAppearance() {
    await this.read();
    return { ...this.appearance, warning: this.state.warning };
  }
  saveAppearance(mode: AppearanceSettings['mode'], revision: number, custom?: UserTheme | null) {
    return this.enqueue(async () => {
      if (revision !== this.appearance.revision)
        throw new Error('Appearance changed. Reopen the dialog before saving.');
      const appearance = appearanceSettingsSchema.parse({
        mode,
        revision: revision + 1,
        custom: custom === undefined ? this.appearance.custom : custom,
      });
      await this.persist(this.state, { appearance, repair: true, initializeCommands: false });
      return { ...this.appearance, warning: this.state.warning };
    });
  }
  async readExternalTools() {
    await this.read();
    return { ...structuredClone(this.externalTools), warning: this.state.warning };
  }
  saveExternalTools(
    editor: ExternalEditorSelection,
    diff: ExternalDiffSelection,
    revision: number,
  ) {
    return this.enqueue(async () => {
      if (revision !== this.externalTools.revision)
        throw new Error('External tools settings changed. Reopen the dialog before saving.');
      const externalTools = externalToolsSettingsSchema.parse({
        revision: revision + 1,
        editor,
        diff,
      });
      await this.persist(this.state, {
        externalTools,
        saveExternalTools: true,
        repair: true,
        initializeCommands: false,
      });
      return { ...structuredClone(this.externalTools), warning: this.state.warning };
    });
  }
  async readPreferences(): Promise<UserPreferencesState> {
    await this.read();
    return {
      ...structuredClone(this.preferences),
      initialized: this.preferencesInitialized,
      warning: this.state.warning,
    };
  }
  migratePreferences(input: {
    reopenLastTabOnLaunch?: boolean;
    autoFetchInterval?: AutoFetchInterval;
    language?: UiLanguage;
    repoPreferences: RepoPreferencesMap;
  }): Promise<UserPreferencesState> {
    return this.enqueue(async () => {
      if (this.preferencesInitialized || this.state.warning) {
        return {
          ...structuredClone(this.preferences),
          initialized: this.preferencesInitialized,
          warning: this.state.warning,
        };
      }
      const cleanRepoPrefs = repoPreferencesMapSchema.parse(input.repoPreferences);
      const preferences = userPreferencesSettingsSchema.parse({
        revision: this.preferences.revision,
        reopenLastTabOnLaunch: input.reopenLastTabOnLaunch ?? false,
        autoFetchInterval: input.autoFetchInterval ?? 0,
        language: input.language ?? 'system',
        repoPreferences: cleanRepoPrefs,
      });
      await this.persist(this.state, {
        preferences,
        initializePreferences: true,
        initializeCommands: false,
      });
      return {
        ...structuredClone(this.preferences),
        initialized: this.preferencesInitialized,
        warning: this.state.warning,
      };
    });
  }
  savePreferences(
    reopenLastTabOnLaunch: boolean,
    autoFetchInterval: AutoFetchInterval,
    revision: number,
    language: UiLanguage = this.preferences.language,
  ): Promise<UserPreferencesState> {
    return this.enqueue(async () => {
      if (revision !== this.preferences.revision)
        throw new Error('Preferences changed. Reopen the dialog before saving.');
      const preferences = userPreferencesSettingsSchema.parse({
        ...this.preferences,
        revision: revision + 1,
        reopenLastTabOnLaunch,
        autoFetchInterval,
        language,
      });
      await this.persist(this.state, {
        preferences,
        initializePreferences: true,
        repair: true,
        initializeCommands: false,
      });
      return {
        ...structuredClone(this.preferences),
        initialized: this.preferencesInitialized,
        warning: this.state.warning,
      };
    });
  }
  saveRepoPreferences(repoId: string, patch: RepoPreferencesEntry): Promise<UserPreferencesState> {
    return this.enqueue(async () => {
      if (!/^[0-9a-f]{64}$/.test(repoId)) throw new Error('Invalid repository identifier.');
      const cleanPatch = repoPreferencesEntrySchema.parse(patch);
      const nextMap: RepoPreferencesMap = structuredClone(this.preferences.repoPreferences);
      const existing: RepoPreferencesEntry = { ...(nextMap[repoId] ?? {}) };
      if (cleanPatch.autoFetchInterval !== undefined)
        existing.autoFetchInterval = cleanPatch.autoFetchInterval;
      if (cleanPatch.historyColumns === null) delete existing.historyColumns;
      else if (cleanPatch.historyColumns !== undefined)
        existing.historyColumns = cleanPatch.historyColumns;
      if (existing.autoFetchInterval === undefined && existing.historyColumns === undefined) {
        delete nextMap[repoId];
      } else {
        delete nextMap[repoId];
        nextMap[repoId] = existing;
        const keys = Object.keys(nextMap);
        while (keys.length > maxRepoPreferencesEntries) {
          const oldest = keys.shift()!;
          delete nextMap[oldest];
        }
      }
      const preferences = userPreferencesSettingsSchema.parse({
        ...this.preferences,
        revision: this.preferences.revision + 1,
        repoPreferences: nextMap,
      });
      await this.persist(this.state, {
        preferences,
        initializePreferences: true,
        repair: false,
        initializeCommands: false,
      });
      return {
        ...structuredClone(this.preferences),
        initialized: this.preferencesInitialized,
        warning: this.state.warning,
      };
    });
  }
  async readAiSettings() {
    await this.read();
    return { ...structuredClone(this.ai), warning: this.state.warning };
  }
  saveAiSettings(
    input: { enabled: boolean; provider: AiProvider; baseUrl: string; model: string },
    revision: number,
  ) {
    return this.enqueue(async () => {
      if (revision !== this.ai.revision)
        throw new Error('AI assistant settings changed. Reopen the dialog before saving.');
      const ai = aiSettingsSchema.parse({
        revision: revision + 1,
        enabled: input.enabled,
        provider: input.provider,
        baseUrl: input.baseUrl,
        model: input.model,
      });
      await this.persist(this.state, {
        ai,
        saveAi: true,
        repair: true,
        initializeCommands: false,
      });
      return { ...structuredClone(this.ai), warning: this.state.warning };
    });
  }
  async readAgentStatusSettings() {
    await this.read();
    return { ...structuredClone(this.agentStatus), warning: this.state.warning };
  }
  saveAgentStatusSettings(enabled: boolean, revision: number) {
    return this.enqueue(async () => {
      if (revision !== this.agentStatus.revision)
        throw new Error('Coding-agent status settings changed. Reopen the dialog before saving.');
      const agentStatus = agentStatusSettingsSchema.parse({
        revision: revision + 1,
        enabled,
      });
      await this.persist(this.state, {
        agentStatus,
        saveAgentStatus: true,
        repair: true,
        initializeCommands: false,
      });
      return { ...structuredClone(this.agentStatus), warning: this.state.warning };
    });
  }
  idle() {
    return this.writes.catch(() => {});
  }
  private async persist(
    next: CommandPreferences,
    {
      repair = false,
      appearance = this.appearance,
      externalTools = this.externalTools,
      saveExternalTools = false,
      preferences = this.preferences,
      initializePreferences = false,
      ai = this.ai,
      saveAi = false,
      agentStatus = this.agentStatus,
      saveAgentStatus = false,
      initializeCommands = true,
    } = {},
  ) {
    const initialized = initializeCommands || next.initialized;
    const keepExternalTools = saveExternalTools || this.externalToolsSaved;
    const keepPreferences = initializePreferences || this.preferencesInitialized;
    const keepAi = saveAi || this.aiSaved;
    const keepAgentStatus = saveAgentStatus || this.agentStatusSaved;
    if (this.state.warning === 'unsupported-version')
      throw new Error(
        'Settings were written by a newer version of OpenKraken and are preserved read-only. Upgrade OpenKraken before saving changes.',
      );
    if (this.state.warning === 'unreadable' || (this.state.warning === 'corrupt' && !repair))
      throw new Error('Settings could not be read. Repair the settings before saving changes.');
    if ((await this.readSource()) !== this.source)
      throw new Error('Settings changed on disk. Restart OpenKraken before saving changes.');
    const raw = JSON.stringify(
      diskSchema.parse({
        version: 1,
        commands: initialized
          ? { revision: next.revision, keymap: next.keymap, usage: next.usage }
          : undefined,
        appearance,
        ...(keepExternalTools ? { externalTools } : {}),
        ...(keepPreferences ? { preferences } : {}),
        ...(keepAi ? { ai } : {}),
        ...(keepAgentStatus ? { agentStatus } : {}),
      }),
      null,
      2,
    );
    if (Buffer.byteLength(raw, 'utf8') > maxSettingsBytes)
      throw new Error('Settings exceed the supported file size.');
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (this.state.warning === 'corrupt' && this.source !== null)
      await writeFile(join(this.directory, `settings.corrupt-${randomUUID()}.json`), this.source, {
        flag: 'wx',
        mode: 0o600,
      });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(raw);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
      this.source = raw;
      this.state = { ...next, initialized, warning: null };
      this.appearance = appearance;
      this.externalTools = externalTools;
      this.externalToolsSaved = keepExternalTools;
      this.preferences = preferences;
      this.preferencesInitialized = keepPreferences;
      this.ai = ai;
      this.aiSaved = keepAi;
      this.agentStatus = agentStatus;
      this.agentStatusSaved = keepAgentStatus;
    } finally {
      await rm(temporary, { force: true });
    }
    return structuredClone(this.state);
  }
  migrate(keymap: string, usage: CommandUsage) {
    return this.enqueue(async () => {
      if (this.state.initialized) return structuredClone(this.state);
      // Preserve an invalid legacy keymap for repair; it never becomes an effective binding.
      const clean = commandUsageSchema.parse(usage);
      for (const id of Object.keys(clean) as CommandId[])
        if (clean[id]!.time > Date.now() + 300000) delete clean[id];
      return this.persist({ ...this.state, keymap, usage: clean });
    });
  }
  save(keymap: string, revision: number) {
    return this.enqueue(async () => {
      if (revision !== this.state.revision)
        throw new Error('Keyboard shortcuts changed. Reopen this dialog before saving.');
      const bindings = parseKeymap(keymap);
      return this.persist(
        {
          ...this.state,
          revision: revision + 1,
          keymap: JSON.stringify({ version: 1, bindings }, null, 2),
        },
        { repair: true },
      );
    });
  }
  record(id: CommandId) {
    return this.enqueue(async () => {
      if (this.state.warning) return structuredClone(this.state);
      const now = Date.now();
      const prior = this.state.usage[id];
      const weight =
        prior && prior.time <= now + 300000
          ? prior.weight * 2 ** (-Math.max(0, now - prior.time) / halfLife)
          : 0;
      return this.persist({
        ...this.state,
        usage: { ...this.state.usage, [id]: { weight: Math.min(1000, weight + 1), time: now } },
      });
    });
  }
}
