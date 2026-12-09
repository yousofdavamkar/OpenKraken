import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtureProtection } from './provider-fixtures.js';
import {
  bitbucketCommentFixture,
  bitbucketPullFixture,
  bitbucketRepositoryFixture,
  bitbucketUserFixture,
} from '../bitbucket-fixtures.js';

test('Bitbucket Cloud OAuth 2.0 PKCE sign-in protects credentials, survives restart and closes cancelled callbacks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-bb-oauth-ui-'));
  const profile = join(root, 'profile');
  const args = [resolve('apps/desktop'), `--user-data-dir=${profile}`];
  const listener = createServer();
  await new Promise<void>((resolvePort) => listener.listen(0, '127.0.0.1', resolvePort));
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('No callback port');
  const callbackPort = address.port;
  await new Promise<void>((resolveClose) => listener.close(() => resolveClose()));
  let app = await electron.launch({ args });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session, shell }, user) => {
        shell.openExternal = async (url) => {
          Reflect.set(globalThis, 'bbAuthorization', url);
        };
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          if (init?.credentials !== 'omit' || init.redirect !== 'error')
            throw new Error('Unsafe request');
          if (String(input) === 'https://bitbucket.org/site/oauth2/access_token') {
            const params = new URLSearchParams(String(init.body));
            if (
              params.get('code') !== 'bb-ui-code' ||
              !params.get('code_verifier') ||
              params.has('client_secret')
            )
              throw new Error('Bad PKCE exchange');
            return Response.json({
              access_token: 'bb-oauth-ui-secret',
              refresh_token: 'bb-refresh-ui-secret',
              token_type: 'bearer',
              expires_in: 7200,
              scopes: 'account repository pullrequest:write issue:write',
            });
          }
          if (String(input) === 'https://api.bitbucket.org/2.0/user') {
            if (new Headers(init.headers).get('authorization') !== 'Bearer bb-oauth-ui-secret')
              throw new Error('Wrong token');
            return Response.json(user);
          }
          throw new Error(`Unexpected provider URL: ${String(input)}`);
        };
      },
      { ...bitbucketUserFixture, display_name: 'Bitbucket OAuth Person' },
    );
    let page = await app.firstWindow();
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Provider accounts' });
    await dialog.getByLabel('Provider type', { exact: true }).selectOption('bitbucket');
    await dialog
      .getByLabel('Bitbucket OAuth consumer client ID', { exact: true })
      .fill('bb-ui-client');
    await dialog.getByLabel('Local callback port', { exact: true }).fill(String(callbackPort));
    await dialog.getByRole('button', { name: 'Sign in with Bitbucket', exact: true }).click();
    await dialog.getByRole('button', { name: 'Open Bitbucket authorization', exact: true }).click();
    const authorization = new URL(
      await app.evaluate(() => String(Reflect.get(globalThis, 'bbAuthorization'))),
    );
    expect(authorization.origin + authorization.pathname).toBe(
      'https://bitbucket.org/site/oauth2/authorize',
    );
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    const callback = new URL(authorization.searchParams.get('redirect_uri')!);
    callback.searchParams.set('code', 'bb-ui-code');
    callback.searchParams.set('state', authorization.searchParams.get('state')!);
    expect((await fetch(callback)).status).toBe(200);
    await expect(dialog.getByText('Bitbucket OAuth Person', { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText('bb-oauth-ui-secret');
    expect(readFileSync(join(profile, 'provider-accounts.json'), 'utf8')).not.toContain('secret');

    await app.close();
    app = await electron.launch({ args });
    await fixtureProtection(app, true);
    page = await app.firstWindow();
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Provider accounts' });
    await expect(dialog.getByText('Bitbucket OAuth Person', { exact: true })).toBeVisible();

    await dialog.getByLabel('Provider type', { exact: true }).selectOption('bitbucket');
    await dialog
      .getByLabel('Bitbucket OAuth consumer client ID', { exact: true })
      .fill('bb-ui-client');
    await dialog.getByLabel('Local callback port', { exact: true }).fill(String(callbackPort));
    await dialog.getByRole('button', { name: 'Sign in with Bitbucket', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Cancel Bitbucket sign-in' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close accounts', exact: true }).click();
    await expect
      .poll(async () => {
        try {
          await fetch(callback);
          return 'open';
        } catch {
          return 'closed';
        }
      })
      .toBe('closed');

    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    await dialog.getByLabel('Provider type', { exact: true }).selectOption('bitbucket');
    await dialog
      .getByLabel('Bitbucket OAuth consumer client ID', { exact: true })
      .fill('bb-ui-client');
    await dialog.getByLabel('Local callback port', { exact: true }).fill(String(callbackPort));
    await dialog.getByRole('button', { name: 'Sign in with Bitbucket', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Cancel Bitbucket sign-in' })).toBeVisible();
    await page.reload();
    await expect
      .poll(async () => {
        try {
          await fetch(callback);
          return 'open';
        } catch {
          return 'closed';
        }
      })
      .toBe('closed');
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Bitbucket Cloud PR creation, comments, inline comments, reviews and merge enforce review-before-write and uncertain inspection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-bb-writes-ui-'));
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    await fixtureProtection(app);
    const me = { ...bitbucketUserFixture, display_name: 'Bitbucket Author' };
    const repoId = bitbucketRepositoryFixture.uuid;
    const wsId = '{20000000-0000-4000-8000-000000000099}';
    const basePull = {
      ...bitbucketPullFixture(12),
      title: 'Existing PR',
      summary: { raw: 'Existing PR description', html: '' },
      source: {
        repository: bitbucketRepositoryFixture,
        branch: { name: 'feature' },
        commit: { hash: '1'.repeat(40) },
      },
      destination: {
        repository: bitbucketRepositoryFixture,
        branch: { name: 'main' },
        commit: { hash: '2'.repeat(40) },
      },
      close_source_branch: false,
      participants: [] as Array<{
        user: { uuid: string; display_name: string };
        role: string;
        approved: boolean;
        state: string | null;
      }>,
    };
    const seedComment = {
      ...bitbucketCommentFixture(50),
      user: me,
      content: { raw: 'Original own comment', html: '' },
      parent: null as { id: number } | null,
      inline: null as { path: string; from?: number; to?: number } | null,
      pullrequest: { id: 12, destination: { repository: bitbucketRepositoryFixture } },
    };
    const rawDiff = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,3 @@',
      ' const first = 1;',
      '+const added = 2;',
      ' const last = 3;',
    ].join('\n');

    await app.evaluate(
      ({ session }, fixtures) => {
        const state = {
          pulls: [structuredClone(fixtures.basePull)],
          comments: [structuredClone(fixtures.seedComment)],
          nextPullId: 13,
          nextCommentId: 51,
          failNextComment: false,
          failNextMerge: false,
          commentPosts: 0,
          mergePosts: 0,
          createdBodies: [] as unknown[],
          mergeBodies: [] as unknown[],
        };
        Object.assign(globalThis, { bbWrites: state });
        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = (init?.method ?? 'GET').toUpperCase();
          if (
            url.origin !== 'https://api.bitbucket.org' ||
            (init?.redirect !== 'error' && init?.redirect !== 'manual') ||
            init.credentials !== 'omit' ||
            new Headers(init.headers).get('authorization') !== 'Bearer bb-write-secret'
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
                  uuid: fixtures.repoId,
                  full_name: 'team/project',
                  workspace: { uuid: fixtures.wsId, slug: 'team' },
                  scm: 'git',
                  is_private: true,
                  description: 'Team repo',
                },
              ],
            });
          if (url.pathname === '/2.0/repositories/team/project')
            return Response.json({
              uuid: fixtures.repoId,
              full_name: 'team/project',
              workspace: { uuid: fixtures.wsId, slug: 'team' },
              scm: 'git',
              is_private: true,
              mainbranch: { name: 'main' },
            });
          if (url.pathname === '/2.0/repositories/team/project/refs/branches/feature-new')
            return Response.json({
              name: 'feature-new',
              target: { hash: 'a'.repeat(40) },
            });
          if (url.pathname === '/2.0/repositories/team/project/refs/branches/main')
            return Response.json({
              name: 'main',
              target: { hash: 'b'.repeat(40) },
            });
          if (url.pathname === '/2.0/repositories/team/project/pullrequests') {
            if (method === 'POST') {
              const payload = JSON.parse(String(init?.body ?? '{}')) as {
                title: string;
                description?: string;
                close_source_branch?: boolean;
                draft?: boolean;
                source: { branch: { name: string } };
                destination: { branch: { name: string } };
              };
              state.createdBodies.push(payload);
              const created = structuredClone(fixtures.basePull);
              created.id = state.nextPullId++;
              created.title = payload.title;
              created.summary = { raw: payload.description ?? '', html: '' };
              created.draft = !!payload.draft;
              created.close_source_branch = !!payload.close_source_branch;
              created.source.branch.name = payload.source.branch.name;
              created.source.commit.hash = 'a'.repeat(40);
              created.destination.branch.name = payload.destination.branch.name;
              created.destination.commit.hash = 'b'.repeat(40);
              state.pulls.unshift(created);
              return Response.json(created, { status: 201 });
            }
            const stateFilter = url.searchParams.get('state');
            return Response.json({
              values: stateFilter
                ? state.pulls.filter((pull) => pull.state === stateFilter)
                : state.pulls,
            });
          }

          const prMatch = /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)$/.exec(
            url.pathname,
          );
          if (prMatch) {
            const pr = state.pulls.find((item) => item.id === Number(prMatch[1]));
            if (!pr) return Response.json({ error: { message: 'Not found' } }, { status: 404 });
            return Response.json(pr);
          }

          const diffstatMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/diffstat$/.exec(
              url.pathname,
            );
          if (diffstatMatch) {
            const pr = state.pulls.find((item) => item.id === Number(diffstatMatch[1]))!;
            return new Response(null, {
              status: 302,
              headers: {
                location: `https://api.bitbucket.org/2.0/repositories/team/project/diffstat/${pr.source.commit.hash}..${pr.destination.commit.hash}?topic=true&from_pullrequest_id=${pr.id}`,
              },
            });
          }
          if (url.pathname.startsWith('/2.0/repositories/team/project/diffstat/'))
            return Response.json({
              values: [
                {
                  status: 'modified',
                  lines_added: 1,
                  lines_removed: 0,
                  old: { path: 'src/app.ts' },
                  new: { path: 'src/app.ts' },
                },
              ],
            });

          const diffMatch = /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/diff$/.exec(
            url.pathname,
          );
          if (diffMatch) {
            const pr = state.pulls.find((item) => item.id === Number(diffMatch[1]))!;
            return new Response(null, {
              status: 302,
              headers: {
                location: `https://api.bitbucket.org/2.0/repositories/team/project/diff/${pr.source.commit.hash}..${pr.destination.commit.hash}?topic=true&from_pullrequest_id=${pr.id}`,
              },
            });
          }
          if (url.pathname.startsWith('/2.0/repositories/team/project/diff/'))
            return new Response(fixtures.rawDiff, {
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            });

          const checksMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/mergeability\/checks$/.exec(
              url.pathname,
            );
          if (checksMatch)
            return Response.json({
              size: 1,
              values: [
                {
                  type: 'git_mergeability_check',
                  status: 'PASSED',
                  required: true,
                  blocking: false,
                  check: { name: 'Git merge' },
                  message: 'No conflicts',
                },
              ],
            });

          const commentsMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/comments$/.exec(
              url.pathname,
            );
          if (commentsMatch) {
            if (method === 'POST') {
              state.commentPosts++;
              const body = JSON.parse(String(init?.body ?? '{}')) as {
                content: { raw: string };
                parent?: { id: number };
                inline?: { path: string; from?: number; to?: number };
              };
              const created = structuredClone(fixtures.seedComment);
              created.id = state.nextCommentId++;
              created.content.raw = body.content.raw;
              if (body.parent) created.parent = { id: body.parent.id };
              else created.parent = null;
              if (body.inline) created.inline = body.inline;
              else created.inline = null;
              state.comments.push(created);
              if (state.failNextComment) {
                state.failNextComment = false;
                return Response.json({ error: { message: 'bb-write-secret' } }, { status: 503 });
              }
              return Response.json(created, { status: 201 });
            }
            return Response.json({ values: state.comments });
          }

          const commentMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/comments\/(\d+)$/.exec(
              url.pathname,
            );
          if (commentMatch) {
            const commentId = Number(commentMatch[2]);
            const existing = state.comments.find((item) => item.id === commentId);
            if (!existing)
              return Response.json({ error: { message: 'Not found' } }, { status: 404 });
            if (method === 'GET') return Response.json(existing);
            if (method === 'PUT') {
              const payload = JSON.parse(String(init?.body ?? '{}')) as {
                content: { raw: string };
              };
              existing.content.raw = payload.content.raw;
              return Response.json(existing);
            }
            if (method === 'DELETE') {
              existing.deleted = true;
              existing.content.raw = '';
              return new Response(null, { status: 204 });
            }
          }

          const approveMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/approve$/.exec(
              url.pathname,
            );
          if (approveMatch) {
            const pr = state.pulls.find((item) => item.id === Number(approveMatch[1]))!;
            if (method === 'POST') {
              pr.participants = [
                { user: fixtures.me, role: 'PARTICIPANT', approved: true, state: 'approved' },
              ];
              return Response.json({ approved: true, state: 'approved', user: fixtures.me });
            }
            if (method === 'DELETE') {
              pr.participants = [];
              return new Response(null, { status: 204 });
            }
          }

          const changesMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/request-changes$/.exec(
              url.pathname,
            );
          if (changesMatch) {
            const pr = state.pulls.find((item) => item.id === Number(changesMatch[1]))!;
            if (method === 'POST') {
              pr.participants = [
                {
                  user: fixtures.me,
                  role: 'PARTICIPANT',
                  approved: false,
                  state: 'changes_requested',
                },
              ];
              return Response.json({
                approved: false,
                state: 'changes_requested',
                user: fixtures.me,
              });
            }
            if (method === 'DELETE') {
              pr.participants = [];
              return new Response(null, { status: 204 });
            }
          }

          const mergeMatch =
            /^\/2\.0\/repositories\/team\/project\/pullrequests\/(\d+)\/merge$/.exec(url.pathname);
          if (mergeMatch && method === 'POST') {
            state.mergePosts++;
            const pr = state.pulls.find((item) => item.id === Number(mergeMatch[1]))!;
            const payload = JSON.parse(String(init?.body ?? '{}')) as {
              merge_strategy?: string;
              close_source_branch?: boolean;
              message?: string;
            };
            state.mergeBodies.push(payload);
            pr.state = 'MERGED';
            pr.merge_commit = { hash: 'f'.repeat(40) } as unknown as null;
            if (state.failNextMerge) {
              state.failNextMerge = false;
              return Response.json({ error: { message: 'bb-write-secret' } }, { status: 503 });
            }
            return Response.json(pr);
          }

          throw new Error(`Unexpected endpoint: ${method} ${url.pathname}`);
        };
      },
      { me, repoId, wsId, basePull, seedComment, rawDiff },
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
              token: 'bb-write-secret',
            },
          }),
        )
      ).kind,
    ).toBe('providerAccounts');

    await page.getByRole('button', { name: 'Pull requests', exact: true }).click();
    await page.getByRole('option', { name: 'Select workspace team', exact: true }).click();
    await page.getByRole('option', { name: 'Select team/project', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Browse pull requests' });

    // 1. Create pull request with draft + close_source_branch
    await browser.getByRole('button', { name: 'New pull request', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'Create pull request', exact: true });
    await createDialog.getByLabel('Source branch', { exact: true }).fill('feature-new');
    await createDialog.getByLabel('Target branch', { exact: true }).fill('main');
    await createDialog.getByLabel('PR title', { exact: true }).fill('Wave 4A Cloud PR');
    await createDialog.getByLabel('Description', { exact: true }).fill('Created from UI');
    await createDialog.getByLabel('Create as draft', { exact: true }).check();
    await createDialog.getByLabel('Close source branch after merge', { exact: true }).check();
    await createDialog.getByRole('button', { name: 'Preview PR', exact: true }).click();
    await expect(createDialog).toContainText('a'.repeat(40));
    await createDialog.getByRole('button', { name: 'Create confirmed PR', exact: true }).click();
    await expect(createDialog).toContainText('#13');
    await createDialog.getByRole('button', { name: 'Close creation', exact: true }).click();
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbWrites: { createdBodies: unknown[] } }).bbWrites
            .createdBodies,
      ),
    ).toEqual([
      expect.objectContaining({
        title: 'Wave 4A Cloud PR',
        draft: true,
        close_source_branch: true,
      }),
    ]);

    // Open PR #12 for comments, inline comments, reviews & merge
    await browser.getByRole('option', { name: 'Open pull request #12: Existing PR' }).click();
    const details = browser.getByRole('region', { name: 'Bitbucket pull-request details' });
    await expect(details.getByRole('heading')).toHaveText('#12 Existing PR');

    // 2. General comment, edit own comment, delete own comment, uncertain read-only inspection
    await details.getByRole('button', { name: 'Show comments', exact: true }).click();
    const comments = details.getByRole('region', { name: 'Bitbucket comments', exact: true });
    await comments.getByRole('button', { name: 'New comment', exact: true }).click();
    let commentDialog = page.getByRole('dialog', { name: 'Bitbucket comment action', exact: true });
    await commentDialog.getByLabel('Comment text', { exact: true }).fill('General review note');
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await expect(
      commentDialog.getByRole('region', { name: 'Confirm comment action' }),
    ).toContainText('General review note');
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(commentDialog).toContainText('Posted comment #51.');
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Select own comment #50 -> edit -> delete
    await comments.getByRole('option', { name: /#50/ }).click();
    const selectedComment = comments.getByRole('region', { name: 'Selected comment' });
    await selectedComment.getByRole('button', { name: 'Edit comment', exact: true }).click();
    commentDialog = page.getByRole('dialog', { name: 'Bitbucket comment action', exact: true });
    await commentDialog.getByLabel('Comment text', { exact: true }).fill('Edited own comment');
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(commentDialog).toContainText('Updated comment #50.');
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    await comments.getByRole('option', { name: /#50/ }).click();
    await selectedComment.getByRole('button', { name: 'Delete comment', exact: true }).click();
    commentDialog = page.getByRole('dialog', { name: 'Bitbucket comment action', exact: true });
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(commentDialog).toContainText('Deleted comment #50.');
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // Uncertain reply -> read-only check without retrying POST
    await app.evaluate(() => {
      (
        globalThis as typeof globalThis & { bbWrites: { failNextComment: boolean } }
      ).bbWrites.failNextComment = true;
    });
    await comments.getByRole('option', { name: /#51/ }).click();
    await selectedComment.getByRole('button', { name: 'Reply to comment', exact: true }).click();
    commentDialog = page.getByRole('dialog', { name: 'Bitbucket comment action', exact: true });
    await commentDialog.getByLabel('Comment text', { exact: true }).fill('Uncertain reply text');
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(
      commentDialog.getByRole('region', { name: 'Uncertain comment action' }),
    ).toBeVisible();
    await expect(commentDialog).not.toContainText('bb-write-secret');
    await commentDialog
      .getByRole('button', { name: 'Check existing comments', exact: true })
      .click();
    await expect(commentDialog.getByRole('region', { name: 'Existing comments' })).toContainText(
      'Uncertain reply text',
    );
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbWrites: { commentPosts: number } }).bbWrites
            .commentPosts,
      ),
    ).toBe(2);
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await commentDialog.getByRole('button', { name: 'Discard draft', exact: true }).click();

    // 3. Inline diff comment on changed file
    await details.getByRole('button', { name: 'Show files', exact: true }).click();
    const files = details.getByRole('region', { name: 'Bitbucket changed files' });
    await files.getByRole('option', { name: 'Open src/app.ts', exact: true }).click();
    const diffRegion = files.getByRole('region', { name: 'File diff' });
    await diffRegion.getByText('+const added = 2;').click();
    await diffRegion.getByRole('button', { name: 'Comment on selected line', exact: true }).click();
    commentDialog = page.getByRole('dialog', { name: 'Bitbucket comment action', exact: true });
    await expect(commentDialog).toContainText('src/app.ts');
    await commentDialog.getByLabel('Comment text', { exact: true }).fill('Inline feedback');
    await commentDialog.getByRole('button', { name: 'Review comment action', exact: true }).click();
    await expect(
      commentDialog.getByRole('region', { name: 'Reviewed inline location' }),
    ).toContainText('+const added = 2;');
    await commentDialog
      .getByRole('button', { name: 'Confirm comment action', exact: true })
      .click();
    await expect(commentDialog).toContainText('Posted comment #53.');
    await commentDialog.getByRole('button', { name: 'Close action', exact: true }).click();

    // 4. Review action: Approve -> Remove approval -> Request changes
    await details.getByRole('button', { name: 'Approve', exact: true }).click();
    let reviewDialog = page.getByRole('dialog', { name: 'Bitbucket review action', exact: true });
    await reviewDialog.getByRole('button', { name: 'Review approval action', exact: true }).click();
    await reviewDialog.getByRole('button', { name: 'Confirm review action', exact: true }).click();
    await expect(reviewDialog).toContainText('Pull request approved.');
    await reviewDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(
      details.getByRole('button', { name: 'Remove approval', exact: true }),
    ).toBeVisible();

    await details.getByRole('button', { name: 'Request changes', exact: true }).click();
    reviewDialog = page.getByRole('dialog', { name: 'Bitbucket review action', exact: true });
    await reviewDialog.getByRole('button', { name: 'Review approval action', exact: true }).click();
    await reviewDialog.getByRole('button', { name: 'Confirm review action', exact: true }).click();
    await expect(reviewDialog).toContainText('Changes requested.');
    await reviewDialog.getByRole('button', { name: 'Close action', exact: true }).click();
    await expect(
      details.getByRole('button', { name: 'Remove change request', exact: true }),
    ).toBeVisible();

    // 5. Direct merge with squash + custom message + uncertain inspection (no retry!)
    await app.evaluate(() => {
      (
        globalThis as typeof globalThis & { bbWrites: { failNextMerge: boolean } }
      ).bbWrites.failNextMerge = true;
    });
    await details.getByRole('button', { name: 'Merge pull request', exact: true }).click();
    const mergeDialog = page.getByRole('dialog', {
      name: 'Merge Bitbucket pull request',
      exact: true,
    });
    await mergeDialog.getByLabel('Merge strategy', { exact: true }).selectOption('squash');
    await mergeDialog.getByLabel('Close source branch after merge', { exact: true }).check();
    await mergeDialog.getByLabel('Use default commit message', { exact: true }).uncheck();
    await mergeDialog
      .getByLabel('Merge commit message', { exact: true })
      .fill('Squash PR #12 cleanly');
    await mergeDialog.getByRole('button', { name: 'Review merge options', exact: true }).click();
    await expect(
      mergeDialog.getByRole('region', { name: 'Confirm Bitbucket merge' }),
    ).toContainText('Strategy: Squash · Close source branch: Yes');
    await mergeDialog.getByRole('button', { name: 'Confirm Bitbucket merge', exact: true }).click();
    await expect(
      mergeDialog.getByRole('region', { name: 'Uncertain Bitbucket merge' }),
    ).toBeVisible();
    await expect(mergeDialog).not.toContainText('bb-write-secret');
    await mergeDialog
      .getByRole('button', { name: 'Check current merge status', exact: true })
      .click();
    await expect(mergeDialog.getByRole('region', { name: 'Observed merge status' })).toContainText(
      '#12: merged.',
    );
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbWrites: { mergePosts: number } }).bbWrites
            .mergePosts,
      ),
    ).toBe(1);
    expect(
      await app.evaluate(
        () =>
          (globalThis as typeof globalThis & { bbWrites: { mergeBodies: unknown[] } }).bbWrites
            .mergeBodies,
      ),
    ).toEqual([
      {
        type: 'pullrequest',
        merge_strategy: 'squash',
        close_source_branch: true,
        message: 'Squash PR #12 cleanly',
      },
    ]);
    await mergeDialog.getByRole('button', { name: 'Close merge', exact: true }).click();
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
