import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtureProtection } from './provider-fixtures.js';
import {
  bitbucketDcCommentFixture,
  bitbucketDcProjectFixture,
  bitbucketDcPullFixture,
  bitbucketDcRepoFixture,
  bitbucketDcUserFixture,
} from '../bitbucket-fixtures.js';

test('Bitbucket Data Center validates PAT, filters projects for clone, browses PRs and executes reviewed writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-bb-dc-ui-'));
  const profile = join(root, 'profile');
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${profile}`],
  });
  try {
    await fixtureProtection(app);
    const origin = 'https://bitbucket.internal.test';
    const user = { ...bitbucketDcUserFixture, name: 'jdoe', slug: 'jdoe', displayName: 'Jane Doe' };
    const projA = { ...bitbucketDcProjectFixture, id: 100, key: 'PROJ', name: 'Core Project' };
    const projB = { ...bitbucketDcProjectFixture, id: 101, key: 'OPS', name: 'Ops Project' };
    const repoA = { ...bitbucketDcRepoFixture, id: 201, slug: 'app', name: 'App', project: projA };
    const repoB = {
      ...bitbucketDcRepoFixture,
      id: 202,
      slug: 'infra',
      name: 'Infra',
      project: projB,
    };
    const pull1 = {
      ...bitbucketDcPullFixture(1),
      title: 'DC Feature PR',
      description: 'Literal <script>dc-pr</script>',
      state: 'OPEN' as string,
      version: 3,
      fromRef: {
        id: 'refs/heads/feature',
        displayId: 'feature',
        latestCommit: 'a'.repeat(40),
        repository: repoA,
      },
      toRef: {
        id: 'refs/heads/main',
        displayId: 'main',
        latestCommit: 'b'.repeat(40),
        repository: repoA,
      },
      author: { user, role: 'AUTHOR' as const, approved: false, status: 'UNAPPROVED' as const },
      reviewers: [],
      participants: [] as Array<{
        user: typeof user;
        role: string;
        approved: boolean;
        status: string;
      }>,
    };
    const seedComment = {
      ...bitbucketDcCommentFixture(20),
      text: 'Existing DC comment',
      version: 0,
      author: user,
    };
    const rawDiff = [
      'diff --git a/src/service.ts b/src/service.ts',
      '--- a/src/service.ts',
      '+++ b/src/service.ts',
      '@@ -1,2 +1,3 @@',
      ' export const a = 1;',
      '+export const b = 2;',
      ' export const c = 3;',
    ].join('\n');

    await app.evaluate(
      ({ session }, fixtures) => {
        const state = {
          pulls: [structuredClone(fixtures.pull1)],
          comments: [structuredClone(fixtures.seedComment)],
          nextPullId: 2,
          nextCommentId: 21,
          createdPulls: [] as unknown[],
          mergeQueries: [] as string[],
          mergeBodies: [] as unknown[],
        };
        Object.assign(globalThis, { bbDc: state });
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = (init?.method ?? 'GET').toUpperCase();
          if (
            url.origin !== fixtures.origin ||
            init?.redirect !== 'error' ||
            init.credentials !== 'omit'
          )
            throw new Error(`Unexpected request: ${method} ${url.href}`);
          if (new Headers(init.headers).get('authorization') !== 'Bearer dc-pat-secret')
            return Response.json(
              { errors: [{ message: 'dc-pat-secret-leaked' }] },
              { status: 401 },
            );

          if (url.pathname === '/rest/api/latest/application-properties')
            return Response.json(
              { version: '8.19.0', displayName: 'Bitbucket Data Center' },
              { headers: { 'X-AUSERNAME': fixtures.user.slug } },
            );
          if (url.pathname === `/rest/api/latest/users/${fixtures.user.slug}`)
            return Response.json(fixtures.user);

          if (url.pathname === '/rest/api/latest/projects')
            return Response.json({
              values: [fixtures.projA, fixtures.projB],
              isLastPage: true,
              start: 0,
              limit: 25,
            });
          if (url.pathname === '/rest/api/latest/repos')
            return Response.json({
              values: [fixtures.repoA, fixtures.repoB],
              isLastPage: true,
              start: 0,
              limit: 25,
            });
          if (url.pathname === '/rest/api/latest/projects/PROJ/repos')
            return Response.json({
              values: [fixtures.repoA],
              isLastPage: true,
              start: 0,
              limit: 25,
            });
          if (url.pathname === '/rest/api/latest/projects/PROJ/repos/app')
            return Response.json(fixtures.repoA);
          if (url.pathname === '/rest/api/latest/projects/PROJ/repos/app/branches') {
            const filter = url.searchParams.get('filterText');
            const branches = [
              { id: 'refs/heads/main', displayId: 'main', latestCommit: '2'.repeat(40) },
              {
                id: 'refs/heads/dc-feature',
                displayId: 'dc-feature',
                latestCommit: '9'.repeat(40),
              },
            ];
            return Response.json({
              values: filter ? branches.filter((b) => b.displayId === filter) : branches,
              isLastPage: true,
            });
          }

          if (url.pathname === '/rest/api/latest/projects/PROJ/repos/app/pull-requests') {
            if (method === 'POST') {
              const payload = JSON.parse(String(init?.body ?? '{}')) as {
                title: string;
                description?: string;
                draft?: boolean;
                fromRef: { id: string };
                toRef: { id: string };
              };
              state.createdPulls.push(payload);
              const created = structuredClone(fixtures.pull1);
              created.id = state.nextPullId++;
              created.title = payload.title;
              created.description = payload.description ?? '';
              created.draft = !!payload.draft;
              created.version = 0;
              created.fromRef.id = payload.fromRef.id;
              created.fromRef.displayId = payload.fromRef.id.replace(/^refs\/heads\//, '');
              created.fromRef.latestCommit = '9'.repeat(40);
              created.toRef.id = payload.toRef.id;
              created.toRef.displayId = payload.toRef.id.replace(/^refs\/heads\//, '');
              created.toRef.latestCommit = '2'.repeat(40);
              state.pulls.unshift(created);
              return Response.json(created, { status: 201 });
            }
            const stateFilter = url.searchParams.get('state') ?? 'OPEN';
            return Response.json({
              values:
                stateFilter === 'ALL'
                  ? state.pulls
                  : state.pulls.filter((p) => p.state === stateFilter),
              isLastPage: true,
              start: 0,
              limit: 25,
            });
          }

          const prMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)$/.exec(
              url.pathname,
            );
          if (prMatch) {
            const pr = state.pulls.find((p) => p.id === Number(prMatch[1]));
            if (!pr) return Response.json({ errors: [{ message: 'Not found' }] }, { status: 404 });
            return Response.json(pr);
          }

          const mergeCheckMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/merge$/.exec(
              url.pathname,
            );
          if (mergeCheckMatch) {
            const pr = state.pulls.find((p) => p.id === Number(mergeCheckMatch[1]))!;
            if (method === 'GET')
              return Response.json({
                canMerge: true,
                conflicted: false,
                outcome: 'CLEAN',
                vetoes: [],
              });
            if (method === 'POST') {
              state.mergeQueries.push(url.search);
              state.mergeBodies.push(JSON.parse(String(init?.body ?? '{}')));
              pr.state = 'MERGED';
              pr.version++;
              return Response.json({
                ...pr,
                properties: { mergeCommit: { id: 'e'.repeat(40) } },
              });
            }
          }

          const changesMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/changes$/.exec(
              url.pathname,
            );
          if (changesMatch)
            return Response.json({
              values: [{ path: { toString: 'src/service.ts' }, type: 'MODIFY' }],
              isLastPage: true,
            });

          const diffMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/diff\/(.+)$/.exec(
              url.pathname,
            );
          if (diffMatch)
            return new Response(fixtures.rawDiff, {
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            });

          const activitiesMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/activities$/.exec(
              url.pathname,
            );
          if (activitiesMatch)
            return Response.json({
              values: state.comments.map((comment) => ({
                id: 1000 + comment.id,
                action: 'COMMENTED',
                comment,
              })),
              isLastPage: true,
            });

          const commentsMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/comments$/.exec(
              url.pathname,
            );
          if (commentsMatch && method === 'POST') {
            const payload = JSON.parse(String(init?.body ?? '{}')) as { text: string };
            const created = structuredClone(fixtures.seedComment);
            created.id = state.nextCommentId++;
            created.text = payload.text;
            state.comments.push(created);
            return Response.json(created, { status: 201 });
          }

          const participantMatch =
            /^\/rest\/api\/latest\/projects\/PROJ\/repos\/app\/pull-requests\/(\d+)\/participants\/(.+)$/.exec(
              url.pathname,
            );
          if (participantMatch && method === 'PUT') {
            const pr = state.pulls.find((p) => p.id === Number(participantMatch[1]))!;
            const payload = JSON.parse(String(init?.body ?? '{}')) as { status: string };
            pr.participants = [
              {
                user: fixtures.user,
                role: 'PARTICIPANT',
                approved: payload.status === 'APPROVED',
                status: payload.status,
              },
            ];
            return Response.json(pr.participants[0]);
          }

          throw new Error(`Unexpected DC endpoint: ${method} ${url.pathname}`);
        };
      },
      { origin, user, projA, projB, repoA, repoB, pull1, seedComment, rawDiff },
    );

    const page = await app.firstWindow();

    // 1. Connect Bitbucket Data Center account via Provider accounts UI
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    const accounts = page.getByRole('dialog', { name: 'Provider accounts' });
    await accounts.getByLabel('Provider type', { exact: true }).selectOption('bitbucket-dc');
    await accounts.getByLabel('Provider host', { exact: true }).fill(origin);
    await accounts.getByLabel('HTTP access token', { exact: true }).fill('wrong-token');
    await accounts.getByRole('button', { name: 'Connect account', exact: true }).click();
    await expect(accounts.getByRole('alert')).toContainText(
      'Bitbucket Data Center rejected this token',
    );
    await expect(accounts).not.toContainText('dc-pat-secret-leaked');

    await accounts.getByLabel('HTTP access token', { exact: true }).fill('dc-pat-secret');
    await accounts.getByRole('button', { name: 'Connect account', exact: true }).click();
    await expect(accounts.getByRole('button', { name: 'Forget jdoe' })).toBeVisible();
    await expect(accounts).toContainText('Bitbucket Data Center');
    expect(readFileSync(join(profile, 'provider-accounts.json'), 'utf8')).not.toContain(
      'dc-pat-secret',
    );
    await accounts.getByRole('button', { name: 'Close accounts', exact: true }).click();

    // 2. Project filter + repository browsing feed saved-account HTTPS clone URL (/scm/PROJ/app.git)
    await page.getByRole('button', { name: 'Clone', exact: true }).click();
    const clone = page.getByRole('dialog', { name: 'Clone repository' });
    await clone.getByRole('button', { name: 'Browse provider repositories' }).click();
    await expect(
      clone.getByRole('option', { name: 'Select OPS/infra', exact: true }),
    ).toBeVisible();
    await clone.getByLabel('Project filter', { exact: true }).selectOption('PROJ');
    await expect(clone.getByRole('option', { name: 'Select OPS/infra', exact: true })).toHaveCount(
      0,
    );
    await clone.getByRole('option', { name: 'Select PROJ/app', exact: true }).click();
    await expect(clone.getByLabel('Repository URL or absolute path')).toHaveValue(
      `${origin}/scm/PROJ/app.git`,
    );
    await expect(
      clone.getByLabel('Use saved provider account for HTTPS authentication'),
    ).toBeChecked();
    await clone.getByRole('button', { name: 'Close', exact: true }).click();

    // 3. Bitbucket Data Center is excluded from Issues with a clear Jira note
    await page.getByRole('button', { name: 'Issues', exact: true }).click();
    const issues = page.getByRole('dialog', { name: 'Browse issues', exact: true });
    await expect(issues).toContainText(
      'Bitbucket Data Center issues are managed in Jira and are not available here.',
    );
    await issues.getByRole('button', { name: 'Close', exact: true }).click();

    // 4. PR browsing, details, files, diff, merge checks, comments + reviewed create/comment/approve/merge
    await page.getByRole('button', { name: 'Pull requests', exact: true }).click();
    await page.getByLabel('Project filter', { exact: true }).selectOption('PROJ');
    await page.getByRole('option', { name: 'Select PROJ/app', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Browse pull requests' });

    // Create DC PR
    await browser.getByRole('button', { name: 'New pull request', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'Create pull request', exact: true });
    await createDialog.getByLabel('Source branch', { exact: true }).fill('dc-feature');
    await createDialog.getByLabel('Target branch', { exact: true }).fill('main');
    await createDialog.getByLabel('PR title', { exact: true }).fill('New DC PR');
    await createDialog.getByLabel('Description', { exact: true }).fill('DC PR body');
    await createDialog.getByRole('button', { name: 'Preview PR', exact: true }).click();
    await expect(createDialog).toContainText('9'.repeat(40));
    await createDialog.getByRole('button', { name: 'Create confirmed PR', exact: true }).click();
    await expect(createDialog).toContainText('#2');
    await createDialog.getByRole('button', { name: 'Close creation', exact: true }).click();

    // Open PR #1
    await browser.getByRole('option', { name: 'Open pull request #1: DC Feature PR' }).click();
    const details = browser.getByRole('region', { name: 'Bitbucket pull-request details' });
    await expect(details.getByRole('heading')).toHaveText('#1 DC Feature PR');
    await expect(details).toContainText('Literal <script>dc-pr</script>');
    await expect(details.locator('script')).toHaveCount(0);

    // Check DC mergeability panel
    await details.getByRole('button', { name: 'Show merge checks', exact: true }).click();
    await expect(details.getByRole('region', { name: 'Bitbucket merge checks' })).toContainText(
      'Mergeable: Yes · Conflicts: No · CLEAN',
    );

    // Check DC files + diff
    await details.getByRole('button', { name: 'Show files', exact: true }).click();
    const files = details.getByRole('region', { name: 'Bitbucket changed files' });
    await files.getByRole('option', { name: 'Open src/service.ts', exact: true }).click();
    await expect(files.getByRole('region', { name: 'File diff' })).toContainText(
      '+export const b = 2;',
    );

    // Post reviewed DC comment
    await details.getByRole('button', { name: 'Show comments', exact: true }).click();
    const comments = details.getByRole('region', { name: 'Bitbucket comments', exact: true });
    await comments.getByRole('button', { name: 'New comment', exact: true }).click();
    const commentDialog = page.getByRole('dialog', {
      name: 'Bitbucket comment action',
      exact: true,
    });
    await commentDialog.getByLabel('Comment text', { exact: true }).fill('DC reviewed comment');
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(commentDialog).toContainText('Posted comment #21.');
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Reviewed DC approval
    await details.getByRole('button', { name: 'Approve', exact: true }).click();
    const reviewDialog = page.getByRole('dialog', { name: 'Bitbucket review action', exact: true });
    await reviewDialog.getByRole('button', { name: 'Review approval action', exact: true }).click();
    await reviewDialog.getByRole('button', { name: 'Confirm review action', exact: true }).click();
    await expect(reviewDialog).toContainText('Pull request approved.');
    await reviewDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(
      details.getByRole('button', { name: 'Remove approval', exact: true }),
    ).toBeVisible();

    // Reviewed DC merge with optimistic ?version=3
    await details.getByRole('button', { name: 'Merge pull request', exact: true }).click();
    const mergeDialog = page.getByRole('dialog', {
      name: 'Merge Bitbucket pull request',
      exact: true,
    });
    await mergeDialog.getByRole('button', { name: 'Review merge options', exact: true }).click();
    await expect(
      mergeDialog.getByRole('region', { name: 'Confirm Bitbucket merge' }),
    ).toContainText('Mergeability: Ready to merge');
    await mergeDialog.getByRole('button', { name: 'Confirm Bitbucket merge', exact: true }).click();
    await expect(mergeDialog).toContainText('Merged #1.');
    await expect(mergeDialog).toContainText('e'.repeat(40));
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbDc: { mergeQueries: string[] } }).bbDc
            .mergeQueries,
      ),
    ).toEqual(['?version=3']);
    await mergeDialog.getByRole('button', { name: 'Close merge', exact: true }).click();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
