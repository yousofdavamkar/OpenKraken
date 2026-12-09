/** Sliding window within which repeated renderer crashes prompt instead of auto-reloading. */
export const CRASH_RECOVERY_WINDOW_MS = 60_000;

export type CrashRecoveryAction = 'ignore' | 'reload' | 'prompt';

/**
 * Pure state machine for automatic renderer crash recovery.
 * - Clean exits or crashes during shutdown/window close are ignored.
 * - The 1st unexpected crash inside the 60 s window triggers an automatic reload.
 * - The 2nd+ unexpected crash inside the 60 s window prompts the user to avoid crash loops.
 */
export class CrashRecovery {
  private crashes: number[] = [];
  private prompting = false;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly windowMs: number = CRASH_RECOVERY_WINDOW_MS,
  ) {}

  private prune(current: number) {
    this.crashes = this.crashes.filter((time) => time <= current && current - time < this.windowMs);
  }

  record(reason: string, shuttingDown: boolean): CrashRecoveryAction {
    if (shuttingDown || reason === 'clean-exit') return 'ignore';
    const current = this.now();
    this.prune(current);
    this.crashes.push(current);
    if (this.prompting) return 'ignore';
    if (this.crashes.length === 1) return 'reload';
    this.prompting = true;
    return 'prompt';
  }

  promptFinished() {
    this.prompting = false;
  }

  recentCount(): number {
    this.prune(this.now());
    return this.crashes.length;
  }

  reset() {
    this.crashes = [];
    this.prompting = false;
  }
}
