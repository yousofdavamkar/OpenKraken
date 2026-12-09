#!/usr/bin/env node
/**
 * Portable CLI launcher for OpenKraken.
 *
 * Usage:
 *   openkraken [path] [--user-data-dir=<dir>] [--wait]
 *
 * Launches OpenKraken (or delivers the directory proposal to a running instance via
 * Electron single-instance IPC). Every CLI path still goes through OpenKraken's
 * lexical validation and explicit review dialog before opening Git.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

if (args.includes('-h') || args.includes('--help')) {
  console.log('Usage: openkraken [path] [--user-data-dir=<dir>] [--wait]');
  process.exit(0);
}

let wait = false;
const passThrough = [];
let target = '.';
let hasTarget = false;

for (const arg of args) {
  if (arg === '--wait') {
    wait = true;
    continue;
  }
  if (arg.startsWith('--user-data-dir=')) {
    passThrough.push(arg);
    continue;
  }
  if (!hasTarget && !arg.startsWith('-')) {
    target = arg;
    hasTarget = true;
    continue;
  }
  passThrough.push(arg);
}

const resolvedTarget = /^openkraken:\/\//i.test(target) ? target : resolve(process.cwd(), target);
const customBinary = process.env.OPENKRAKEN_BIN;
let command;
let commandArgs;

if (customBinary) {
  command = customBinary;
  commandArgs = [...passThrough, resolvedTarget];
} else {
  const require = createRequire(import.meta.url);
  command = require('electron');
  commandArgs = [resolve(root, 'apps/desktop'), ...passThrough, resolvedTarget];
}

const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
const child = spawn(command, commandArgs, {
  cwd: process.cwd(),
  env,
  detached: !wait,
  stdio: wait ? 'inherit' : 'ignore',
  shell: false,
});

child.on('error', (error) => {
  console.error(`Failed to launch OpenKraken: ${error.message}`);
  process.exit(1);
});

if (wait) {
  child.on('exit', (code) => process.exit(code ?? 0));
} else {
  child.unref();
}
