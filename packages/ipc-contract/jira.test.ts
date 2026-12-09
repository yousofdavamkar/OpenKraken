import { expect, test } from 'vitest';
import {
  activityActions,
  commandCatalog,
  isCommandId,
  jiraAccountSchema,
  jiraAccountsStateSchema,
  jiraBranchSlug,
  jiraConnectSchema,
  jiraIssueKeySchema,
  jiraIssueListOptionsSchema,
  jiraOriginSchema,
  jiraProjectKeySchema,
  jiraWriteIntentSchema,
  requestSchema,
  resultSchema,
  serviceRequestSchema,
} from './src/index.js';

const id = '00000000-0000-4000-8000-000000000042';
const accountId = 'a'.repeat(64);
const revision = 'b'.repeat(64);

test('Jira origin schema strictly enforces HTTPS-only origins without paths, credentials, query, or hash', () => {
  expect(jiraOriginSchema.parse('https://team.atlassian.net')).toBe('https://team.atlassian.net');
  expect(jiraOriginSchema.parse('https://team.atlassian.net/')).toBe('https://team.atlassian.net');
  expect(jiraOriginSchema.parse('https://jira.internal.example:8443/')).toBe(
    'https://jira.internal.example:8443',
  );

  for (const badOrigin of [
    'http://team.atlassian.net',
    'http://127.0.0.1:8080',
    'file:///etc/passwd',
    'https://user:pass@team.atlassian.net',
    'https://team.atlassian.net/jira',
    'https://team.atlassian.net//',
    'https://team.atlassian.net?token=abc',
    'https://team.atlassian.net#section',
    ' https://team.atlassian.net ',
    'https://team.atlassian.net\\evil',
    'not-a-url',
  ]) {
    expect(jiraOriginSchema.safeParse(badOrigin).success).toBe(false);
  }
});

test('Jira keys, connect payloads, accounts, and list options enforce strict validation and hide secrets', () => {
  expect(jiraProjectKeySchema.safeParse('PROJ').success).toBe(true);
  expect(jiraProjectKeySchema.safeParse('DEV_2').success).toBe(true);
  expect(jiraProjectKeySchema.safeParse('proj').success).toBe(false);
  expect(jiraProjectKeySchema.safeParse('PROJ" OR 1=1').success).toBe(false);

  expect(jiraIssueKeySchema.safeParse('PROJ-123').success).toBe(true);
  expect(jiraIssueKeySchema.safeParse('PROJ-0').success).toBe(false);
  expect(jiraIssueKeySchema.safeParse('../etc/passwd').success).toBe(false);

  expect(
    jiraConnectSchema.safeParse({
      deployment: 'cloud',
      origin: 'https://team.atlassian.net/',
      email: 'dev@example.com',
      token: 'ATATT3x-token-value',
    }).success,
  ).toBe(true);
  expect(
    jiraConnectSchema.safeParse({
      deployment: 'cloud',
      origin: 'https://team.atlassian.net',
      email: 'dev:colon@example.com',
      token: 'ATATT3x-token-value',
    }).success,
  ).toBe(false);
  expect(
    jiraConnectSchema.safeParse({
      deployment: 'server',
      origin: 'https://jira.company.example',
      token: 'pat-secret-value',
    }).success,
  ).toBe(true);
  expect(
    jiraConnectSchema.safeParse({
      deployment: 'server',
      origin: 'https://jira.company.example',
      token: 'token with spaces',
    }).success,
  ).toBe(false);

  const cloudAccount = {
    id: accountId,
    deployment: 'cloud' as const,
    origin: 'https://team.atlassian.net',
    accountIdentity: '5b10a2844c20165700ede21g',
    displayName: 'Alex Developer',
    email: 'dev@example.com',
  };
  expect(jiraAccountSchema.safeParse(cloudAccount).success).toBe(true);
  // Secrets must never appear in account metadata.
  expect(jiraAccountSchema.safeParse({ ...cloudAccount, token: 'secret' }).success).toBe(false);
  expect(jiraAccountSchema.safeParse({ ...cloudAccount, email: null }).success).toBe(false);
  expect(
    jiraAccountsStateSchema.safeParse({ keychainAvailable: true, accounts: [cloudAccount] })
      .success,
  ).toBe(true);

  // Bounded JQL list options reject raw JQL, open_in_project without projectKey, and mixed pagination.
  expect(jiraIssueListOptionsSchema.safeParse({ preset: 'assigned_to_me' }).success).toBe(true);
  expect(jiraIssueListOptionsSchema.safeParse({ preset: 'open_in_project' }).success).toBe(false);
  expect(
    jiraIssueListOptionsSchema.safeParse({ preset: 'open_in_project', projectKey: 'PROJ' }).success,
  ).toBe(true);
  expect(
    jiraIssueListOptionsSchema.safeParse({
      preset: 'assigned_to_me',
      jql: 'project = EVIL',
    }).success,
  ).toBe(false);
  expect(
    jiraIssueListOptionsSchema.safeParse({
      preset: 'recently_updated',
      startAt: 50,
      nextPageToken: 'abc',
    }).success,
  ).toBe(false);
});

test('All Jira IPC requests are main-process only, strict, and paired with strict results', () => {
  const validRequests = [
    { id, method: 'jiraAccounts' },
    {
      id,
      method: 'jiraConnect',
      options: {
        deployment: 'cloud',
        origin: 'https://team.atlassian.net',
        email: 'dev@example.com',
        token: 'cloud-token',
      },
    },
    { id, method: 'jiraVerify', accountId },
    { id, method: 'jiraDisconnect', accountId },
    { id, method: 'jiraProjects', accountId, startAt: 0 },
    { id, method: 'jiraProjectDetails', accountId, projectKey: 'PROJ' },
    {
      id,
      method: 'jiraIssues',
      accountId,
      options: { preset: 'open_in_project', projectKey: 'PROJ', query: 'login timeout' },
    },
    { id, method: 'jiraIssue', accountId, issueKey: 'PROJ-42' },
    {
      id,
      method: 'jiraPreviewWrite',
      accountId,
      intent: { action: 'comment', issueKey: 'PROJ-42', body: 'Investigating this now.' },
    },
    {
      id,
      method: 'jiraWriteIssue',
      accountId,
      options: {
        revision,
        intent: { action: 'transition', issueKey: 'PROJ-42', transitionId: '31' },
      },
    },
    { id, method: 'jiraCopyIssueKey', issueKey: 'PROJ-42' },
  ];

  for (const request of validRequests) {
    expect(requestSchema.safeParse(request).success).toBe(true);
    expect(serviceRequestSchema.safeParse(request).success).toBe(false);
  }

  expect(
    jiraWriteIntentSchema.safeParse({
      action: 'create',
      projectKey: 'PROJ',
      issueType: 'Bug',
      summary: 'Crash on empty repo',
      description: 'Steps to reproduce',
    }).success,
  ).toBe(true);
  expect(
    jiraWriteIntentSchema.safeParse({
      action: 'create',
      projectKey: 'PROJ',
      issueType: 'Bug',
      summary: 'Line 1\nLine 2',
      description: '',
    }).success,
  ).toBe(false);

  expect(
    requestSchema.safeParse({ id, method: 'jiraCopyIssueKey', issueKey: 'arbitrary text' }).success,
  ).toBe(false);
  expect(resultSchema.safeParse({ kind: 'jiraKeyCopied', issueKey: 'PROJ-42' }).success).toBe(true);
  expect(
    resultSchema.safeParse({ kind: 'jiraKeyCopied', issueKey: 'PROJ-42', extra: true }).success,
  ).toBe(false);
});

test('jiraBranchSlug sanitizes summaries into safe Git branch names and registers command/activity metadata', () => {
  expect(jiraBranchSlug('PROJ-123', 'Fix Login Timeout on OAuth2 / SAML!')).toBe(
    'PROJ-123-fix-login-timeout-on-oauth2-saml',
  );
  expect(jiraBranchSlug('OPS-7', 'Café résumé — naïve handling')).toBe(
    'OPS-7-cafe-resume-naive-handling',
  );
  expect(jiraBranchSlug('SEC-9', '!!!@@@###')).toBe('SEC-9');
  expect(jiraBranchSlug('ENG-42', 'a'.repeat(120)).length).toBeLessThanOrEqual(
    'ENG-42-'.length + 48,
  );

  expect(isCommandId('providers.jira')).toBe(true);
  expect(commandCatalog['providers.jira'].label).toBe('Jira issues');
  expect(activityActions.jiraWriteIssue).toBeTruthy();
});
