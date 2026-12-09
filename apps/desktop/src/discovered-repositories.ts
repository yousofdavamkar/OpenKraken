import { randomUUID } from 'node:crypto';
import { basename, relative } from 'node:path';
import type { DiscoveredRepository } from '@openkraken/ipc-contract';

const MAX_REPOSITORIES = 5000;

/** Session-scoped map of main-validated discovered repository paths keyed by opaque IDs. */
export class DiscoveredRepositories {
  private entries = new Map<string, string>();

  record(
    root: string,
    paths: readonly string[],
  ): { root: string; repositories: DiscoveredRepository[] } {
    this.entries.clear();
    const repositories: DiscoveredRepository[] = [];
    for (const path of paths) {
      if (repositories.length >= MAX_REPOSITORIES) break;
      const id = randomUUID();
      const rel = relative(root, path);
      const relativePath =
        rel === '' ? '.' : rel.startsWith('..') ? path : rel.replaceAll('\\', '/');
      const name = basename(path) || path;
      this.entries.set(id, path);
      repositories.push({ id, name, relativePath, path });
    }
    return { root, repositories };
  }

  resolve(id: string): string | undefined {
    return this.entries.get(id);
  }

  clear() {
    this.entries.clear();
  }
}
