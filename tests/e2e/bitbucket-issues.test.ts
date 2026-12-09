import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtureProtection } from './provider-fixtures.js';
import {
  bitbucketIssueCommentFixture,
  bitbucketIssueFixture,
  bitbucketRepositoryFixture,
  bitbucketUserFixture,
} from '../bitbucket-fixtures.js';

test('Bitbucket Cloud issues support browsing, 404 tracker-disabled handling, comments and reviewed actions with uncertain inspection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-bb-issues-ui-'));
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    await fixtureProtection(app);
    const me = { ...bitbucketUserFixture, display_name: 'Issue Person' };
    const wsId = '{20000000-0000-4000-8000-000000000099}';
    const repoEnabledId = bitbucketRepositoryFixture.uuid;
    const repoDisabledId = '{30000000-0000-4000-8000-000000000002}';
    const openIssue = {
      ...bitbucketIssueFixture(1),
      title: 'Initial Bitbucket bug',
      state: 'open' as string,
      kind: 'bug' as string,
      priority: 'major' as string,
      content: { raw: 'Literal <script>bb-issue</script>', html: '<script>Ignored</script>' },
      repository: { uuid: repoEnabledId, full_name: 'team/tracked' },
    };
    const resolvedIssue = {
      ...bitbucketIssueFixture(2),
      title: 'Already resolved issue',
      state: 'resolved' as string,
      kind: 'task' as string,
      priority: 'minor' as string,
      content: { raw: 'Resolved body', html: '' },
      repository: { uuid: repoEnabledId, full_name: 'team/tracked' },
    };
    const seedComment = {
      ...bitbucketIssueCommentFixture(10, 1),
      content: { raw: 'Chronological <script>comment</script>', html: '' },
      user: me,
    };

    await app.evaluate(
      ({ session }, fixtures) => {
        const state = {
          issues: [structuredClone(fixtures.openIssue), structuredClone(fixtures.resolvedIssue)],
          comments: [structuredClone(fixtures.seedComment)],
          nextIssueId: 3,
          nextCommentId: 11,
          failNextComment: false,
          commentPosts: 0,
          createdPayloads: [] as unknown[],
          statePayloads: [] as unknown[],
        };
        Object.assign(globalThis, { bbIssues: state });
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = (init?.method ?? 'GET').toUpperCase();
          if (
            url.origin !== 'https://api.bitbucket.org' ||
            init?.redirect !== 'error' ||
            init.credentials !== 'omit' ||
            new Headers(init.headers).get('authorization') !== 'Bearer bb-issue-secret'
          )
            throw new Error(`Unexpected request: ${method} ${url.href}`);

          if (url.pathname === '/2.0/user') return Response.json(fixtures.me);
          if (url.pathname === '/2.0/user/workspaces')
            return Response.json({
              values: [{ workspace: { uuid: fixtures.wsId, slug: 'team' } }],
            });
          if (url.pathname === '/2.0/repositories/team')
            return Response.json({
              values: [
                {
                  uuid: fixtures.repoEnabledId,
                  full_name: 'team/tracked',
                  workspace: { uuid: fixtures.wsId, slug: 'team' },
                  scm: 'git',
                  is_private: true,
                  description: 'Has issue tracker',
                },
                {
                  uuid: fixtures.repoDisabledId,
                  full_name: 'team/no-tracker',
                  workspace: { uuid: fixtures.wsId, slug: 'team' },
                  scm: 'git',
                  is_private: true,
                  description: 'Tracker disabled',
                },
              ],
            });
          if (url.pathname === '/2.0/repositories/team/no-tracker')
            return Response.json({
              uuid: fixtures.repoDisabledId,
              full_name: 'team/no-tracker',
              workspace: { uuid: fixtures.wsId, slug: 'team' },
              scm: 'git',
              has_issues: false,
            });
          if (url.pathname === '/2.0/repositories/team/no-tracker/issues')
            return Response.json(
              { error: { message: 'Repository has no issue tracker' } },
              { status: 404 },
            );

          if (url.pathname === '/2.0/repositories/team/tracked')
            return Response.json({
              uuid: fixtures.repoEnabledId,
              full_name: 'team/tracked',
              workspace: { uuid: fixtures.wsId, slug: 'team' },
              scm: 'git',
              has_issues: true,
            });
          if (url.pathname === '/2.0/repositories/team/tracked/issues') {
            if (method === 'POST') {
              const body = JSON.parse(String(init?.body ?? '{}')) as {
                title: string;
                content?: { raw?: string };
                kind?: string;
                priority?: string;
              };
              state.createdPayloads.push(body);
              const created = structuredClone(fixtures.openIssue);
              created.id = state.nextIssueId++;
              created.title = body.title;
              created.content.raw = body.content?.raw ?? '';
              created.kind = body.kind ?? 'bug';
              created.priority = body.priority ?? 'major';
              created.state = 'new';
              state.issues.unshift(created);
              return Response.json(created, { status: 201 });
            }
            const q = url.searchParams.get('q') ?? '';
            const openStates = new Set(['new', 'open', 'on hold']);
            const filtered = state.issues.filter((issue) => {
              if (!q) return true;
              if (q.includes('state="new"')) return openStates.has(issue.state);
              if (q.includes('state="resolved"')) return !openStates.has(issue.state);
              return true;
            });
            return Response.json({ values: filtered });
          }

          const issueMatch = /^\/2\.0\/repositories\/team\/tracked\/issues\/(\d+)$/.exec(
            url.pathname,
          );
          if (issueMatch) {
            const issue = state.issues.find((item) => item.id === Number(issueMatch[1]));
            if (!issue) return Response.json({ error: { message: 'Not found' } }, { status: 404 });
            if (method === 'PUT') {
              const payload = JSON.parse(String(init?.body ?? '{}')) as { state?: string };
              state.statePayloads.push(payload);
              if (payload.state) issue.state = payload.state;
              issue.updated_on = '2026-11-03T12:00:00Z';
              return Response.json(issue);
            }
            return Response.json(issue);
          }

          const commentsMatch =
            /^\/2\.0\/repositories\/team\/tracked\/issues\/(\d+)\/comments$/.exec(url.pathname);
          if (commentsMatch) {
            if (method === 'POST') {
              state.commentPosts++;
              const payload = JSON.parse(String(init?.body ?? '{}')) as {
                content: { raw: string };
              };
              const created = structuredClone(fixtures.seedComment);
              created.id = state.nextCommentId++;
              created.content.raw = payload.content.raw;
              state.comments.push(created);
              if (state.failNextComment) {
                state.failNextComment = false;
                return Response.json({ error: { message: 'bb-issue-secret' } }, { status: 503 });
              }
              return Response.json(created, { status: 201 });
            }
            return Response.json({ values: state.comments });
          }

          throw new Error(`Unexpected endpoint: ${method} ${url.pathname}`);
        };
      },
      { me, wsId, repoEnabledId, repoDisabledId, openIssue, resolvedIssue, seedComment },
    );

    const page = await app.firstWindow();
    expect(
      (
        await page.evaluate(() =>
          window.openkraken.request({
            id: crypto.randomUUID(),
            method: 'providerConnect',
            options: {
              provider: 'bitbucket',
              origin: 'https://bitbucket.org',
              token: 'bb-issue-secret',
            },
          }),
        )
      ).kind,
    ).toBe('providerAccounts');

    // 1. Repository with disabled issue tracker surfaces graceful 404 message
    await page.getByRole('button', { name: 'Issues', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Browse issues', exact: true });
    await dialog.getByRole('option', { name: 'Select workspace team', exact: true }).click();
    await dialog.getByRole('option', { name: 'Select team/no-tracker', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Issue tracker is not enabled');

    // Switch to tracked repository
    await dialog.getByRole('button', { name: 'Choose repository', exact: true }).click();
    await dialog.getByRole('option', { name: 'Select workspace team', exact: true }).click();
    await dialog.getByRole('option', { name: 'Select team/tracked', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('1 issue loaded');

    // Filter closed issues
    await dialog.getByLabel('Issue state', { exact: true }).selectOption('closed');
    await expect(dialog.getByRole('option', { name: /#2: Already resolved issue/ })).toBeVisible();
    await dialog.getByLabel('Issue state', { exact: true }).selectOption('open');

    // Inspect issue details + literal script safety + comments
    await dialog.getByRole('option', { name: /#1: Initial Bitbucket bug/ }).click();
    const detail = dialog.getByRole('region', { name: 'Issue details', exact: true });
    await expect(detail).toContainText('Bitbucket status: open · Kind: bug · Priority: major');
    await expect(detail).toContainText('Component: core · Version: 1.0 · Votes: 2');
    await expect(detail).toContainText('Literal <script>bb-issue</script>');
    await expect(detail.locator('script')).toHaveCount(0);

    await detail.getByRole('button', { name: 'Comments', exact: true }).click();
    const commentsRegion = detail.getByRole('region', { name: 'Issue comments', exact: true });
    await expect(commentsRegion).toContainText('Chronological <script>comment</script>');
    await expect(commentsRegion.locator('script')).toHaveCount(0);

    // 2. Reviewed create issue with kind + priority
    await dialog.getByRole('button', { name: 'New issue', exact: true }).click();
    let actionDialog = page.getByRole('dialog', { name: 'Issue action', exact: true });
    await actionDialog.getByLabel('Issue title', { exact: true }).fill('Created from Bitbucket UI');
    await actionDialog.getByLabel('Description', { exact: true }).fill('Needs enhancement work');
    await actionDialog.getByLabel('Issue kind', { exact: true }).selectOption('enhancement');
    await actionDialog.getByLabel('Priority', { exact: true }).selectOption('critical');
    await actionDialog.getByRole('button', { name: 'Review issue action', exact: true }).click();
    await expect(actionDialog).toContainText('Created from Bitbucket UI');
    await actionDialog.getByRole('button', { name: 'Confirm issue action', exact: true }).click();
    await expect(actionDialog).toContainText('#3');
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbIssues: { createdPayloads: unknown[] } }).bbIssues
            .createdPayloads,
      ),
    ).toEqual([
      {
        title: 'Created from Bitbucket UI',
        content: { raw: 'Needs enhancement work' },
        kind: 'enhancement',
        priority: 'critical',
      },
    ]);

    // 3. Reviewed comment with uncertain 503 -> read-only inspection (no retry)
    await dialog.getByRole('option', { name: /#1: Initial Bitbucket bug/ }).click();
    await app.evaluate(() => {
      (
        globalThis as typeof globalThis & { bbIssues: { failNextComment: boolean } }
      ).bbIssues.failNextComment = true;
    });
    await detail.getByRole('button', { name: 'Write issue comment', exact: true }).click();
    actionDialog = page.getByRole('dialog', { name: 'Issue action', exact: true });
    await actionDialog.getByLabel('Comment', { exact: true }).fill('Uncertain issue comment');
    await actionDialog.getByRole('button', { name: 'Review issue action', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Confirm issue action', exact: true }).click();
    await expect(actionDialog).not.toContainText('bb-issue-secret');
    await actionDialog.getByRole('button', { name: 'Check existing results', exact: true }).click();
    await expect(actionDialog).toContainText('Uncertain issue comment');
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbIssues: { commentPosts: number } }).bbIssues
            .commentPosts,
      ),
    ).toBe(1);
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Discard draft', exact: true }).click();

    // 4. Reviewed state change with native Bitbucket state ('resolved')
    await detail.getByRole('button', { name: 'Close issue', exact: true }).click();
    actionDialog = page.getByRole('dialog', { name: 'Issue action', exact: true });
    await actionDialog
      .getByLabel('Bitbucket issue state', { exact: true })
      .selectOption('resolved');
    await actionDialog.getByRole('button', { name: 'Review issue action', exact: true }).click();
    await actionDialog.getByRole('button', { name: 'Confirm issue action', exact: true }).click();
    await expect(actionDialog).toContainText('Issue #1 is now resolved.');
    await actionDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbIssues: { statePayloads: unknown[] } }).bbIssues
            .statePayloads,
      ),
    ).toEqual([{ state: 'resolved' }]);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
