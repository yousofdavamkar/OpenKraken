import { afterAll, expect, test } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { formatGitLabSuggestion } from '@openkraken/ipc-contract';
import { providerServer } from '../../tests/provider-server.js';
import { protection } from '../../tests/provider-protection.js';
import {
  gitlabDiscussionFixture,
  gitlabFileFixture,
  gitlabIssueFixture,
  gitlabIssueNoteFixture,
  gitlabMergeFixture,
} from '../../tests/gitlab-fixtures.js';
import { gitlabLineCode } from './src/gitlab-inline-comments.js';
import { ProviderService } from './src/providers.js';
import { ProviderVault } from './src/provider-vault.js';

const root = await mkdtemp(join(tmpdir(), 'openkraken-gitlab-extras-'));
const server = providerServer();
const repository = { owner: 'group/subgroup', name: 'project' };
const revision = { base: '2'.repeat(40), head: '1'.repeat(40), start: '3'.repeat(40) };
const patch =
  '@@ -10,3 +20,4 @@\n context\n-old\n+new\n+extra\n tail\n@@ -30 +40 @@\n-last\n+last-new\n';

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function setup(name: string, origin = 'https://gitlab.example.test') {
  const directory = join(root, name);
  const service = new ProviderService(directory, new ProviderVault(directory, protection()));
  server.use(
    http.get(`${origin}/api/v4/user`, () => HttpResponse.json({ id: 73, username: 'gitlab-user' })),
  );
  const account = (
    await service.connect({ provider: 'gitlab', origin, token: 'gitlab-extra-secret' })
  ).accounts[0]!;
  return { service, account, origin };
}

test('formatGitLabSuggestion builds literal GitLab suggestion fences and widens fence on embedded backticks', () => {
  expect(formatGitLabSuggestion(['const x = 1;', 'return x;'], 1, 0)).toBe(
    '```suggestion:-1+0\nconst x = 1;\nreturn x;\n```',
  );
  expect(formatGitLabSuggestion(['const md = "```";'], 0, 0)).toBe(
    '````suggestion:-0+0\nconst md = "```";\n````',
  );
});

test('GitLab MR note edit and delete review the discussion, reject stale or system notes, and execute once', async () => {
  const { service, account, origin } = await setup('mr-note-edit-delete');
  let discussion = gitlabDiscussionFixture(1);
  const endpoint = `${origin}/api/v4/projects/77/merge_requests/7/discussions/${discussion.id}`;
  const writes: { method: string; body?: unknown }[] = [];

  server.use(
    http.get(`${origin}/api/v4/projects/:project`, () =>
      HttpResponse.json({ id: 77, path_with_namespace: 'group/subgroup/project' }),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7`, () =>
      HttpResponse.json(gitlabMergeFixture(7)),
    ),
    http.get(endpoint, () => HttpResponse.json(discussion)),
    http.put(`${endpoint}/notes/10`, async ({ request }) => {
      const body = (await request.json()) as { body: string };
      writes.push({ method: 'PUT', body });
      discussion = {
        ...discussion,
        notes: [
          {
            ...discussion.notes[0]!,
            body: body.body,
            updated_at: '2026-10-03T12:00:00Z',
          },
        ],
      };
      return HttpResponse.json(discussion.notes[0]);
    }),
    http.delete(`${endpoint}/notes/10`, () => {
      writes.push({ method: 'DELETE' });
      return new HttpResponse(null, { status: 204 });
    }),
  );

  // Edit note with reviewed revision
  const editIntent = {
    action: 'editNote' as const,
    repository,
    number: 7,
    discussionId: discussion.id,
    noteId: 10,
    body: 'Updated MR note',
  };
  const preview = await service.previewMergeDiscussionAction(account.id, editIntent);
  // Stale edit refuses without mutating
  discussion = {
    ...discussion,
    notes: [{ ...discussion.notes[0]!, body: 'Changed externally' }],
  };
  await expect(
    service.writeMergeDiscussion(account.id, { intent: editIntent, revision: preview.revision }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_DISCUSSION' });
  expect(writes).toEqual([]);

  // Fresh preview + edit succeeds
  const freshEdit = await service.previewMergeDiscussionAction(account.id, editIntent);
  expect(
    await service.writeMergeDiscussion(account.id, {
      intent: editIntent,
      revision: freshEdit.revision,
    }),
  ).toMatchObject({ kind: 'edited', note: { id: 10, body: 'Updated MR note' } });

  // System notes cannot be edited or deleted
  discussion = {
    ...discussion,
    notes: [{ ...discussion.notes[0]!, system: true }],
  };
  await expect(service.previewMergeDiscussionAction(account.id, editIntent)).rejects.toMatchObject({
    code: 'PROVIDER_DISCUSSION_STATE',
  });
  discussion = {
    ...discussion,
    notes: [{ ...discussion.notes[0]!, system: false }],
  };

  // Delete note with reviewed revision
  const deleteIntent = {
    action: 'deleteNote' as const,
    repository,
    number: 7,
    discussionId: discussion.id,
    noteId: 10,
  };
  const deletePreview = await service.previewMergeDiscussionAction(account.id, deleteIntent);
  expect(
    await service.writeMergeDiscussion(account.id, {
      intent: deleteIntent,
      revision: deletePreview.revision,
    }),
  ).toEqual({ kind: 'deleted', discussionId: discussion.id, noteId: 10 });
  expect(writes).toEqual([
    { method: 'PUT', body: { body: 'Updated MR note' } },
    { method: 'DELETE' },
  ]);
});

test('GitLab multi-line line_range, file-level comments, and suggestion bodies post exact position payloads', async () => {
  const { service, account, origin } = await setup('multiline-and-file');
  const writes: Record<string, FormDataEntryValue>[] = [];

  server.use(
    http.get(`${origin}/api/v4/projects/:project`, () =>
      HttpResponse.json({ id: 77, path_with_namespace: 'group/subgroup/project' }),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7`, () =>
      HttpResponse.json(gitlabMergeFixture(7)),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7/diffs`, () =>
      HttpResponse.json([{ ...gitlabFileFixture('new.ts'), old_path: 'old.ts', diff: patch }]),
    ),
    http.post(`${origin}/api/v4/projects/77/merge_requests/7/discussions`, async ({ request }) => {
      const form = Object.fromEntries(await request.formData());
      writes.push(form);
      const discussion = gitlabDiscussionFixture();
      if (form['position[position_type]'] === 'file') {
        return HttpResponse.json(
          {
            ...discussion,
            notes: [
              {
                ...discussion.notes[0],
                body: String(form.body),
                position: {
                  position_type: 'file',
                  base_sha: revision.base,
                  head_sha: revision.head,
                  start_sha: revision.start,
                  old_path: 'old.ts',
                  new_path: 'new.ts',
                  old_line: null,
                  new_line: null,
                },
              },
            ],
          },
          { status: 201 },
        );
      }
      return HttpResponse.json(
        {
          ...discussion,
          notes: [
            {
              ...discussion.notes[0],
              body: String(form.body).replace(/\r\n/g, '\n'),
              position: {
                position_type: 'text',
                base_sha: revision.base,
                head_sha: revision.head,
                start_sha: revision.start,
                old_path: 'old.ts',
                new_path: 'new.ts',
                old_line: null,
                new_line: 22,
                line_range: {
                  start: {
                    line_code: String(form['position[line_range][start][line_code]']),
                    type: 'new',
                    old_line: null,
                    new_line: 21,
                  },
                  end: {
                    line_code: String(form['position[line_range][end][line_code]']),
                    type: 'new',
                    old_line: null,
                    new_line: 22,
                  },
                },
              },
            },
          ],
        },
        { status: 201 },
      );
    }),
  );

  // Multi-line comment with literal GitLab suggestion
  const suggestionBody = formatGitLabSuggestion(['improved', 'lines'], 1, 0);
  const rangeIntent = {
    action: 'inline' as const,
    repository,
    number: 7,
    body: suggestionBody,
    page: 1,
    position: {
      kind: 'text' as const,
      revision,
      oldPath: 'old.ts',
      newPath: 'new.ts',
      oldLine: null,
      newLine: 22,
      range: {
        start: { side: 'new' as const, oldLine: null, newLine: 21 },
        end: { side: 'new' as const, oldLine: null, newLine: 22 },
      },
    },
  };
  const rangePreview = await service.previewMergeDiscussionAction(account.id, rangeIntent);
  expect(rangePreview.inline?.text).toBe('+new\n+extra');
  const rangeWritten = await service.writeMergeDiscussion(account.id, {
    intent: rangeIntent,
    revision: rangePreview.revision,
  });
  expect(rangeWritten).toMatchObject({
    kind: 'commented',
    discussion: {
      notes: [
        {
          body: suggestionBody,
          position: {
            kind: 'text',
            newLine: 22,
            range: {
              start: { side: 'new', newLine: 21 },
              end: { side: 'new', newLine: 22 },
            },
          },
        },
      ],
    },
  });
  expect(writes[0]).toMatchObject({
    'position[position_type]': 'text',
    'position[new_line]': '22',
    'position[line_range][start][line_code]': gitlabLineCode('new.ts', 12, 21),
    'position[line_range][start][type]': 'new',
    'position[line_range][start][new_line]': '21',
    'position[line_range][end][line_code]': gitlabLineCode('new.ts', 12, 22),
    'position[line_range][end][type]': 'new',
    'position[line_range][end][new_line]': '22',
  });

  // File-level comment
  const fileIntent = {
    action: 'inline' as const,
    repository,
    number: 7,
    body: 'File-level review note',
    page: 1,
    position: {
      kind: 'file' as const,
      revision,
      oldPath: 'old.ts',
      newPath: 'new.ts',
      oldLine: null,
      newLine: null,
    },
  };
  const filePreview = await service.previewMergeDiscussionAction(account.id, fileIntent);
  const fileWritten = await service.writeMergeDiscussion(account.id, {
    intent: fileIntent,
    revision: filePreview.revision,
  });
  expect(fileWritten).toMatchObject({
    kind: 'commented',
    discussion: { notes: [{ position: { kind: 'file', oldPath: 'old.ts', newPath: 'new.ts' } }] },
  });
  expect(writes[1]).toEqual({
    body: 'File-level review note',
    'position[position_type]': 'file',
    'position[base_sha]': revision.base,
    'position[head_sha]': revision.head,
    'position[start_sha]': revision.start,
    'position[old_path]': 'old.ts',
    'position[new_path]': 'new.ts',
  });
});

test('GitLab historical diff versions list and load version diffs', async () => {
  const { service, account, origin } = await setup('diff-versions');
  server.use(
    http.get(`${origin}/api/v4/projects/:project`, () =>
      HttpResponse.json({ id: 77, path_with_namespace: 'group/subgroup/project' }),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7`, () =>
      HttpResponse.json(gitlabMergeFixture(7)),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7/versions`, () =>
      HttpResponse.json([
        {
          id: 502,
          head_commit_sha: '1'.repeat(40),
          base_commit_sha: '2'.repeat(40),
          start_commit_sha: '3'.repeat(40),
          created_at: '2026-10-02T12:00:00Z',
          state: 'collected',
          real_size: '2',
        },
        {
          id: 501,
          head_commit_sha: 'a'.repeat(40),
          base_commit_sha: '2'.repeat(40),
          start_commit_sha: '3'.repeat(40),
          created_at: '2026-10-01T12:00:00Z',
          state: 'collected',
          real_size: '1',
        },
      ]),
    ),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7/versions/501`, () =>
      HttpResponse.json({
        id: 501,
        head_commit_sha: 'a'.repeat(40),
        base_commit_sha: '2'.repeat(40),
        start_commit_sha: '3'.repeat(40),
        created_at: '2026-10-01T12:00:00Z',
        state: 'collected',
        real_size: '1',
        diffs: [gitlabFileFixture('src/v1.ts')],
      }),
    ),
  );

  const versions = await service.mergeRequestVersions(account.id, { repository, number: 7 });
  expect(versions.versions).toHaveLength(2);
  expect(versions.versions[1]).toMatchObject({
    id: 501,
    head: 'a'.repeat(40),
    realSize: '1',
  });

  const versionFiles = await service.mergeRequestVersionFiles(account.id, {
    repository,
    number: 7,
    versionId: 501,
  });
  expect(versionFiles.version.id).toBe(501);
  expect(versionFiles.files).toHaveLength(1);
  expect(versionFiles.files[0]).toMatchObject({ path: 'src/v1.ts' });
});

test('GitLab issue metadata editing, native issue templates, and issue note edit/delete work with strict validation', async () => {
  const { service, account, origin } = await setup('issue-extras');
  let issue = gitlabIssueFixture(7);
  let note = gitlabIssueNoteFixture(33, 7);
  let templateList = [{ key: 'Bug', name: 'Bug report' }];
  const writes: { url: string; method: string; body?: unknown }[] = [];

  server.use(
    http.get(`${origin}/api/v4/projects/:project`, () =>
      HttpResponse.json({
        id: 77,
        path_with_namespace: 'group/subgroup/project',
        default_branch: 'main',
        archived: false,
        issues_enabled: true,
        issues_access_level: 'enabled',
      }),
    ),
    http.get(`${origin}/api/v4/projects/77/templates/issues`, () =>
      HttpResponse.json(templateList),
    ),
    http.get(`${origin}/api/v4/projects/77/templates/issues/Bug`, () =>
      HttpResponse.json({ name: 'Bug report', content: '## Steps to reproduce\n1. ' }),
    ),
    http.get(`${origin}/api/v4/projects/77/issues/7`, () => HttpResponse.json(issue)),
    http.get(`${origin}/api/v4/users`, ({ request }) => {
      const username = new URL(request.url).searchParams.get('username');
      if (username === 'alice') return HttpResponse.json([{ id: 401, username: 'alice' }]);
      return HttpResponse.json([]);
    }),
    http.put(`${origin}/api/v4/projects/77/issues/7`, async ({ request }) => {
      const body = (await request.json()) as {
        title: string;
        description: string;
        labels: string;
        assignee_ids: number[];
        confidential: boolean;
      };
      writes.push({ url: request.url, method: 'PUT', body });
      issue = {
        ...issue,
        title: body.title,
        description: body.description,
        labels: body.labels ? body.labels.split(',') : [],
        assignees: body.assignee_ids.includes(401) ? [{ id: 401, username: 'alice' }] : [],
        confidential: body.confidential,
        updated_at: '2026-10-05T12:00:00Z',
      };
      return HttpResponse.json(issue);
    }),
    http.get(`${origin}/api/v4/projects/77/issues/7/notes/33`, () => HttpResponse.json(note)),
    http.put(`${origin}/api/v4/projects/77/issues/7/notes/33`, async ({ request }) => {
      const body = (await request.json()) as { body: string };
      writes.push({ url: request.url, method: 'PUT', body });
      note = { ...note, body: body.body, updated_at: '2026-10-06T12:00:00Z' };
      return HttpResponse.json(note);
    }),
    http.delete(`${origin}/api/v4/projects/77/issues/7/notes/33`, ({ request }) => {
      writes.push({ url: request.url, method: 'DELETE' });
      return new HttpResponse(null, { status: 204 });
    }),
  );

  // Native issue templates + stale listing check
  const templates = await service.issueTemplates(account.id, { repository });
  expect(templates.templates).toEqual([{ key: 'Bug', name: 'Bug report' }]);
  const loadedTemplate = await service.issueTemplate(account.id, {
    repository,
    key: 'Bug',
    revision: templates.revision,
  });
  expect(loadedTemplate).toEqual({ body: '## Steps to reproduce\n1. ' });
  templateList = [{ key: 'Feature', name: 'Feature' }];
  await expect(
    service.issueTemplate(account.id, {
      repository,
      key: 'Bug',
      revision: templates.revision,
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_TEMPLATE' });

  // Issue metadata edit: rejects slash commands and unknown assignees
  await expect(
    service.previewGitLabIssueAction(account.id, {
      action: 'edit',
      repository,
      number: 7,
      title: 'Updated title',
      body: '/close\nBody',
      labels: ['security'],
      assignees: ['alice'],
      confidential: false,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ISSUE_COMMAND' });

  await expect(
    service.previewGitLabIssueAction(account.id, {
      action: 'edit',
      repository,
      number: 7,
      title: 'Updated title',
      body: 'Clean body',
      labels: ['security'],
      assignees: ['nonexistent'],
      confidential: false,
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ISSUE_ASSIGNEE' });

  // Valid reviewed edit succeeds
  const editIntent = {
    action: 'edit' as const,
    repository,
    number: 7,
    title: 'Updated title',
    body: '## Steps to reproduce\n1. Fixed',
    labels: ['security', 'p1'],
    assignees: ['alice'],
    confidential: false,
  };
  const editPreview = await service.previewGitLabIssueAction(account.id, editIntent);
  const edited = await service.writeGitLabIssue(account.id, {
    intent: editIntent,
    revision: editPreview.revision,
  });
  expect(edited).toMatchObject({
    kind: 'updated',
    issue: {
      title: 'Updated title',
      labels: ['security', 'p1'],
      assignees: ['alice'],
      confidential: false,
    },
  });

  // Issue note edit stale check + slash command check + valid edit + delete
  await expect(
    service.editIssueComment(account.id, {
      repository,
      number: 7,
      commentId: '33',
      expectedUpdatedAt: '2026-01-01T00:00:00Z',
      body: 'Edited note',
    }),
  ).rejects.toMatchObject({ code: 'STALE_PROVIDER_ISSUE' });

  await expect(
    service.editIssueComment(account.id, {
      repository,
      number: 7,
      commentId: '33',
      expectedUpdatedAt: note.updated_at,
      body: '/label ~bug',
    }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ISSUE_COMMAND' });

  const editedNote = await service.editIssueComment(account.id, {
    repository,
    number: 7,
    commentId: '33',
    expectedUpdatedAt: note.updated_at,
    body: 'Edited issue note',
  });
  expect(editedNote).toMatchObject({ id: '33', body: 'Edited issue note' });

  expect(
    await service.deleteIssueComment(account.id, {
      repository,
      number: 7,
      commentId: '33',
      expectedUpdatedAt: '2026-10-06T12:00:00Z',
    }),
  ).toBe('33');
  expect(writes).toHaveLength(3);
});

test('GitLab writable groups, group repo creation, project forking, and opt-in auto-merge / merge trains', async () => {
  const { service, account, origin } = await setup('groups-forks-automerge');
  const projectPosts: unknown[] = [];
  const forkPosts: unknown[] = [];
  const mergePuts: unknown[] = [];
  const trainPosts: unknown[] = [];

  server.use(
    http.get(`${origin}/api/v4/groups`, ({ request }) => {
      expect(new URL(request.url).searchParams.get('min_access_level')).toBe('30');
      return HttpResponse.json([{ id: 301, full_path: 'acme/platform', name: 'Platform' }]);
    }),
    http.post(`${origin}/api/v4/projects`, async ({ request }) => {
      projectPosts.push(await request.json());
      return HttpResponse.json(
        {
          id: 902,
          path_with_namespace: 'acme/platform/service-a',
          path: 'service-a',
          description: 'Group service',
          visibility: 'private',
          archived: false,
        },
        { status: 201 },
      );
    }),
    http.get(`${origin}/api/v4/projects/:project`, () =>
      HttpResponse.json({
        id: 77,
        path_with_namespace: 'group/subgroup/project',
        archived: false,
        merge_method: 'merge',
        squash_option: 'default_off',
        only_allow_merge_if_pipeline_succeeds: true,
        only_allow_merge_if_all_discussions_are_resolved: false,
        merge_trains_enabled: true,
      }),
    ),
    http.post(`${origin}/api/v4/projects/77/fork`, async ({ request }) => {
      const payload = (await request.json()) as {
        namespace_id?: number;
        path?: string;
        name?: string;
      };
      forkPosts.push(payload);
      return HttpResponse.json(
        {
          id: 770,
          path_with_namespace: payload.namespace_id
            ? `acme/platform/${payload.path ?? 'project'}`
            : `gitlab-user/${payload.path ?? 'project'}`,
          path: payload.path ?? 'project',
          description: 'Forked project',
          visibility: 'private',
          archived: false,
        },
        { status: 201 },
      );
    }),
    http.get(`${origin}/api/v4/projects/77/merge_requests/7`, () =>
      HttpResponse.json({
        ...gitlabMergeFixture(7),
        detailed_merge_status: 'ci_still_running',
        user: { can_merge: true },
        head_pipeline: {
          id: 99,
          sha: '1'.repeat(40),
          status: 'running',
          ref: 'feature',
        },
        squash: false,
        squash_on_merge: false,
        should_remove_source_branch: false,
        force_remove_source_branch: false,
        merge_after: null,
        merge_when_pipeline_succeeds: false,
      }),
    ),
    http.get(`${origin}/api/v4/projects/:project/repository/branches/:branch`, ({ params }) =>
      HttpResponse.json({
        name: params.branch,
        commit: { id: params.project === '88' ? '1'.repeat(40) : '4'.repeat(40) },
        protected: false,
        default: params.branch === 'main',
      }),
    ),
    http.put(`${origin}/api/v4/projects/77/merge_requests/7/merge`, async ({ request }) => {
      mergePuts.push(await request.json());
      return HttpResponse.json({
        ...gitlabMergeFixture(7),
        state: 'opened',
        squash: false,
        squash_on_merge: false,
        merge_when_pipeline_succeeds: true,
        auto_merge_enabled: true,
      });
    }),
    http.post(`${origin}/api/v4/projects/77/merge_trains/merge_requests/7`, async ({ request }) => {
      trainPosts.push(await request.json());
      return HttpResponse.json([{ id: 55, status: 'idle', merge_request: { iid: 7 } }], {
        status: 201,
      });
    }),
  );

  // List writable groups
  const groups = await service.namespaces(account.id, 1);
  expect(groups.namespaces).toEqual([
    { id: '301', kind: 'group', path: 'acme/platform', name: 'Platform' },
  ]);

  // Create repository inside group namespace
  const created = await service.createRepository(account.id, {
    owner: 'acme/platform',
    namespaceKind: 'group',
    namespaceId: '301',
    name: 'service-a',
    description: 'Group service',
    visibility: 'private',
    readme: false,
  });
  expect(created).toMatchObject({
    id: '902',
    owner: 'acme/platform',
    name: 'service-a',
    cloneUrl: `${origin}/acme/platform/service-a.git`,
  });
  expect(projectPosts).toEqual([
    {
      name: 'service-a',
      path: 'service-a',
      description: 'Group service',
      visibility: 'private',
      initialize_with_readme: false,
      namespace_id: 301,
    },
  ]);

  // Fork into group with custom name
  const forked = await service.forkRepository(account.id, {
    repository,
    targetNamespace: 'acme/platform',
    targetNamespaceId: '301',
    name: 'project-fork',
  });
  expect(forked).toMatchObject({
    id: '770',
    owner: 'acme/platform',
    name: 'project-fork',
    cloneUrl: `${origin}/acme/platform/project-fork.git`,
  });
  expect(forkPosts).toEqual([{ namespace_id: 301, path: 'project-fork', name: 'project-fork' }]);

  // Direct merge default still refuses when pipeline is running (ci_still_running)
  const baseIntent = {
    repository,
    number: 7,
    head: '1'.repeat(40),
    squash: false,
    removeSourceBranch: false,
  };
  await expect(service.previewMergeRequestMerge(account.id, baseIntent)).rejects.toMatchObject({
    code: 'PROVIDER_MERGE_STATE',
  });

  // Opt-in auto_merge succeeds with auto_merge: true
  const autoIntent = { ...baseIntent, strategy: 'auto_merge' as const };
  const autoPreview = await service.previewMergeRequestMerge(account.id, autoIntent);
  expect(autoPreview.snapshot.policy.mergeTrainsEnabled).toBe(true);
  const autoResult = await service.mergeMergeRequest(account.id, {
    intent: autoIntent,
    revision: autoPreview.revision,
  });
  expect(autoResult).toMatchObject({ autoMergeScheduled: true });
  expect(autoResult.mergeTrainAdded).toBeUndefined();
  expect(mergePuts).toEqual([
    {
      sha: '1'.repeat(40),
      squash: false,
      should_remove_source_branch: false,
      auto_merge: true,
      merge_when_pipeline_succeeds: true,
    },
  ]);

  // Opt-in merge_train posts to merge_trains API
  const trainIntent = { ...baseIntent, strategy: 'merge_train' as const };
  const trainPreview = await service.previewMergeRequestMerge(account.id, trainIntent);
  const trainResult = await service.mergeMergeRequest(account.id, {
    intent: trainIntent,
    revision: trainPreview.revision,
  });
  expect(trainResult).toMatchObject({ autoMergeScheduled: true, mergeTrainAdded: true });
  expect(trainPosts).toEqual([
    {
      sha: '1'.repeat(40),
      squash: false,
      when_pipeline_succeeds: true,
    },
  ]);
});
