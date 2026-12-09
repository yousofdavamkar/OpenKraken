import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fixtureProtection } from './provider-fixtures.js';
import {
  githubCommentFixture,
  githubIssueFixture,
  githubPullFixture,
} from '../../packages/test-fixtures/src/provider.js';

test('GitHub extras: org repo creation, fork, multi-line & file PR comments, thread resolve/unresolve, comment edit/delete, and merge queue enqueue', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-github-extras-ui-'));
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session }, fixtures) => {
        const { pull, comment, issue } = fixtures;
        let threadResolved = false;
        let enqueued = false;
        const prComments: Array<Record<string, unknown>> = [
          {
            ...comment,
            id: 10,
            pull_request_url: 'https://api.github.com/repos/team/project/pulls/1',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ];
        const issueComments: Array<Record<string, unknown>> = [
          {
            id: 71,
            issue_url: 'https://api.github.com/repos/team/project/issues/1',
            user: { login: 'fixture-user' },
            body: 'Initial issue comment',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ];
        const log: Array<{ op: string; payload?: unknown }> = [];
        Object.assign(globalThis, { ghExtrasLog: log });

        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), {
            status,
            headers: { 'content-type': 'application/json' },
          });

        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = init?.method ?? 'GET';
          if (url.pathname === '/user') return json({ id: 321, login: 'fixture-user' });
          if (url.pathname === '/user/orgs')
            return json([{ id: 901, login: 'acme-org', description: 'Acme' }]);
          if (url.pathname === '/orgs/acme-org/repos' && method === 'POST') {
            const body = JSON.parse(String(init?.body));
            log.push({ op: 'org-create', payload: body });
            return json(
              {
                id: 950,
                owner: { login: 'acme-org', id: 901 },
                name: body.name,
                description: body.description ?? '',
                private: body.private,
                visibility: body.private ? 'private' : 'public',
                archived: false,
              },
              201,
            );
          }
          if (url.pathname === '/user/repos')
            return json([
              {
                id: 1,
                name: 'project',
                owner: { login: 'team' },
                description: '',
                private: false,
                archived: false,
              },
            ]);
          if (url.pathname === '/repos/team/project' && method === 'GET')
            return json({
              id: 1,
              name: 'project',
              owner: { login: 'team', id: 2 },
              description: '',
              private: false,
              archived: false,
              allow_merge_commit: true,
              allow_squash_merge: true,
              allow_rebase_merge: true,
              permissions: { push: true },
            });
          if (url.pathname === '/repos/team/project/forks' && method === 'POST') {
            const text = init?.body ? String(init.body) : '';
            const body = text ? (JSON.parse(text) as { organization?: string; name?: string }) : {};
            log.push({ op: 'fork', payload: body });
            return json(
              {
                id: 777,
                owner: { login: body.organization ?? 'fixture-user', id: 901 },
                name: body.name ?? 'project',
                description: '',
                private: false,
                archived: false,
              },
              202,
            );
          }
          if (url.pathname === '/repos/team/project/pulls') return json([pull]);
          if (url.pathname === '/repos/team/project/pulls/1') return json(pull);
          if (url.pathname.startsWith('/repos/team/project/branches/')) {
            const branch = decodeURIComponent(
              url.pathname.slice('/repos/team/project/branches/'.length),
            );
            return json({
              name: branch,
              commit: { sha: branch === pull.head.ref ? pull.head.sha : pull.base.sha },
              protected: false,
            });
          }
          if (url.pathname === '/repos/team/project/pulls/1/files')
            return json([
              {
                filename: 'src/main.ts',
                status: 'modified',
                additions: 3,
                deletions: 1,
                changes: 4,
                sha: '4'.repeat(40),
                patch: '@@ -1,2 +1,4 @@\n context\n-old\n+line1\n+line2\n+line3\n',
              },
            ]);
          if (url.pathname === '/repos/team/project/pulls/1/comments' && method === 'GET')
            return json(prComments);
          if (url.pathname === '/repos/team/project/pulls/1/comments' && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
            log.push({ op: 'pr-comment', payload: body });
            const created = {
              ...comment,
              id: 200 + prComments.length,
              pull_request_url: 'https://api.github.com/repos/team/project/pulls/1',
              body: body.body,
              path: body.path,
              subject_type: body.subject_type,
              diff_hunk: body.subject_type === 'file' ? null : comment.diff_hunk,
              line: body.line ?? null,
              start_line: body.start_line ?? null,
              side: body.side,
              start_side: body.start_side ?? null,
              updated_at: '2026-01-01T00:00:00Z',
            };
            prComments.push(created);
            return json(created, 201);
          }
          const prCommentMatch = /^\/repos\/team\/project\/pulls\/comments\/(\d+)$/.exec(
            url.pathname,
          );
          if (prCommentMatch) {
            const cid = Number(prCommentMatch[1]);
            const idx = prComments.findIndex((entry) => entry.id === cid);
            if (method === 'GET') return json(prComments[idx]);
            if (method === 'PATCH') {
              const { body } = JSON.parse(String(init?.body)) as { body: string };
              log.push({ op: 'pr-comment-edit', payload: { id: cid, body } });
              prComments[idx] = {
                ...prComments[idx],
                body,
                updated_at: '2026-01-02T00:00:00Z',
              };
              return json(prComments[idx]);
            }
            if (method === 'DELETE') {
              log.push({ op: 'pr-comment-delete', payload: { id: cid } });
              prComments.splice(idx, 1);
              return new Response(null, { status: 204 });
            }
          }
          if (url.pathname === '/repos/team/project/issues' && method === 'GET')
            return json([issue]);
          if (url.pathname === '/repos/team/project/issues/1' && method === 'GET')
            return json(issue);
          if (url.pathname === '/repos/team/project/issues/1/comments' && method === 'GET')
            return json(issueComments);
          if (url.pathname === '/repos/team/project/issues/comments/71') {
            if (method === 'GET') return json(issueComments[0]);
            if (method === 'PATCH') {
              const { body } = JSON.parse(String(init?.body)) as { body: string };
              log.push({ op: 'issue-comment-edit', payload: { id: 71, body } });
              issueComments[0] = {
                ...issueComments[0],
                body,
                updated_at: '2026-01-02T00:00:00Z',
              };
              return json(issueComments[0]);
            }
            if (method === 'DELETE') {
              log.push({ op: 'issue-comment-delete', payload: { id: 71 } });
              issueComments.splice(0, 1);
              return new Response(null, { status: 204 });
            }
          }
          if (url.pathname === '/graphql' && method === 'POST') {
            const { query, variables } = JSON.parse(String(init?.body)) as {
              query: string;
              variables: Record<string, unknown>;
            };
            if (query.includes('OpenKrakenPullThreads')) {
              return json({
                data: {
                  repository: {
                    pullRequest: {
                      reviewThreads: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [
                          {
                            id: 'PRRT_kwDOThread10',
                            isResolved: threadResolved,
                            isOutdated: false,
                            resolvedBy: threadResolved ? { login: 'fixture-user' } : null,
                            comments: { nodes: [{ databaseId: 10 }] },
                          },
                        ],
                      },
                    },
                  },
                },
              });
            }
            if (query.includes('OpenKrakenPullThread(')) {
              return json({
                data: {
                  node: {
                    id: 'PRRT_kwDOThread10',
                    isResolved: threadResolved,
                    isOutdated: false,
                    resolvedBy: threadResolved ? { login: 'fixture-user' } : null,
                    comments: { nodes: [{ databaseId: 10 }] },
                    pullRequest: {
                      number: 1,
                      repository: { owner: { login: 'team' }, name: 'project' },
                    },
                  },
                },
              });
            }
            if (query.includes('OpenKrakenResolveReviewThread')) {
              threadResolved = true;
              log.push({ op: 'thread-resolve', payload: variables });
              return json({
                data: {
                  resolveReviewThread: {
                    thread: {
                      id: 'PRRT_kwDOThread10',
                      isResolved: true,
                      isOutdated: false,
                      resolvedBy: { login: 'fixture-user' },
                      comments: { nodes: [{ databaseId: 10 }] },
                    },
                  },
                },
              });
            }
            if (query.includes('OpenKrakenUnresolveReviewThread')) {
              threadResolved = false;
              log.push({ op: 'thread-unresolve', payload: variables });
              return json({
                data: {
                  unresolveReviewThread: {
                    thread: {
                      id: 'PRRT_kwDOThread10',
                      isResolved: false,
                      isOutdated: false,
                      resolvedBy: null,
                      comments: { nodes: [{ databaseId: 10 }] },
                    },
                  },
                },
              });
            }
            if (query.includes('OpenKrakenPullMergeQueue')) {
              return json({
                data: {
                  repository: {
                    mergeQueue: { id: 'MQ_1', entries: { totalCount: 1 } },
                    pullRequest: {
                      id: 'PR_kwDO1',
                      headRefOid: pull.head.sha,
                      baseRefName: pull.base.ref,
                      state: 'OPEN',
                      isDraft: false,
                      mergeable: 'MERGEABLE',
                      mergeStateStatus: 'CLEAN',
                      autoMergeRequest: {
                        enabledAt: '2026-01-01T00:00:00Z',
                        mergeMethod: 'SQUASH',
                      },
                      mergeQueueEntry: enqueued
                        ? {
                            id: 'MQE_1',
                            position: 2,
                            state: 'QUEUED',
                            estimatedTimeToMerge: 120,
                            enqueuedAt: '2026-01-01T01:00:00Z',
                          }
                        : null,
                    },
                  },
                },
              });
            }
            if (query.includes('OpenKrakenEnqueuePullRequest')) {
              enqueued = true;
              log.push({ op: 'enqueue', payload: variables });
              return json({
                data: {
                  enqueuePullRequest: {
                    mergeQueueEntry: {
                      id: 'MQE_1',
                      position: 2,
                      state: 'QUEUED',
                      estimatedTimeToMerge: 120,
                      enqueuedAt: '2026-01-01T01:00:00Z',
                    },
                  },
                },
              });
            }
          }
          throw new Error(`Unexpected endpoint: ${method} ${url.href}`);
        };
      },
      {
        pull: githubPullFixture(),
        comment: githubCommentFixture(10),
        issue: githubIssueFixture(1),
      },
    );

    const page = await app.firstWindow();
    expect(
      (
        await page.evaluate(() =>
          window.openkraken.request({
            id: crypto.randomUUID(),
            method: 'providerConnect',
            options: { provider: 'github', origin: 'https://github.com', token: 'gh-pat' },
          }),
        )
      ).kind,
    ).toBe('providerAccounts');

    // 1. Organization repository creation
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    const accountsDialog = page.getByRole('dialog', { name: 'Provider accounts' });
    await accountsDialog.getByText('Create repository', { exact: true }).click();
    await accountsDialog.getByRole('button', { name: 'Load organizations', exact: true }).click();
    await accountsDialog
      .getByLabel('Owner namespace', { exact: true })
      .selectOption('901:acme-org');
    const orgForm = accountsDialog.getByRole('form', { name: 'Create organization repository' });
    await orgForm.getByLabel('Repository name').fill('org-service');
    await orgForm.getByRole('button', { name: 'Create private repository' }).click();
    await expect(
      accountsDialog.getByRole('status').filter({ hasText: 'Created acme-org/org-service.' }),
    ).toBeVisible();
    await accountsDialog.getByRole('button', { name: 'Close accounts', exact: true }).click();

    // 2. Open Pull Requests: Fork repo + Multi-line & File comments + Thread resolve/unresolve + Comment edit/delete + Merge queue
    await page.getByRole('button', { name: 'Pull requests', exact: true }).click();
    const prDialog = page.getByRole('dialog', { name: 'Browse pull requests' });
    await prDialog.getByRole('option', { name: 'Select team/project', exact: true }).click();

    // Fork from PR view
    await prDialog.getByRole('button', { name: 'Fork repository', exact: true }).click();
    const forkDialog = page.getByRole('dialog', { name: 'Fork repository', exact: true });
    await forkDialog
      .getByRole('button', { name: 'Load target organizations', exact: true })
      .click();
    await forkDialog.getByLabel('Target namespace', { exact: true }).selectOption('901:acme-org');
    await forkDialog.getByLabel('Fork name (optional)', { exact: true }).fill('project-fork');
    await forkDialog.getByRole('button', { name: 'Review fork', exact: true }).click();
    await forkDialog.getByRole('button', { name: 'Confirm fork', exact: true }).click();
    await expect(
      forkDialog.getByRole('status').filter({ hasText: 'Forked to acme-org/project-fork.' }),
    ).toBeVisible();
    await forkDialog.getByRole('button', { name: 'Close fork', exact: true }).click();

    // Open PR #1
    await prDialog
      .getByRole('listbox', { name: 'Pull requests', exact: true })
      .getByRole('option')
      .click();
    const details = prDialog.getByRole('region', { name: 'Pull-request details' });

    // 2a. Multi-line and file-level PR comments
    await details.getByRole('button', { name: 'Files', exact: true }).click();
    const filesRegion = details.getByRole('region', { name: 'Pull-request files' });
    await filesRegion.getByRole('option', { name: /src\/main\.ts/ }).click();
    const patch = filesRegion.getByLabel('Provider patch', { exact: true });
    await patch
      .locator('.cm-line')
      .filter({ hasText: /^\+line1$/ })
      .click();
    await filesRegion.getByRole('button', { name: 'Start range here', exact: true }).click();
    await patch
      .locator('.cm-line')
      .filter({ hasText: /^\+line3$/ })
      .click();
    await filesRegion
      .getByRole('button', { name: 'Comment on selected lines', exact: true })
      .click();
    let composer = page.getByRole('dialog', { name: 'Write inline comment' });
    await composer.getByLabel('Comment text').fill('Range comment on lines 2-4');
    await composer.getByRole('button', { name: 'Preview comment' }).click();
    await composer.getByRole('button', { name: 'Submit comment', exact: true }).click();
    await expect(composer.getByRole('status')).toContainText('Comment submitted');
    await composer.getByRole('button', { name: 'Close comment' }).click();

    // File-level comment
    await filesRegion.getByRole('button', { name: 'Comment on file', exact: true }).click();
    composer = page.getByRole('dialog', { name: 'Write inline comment' });
    await composer.getByLabel('Comment text').fill('File-level comment');
    await composer.getByRole('button', { name: 'Preview comment' }).click();
    await composer.getByRole('button', { name: 'Submit comment', exact: true }).click();
    await expect(composer.getByRole('status')).toContainText('Comment submitted');
    await composer.getByRole('button', { name: 'Close comment' }).click();

    // 2b. PR thread resolution + PR comment edit (with draft preservation) & delete
    await details.getByRole('button', { name: 'Comments', exact: true }).click();
    await details.getByRole('button', { name: 'Load thread resolution', exact: true }).click();
    await expect(details.getByRole('list', { name: 'Comment threads' })).toContainText(
      'Unresolved',
    );

    await details.getByRole('button', { name: 'Resolve thread #10', exact: true }).click();
    const resolveDialog = page.getByRole('dialog', { name: 'Resolve review thread', exact: true });
    await resolveDialog
      .getByRole('button', { name: 'Confirm resolve thread', exact: true })
      .click();
    await expect(details.getByRole('list', { name: 'Comment threads' })).toContainText(
      'Resolved by fixture-user',
    );

    await details.getByRole('button', { name: 'Unresolve thread #10', exact: true }).click();
    const unresolveDialog = page.getByRole('dialog', {
      name: 'Unresolve review thread',
      exact: true,
    });
    await unresolveDialog
      .getByRole('button', { name: 'Confirm unresolve thread', exact: true })
      .click();
    await expect(details.getByRole('list', { name: 'Comment threads' })).toContainText(
      'Unresolved',
    );

    // Edit PR comment #10 with draft preservation
    await details.getByRole('button', { name: 'Edit comment #10', exact: true }).click();
    let editDialog = page.getByRole('dialog', { name: 'Edit review comment', exact: true });
    await editDialog.getByLabel('Comment text', { exact: true }).fill('Edited PR body');
    await editDialog.getByRole('button', { name: 'Close edit', exact: true }).click();
    await editDialog.getByRole('button', { name: 'Keep draft and close', exact: true }).click();
    await details.getByRole('button', { name: 'Edit comment #10', exact: true }).click();
    editDialog = page.getByRole('dialog', { name: 'Edit review comment', exact: true });
    await expect(editDialog.getByLabel('Comment text', { exact: true })).toHaveValue(
      'Edited PR body',
    );
    await editDialog.getByRole('button', { name: 'Review edit', exact: true }).click();
    await editDialog.getByRole('button', { name: 'Confirm edit', exact: true }).click();
    await expect(details.getByRole('list', { name: 'Comment threads' })).toContainText(
      'Edited PR body',
    );

    // Delete PR comment #10
    await details.getByRole('button', { name: 'Delete comment #10', exact: true }).click();
    const delDialog = page.getByRole('dialog', { name: 'Delete review comment', exact: true });
    await delDialog.getByRole('button', { name: 'Confirm delete comment', exact: true }).click();
    await expect(details.getByRole('list', { name: 'Comment threads' })).not.toContainText(
      'Edited PR body',
    );

    // 2c. Merge queue check & reviewed enqueue
    await details.getByRole('button', { name: 'Review PR merge', exact: true }).click();
    const mergeDialog = page.getByRole('dialog', { name: 'Merge pull request', exact: true });
    await mergeDialog.getByRole('button', { name: 'Check merge queue', exact: true }).click();
    await expect(mergeDialog.getByRole('region', { name: 'Merge queue' })).toContainText(
      'Enabled (1 queued)',
    );
    await expect(mergeDialog.getByRole('region', { name: 'Merge queue' })).toContainText(
      'Auto-merge enabled (SQUASH)',
    );
    await mergeDialog.getByRole('button', { name: 'Add to merge queue', exact: true }).click();
    await mergeDialog
      .getByRole('button', { name: 'Confirm add to merge queue', exact: true })
      .click();
    await expect(
      mergeDialog
        .getByRole('status')
        .filter({ hasText: 'Added pull request #1 to the merge queue' }),
    ).toBeVisible();
    await mergeDialog.getByRole('button', { name: 'Close merge', exact: true }).click();
    await prDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // 3. GitHub Issue Comment Edit & Delete
    await page.getByRole('button', { name: 'Issues', exact: true }).click();
    const issuesDialog = page.getByRole('dialog', { name: 'Browse issues' });
    await issuesDialog.getByRole('option', { name: 'Select team/project', exact: true }).click();
    await issuesDialog
      .getByRole('listbox', { name: 'Issues', exact: true })
      .getByRole('option')
      .click();
    const issueDetails = issuesDialog.getByRole('region', { name: 'Issue details' });
    await issueDetails.getByRole('button', { name: 'Comments', exact: true }).click();
    await issueDetails.getByRole('button', { name: 'Edit comment #71', exact: true }).click();
    const editIssueComment = page.getByRole('dialog', { name: 'Edit issue comment', exact: true });
    await editIssueComment
      .getByLabel('Comment text', { exact: true })
      .fill('Updated issue comment');
    await editIssueComment.getByRole('button', { name: 'Review edit', exact: true }).click();
    await editIssueComment.getByRole('button', { name: 'Confirm edit', exact: true }).click();
    await expect(issueDetails).toContainText('Updated issue comment');

    await issueDetails.getByRole('button', { name: 'Delete comment #71', exact: true }).click();
    const delIssueComment = page.getByRole('dialog', {
      name: 'Delete issue comment',
      exact: true,
    });
    await delIssueComment
      .getByRole('button', { name: 'Confirm delete comment', exact: true })
      .click();
    await expect(issueDetails).not.toContainText('Updated issue comment');

    const log = await app.evaluate(
      () =>
        (
          globalThis as typeof globalThis & {
            ghExtrasLog: Array<{ op: string; payload?: unknown }>;
          }
        ).ghExtrasLog,
    );
    expect(log.map((entry) => entry.op)).toEqual([
      'org-create',
      'fork',
      'pr-comment',
      'pr-comment',
      'thread-resolve',
      'thread-unresolve',
      'pr-comment-edit',
      'pr-comment-delete',
      'enqueue',
      'issue-comment-edit',
      'issue-comment-delete',
    ]);
    expect(log[2]!.payload).toMatchObject({
      start_line: 2,
      line: 4,
      start_side: 'RIGHT',
      side: 'RIGHT',
    });
    expect(log[3]!.payload).toMatchObject({ subject_type: 'file', path: 'src/main.ts' });
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
