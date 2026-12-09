# M7 completion — productivity and polish

M7's productivity, advanced Git, accessibility, internationalization, and optional AI/agent workflows are complete for the verified Linux x64 scope as of 2026-12-09 at implementation commit `da014b2`. React `19.3.1`, TypeScript `7.0.2`, and Electron `45.2.1` remain pinned. Earlier incremental checkpoints are retained in [M7 progress](m7-progress.md).

## Implemented

### Command palette, shortcuts, menus & preferences

- Command palette (`Mod+P`) with fuzzy action/alias matching, category filters, recency/frequency ranking, Branches, Changed files, and **Tracked files** (`b3e032f`, `packages/git-core/src/tracked-files.ts`, `git ls-files -z` capped at 50,000 entries, opening File history, Blame, Built-in editor, or External editor).
- JSON keybindings editor with cross-platform conflict validation and shared native Commands menu accelerators.
- Dark, Light, System, and custom JSON theme support updating surfaces, Canvas graph lanes, syntax highlighting, and CodeMirror/xterm views in place.
- Consolidated main-process user & per-repository preferences (`packages/ipc-contract/src/preferences.ts`, `packages/ui/src/user-preferences.ts`, `packages/ui/src/preferences-dialog.tsx`) with atomic `0o600` persistence and forward-version read-only preservation.
- Native right-click and keyboard (`Shift+F10` / `ContextMenu`) context menus (`787bebb`, `packages/ipc-contract/src/context-menu.ts`, `apps/desktop/src/context-menu.ts`, `packages/ui/src/context-menu.ts`) wired into commit rows, commit badges, reference sidebar items, working-tree files, and commit files.

### Graph, working tree & repository management polish

- History column drag-and-drop & keyboard (`Alt+ArrowLeft`/`ArrowRight`) reordering, column visibility toggles, pointer/keyboard width resizing, and Reset columns persisted per repository (`packages/ui/src/history-columns.ts`, `packages/ui/src/history.tsx`), keeping default rendering pixel-identical to all six Canvas goldens.
- Optional Graph Minimap (`packages/ui/src/graph-minimap.tsx`, command `history.minimap`, off by default).
- Partial hunk- and line-level working-tree discard (`1a5af72`, `packages/git-core/src/patch.ts`, `file-backups.ts`, `working-tree.ts`, `packages/ui/src/working-diff.tsx`) with fresh preview tokens, raw backups, file-mode preservation, and guarded Undo/Redo.
- Commit GPG/SSH signature verification badges (`packages/git-core/src/commit-signature.ts`, `packages/ui/src/commit-files.tsx`).
- Repository folder scanner UI (`apps/desktop/src/discovered-repositories.ts`, `packages/ui/src/discover.tsx`, command `repository.discover`) using opaque main-issued `discoveryId`s.
- CLI local path launcher (`apps/desktop/src/cli-launch.ts`, `scripts/openkraken-cli.mjs`) routed through the existing `RepositoryLinks` consent modal, plus automatic renderer crash recovery (`apps/desktop/src/crash-recovery.ts`).
- External editors and external diff tools (`packages/ipc-contract/src/external-tools.ts`, `apps/desktop/src/external-tools.ts`, `packages/ui/src/external-tools.tsx`) invoked via `execFile` with `shell: false` and strict executable path validation.
- Repository tabs with persisted restoration, drag-to-reorder, `Mod+1..9` shortcuts, bounded LRU inactive tab snapshot cache (`packages/ui/src/tab-cache.ts`, max 10 tabs), and opt-in `reopenLastTabOnLaunch` (default `false`).

### Integrated multi-session terminal

- Up to 8 concurrent PTY sessions per workspace (`a246f4c`, `apps/desktop/src/terminal-host.ts`, `packages/ui/src/terminal.tsx`, command `repository.terminalNew`) with independent scrollback and OSC 133 shell state, backed by the dedicated `node-pty` utility process.
- OSC 133 shell integration verified on Linux x64 across Bash 5.1+, zsh 5.9, fish 4.2.1, and PowerShell 7.6.9 (`terminal-shell.test.ts`, `terminal-zsh.test.ts`, `terminal-fish.test.ts`, `terminal-powershell.test.ts`, `terminal-multi.test.ts`).

### Worktrees, Submodules, Git LFS, Git-Flow & conflict prediction

- Full Worktree discovery, creation, lock/unlock, guarded removal, dry-run prune cleanup, and live synthetic graph rows.
- Full Submodule discovery, live observation, recursive update, URL sync, plus reviewed Submodule **Add** & **Remove** (`e4f71f8`, `packages/git-core/src/submodule-lifecycle.ts`, `packages/ui/src/submodules.tsx`) with single-use review tokens, dirty/untracked/submodule preflight guards, and safe `.git/modules/<name>` cleanup.
- Full Git LFS inventory, pointer inspection, local setup, HTTP(S) downloads, server lock listing, reviewed **Lock** / **Unlock** (including `--force` warning guards), non-HTTP(S) SSH/`file://`/custom transfer classification, deterministic `normalizeLfsEnv()`, and saved-account HTTPS LFS push acceptance (`e4f71f8`, `packages/git-core/src/lfs-transfers.ts`, `packages/ui/src/lfs.tsx`).
- Optional native-Git AVH-compatible **Git-Flow** (`a246f4c`, `packages/git-core/src/gitflow.ts`, `packages/ipc-contract/src/gitflow.ts`, `packages/ui/src/gitflow.tsx`, command `repository.gitflow`) for initialize, feature/release/hotfix start & finish with merge-conflict handoff.
- Opt-in periodic background **Conflict Prediction** (`a246f4c`, `packages/ui/src/conflict-prediction-scheduler.ts`, `packages/ui/src/conflict-prediction.tsx`) using read-only `git merge-tree --write-tree`.

### Accessibility, internationalization & optional AI / local coding-agent workflows

- Full UI internationalization scaffolding (`b3e032f`, `packages/ui/src/messages.ts`) with 100% EN/ES key parity, live language switching (`system | en | es`), and persistence in `settings.json`.
- Full dialog & landmark accessibility audit (`packages/ui/src/dialog-focus.ts` across all modal dialogs, skip link, distinct landmarks, `:focus-visible` indicators in Dark & Light themes, zero unlabeled controls, verified across 3 consecutive runs of `tests/e2e/accessibility.test.ts`).
- Optional BYO-key **AI Assistant** (`6473f3e`, `packages/ipc-contract/src/ai.ts`, `apps/desktop/src/ai-vault.ts`, `apps/desktop/src/ai-service.ts`, `packages/ui/src/ai-assistant.tsx`) — disabled by default, OS-keychain API keys, direct HTTPS OpenAI-compatible & Anthropic support, per-request consent preview tokens, URL/header credential redaction, and window-close cleanup for commit message generation, commit explanation, conflict suggestions, and PR description drafting (never auto-commits or auto-stages).
- Optional local **Coding-Agent Status** (`6473f3e`, `packages/ipc-contract/src/agent-status.ts`, `apps/desktop/src/agent-status.ts`, `packages/ui/src/agent-status.tsx`) — disabled by default, loopback-only `127.0.0.1` HTTP hook with `0o600` bearer token in `<userData>/agent-hook.json` and canonical repository matching.

## Verification

| Check                                                             | Result                                                                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript 7 (`tsc -b`), ESLint, Prettier                         | Passed                                                                                                                                                                         |
| Full Vitest suite (`OPENKRAKEN_LFS_TEST=1`)                       | 164/164 files, 1,407 passed, 18 skipped, 0 failed                                                                                                                              |
| Playwright Electron E2E (main sweep + zsh/fish/PowerShell suites) | 326 passed across Playwright-launched tests (0 functional failures); 86/86 post-Wave-6A regression suites passed including all 6 Canvas goldens and 3x `accessibility.test.ts` |
| Linux x64 ASAR packaging & Electron fuse verification             | Passed (`release/OpenKraken-linux-x64`)                                                                                                                                        |

## Remaining external-environment items

- Native macOS and Windows runtime execution (PTY/ConPTY, external tool discovery, OS menus, and native dialogs) remains pending their respective CI runners.
- Live third-party AI API validation requires user-supplied external API keys and endpoints.
