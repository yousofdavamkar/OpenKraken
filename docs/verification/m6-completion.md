# M6 completion — provider integrations

M6's provider integration workflows and Linux x64 acceptance scope are complete as of 2026-12-09 at implementation commit `da014b2`. React `19.3.1`, TypeScript `7.0.2`, and Electron `45.2.1` remain pinned. Earlier incremental history is preserved in [M6 progress](m6-progress.md).

## Implemented

### Shared provider architecture & security boundary

- Main-process provider service (`apps/desktop/src/providers.ts`) with strict Zod IPC contracts (`packages/ipc-contract/src/`), HTTPS-only configured origins, `credentials: 'omit'`, `redirect: 'error'`, bounded response reads, cancellation, conditional ETag/Last-Modified caching, and sanitized cooldowns.
- OS-keychain protected credential storage (`ProviderVault` and `JiraVault`) via asynchronous Electron `safeStorage`, refusing Linux plaintext/unknown backends, enforcing `0o700` directories, `0o600` regular-file writes with `O_NOFOLLOW` and `nlink === 1`, atomic temp+fsync+rename persistence, and crash/corrupt-file quarantine recovery (`apps/desktop/vault-recovery.test.ts`).
- Saved-account HTTPS Git operations (`clone`, foreground `fetch`, reviewed `push` with force-with-lease, reviewed `pull`, reviewed remote branch/tag deletion, and saved-account Git LFS upload) routed through the URL-scoped native askpass helper (`apps/askpass/`) without leaking tokens into Git configuration, credential helpers, environment variables, or renderer IPC.

### GitHub & GitHub Enterprise Server

- Browser Device Flow OAuth sign-in and PAT authentication, protected refresh, Verify, and Forget.
- Paged repository browsing, personal and organization repository creation, and repository forking (`packages/ui/src/fork-repository.tsx`).
- Pull request browsing, changed files, read-only patches, reviews, inline/file/multi-line comment creation, comment edit/delete, GraphQL thread resolve/unresolve (`apps/desktop/src/github-threads.ts`), PR creation with pinned templates, GraphQL CI check rollups, direct merge, and merge queue awareness & reviewed enqueue (`apps/desktop/src/github-merge-queue.ts`).
- Issue browsing (excluding PRs), details, comments (create/edit/delete), issue creation, and close/reopen with uncertain-write read-only inspection.

### GitLab.com & Self-Managed GitLab

- Public-client OAuth 2.0 PKCE loopback sign-in and PAT authentication, nested namespace/subgroup project discovery, personal and group repository creation, and forking.
- Merge request browsing, details, changed files with historical diff-version selector, discussions, overview/inline/multi-line/file comments & code suggestion blocks (`apps/desktop/src/gitlab-inline-comments.ts`), note edit/delete, thread resolve/reopen, approvals & approval removal, pipeline/job browsing, MR creation with native templates, direct merge, and opt-in auto-merge / merge trains.
- Issue browsing, details, comments (create/edit/delete, ordinary/internal), creation with native issue templates, metadata editing, and close/reopen.

### Bitbucket Cloud & Bitbucket Data Center / Server

- Bitbucket Cloud scoped API-token authentication and OAuth 2.0 PKCE browser sign-in (`apps/desktop/src/bitbucket-oauth.ts`), workspace & repository discovery, and saved-account HTTPS Git transport.
- Bitbucket Cloud pull request browsing, details, files/diffs, build & merge checks, reviewed comment/reply/inline/edit/delete, approve/unapprove/request-changes, PR creation (with drafts & uncertain-write lookup), and PR merge (`6a8ce2b`).
- Bitbucket Cloud Issues (`apps/desktop/src/bitbucket-issues.ts`): list, detail, comments, create, comment, and state changes, handling disabled issue trackers explicitly.
- Bitbucket Data Center / Server adapter (`apps/desktop/src/bitbucket-dc-provider.ts`): self-hosted HTTPS origin PAT authentication, project/repository browsing for clone, PR browsing, changed files/diffs, build statuses, activities/comments, and reviewed PR writes (comment, approve, needs-work, create, merge).

### Azure DevOps Services & Server

- Dedicated Azure DevOps Services (`https://dev.azure.com`) and self-hosted Azure DevOps Server provider (`175679b`, `packages/ipc-contract/src/azure.ts`, `apps/desktop/src/azure-provider.ts`, `azure-pulls.ts`, `azure-work-items.ts`, `packages/ui/src/azure-*.tsx`).
- PAT storage in `ProviderVault`, organization/project/repository discovery, saved-account HTTPS Git transport, PR browsing, iterations, changed files/diffs, threads (create/reply/status), reviewer voting, PR creation, PR completion, statuses/policies, and Work Items browsing/creation/commenting.

### Optional Jira Cloud & Server / Data Center issue tracker

- Dedicated opt-in Jira integration (`5be2b67`, `packages/ipc-contract/src/jira.ts`, `apps/desktop/src/jira-vault.ts`, `apps/desktop/src/jira-provider.ts`, `packages/ui/src/jira.tsx`) supporting Jira Cloud REST v3 (email + API token, Atlassian Document Format conversion) and Jira Server/Data Center REST v2 (Bearer PAT).
- Safe structured JQL query construction, project/issue browsing, reviewed comment/transition/issue-creation flows with uncertain-write inspection, copy issue key, insert key into working-tree commit draft, and start branch from issue with sanitized slug generation.

### SSH key management

- Local SSH public key inventory (`~/.ssh/*.pub`), Ed25519 key generation via `ssh-keygen` (`execFile`, `shell: false`), public-key copy, and reviewed upload to connected GitHub, GitLab, and Bitbucket Cloud accounts (`4a166bc`, `packages/ipc-contract/src/ssh-keys.ts`, `apps/desktop/src/ssh-keys.ts`, `packages/ui/src/ssh-keys.tsx`).

## Verification

| Check                                                                       | Result                                                                                 |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| TypeScript 7 (`tsc -b`), ESLint, Prettier                                   | Passed                                                                                 |
| Full Vitest suite (`OPENKRAKEN_LFS_TEST=1`)                                 | 164/164 files, 1,407 passed, 18 skipped, 0 failed                                      |
| Provider unit suites (GitHub, GitLab, Bitbucket Cloud/DC, Azure, Jira, SSH) | All passed via MSW / local HTTP fixtures and encrypted profile vaults                  |
| Playwright Electron E2E (provider suites)                                   | All passed across GitHub, GitLab, Bitbucket Cloud/DC, Azure DevOps, Jira, and SSH keys |
| Linux x64 ASAR packaging & Electron fuse verification                       | Passed (`release/OpenKraken-linux-x64`)                                                |

## Remaining external-environment items

- Live production OAuth application registrations and end-to-end acceptance against live GitHub, GitLab, Bitbucket Cloud/DC, Azure DevOps, and Jira instances require external vendor credentials and infrastructure not present in this local workspace.
- Native macOS and Windows runtime execution and OS keychain validation remain pending their respective CI runners.
