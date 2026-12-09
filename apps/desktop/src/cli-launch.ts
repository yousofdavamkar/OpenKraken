import { posix, win32 } from 'node:path';
import { validateLocalRepositoryPath, type RepositoryLinks } from './repository-links.js';

export type CliLaunchTarget = { kind: 'uri'; value: string } | { kind: 'path'; value: string };

export interface CliLaunchOptions {
  argv: readonly string[];
  workingDirectory: string;
  platform: NodeJS.Platform;
  isPackaged: boolean;
}

/** Known Chromium/Electron flags that consume a separate following value argument. */
const flagsWithValue = new Set([
  '--user-data-dir',
  '--app',
  '--inspect',
  '--inspect-brk',
  '--remote-debugging-port',
  '--js-flags',
  '--log-file',
  '--crash-dumps-dir',
  '--proxy-server',
  '--lang',
  '-r',
  '--require',
]);

const schemePattern = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/**
 * Resolves a local CLI path argument (absolute, `.`, or relative without `..`) against
 * `workingDirectory` and validates the result strictly without touching the filesystem.
 */
export function resolveCliLocalPath(
  raw: string,
  workingDirectory: string,
  platform: NodeJS.Platform,
): string | null {
  if (
    !raw ||
    raw.length > 16384 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(raw) ||
    schemePattern.test(raw) ||
    /^openkraken:/i.test(raw)
  )
    return null;

  if (platform === 'win32') {
    if (raw.startsWith('\\\\') || raw.startsWith('//')) return null;
    if (/^[a-z]:(?![\\/])/i.test(raw)) return null;
    if (/^[a-z]:[\\/]/i.test(raw)) return validateLocalRepositoryPath(raw, platform);
    if (/[:<>"|?*]/.test(raw)) return null;
  } else {
    if (raw.startsWith('//') || raw.includes('\\')) return null;
    if (raw.startsWith('/')) return validateLocalRepositoryPath(raw, platform);
  }

  const base = validateLocalRepositoryPath(workingDirectory, platform);
  if (base === null) return null;

  const segments = platform === 'win32' ? raw.split(/[\\/]/) : raw.split('/');
  if (segments.length > 1 && segments.at(-1) === '') segments.pop();
  if (segments.length === 1 && segments[0] === '.') return base;
  if (segments[0] === '.') segments.shift();
  if (segments.length === 0 || segments.some((part) => !part || part === '.' || part === '..'))
    return null;
  if (
    platform === 'win32' &&
    segments.some(
      (part) =>
        /[ .]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
    )
  )
    return null;

  const joined =
    platform === 'win32' ? win32.join(base, ...segments) : posix.join(base, ...segments);
  return validateLocalRepositoryPath(joined, platform);
}

/**
 * Extracts `openkraken://` URIs and validated local directory paths from Electron cold-start
 * `process.argv` or `second-instance` `commandLine`. Ignores Chromium/Electron flags and the
 * unpackaged Electron app entry argument.
 */
export function parseCliLaunch({
  argv,
  workingDirectory,
  platform,
  isPackaged,
}: CliLaunchOptions): CliLaunchTarget[] {
  const targets: CliLaunchTarget[] = [];
  let afterDoubleDash = false;
  let skippedAppEntry = isPackaged;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (!afterDoubleDash) {
      if (arg === '--') {
        afterDoubleDash = true;
        continue;
      }
      if (arg.startsWith('-')) {
        if (!arg.includes('=') && flagsWithValue.has(arg)) i++;
        continue;
      }
    }
    if (/^openkraken:\/\//i.test(arg)) {
      targets.push({ kind: 'uri', value: arg });
      continue;
    }
    if (!skippedAppEntry) {
      skippedAppEntry = true;
      continue;
    }
    if (schemePattern.test(arg)) continue;
    const resolved = resolveCliLocalPath(arg, workingDirectory, platform);
    if (resolved !== null) targets.push({ kind: 'path', value: resolved });
  }
  return targets;
}

/** Routes CLI arguments into `RepositoryLinks` so every target still requires explicit consent. */
export function receiveCliLaunch(links: RepositoryLinks, options: CliLaunchOptions): boolean {
  let received = false;
  for (const target of parseCliLaunch(options)) {
    const ok =
      target.kind === 'uri' ? links.receive(target.value) : links.receiveLocalPath(target.value);
    if (ok) received = true;
  }
  return received;
}
