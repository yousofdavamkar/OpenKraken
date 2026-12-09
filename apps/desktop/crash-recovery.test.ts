import { expect, test } from 'vitest';
import { CRASH_RECOVERY_WINDOW_MS, CrashRecovery } from './src/crash-recovery.js';

test('clean exits and shutdown crashes are ignored without affecting crash history', () => {
  let clock = 1_000;
  const recovery = new CrashRecovery(() => clock);
  expect(recovery.record('clean-exit', false)).toBe('ignore');
  expect(recovery.record('crashed', true)).toBe('ignore');
  expect(recovery.recentCount()).toBe(0);
  expect(recovery.record('crashed', false)).toBe('reload');
  expect(recovery.recentCount()).toBe(1);
});

test('1st crash within 60 s reloads automatically and 2nd+ prompts to prevent crash loops', () => {
  let clock = 10_000;
  const recovery = new CrashRecovery(() => clock);

  expect(recovery.record('crashed', false)).toBe('reload');
  expect(recovery.recentCount()).toBe(1);

  clock += 15_000;
  expect(recovery.record('oom', false)).toBe('prompt');
  expect(recovery.recentCount()).toBe(2);

  // While a recovery dialog is already active, overlapping crash events are ignored.
  clock += 1_000;
  expect(recovery.record('crashed', false)).toBe('ignore');
  recovery.promptFinished();

  // Another crash still inside the 60-second window prompts again.
  clock += 5_000;
  expect(recovery.record('killed', false)).toBe('prompt');
  recovery.promptFinished();
});

test('crashes outside the 60-second sliding window allow automatic reload again', () => {
  let clock = 100_000;
  const recovery = new CrashRecovery(() => clock);

  expect(recovery.record('crashed', false)).toBe('reload');
  clock += 10_000;
  expect(recovery.record('crashed', false)).toBe('prompt');
  recovery.promptFinished();

  // Advance past the sliding window from the last crash.
  clock += CRASH_RECOVERY_WINDOW_MS;
  expect(recovery.recentCount()).toBe(0);
  expect(recovery.record('crashed', false)).toBe('reload');
  expect(recovery.recentCount()).toBe(1);
});

test('a backward clock jump prunes future timestamps cleanly and reset clears state', () => {
  let clock = 500_000;
  const recovery = new CrashRecovery(() => clock);

  expect(recovery.record('crashed', false)).toBe('reload');
  clock -= 120_000;
  expect(recovery.recentCount()).toBe(0);
  expect(recovery.record('crashed', false)).toBe('reload');

  recovery.reset();
  expect(recovery.recentCount()).toBe(0);
});
