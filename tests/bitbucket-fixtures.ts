export const bitbucketRepositoryFixture = {
  uuid: '{20000000-0000-4000-8000-000000000001}',
  full_name: 'team/project',
};
export const bitbucketUserFixture = {
  uuid: '{10000000-0000-4000-8000-000000000001}',
  display_name: 'Fixture Person',
};
export function bitbucketPullFixture(id = 1) {
  return {
    id,
    title: `Pull ${id}`,
    summary: { raw: 'Literal <script>description</script>', html: '<b>Ignored</b>' },
    state: 'OPEN',
    draft: false,
    queued: false,
    author: bitbucketUserFixture,
    source: {
      repository: { uuid: '{20000000-0000-4000-8000-000000000002}', full_name: 'contributor/fork' },
      branch: { name: 'feature' },
      commit: { hash: '1'.repeat(40) },
    },
    destination: {
      repository: bitbucketRepositoryFixture,
      branch: { name: 'main' },
      commit: { hash: '2'.repeat(40) },
    },
    created_on: '2026-10-01T12:00:00+00:00',
    updated_on: '2026-10-02T12:00:00+00:00',
    merge_commit: null,
    comment_count: 5,
    task_count: 2,
    close_source_branch: true,
    closed_by: null,
    reason: '',
    reviewers: [bitbucketUserFixture],
    participants: [
      {
        user: bitbucketUserFixture,
        role: 'REVIEWER',
        approved: false,
        state: 'changes_requested',
        participated_on: '2026-10-02T12:00:00+00:00',
      },
    ],
    links: { html: { href: 'https://attacker.test/ignored' } },
  };
}

export function bitbucketCommentFixture(id = 1) {
  return {
    type: 'pullrequest_comment',
    id,
    created_on: '2026-10-01T12:00:00+00:00',
    updated_on: '2026-10-02T12:00:00+00:00',
    content: { raw: `Comment ${id}`, html: '<script>Ignored HTML</script>' },
    user: bitbucketUserFixture,
    deleted: false,
    pending: false,
    parent: null,
    inline: null,
    resolution: null,
    pullrequest: { id: 1, destination: { repository: bitbucketRepositoryFixture } },
  };
}

export function bitbucketIssueFixture(id = 1) {
  return {
    id,
    title: `Issue ${id}`,
    content: { raw: `Issue body ${id}`, html: '<script>Ignored</script>' },
    reporter: bitbucketUserFixture,
    assignee: bitbucketUserFixture,
    state: 'open' as const,
    kind: 'bug' as const,
    priority: 'major' as const,
    milestone: { name: 'v1.0' },
    component: { name: 'core' },
    version: { name: '1.0' },
    votes: 2,
    created_on: '2026-10-01T12:00:00+00:00',
    updated_on: '2026-10-02T12:00:00+00:00',
    repository: bitbucketRepositoryFixture,
  };
}

export function bitbucketIssueCommentFixture(id = 1, issueId = 1) {
  return {
    id,
    user: bitbucketUserFixture,
    content: { raw: `Issue comment ${id}`, html: '<script>Ignored</script>' },
    created_on: '2026-10-01T12:00:00+00:00',
    updated_on: '2026-10-02T12:00:00+00:00',
    issue: { id: issueId },
  };
}

export const bitbucketDcUserFixture = {
  id: 42,
  name: 'dcuser',
  slug: 'dcuser',
  displayName: 'DC Reviewer',
};

export const bitbucketDcProjectFixture = {
  id: 100,
  key: 'PROJ',
  name: 'Core Project',
  description: 'Data Center project',
  public: false,
};

export const bitbucketDcRepoFixture = {
  id: 200,
  slug: 'app',
  name: 'App',
  description: 'Data Center repository',
  public: false,
  archived: false,
  scmId: 'git' as const,
  project: bitbucketDcProjectFixture,
};

export function bitbucketDcPullFixture(id = 1) {
  return {
    id,
    version: 3,
    title: `DC Pull ${id}`,
    description: 'DC description <script>literal</script>',
    state: 'OPEN' as const,
    draft: false,
    createdDate: Date.parse('2026-10-01T12:00:00Z'),
    updatedDate: Date.parse('2026-10-02T12:00:00Z'),
    closedDate: null,
    fromRef: {
      id: 'refs/heads/feature',
      displayId: 'feature',
      latestCommit: 'a'.repeat(40),
      repository: bitbucketDcRepoFixture,
    },
    toRef: {
      id: 'refs/heads/main',
      displayId: 'main',
      latestCommit: 'b'.repeat(40),
      repository: bitbucketDcRepoFixture,
    },
    author: {
      user: bitbucketDcUserFixture,
      role: 'AUTHOR' as const,
      approved: false,
      status: 'UNAPPROVED' as const,
    },
    reviewers: [
      {
        user: bitbucketDcUserFixture,
        role: 'REVIEWER' as const,
        approved: false,
        status: 'UNAPPROVED' as 'APPROVED' | 'NEEDS_WORK' | 'UNAPPROVED',
      },
    ],
    participants: [],
    properties: {
      commentCount: 1,
      openTaskCount: 0,
      mergeResult: { outcome: 'CLEAN' },
    },
  };
}

export function bitbucketDcCommentFixture(id = 10) {
  return {
    id,
    version: 1,
    text: `DC comment ${id}`,
    author: bitbucketDcUserFixture,
    createdDate: Date.parse('2026-10-01T12:00:00Z'),
    updatedDate: Date.parse('2026-10-02T12:00:00Z'),
    state: 'OPEN' as const,
    comments: [],
  };
}
