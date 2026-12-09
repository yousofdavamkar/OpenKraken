import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fixtureProtection } from './provider-fixtures.js';
import {
  gitlabDiscussionFixture,
  gitlabFileFixture,
  gitlabIssueFixture,
  gitlabIssueNoteFixture,
  gitlabMergeFixture,
} from '../gitlab-fixtures.js';

test('GitLab extras: group repo creation, fork, diff versions, multi-line/file/suggestion comments, note edit/delete, issue templates & edit, and merge train opt-in', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openkraken-gitlab-extras-ui-'));
  const app = await electron.launch({
    args: [resolve('apps/desktop'), `--user-data-dir=${join(root, 'profile')}`],
  });
  try {
    await fixtureProtection(app);
    await app.evaluate(
      ({ session }, fixtures) => {
        const { merge, file, discussion, issue, note } = fixtures;
        let currentIssue = { ...issue };
        const issueNotes: Array<typeof note> = [{ ...note, id: 41 }];
        const discussions: Array<{
          id: string;
          individual_note: boolean;
          notes: Array<Record<string, unknown>>;
        }> = [
          {
            ...discussion,
            notes: [{ ...discussion.notes[0]!, id: 10, body: 'Original MR note' }],
          },
        ];
        const log: Array<{ op: string; payload?: unknown }> = [];
        Object.assign(globalThis, { glExtrasLog: log });

        session.fromPartition('openkraken-providers').fetch = async (input, init) => {
          const url = new URL(String(input));
          const method = init?.method ?? 'GET';
          if (url.pathname === '/api/v4/user')
            return Response.json({ id: 73, username: 'fixture-user' });
          if (url.pathname === '/api/v4/groups')
            return Response.json([{ id: 301, full_path: 'acme/platform', name: 'Platform' }]);
          if (url.pathname === '/api/v4/projects' && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as {
              name: string;
              namespace_id?: number;
              visibility: string;
              description?: string;
            };
            log.push({ op: 'group-create', payload: body });
            return Response.json(
              {
                id: 901,
                path_with_namespace: `acme/platform/${body.name}`,
                path: body.name,
                description: body.description ?? '',
                visibility: body.visibility,
                archived: false,
              },
              { status: 201 },
            );
          }
          if (url.pathname === '/api/v4/projects' && method === 'GET')
            return Response.json([
              {
                id: 77,
                path_with_namespace: 'group/subgroup/project',
                path: 'project',
                description: '',
                visibility: 'private',
                archived: false,
              },
            ]);
          if (url.pathname === '/api/v4/projects/group%2Fsubgroup%2Fproject')
            return Response.json({
              id: 77,
              path_with_namespace: 'group/subgroup/project',
              default_branch: 'main',
              archived: false,
              issues_enabled: true,
              issues_access_level: 'enabled',
              merge_method: 'merge',
              squash_option: 'default_off',
              only_allow_merge_if_pipeline_succeeds: true,
              only_allow_merge_if_all_discussions_are_resolved: false,
              merge_trains_enabled: true,
            });
          if (url.pathname === '/api/v4/projects/77/fork' && method === 'POST') {
            const body = JSON.parse(String(init?.body)) as {
              namespace_id?: number;
              path?: string;
              name?: string;
            };
            log.push({ op: 'fork', payload: body });
            return Response.json(
              {
                id: 770,
                path_with_namespace: `acme/platform/${body.path ?? 'project'}`,
                path: body.path ?? 'project',
                description: '',
                visibility: 'private',
                archived: false,
              },
              { status: 201 },
            );
          }
          if (url.pathname === '/api/v4/projects/77/merge_requests') return Response.json([merge]);
          if (url.pathname === '/api/v4/projects/77/merge_requests/7')
            return Response.json({
              ...merge,
              detailed_merge_status: 'ci_still_running',
              user: { can_merge: true },
              head_pipeline: {
                id: 99,
                sha: merge.sha,
                status: 'running',
              },
              squash: false,
              squash_on_merge: false,
              should_remove_source_branch: false,
              force_remove_source_branch: false,
              merge_after: null,
              merge_when_pipeline_succeeds: false,
            });
          const branchMatch = /^\/api\/v4\/projects\/(\d+)\/repository\/branches\/(.+)$/.exec(
            url.pathname,
          );
          if (branchMatch) {
            return Response.json({
              name: decodeURIComponent(branchMatch[2]!),
              commit: { id: branchMatch[1] === '88' ? merge.sha : '4'.repeat(40) },
              protected: false,
              default: branchMatch[2] === 'main',
            });
          }
          if (url.pathname === '/api/v4/projects/77/merge_requests/7/diffs')
            return Response.json([file]);
          if (url.pathname === '/api/v4/projects/77/merge_requests/7/versions')
            return Response.json([
              {
                id: 502,
                head_commit_sha: merge.sha,
                base_commit_sha: merge.diff_refs.base_sha,
                start_commit_sha: merge.diff_refs.start_sha,
                created_at: '2026-10-02T12:00:00Z',
                state: 'collected',
                real_size: '1',
              },
              {
                id: 501,
                head_commit_sha: 'a'.repeat(40),
                base_commit_sha: merge.diff_refs.base_sha,
                start_commit_sha: merge.diff_refs.start_sha,
                created_at: '2026-10-01T12:00:00Z',
                state: 'collected',
                real_size: '1',
              },
            ]);
          if (url.pathname === '/api/v4/projects/77/merge_requests/7/versions/501')
            return Response.json({
              id: 501,
              head_commit_sha: 'a'.repeat(40),
              base_commit_sha: merge.diff_refs.base_sha,
              start_commit_sha: merge.diff_refs.start_sha,
              created_at: '2026-10-01T12:00:00Z',
              state: 'collected',
              real_size: '1',
              diffs: [{ ...file, new_path: 'src/v1-only.ts', old_path: 'src/v1-only.ts' }],
            });
          if (url.pathname === '/api/v4/projects/77/merge_requests/7/discussions') {
            if (method === 'GET') return Response.json(discussions);
            const form = Object.fromEntries(await new Request(url, init).formData());
            log.push({ op: 'mr-inline', payload: form });
            const isFile = form['position[position_type]'] === 'file';
            const created = {
              ...discussion,
              id: (discussions.length + 1).toString(16).padStart(40, '0'),
              notes: [
                {
                  ...discussion.notes[0]!,
                  id: 200 + discussions.length,
                  body: String(form.body).replace(/\r\n/g, '\n'),
                  position: isFile
                    ? {
                        position_type: 'file',
                        base_sha: merge.diff_refs.base_sha,
                        head_sha: merge.diff_refs.head_sha,
                        start_sha: merge.diff_refs.start_sha,
                        old_path: String(form['position[old_path]']),
                        new_path: String(form['position[new_path]']),
                        old_line: null,
                        new_line: null,
                      }
                    : {
                        position_type: 'text',
                        base_sha: merge.diff_refs.base_sha,
                        head_sha: merge.diff_refs.head_sha,
                        start_sha: merge.diff_refs.start_sha,
                        old_path: String(form['position[old_path]']),
                        new_path: String(form['position[new_path]']),
                        old_line: form['position[old_line]']
                          ? Number(form['position[old_line]'])
                          : null,
                        new_line: form['position[new_line]']
                          ? Number(form['position[new_line]'])
                          : null,
                        ...(form['position[line_range][start][line_code]']
                          ? {
                              line_range: {
                                start: {
                                  line_code: String(form['position[line_range][start][line_code]']),
                                  type: String(form['position[line_range][start][type]']),
                                  old_line: form['position[line_range][start][old_line]']
                                    ? Number(form['position[line_range][start][old_line]'])
                                    : null,
                                  new_line: form['position[line_range][start][new_line]']
                                    ? Number(form['position[line_range][start][new_line]'])
                                    : null,
                                },
                                end: {
                                  line_code: String(form['position[line_range][end][line_code]']),
                                  type: String(form['position[line_range][end][type]']),
                                  old_line: form['position[line_range][end][old_line]']
                                    ? Number(form['position[line_range][end][old_line]'])
                                    : null,
                                  new_line: form['position[line_range][end][new_line]']
                                    ? Number(form['position[line_range][end][new_line]'])
                                    : null,
                                },
                              },
                            }
                          : {}),
                      },
                },
              ],
            };
            discussions.push(created);
            return Response.json(created, { status: 201 });
          }
          const mrDiscEndpoint = `/api/v4/projects/77/merge_requests/7/discussions/${discussion.id}`;
          if (url.pathname === mrDiscEndpoint && method === 'GET')
            return Response.json(discussions[0]);
          if (url.pathname === `${mrDiscEndpoint}/notes/10`) {
            if (method === 'PUT') {
              const { body } = JSON.parse(String(init?.body)) as { body: string };
              log.push({ op: 'mr-note-edit', payload: { body } });
              discussions[0] = {
                ...discussions[0]!,
                notes: [{ ...discussions[0]!.notes[0]!, body, updated_at: '2026-10-03T12:00:00Z' }],
              };
              return Response.json(discussions[0]!.notes[0]);
            }
            if (method === 'DELETE') {
              log.push({ op: 'mr-note-delete' });
              discussions.splice(0, 1);
              return new Response(null, { status: 204 });
            }
          }
          if (
            url.pathname === '/api/v4/projects/77/merge_trains/merge_requests/7' &&
            method === 'POST'
          ) {
            const body = JSON.parse(String(init?.body));
            log.push({ op: 'merge-train', payload: body });
            return Response.json([{ id: 55, status: 'idle', merge_request: { iid: 7 } }], {
              status: 201,
            });
          }
          if (url.pathname === '/api/v4/projects/77/templates/issues')
            return Response.json([{ key: 'Bug', name: 'Bug report' }]);
          if (url.pathname === '/api/v4/projects/77/templates/issues/Bug')
            return Response.json({ name: 'Bug report', content: '## Bug template\n- Repro steps' });
          if (url.pathname === '/api/v4/users') {
            const username = url.searchParams.get('username');
            if (username === 'alice') return Response.json([{ id: 401, username: 'alice' }]);
            return Response.json([]);
          }
          if (url.pathname === '/api/v4/projects/77/issues' && method === 'GET')
            return Response.json([currentIssue]);
          if (url.pathname === '/api/v4/projects/77/issues/7') {
            if (method === 'GET') return Response.json(currentIssue);
            if (method === 'PUT') {
              const body = JSON.parse(String(init?.body)) as {
                title: string;
                description: string;
                labels: string;
                assignee_ids: number[];
                confidential: boolean;
              };
              log.push({ op: 'issue-edit', payload: body });
              currentIssue = {
                ...currentIssue,
                title: body.title,
                description: body.description,
                labels: body.labels ? body.labels.split(',') : [],
                assignees: body.assignee_ids.includes(401) ? [{ id: 401, username: 'alice' }] : [],
                confidential: body.confidential,
                updated_at: '2026-10-05T12:00:00Z',
              };
              return Response.json(currentIssue);
            }
          }
          if (url.pathname === '/api/v4/projects/77/issues/7/notes' && method === 'GET')
            return Response.json(issueNotes);
          if (url.pathname === '/api/v4/projects/77/issues/7/notes/41') {
            if (method === 'GET') return Response.json(issueNotes[0]);
            if (method === 'PUT') {
              const { body } = JSON.parse(String(init?.body)) as { body: string };
              log.push({ op: 'issue-note-edit', payload: { body } });
              issueNotes[0] = { ...issueNotes[0]!, body, updated_at: '2026-10-06T12:00:00Z' };
              return Response.json(issueNotes[0]);
            }
            if (method === 'DELETE') {
              log.push({ op: 'issue-note-delete' });
              issueNotes.splice(0, 1);
              return new Response(null, { status: 204 });
            }
          }
          throw new Error(`Unexpected endpoint: ${method} ${url.href}`);
        };
      },
      {
        merge: gitlabMergeFixture(7),
        file: {
          ...gitlabFileFixture('new.ts'),
          old_path: 'old.ts',
          diff: '@@ -10,3 +20,4 @@\n context\n-old\n+new\n+extra\n tail\n',
        },
        discussion: gitlabDiscussionFixture(1),
        issue: gitlabIssueFixture(7),
        note: gitlabIssueNoteFixture(41, 7),
      },
    );

    const page = await app.firstWindow();
    expect(
      (
        await page.evaluate(() =>
          window.openkraken.request({
            id: crypto.randomUUID(),
            method: 'providerConnect',
            options: { provider: 'gitlab', origin: 'https://gitlab.com', token: 'gl-pat' },
          }),
        )
      ).kind,
    ).toBe('providerAccounts');

    // 1. Group repository creation
    await page.getByRole('button', { name: 'Provider accounts', exact: true }).click();
    const accountsDialog = page.getByRole('dialog', { name: 'Provider accounts' });
    await accountsDialog.getByText('Create repository', { exact: true }).click();
    await accountsDialog.getByRole('button', { name: 'Load groups', exact: true }).click();
    await accountsDialog
      .getByLabel('Owner namespace', { exact: true })
      .selectOption('301:acme/platform');
    const groupForm = accountsDialog.getByRole('form', { name: 'Create group repository' });
    await groupForm.getByLabel('Repository name').fill('service-x');
    await groupForm.getByRole('button', { name: 'Create private repository' }).click();
    await expect(
      accountsDialog.getByRole('status').filter({ hasText: 'Created acme/platform/service-x.' }),
    ).toBeVisible();
    await accountsDialog.getByRole('button', { name: 'Close accounts', exact: true }).click();

    // 2. Merge Requests: Fork project + Diff version selector + Multi-line & suggestion & file comments + Note edit/delete + Merge train opt-in
    await page.getByRole('button', { name: 'Pull requests', exact: true }).click();
    await page.getByRole('option', { name: 'Select group/subgroup/project', exact: true }).click();
    const mrDialog = page.getByRole('dialog', { name: 'Browse merge requests', exact: true });

    // Fork project
    await mrDialog.getByRole('button', { name: 'Fork project', exact: true }).click();
    const forkDialog = page.getByRole('dialog', { name: 'Fork project', exact: true });
    await forkDialog.getByRole('button', { name: 'Load target groups', exact: true }).click();
    await forkDialog
      .getByLabel('Target namespace', { exact: true })
      .selectOption('301:acme/platform');
    await forkDialog.getByLabel('Fork name (optional)', { exact: true }).fill('project-fork');
    await forkDialog.getByRole('button', { name: 'Review fork', exact: true }).click();
    await forkDialog.getByRole('button', { name: 'Confirm fork', exact: true }).click();
    await expect(
      forkDialog.getByRole('status').filter({ hasText: 'Forked to acme/platform/project-fork.' }),
    ).toBeVisible();
    await forkDialog.getByRole('button', { name: 'Close fork', exact: true }).click();

    // Open MR !7
    await mrDialog
      .getByRole('option', { name: 'Open merge request !7: Merge 7', exact: true })
      .click();

    // 2a. Files: Historical diff version selector + multi-line suggestion + file-level comment
    await mrDialog.getByRole('button', { name: 'Files', exact: true }).click();
    const filesRegion = mrDialog.getByRole('region', { name: 'Merge-request files', exact: true });
    await filesRegion.getByRole('button', { name: 'Load diff versions', exact: true }).click();
    await filesRegion.getByLabel('Diff version', { exact: true }).selectOption('501');
    await expect(
      filesRegion.getByRole('status').filter({ hasText: 'Viewing historical diff version #501' }),
    ).toBeVisible();
    await expect(filesRegion.getByRole('listbox', { name: 'Changed files' })).toContainText(
      'src/v1-only.ts',
    );
    // Switch back to latest to comment
    await filesRegion.getByLabel('Diff version', { exact: true }).selectOption('latest');
    await filesRegion.getByRole('option', { name: /new\.ts/ }).click();

    // Multi-line comment + Insert code suggestion
    const patch = filesRegion.getByLabel('Provider patch', { exact: true });
    await patch
      .locator('.cm-line')
      .filter({ hasText: /^\+new$/ })
      .click();
    await filesRegion.getByRole('button', { name: 'Start range here', exact: true }).click();
    await patch
      .locator('.cm-line')
      .filter({ hasText: /^\+extra$/ })
      .click();
    await filesRegion
      .getByRole('button', { name: 'Comment on selected lines', exact: true })
      .click();
    let discAction = page.getByRole('dialog', { name: 'GitLab discussion action', exact: true });
    await discAction.getByRole('button', { name: 'Insert code suggestion', exact: true }).click();
    await expect(discAction.getByLabel('Comment', { exact: true })).toHaveValue(
      /```suggestion:-1\+0\nnew\nextra\n```/,
    );
    await discAction.getByRole('button', { name: 'Review discussion action', exact: true }).click();
    await discAction
      .getByRole('button', { name: 'Confirm discussion action', exact: true })
      .click();
    await expect(discAction.getByRole('status')).toContainText('Created discussion');
    await discAction.getByRole('button', { name: 'Close action', exact: true }).click();

    // File-level comment
    await filesRegion.getByRole('button', { name: 'Comment on file', exact: true }).click();
    discAction = page.getByRole('dialog', { name: 'GitLab discussion action', exact: true });
    await discAction.getByLabel('Comment', { exact: true }).fill('Whole file review note');
    await discAction.getByRole('button', { name: 'Review discussion action', exact: true }).click();
    await discAction
      .getByRole('button', { name: 'Confirm discussion action', exact: true })
      .click();
    await expect(discAction.getByRole('status')).toContainText('Created discussion');
    await discAction.getByRole('button', { name: 'Close action', exact: true }).click();

    // 2b. MR Discussions: Note Edit & Delete
    await mrDialog.getByRole('button', { name: 'Discussions', exact: true }).click();
    const discRegion = mrDialog.getByRole('region', {
      name: 'Merge-request discussions',
      exact: true,
    });
    await discRegion
      .getByRole('listbox', { name: 'Discussions' })
      .getByRole('option')
      .first()
      .click();
    await discRegion.getByRole('button', { name: 'Edit note #10', exact: true }).click();
    discAction = page.getByRole('dialog', { name: 'GitLab discussion action', exact: true });
    await discAction.getByLabel('Comment', { exact: true }).fill('Edited MR note text');
    await discAction.getByRole('button', { name: 'Review discussion action', exact: true }).click();
    await discAction
      .getByRole('button', { name: 'Confirm discussion action', exact: true })
      .click();
    await expect(discAction.getByRole('status')).toContainText('Updated note #10');
    await discAction.getByRole('button', { name: 'Close action', exact: true }).click();

    await discRegion.getByRole('button', { name: 'Delete note #10', exact: true }).click();
    discAction = page.getByRole('dialog', { name: 'GitLab discussion action', exact: true });
    await discAction.getByRole('button', { name: 'Review discussion action', exact: true }).click();
    await discAction
      .getByRole('button', { name: 'Confirm discussion action', exact: true })
      .click();
    await expect(discAction.getByRole('status')).toContainText('Deleted note #10');
    await discAction.getByRole('button', { name: 'Close action', exact: true }).click();

    // 2c. Opt-in Auto-merge / Merge train (direct merge unchecked by default!)
    await mrDialog.getByRole('button', { name: 'Review MR merge', exact: true }).click();
    const mergeDialog = page.getByRole('dialog', { name: 'Merge GitLab request', exact: true });
    const autoCheckbox = mergeDialog.getByRole('checkbox', {
      name: 'Set auto-merge (merge when pipeline succeeds)',
      exact: true,
    });
    await expect(autoCheckbox).not.toBeChecked();
    await autoCheckbox.check();
    const trainCheckbox = mergeDialog.getByRole('checkbox', {
      name: 'Add to merge train',
      exact: true,
    });
    await expect(trainCheckbox).not.toBeChecked();
    await trainCheckbox.check();
    await mergeDialog.getByRole('button', { name: 'Review merge options', exact: true }).click();
    await expect(
      mergeDialog.getByRole('region', { name: 'Confirm GitLab merge', exact: true }),
    ).toContainText('Confirm adding to merge train');
    await mergeDialog.getByRole('button', { name: 'Confirm GitLab merge', exact: true }).click();
    await expect(mergeDialog.getByRole('status')).toContainText('merge train');
    await mergeDialog.getByRole('button', { name: 'Close merge', exact: true }).click();
    await mrDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // 3. GitLab Issues: Native Issue Templates + Metadata Edit + Issue Note Edit & Delete
    await page.getByRole('button', { name: 'Issues', exact: true }).click();
    const issuesDialog = page.getByRole('dialog', { name: 'Browse issues' });
    await issuesDialog
      .getByRole('option', { name: 'Select group/subgroup/project', exact: true })
      .click();
    await issuesDialog
      .getByRole('listbox', { name: 'Issues', exact: true })
      .getByRole('option')
      .click();
    const issueDetails = issuesDialog.getByRole('region', { name: 'Issue details' });

    // Edit issue metadata + load & apply native template with preview confirmation
    await issueDetails.getByRole('button', { name: 'Edit issue', exact: true }).click();
    const editIssue = page.getByRole('dialog', { name: 'Edit GitLab issue', exact: true });
    await editIssue.getByRole('button', { name: 'Load issue templates', exact: true }).click();
    await editIssue.getByRole('button', { name: 'Preview issue template', exact: true }).click();
    await expect(
      editIssue.getByRole('region', { name: 'Issue template preview', exact: true }),
    ).toContainText('## Bug template');
    await editIssue.getByRole('button', { name: 'Apply issue template', exact: true }).click();
    await editIssue
      .getByRole('button', { name: 'Confirm replace description', exact: true })
      .click();
    await expect(editIssue.getByLabel('Description', { exact: true })).toHaveValue(
      '## Bug template\n- Repro steps',
    );
    await editIssue.getByLabel('Issue title', { exact: true }).fill('Edited Issue Title');
    await editIssue.getByLabel('Labels (comma-separated)', { exact: true }).fill('security, p1');
    await editIssue
      .getByLabel('Assignees (comma-separated usernames)', { exact: true })
      .fill('alice');
    await editIssue.getByRole('checkbox', { name: 'Confidential issue', exact: true }).uncheck();
    await editIssue.getByRole('button', { name: 'Review issue edit', exact: true }).click();
    await editIssue.getByRole('button', { name: 'Confirm issue edit', exact: true }).click();
    await expect(editIssue.getByRole('status')).toContainText(
      'Updated issue #7: Edited Issue Title',
    );
    await editIssue.getByRole('button', { name: 'Close edit', exact: true }).click();

    // Edit & Delete GitLab issue note #41
    await issueDetails.getByRole('button', { name: 'Notes', exact: true }).click();
    await issueDetails.getByRole('button', { name: 'Edit note #41', exact: true }).click();
    const editNote = page.getByRole('dialog', { name: 'Edit issue note', exact: true });
    await editNote.getByLabel('Note text', { exact: true }).fill('Edited GL issue note');
    await editNote.getByRole('button', { name: 'Review edit', exact: true }).click();
    await editNote.getByRole('button', { name: 'Confirm edit', exact: true }).click();
    await expect(issueDetails).toContainText('Edited GL issue note');

    await issueDetails.getByRole('button', { name: 'Delete note #41', exact: true }).click();
    const delNote = page.getByRole('dialog', { name: 'Delete issue note', exact: true });
    await delNote.getByRole('button', { name: 'Confirm delete note', exact: true }).click();
    await expect(issueDetails).not.toContainText('Edited GL issue note');

    const log = await app.evaluate(
      () =>
        (
          globalThis as typeof globalThis & {
            glExtrasLog: Array<{ op: string; payload?: unknown }>;
          }
        ).glExtrasLog,
    );
    expect(log.map((entry) => entry.op)).toEqual([
      'group-create',
      'fork',
      'mr-inline',
      'mr-inline',
      'mr-note-edit',
      'mr-note-delete',
      'merge-train',
      'issue-edit',
      'issue-note-edit',
      'issue-note-delete',
    ]);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
