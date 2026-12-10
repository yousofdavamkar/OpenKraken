<p align="center">
  <img src="build-resources/openkraken.svg" width="88" height="88" alt="OpenKraken logo" />
</p>

<h1 align="center">OpenKraken</h1>

<p align="center">
  <strong>A fast, secure, cross-platform desktop Git client built with Electron, React, TypeScript, and native Git.</strong>
</p>

<p align="center">
  <a href="https://github.com/yousofdavamkar/OpenKraken/releases/tag/v0.2.0"><img src="https://img.shields.io/badge/release-v0.2.0-53d7c4?style=flat-square" alt="Release v0.2.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-53d7c4?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-102023?style=flat-square" alt="Platforms: Linux, macOS, Windows" />
  <img src="https://img.shields.io/badge/architectures-AMD64%20%7C%20ARM64-102023?style=flat-square" alt="Architectures: AMD64, ARM64" />
  <img src="https://img.shields.io/badge/Electron-45.2.1-47848f?style=flat-square" alt="Electron 45.2.1" />
  <img src="https://img.shields.io/badge/React-19.3.1-61dafb?style=flat-square" alt="React 19.3.1" />
  <img src="https://img.shields.io/badge/TypeScript-7.0.2-3178c6?style=flat-square" alt="TypeScript 7.0.2" />
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#performance">Performance</a> ·
  <a href="#security--privacy">Security &amp; Privacy</a> ·
  <a href="#keyboard-shortcuts--customization">Shortcuts &amp; Themes</a> ·
  <a href="#build-from-source">Build from Source</a>
</p>

---

**OpenKraken** is an independent, full-featured desktop Git client engineered for speed on massive repositories, strict process and credential isolation, and complete everyday Git, code-review, terminal, and DevOps workflows across **Linux**, **macOS**, and **Windows** (`AMD64` and `ARM64`). Zero proprietary code or third-party application assets are included.

## Download

Prebuilt **installable** and **portable** packages for all six desktop OS × CPU targets are published on the [**OpenKraken v0.2.0 Release**](https://github.com/yousofdavamkar/OpenKraken/releases/tag/v0.2.0) page, accompanied by `SHA256SUMS.txt`.

| Platform    | Architecture              | Installable                                                                          | Portable                                     |
| ----------- | ------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------- |
| **Linux**   | AMD64 (`x64`)             | `.deb`, `.rpm`                                                                       | `.AppImage`, `-portable-unsigned.tar.gz`     |
| **Linux**   | ARM64 (`arm64`/`aarch64`) | `.deb`, `.rpm`                                                                       | `.AppImage`, `-portable-unsigned.tar.gz`     |
| **macOS**   | Apple Silicon (`arm64`)   | `.dmg` (HFS+ disk image with `/Applications` shortcut)                               | `.zip` (`OpenKraken.app`)                    |
| **macOS**   | Intel (`x64`)             | `.dmg` (HFS+ disk image with `/Applications` shortcut)                               | `.zip` (`OpenKraken.app`)                    |
| **Windows** | AMD64 (`x64`)             | `-setup-unsigned.exe` (per-user NSIS installer)                                      | `-unsigned.zip`                              |
| **Windows** | ARM64 (`arm64`)           | `-setup-unsigned.exe` (per-user NSIS installer)                                      | `-unsigned.zip`                              |
| **Verify**  | All platforms             | [`SHA256SUMS.txt`](https://github.com/yousofdavamkar/OpenKraken/releases/tag/v0.2.0) | SHA-256 digests for all 16 release artifacts |

### Installation notes

- **System requirement**: System **Git 2.38 or later** on `PATH` (or pointed to via `OPENKRAKEN_GIT`).
- **Linux**: Install with `sudo apt install ./OpenKraken-0.2.0-linux-<arch>-unsigned.deb` or `sudo dnf install ./OpenKraken-0.2.0-linux-<arch>-unsigned.rpm`. For portable use, make the `.AppImage` executable (`chmod +x`; uses `fusermount3` or `APPIMAGE_EXTRACT_AND_RUN=1`) or extract the `.tar.gz` archive and run `./OpenKraken-0.2.0-linux-<arch>/openkraken`.
- **macOS**: Open the `.dmg` and drag `OpenKraken.app` to `Applications`, or unzip the portable `.zip`. Because builds carry an ad-hoc signature rather than Apple Developer ID notarization, Gatekeeper may require right-click → **Open** (or `xattr -cr /Applications/OpenKraken.app`) on first launch.
- **Windows**: Run `-setup-unsigned.exe` for a per-user install under `%LOCALAPPDATA%\Programs\OpenKraken` (with Start Menu/Desktop shortcuts, `openkraken://` protocol registration, and a profile-preserving uninstaller), or extract `-unsigned.zip` and run `openkraken.exe`. Windows SmartScreen may prompt because the executables are currently unsigned.
- **Release status**: Production code signing (Apple Developer ID notarization, Windows Authenticode, RPM OpenPGP) is not yet configured; verify all downloads against `SHA256SUMS.txt`. Linux `x64` packages are runtime-verified on native Linux; non-Linux-`x64` binaries are cross-built with checksum-pinned Electron 45.2.1 runtimes, hardened Electron fuses, Go 1.27.3 helpers, and locked native modules pending physical macOS/Windows/ARM64 runner validation.

## Features

### High-Speed Commit Graph & History

- **Canvas commit graph** with off-main-thread Web Worker lane allocation, virtualized text rows, branch/tag badges, WIP/conflict indicators, and live **Graph Minimap**.
- **Scale-ready append-only paging**: 2,000 commits on initial paint, appending 5,000 commits per page from a live Git stream while reusing unchanged layout checkpoints on refresh.
- **Ref visibility controls**: **Hide**, **Solo**, and **Pin** (locks first-parent ancestry to column zero) persisted per repository across restarts.
- **Customizable table layout**: Resize, drag-reorder (`Alt+Left/Right`), and toggle visibility of Branch/Tag, Commit, Author, and Date columns per repository.
- **Fast search**: Instant token-prefix filtering across loaded history (`Ctrl/Cmd+F`) plus **Search all history** for full-repository message, author, or commit-hash lookup.
- **Native context menus** (`Shift+F10` or right-click) across commit rows, ref badges, sidebar refs, working-tree files, and commit files, plus optional cached **Gravatar author photos** (off by default).

### Working Tree, Diffs, Blame & Editor

- **Granular staging & discard**: Stage, unstage, or partially discard entire files, individual hunks, or selected lines with reviewed confirmation and **guarded persistent Undo/Redo** backed by profile-local snapshots.
- **Crash-safe commit drafts**: Separate per-checkout normal and amend drafts persist automatically across restarts and renderer crashes, with full native Git hook support and **GPG/SSH commit signature verification badges**.
- **Rich file inspection**: Hunk, inline, and split diffs with word-level highlighting, whitespace controls, merge-commit parent switching, encoding selection, and side-by-side/overlay **raster image comparison**.
- **File history & streaming Blame**: Rename-following commit history per file and streaming UTF-8 line attribution.
- **Built-in & external editors**: Working-tree draft editor with filename-based syntax highlighting, encoding/EOL preservation, stale-state guards, plus configurable **external editors and diff tools** (`execFile`, `shell: false`).

### Branches, Remotes, Merge, Rebase & Conflict Resolution

- **Complete local Git workflows**: Branch create/checkout/rename/delete, upstream tracking, tags, and rich **Stashes** (selected paths, untracked files, staged-only creation, apply/pop, message editing, reviewed drop).
- **Safe remote operations**: Reviewed **Push** (destination tip inspection + explicit `--force-with-lease`), **Pull** (per-repository fast-forward-only, merge, or rebase policy), **Fetch** (plus opt-in background auto-fetch with backoff), **Clone** (shallow, single branch/tag, sparse checkout, blobless), and reviewed server ref deletion.
- **Interactive merge, rebase & conflict resolution**: Guided conflict workflows with reviewed Continue, Skip, and Abort actions, plus opt-in periodic background **Conflict prediction** (`git merge-tree --write-tree`) to flag divergent branches early.

### Multi-Tab Workspace, Command Palette & Integrated Terminal

- **Up to 16 persistent repository tabs** with bounded LRU snapshot caching (up to 10 inactive tabs), drag-to-reorder, `Mod+1..9` switching, reopen-closed-tab (`Mod+Shift+T`), repository folder **Discover**, **CLI launcher** (`pnpm cli /path/to/repo`), and reviewed `openkraken://repo?path=` deep links.
- **Command Palette (`Ctrl/Cmd+P`)**: Fuzzy action search with frecency ranking, quick branch switching, changed-file diff jump, and **Tracked files** fuzzy search (up to 50,000 tracked files) to jump straight to File History, Blame, or an editor.
- **Multi-session integrated terminal**: Up to **8 concurrent PTY sessions** per window with tabbed scrollback, theme synchronization, screen-reader support, and **OSC 133 shell integration** (prompt readiness, running state, and exit code indicators for Bash 5.1+, zsh, Fish 4, and PowerShell 7).

### Advanced Git: Worktrees, Submodules, Git LFS & Git-Flow

- **Worktrees**: Inspect all registered checkouts, create worktrees on new/existing branches or detached commits, lock/unlock offline drives, safely remove clean checkouts, prune stale registrations, and see live status rows for sibling checkouts directly inside the commit graph.
- **Submodules**: Inspect recursive submodule inventories and states, run reviewed recursive **Update** and `.gitmodules` **URL Sync**, and cleanly **Add** or **Remove** submodules with dirty-state preflight checks.
- **Git LFS**: Inspect LFS pointer identities/sizes without downloading blobs, perform reviewed **Download** over HTTP(S), SSH, opt-in `file://`, or custom transfers, query remote **Locks** and run reviewed **Lock/Unlock** (with explicit `--force` warnings), push/pull LFS objects with saved-account auth, and configure repository-local LFS hooks/filters.
- **Native Git-Flow**: Built-in AVH-compatible `feature`, `release`, and `hotfix` workflows powered directly by native Git.

### Git Hosting Providers, Issue Trackers & SSH Keys

| Integration                    | Auth                                    | Capabilities                                                                                                                                                                         |
| ------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **GitHub & GitHub Enterprise** | Device Flow OAuth / PAT                 | Browse/clone/create (personal & org)/fork repos; PRs, reviews, inline/multi-line/file comments, GraphQL thread resolve, comment edit/delete, CI checks, merge queues & merge; Issues |
| **GitLab & Self-Managed**      | OAuth 2.0 PKCE / PAT                    | Browse/clone/create (group)/fork repos; MRs, approvals, inline code suggestions, historical diff versions, auto-merge & merge trains; Issues, templates & metadata                   |
| **Bitbucket Cloud**            | OAuth 2.0 PKCE / Scoped API Token       | Browse workspaces & repos, clone/fetch/push/pull; PRs, inline comments, approvals/request-changes, build & merge checks, PR create & merge; Issues                                   |
| **Bitbucket Data Center**      | Personal Access Token (HTTPS)           | Browse projects & repos, clone with saved-account HTTPS auth; PRs, diffs, statuses, comments, approvals, PR create & merge                                                           |
| **Azure DevOps**               | Personal Access Token (Services/Server) | Browse orgs/projects/repos, clone/fetch/push/pull; PRs, iterations, diffs, threads, reviewer votes, policies, PR create & completion; Work Items                                     |
| **Jira Cloud & Server/DC**     | Email + API Token / Bearer PAT          | Optional issue sidebar with JQL presets, comments, workflow transitions, issue creation, commit-message key insertion, and branch creation from issues                               |
| **SSH Key Manager**            | Local `~/.ssh/*.pub` + Ed25519 gen      | Inspect public keys, generate Ed25519 keys, and upload public keys directly to connected GitHub, GitLab, or Bitbucket Cloud accounts                                                 |

All provider write operations use explicit review previews, staleness checks, and uncertain-outcome inspection without unsafe blind retries.

### Personalization, Accessibility & Optional AI / Agent Tools

- **Themes & Internationalization**: Built-in **Dark**, **Light**, **System**, and **Custom JSON** themes plus live interface switching between **English** and **Español** (or System locale).
- **Accessibility**: Full keyboard navigation, focus management, ARIA landmarks, virtualized accessible rows, and screen-reader announcements across dialogs and terminal sessions.
- **Optional BYO-Key AI Assistant** _(disabled by default)_: Bring your own OpenAI-compatible or Anthropic API key (stored in OS keychain) for commit message drafting, commit explanations, conflict suggestions, and PR descriptions—always requiring explicit per-request preview with automatic credential redaction and never auto-committing.
- **Optional Local Coding-Agent Status Hook** _(disabled by default)_: Loopback-only (`127.0.0.1`) HTTP hook authenticated with a `0o600` bearer token to display active local coding-agent status in the workspace footer.

## Performance

Verified on Linux `x64` (Intel i7-9750H, Git 2.53.0, Electron 45.2.1) against full-scale Linux kernel mirrors (1.5M+ commits, 50,000 distinct refs) using `pnpm benchmark:graph`:

| Benchmark Fixture                    | First Paint (Budget: `< 500 ms`) | 5,000-Commit Page (`< 300 ms`) | Scroll p95 Frame (`< 18.7 ms`) | Mounted DOM (Rows / Refs) |
| ------------------------------------ | -------------------------------: | -----------------------------: | -----------------------------: | ------------------------: |
| `linux-complete.git` (1.5M commits)  |                     **287.3 ms** |                 133.5–173.2 ms |                        16.7 ms |                    31 / 1 |
| 50,000 distinct refs (fresh profile) |            **474.6 ms** (median) |                 121.9–198.7 ms |                   16.7–16.8 ms |                   31 / 24 |
| 50,000 distinct refs (warm restart)  |                     **441.0 ms** |                 136.3–144.4 ms |                        16.8 ms |                   31 / 24 |
| 50,000 refs (`one-annotation` fresh) |            **481.5 ms** (median) |                 130.9–186.7 ms |                        16.7 ms |                   31 / 24 |
| 50,000 refs (`nested-aliases` fresh) |                     **427.1 ms** |                 151.2–167.1 ms |                        16.8 ms |                   31 / 21 |

- **Exact Git parity**: Full 302-page traversal across **1,505,199 commits** and **50,000 refs** matches native Git commit and ref digests byte-for-byte.
- **Backward compatibility**: Automatic fallback preserves full compatibility with **Git 2.38.0** when modern `for-each-ref --start-after` optimizations are unavailable.
- See the [M8 Reference Performance Report](docs/verification/m8-reference-performance.md) and [M8 Scale Performance Report](docs/verification/m8-scale-performance.md) for full methodology and raw traces.

## Security & Privacy

OpenKraken is designed around defense-in-depth and zero surprise network traffic:

- **Hardened Electron shell**: Sandboxed renderer, context isolation, Node integration disabled, restrictive CSP, navigation/webview/permission blocking, ASAR integrity & ASAR-only loading, and verified Electron fuses (`RunAsNode`, `NodeOptions`, `NodeCliInspectArguments` disabled).
- **100% strict IPC contracts**: Every one of the **276 request** and **80 service-request** schemas is strictly validated with Zod (unknown keys rejected), and main-process handlers enforce exact window, main-frame, and document-URL admission checks.
- **OS-protected secrets**: Provider tokens, Jira credentials, and optional AI API keys are stored using OS credential protection (`safeStorage` / native keychains); plaintext credential storage on Linux is refused. Vault files enforce `0o700` directories, `0o600` files, `O_NOFOLLOW`, and crash-safe recovery without wiping surviving accounts.
- **Isolated native helpers**: Askpass and editor helpers communicate over private local sockets with per-request random capabilities and strict timeouts, without writing provider tokens into Git config or credential helpers.
- **Zero telemetry by default**: Update checks, Gravatar photos, AI requests, local agent hooks, and minimal crash summaries are all **off by default** and require explicit user opt-in. Local **Activity** and rotating **Diagnostics** exclude repository paths, file contents, URLs, and credentials.
- **Forward-version profile preservation**: Newer profile schemas are detected and preserved read-only so downgrading or running side-by-side versions never corrupts user settings.
- **Zero production dependency vulnerabilities**: `pnpm audit --prod` passes with 0 advisories across all 134 production dependencies. See the [M8 Security Review](docs/verification/m8-security-review.md).

## Keyboard Shortcuts & Customization

### Graph & Workspace Navigation

| Shortcut                            | Action                                  |
| ----------------------------------- | --------------------------------------- |
| `Ctrl/Cmd+P`                        | Open Command Palette                    |
| `Ctrl/Cmd+F`                        | Search loaded commits                   |
| `Mod+T` / `Ctrl+F4` / `Mod+Shift+T` | New tab / Close tab / Reopen closed tab |
| `Mod+1..9` / `Ctrl+Tab`             | Switch repository tabs                  |
| `↑` / `↓`, `PageUp` / `PageDown`    | Navigate commit rows                    |
| `Shift+↓` / `Shift+↑`               | Jump to first parent / nearest child    |
| `Home` / `End`                      | First / last loaded commit              |
| `h` / `Shift+H`                     | Jump to `HEAD` / upstream `HEAD`        |
| `Enter` / Double-click              | Open commit details                     |
| `Shift+F10` / Right-click           | Open native context menu                |
| `F6`                                | Focus integrated terminal controls      |

### Custom Keybindings & Custom Themes

Open **Keybindings** to edit the validated JSON map (`Mod` maps to Command on macOS and Control elsewhere; `null` disables a binding):

```json
{
  "version": 1,
  "bindings": {
    "app.commands": "Mod+Shift+P",
    "history.search": "Mod+Shift+F",
    "repository.open": null
  }
}
```

Open **Appearance → Custom** to define a custom theme starting from `"dark"` or `"light"` with any CSS hex color tokens:

```json
{
  "version": 1,
  "name": "Evening",
  "base": "dark",
  "colors": {
    "background": "#142135",
    "text": "#e9efff",
    "graph1": "#f0a030"
  }
}
```

### Repository Deep Links

OpenKraken supports `openkraken://repo?path=<encoded-absolute-path>` (for example, `openkraken://repo?path=%2Fhome%2Fuser%2Fproject`). Incoming links always open a **Review repository link** confirmation dialog and reject relative/traversal paths, Windows network/device paths, and unexpected query fields.

## Build from Source

### Prerequisites

- **Node.js 24+**, **pnpm 11.25.0**, and **Git 2.38+**
- **Go 1.27.3+** to compile the native authentication & process-supervision helper (`OPENKRAKEN_GO` overrides the binary path; not needed to run packaged releases)
- **Python 3, Make, and a C++ compiler** (e.g. `build-essential` on Debian/Ubuntu) to build `node-pty` from source
- **Docker** (or **Podman** via `OPENKRAKEN_CONTAINER_ENGINE`) for Linux Debian-13-baseline packaging

### Install, Run & Verify

```sh
pnpm install --frozen-lockfile
pnpm start
```

Run the full verification suite:

```sh
pnpm typecheck      # TypeScript 7 project-reference build check
pnpm lint           # ESLint + Prettier check
pnpm test           # Native helper build + Vitest unit/integration suite
pnpm test:e2e       # Playwright Electron E2E suite (use xvfb-run -a on headless Linux)
pnpm package        # Build hardened ASAR app bundle + verify Electron fuses
pnpm smoke:package  # Launch and verify packaged bundle isolation & helpers
```

> On headless Linux or Wayland desktops, run E2E tests under Xvfb:
> `env -u WAYLAND_DISPLAY XDG_SESSION_TYPE=x11 xvfb-run -a pnpm test:e2e`

### Workspace Architecture

| Package                  | Responsibility                                                                    |
| ------------------------ | --------------------------------------------------------------------------------- |
| `apps/desktop`           | Electron main process, restricted preload, Git utility process, vaults & services |
| `apps/askpass`           | Go native authentication helper, command supervisor & AppImage restart recovery   |
| `packages/ipc-contract`  | Shared strict Zod schemas and typed IPC request/event contracts                   |
| `packages/git-core`      | Git locator, streaming parsers, queues, watchers & repository registry            |
| `packages/graph`         | Canvas commit graph lane allocation, checkpoints, Web Worker & visual goldens     |
| `packages/ui`            | React 19, Zustand/Immer, TanStack Virtual UI, terminal, diffs & provider panels   |
| `packages/test-fixtures` | Deterministic Git repository generators (including 2,200-commit perf fixture)     |
| `docs/decisions`         | Architecture Decision Records (ADRs) covering security, graph, sync & packaging   |

<details>
<summary><strong>Advanced developer commands: packaging, signing, benchmarks, updates & container fixtures</strong></summary>

#### Platform Installers & Smoke Verification

```sh
# Linux installers (DEB, RPM, AppImage)
pnpm package
pnpm installer --test-metadata --target deb
pnpm installer --test-metadata --target rpm
pnpm installer --test-metadata --target AppImage
OPENKRAKEN_XDOTOOL=xdotool xvfb-run -a pnpm smoke:installer release/installers/linux-x64/test/deb/manifest.json

# Optional RPM OpenPGP signing
pnpm installer --metadata /abs/path/release-metadata.json --target rpm --rpm-key /abs/path/publisher.asc

# Native macOS DMG (signed & notarized)
pnpm installer --target dmg --metadata release-metadata.json --mac-identity "$MAC_IDENTITY" --notary-profile "$NOTARY_PROFILE"
pnpm smoke:installer release/installers/darwin-arm64/notarized/dmg/manifest.json --mac-identity "$MAC_IDENTITY" --require-notarization

# Native Windows MSI (PowerShell, Authenticode-signed)
pnpm package --win-identity $env:OPENKRAKEN_WINDOWS_CERT_SHA256 --win-timestamp-url $env:OPENKRAKEN_TIMESTAMP_URL
pnpm installer --target msi --metadata release-metadata.json --win-identity $env:OPENKRAKEN_WINDOWS_CERT_SHA256 --win-timestamp-url $env:OPENKRAKEN_TIMESTAMP_URL
pnpm smoke:installer release/installers/win32-x64/signed/msi/manifest.json --win-identity $env:OPENKRAKEN_WINDOWS_CERT_SHA256 --require-timestamp
```

#### Signed Update Feeds & Opt-In Crash Reporting

- **Signed updates** (off by default): Embed `OPENKRAKEN_UPDATE_CONFIG` (`{"feed":"https://...","publicKey":"<base64 Ed25519 SPKI DER>"}`) at build time. Sign releases offline with `node scripts/sign-update.mjs descriptor.json private-key.pem release.json` and verify hosted manifests with `node scripts/verify-update-feed.mjs build-config.json signed-release.json`. Owned writable AppImages support atomic in-place **Install and restart** with automatic rollback on startup failure. See [ADR 0082](docs/decisions/0082-signed-update-release-protocol.md), [ADR 0084](docs/decisions/0084-appimage-desktop-update-handoff.md), and [Beta Guide](docs/beta.md).
- **Opt-in crash summaries** (off by default): Embed an HTTPS `OPENKRAKEN_SENTRY_DSN` at build time; users must explicitly opt in, and payloads contain only version, OS/arch, and fixed failure categories. See [ADR 0077](docs/decisions/0077-opt-in-crash-summaries.md).

#### Benchmarks & Opt-In Integration Fixtures

```sh
# Real-repository graph benchmark (>17,000 reachable commits; optional OPENKRAKEN_BENCH_WARM=1, OPENKRAKEN_BENCH_SOLO_REF, OPENKRAKEN_BENCH_FROM_REPO)
pnpm build
OPENKRAKEN_BENCH_REPO=/path/to/linux.git xvfb-run -a pnpm benchmark:graph

# Sample graph fixtures
pnpm fixtures [output-directory]

# Disposable Linux Gitea transport fixture
OPENKRAKEN_GITEA_TEST=1 xvfb-run -a pnpm exec playwright test tests/e2e/gitea.test.ts

# Native Git LFS acceptance tests
OPENKRAKEN_LFS_TEST=1 pnpm test
OPENKRAKEN_LFS_TEST=1 xvfb-run -a pnpm exec playwright test tests/e2e/lfs.test.ts tests/e2e/lfs-locks.test.ts tests/e2e/lfs-lock-actions.test.ts tests/e2e/lfs-push.test.ts tests/e2e/lfs-setup.test.ts
```

</details>

## Documentation

- **Architecture Decision Records**: [`docs/decisions/`](docs/decisions/)
- **Verification & Completion Reports**:
  - [M0 Shell & Security](docs/verification/m0.md) · [M1 Commit Graph](docs/verification/m1-completion.md) · [M2 Working Tree & Undo](docs/verification/m2-completion.md) · [M3 Branches & Remotes](docs/verification/m3-completion.md)
  - [M4 Merge, Rebase & Conflicts](docs/verification/m4-completion.md) · [M5 Diffs, Blame & Editor](docs/verification/m5-completion.md) · [M6 Provider Integrations](docs/verification/m6-completion.md) · [M7 Productivity & Advanced Git](docs/verification/m7-completion.md)
  - [M8 Security Review](docs/verification/m8-security-review.md) · [M8 Reference Performance](docs/verification/m8-reference-performance.md) · [M8 Scale Performance](docs/verification/m8-scale-performance.md)
- **Beta Channel Guide**: [`docs/beta.md`](docs/beta.md)

## License

Licensed under the [MIT License](LICENSE). OpenKraken is an independent open-source implementation built from public Git and Electron documentation with no proprietary application code or assets.
