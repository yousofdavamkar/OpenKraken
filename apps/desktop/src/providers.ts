import type { MergeDrafts, MergeDraftRequest } from './merge-drafts.js';
import { PullDrafts, type PullDraftRequest } from './pull-drafts.js';
import { DraftEncryptionUnavailable } from './protected-draft-files.js';
import type { IssueDraftRequest, IssueDrafts } from './issue-drafts.js';
import type { ReviewDraftRequest, ReviewDrafts } from './review-drafts.js';
import {
  providerBitbucketMergeabilityOptionsSchema,
  type ProviderBitbucketMergeabilityOptions,
  providerBitbucketStatusesOptionsSchema,
  type ProviderBitbucketStatusesOptions,
  providerBitbucketCommentsOptionsSchema,
  type ProviderBitbucketCommentsOptions,
  providerBitbucketCommentIntentSchema,
  type ProviderBitbucketCommentIntent,
  providerWriteBitbucketCommentSchema,
  type ProviderWriteBitbucketComment,
  providerBitbucketReviewIntentSchema,
  type ProviderBitbucketReviewIntent,
  providerWriteBitbucketReviewSchema,
  type ProviderWriteBitbucketReview,
  providerBitbucketCreatePullIntentSchema,
  type ProviderBitbucketCreatePullIntent,
  providerBitbucketCreatePullSchema,
  type ProviderBitbucketCreatePull,
  providerBitbucketMergeIntentSchema,
  type ProviderBitbucketMergeIntent,
  providerBitbucketMergePullSchema,
  type ProviderBitbucketMergePull,
  providerBitbucketIssueIntentSchema,
  type ProviderBitbucketIssueIntent,
  providerWriteBitbucketIssueSchema,
  type ProviderWriteBitbucketIssue,
  type BitbucketStart,
  providerBitbucketDcRepositoriesOptionsSchema,
  type ProviderBitbucketDcRepositoriesOptions,
  providerBitbucketDcFilesOptionsSchema,
  type ProviderBitbucketDcFilesOptions,
  providerBitbucketDcDiffOptionsSchema,
  type ProviderBitbucketDcDiffOptions,
  providerBitbucketDcCommentsOptionsSchema,
  type ProviderBitbucketDcCommentsOptions,
  providerBitbucketDcCommentIntentSchema,
  type ProviderBitbucketDcCommentIntent,
  providerWriteBitbucketDcCommentSchema,
  type ProviderWriteBitbucketDcComment,
  providerBitbucketDcReviewIntentSchema,
  type ProviderBitbucketDcReviewIntent,
  providerWriteBitbucketDcReviewSchema,
  type ProviderWriteBitbucketDcReview,
  providerBitbucketDcCreatePullIntentSchema,
  type ProviderBitbucketDcCreatePullIntent,
  providerBitbucketDcCreatePullSchema,
  type ProviderBitbucketDcCreatePull,
  providerBitbucketDcMergeIntentSchema,
  type ProviderBitbucketDcMergeIntent,
  providerBitbucketDcMergePullSchema,
  type ProviderBitbucketDcMergePull,
} from '@openkraken/ipc-contract';
import {
  providerBitbucketDiffOptionsSchema,
  type ProviderBitbucketDiffOptions,
} from '@openkraken/ipc-contract';
import {
  providerBitbucketFilesOptionsSchema,
  type ProviderBitbucketFilesOptions,
} from '@openkraken/ipc-contract';
import {
  providerBitbucketRepositoriesOptionsSchema,
  type ProviderBitbucketRepositoriesOptions,
} from '@openkraken/ipc-contract';
import { BitbucketProvider } from './bitbucket-provider.js';
import { AzureDevOpsProvider } from './azure-provider.js';
import {
  providerAzureCloneUrlSchema,
  providerAzureCompletePullIntentSchema,
  providerAzureCompletePullWriteSchema,
  providerAzureCreatePullIntentSchema,
  providerAzureCreatePullWriteSchema,
  providerAzurePullFileDiffOptionsSchema,
  providerAzurePullFilesOptionsSchema,
  providerAzurePullListOptionsSchema,
  providerAzurePullOptionsSchema,
  providerAzurePullStatusesOptionsSchema,
  providerAzurePullThreadsOptionsSchema,
  providerAzureRepositoriesOptionsSchema,
  providerAzureThreadIntentSchema,
  providerAzureThreadWriteSchema,
  providerAzureVoteIntentSchema,
  providerAzureVoteWriteSchema,
  providerAzureWorkItemCommentIntentSchema,
  providerAzureWorkItemCommentsOptionsSchema,
  providerAzureWorkItemCommentWriteSchema,
  providerAzureWorkItemListOptionsSchema,
  providerAzureWorkItemOptionsSchema,
  type AzureRequest,
  type ProviderAzureCompletePullIntent,
  type ProviderAzureCompletePullWrite,
  type ProviderAzureCreatePullIntent,
  type ProviderAzureCreatePullWrite,
  type ProviderAzurePullFileDiffOptions,
  type ProviderAzurePullFilesOptions,
  type ProviderAzurePullListOptions,
  type ProviderAzurePullOptions,
  type ProviderAzurePullStatusesOptions,
  type ProviderAzurePullThreadsOptions,
  type ProviderAzureRepositoriesOptions,
  type ProviderAzureThreadIntent,
  type ProviderAzureThreadWrite,
  type ProviderAzureVoteIntent,
  type ProviderAzureVoteWrite,
  type ProviderAzureWorkItemCommentIntent,
  type ProviderAzureWorkItemCommentsOptions,
  type ProviderAzureWorkItemCommentWrite,
  type ProviderAzureWorkItemListOptions,
  type ProviderAzureWorkItemOptions,
} from '@openkraken/ipc-contract';
import {
  BitbucketFlow,
  BitbucketOAuth,
  bitbucketCredentialSchema,
  type BitbucketCredential,
} from './bitbucket-oauth.js';
import { BitbucketDcProvider } from './bitbucket-dc-provider.js';
import {
  providerGitLabIssueIntentSchema,
  providerWriteGitLabIssueSchema,
  type ProviderGitLabIssueIntent,
  type ProviderWriteGitLabIssue,
} from '@openkraken/ipc-contract';
import {
  providerMergePipelinesOptionsSchema,
  providerMergePipelineJobsOptionsSchema,
  type ProviderMergePipelinesOptions,
  type ProviderMergePipelineJobsOptions,
} from '@openkraken/ipc-contract';
import {
  providerMergeRequestMergeIntentSchema,
  providerMergeMergeRequestSchema,
  type ProviderMergeRequestMergeIntent,
  type ProviderMergeMergeRequest,
} from '@openkraken/ipc-contract';
import {
  providerMergeTemplateOptionsSchema,
  type ProviderMergeTemplateOptions,
} from '@openkraken/ipc-contract';
import {
  providerMergeCreationIntentSchema,
  providerCreateMergeRequestSchema,
  type ProviderMergeCreationIntent,
  type ProviderCreateMergeRequest,
} from '@openkraken/ipc-contract';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import {
  providerMergeApprovalOptionsSchema,
  providerWriteMergeApprovalSchema,
  type ProviderMergeApprovalOptions,
  type ProviderWriteMergeApproval,
  providerMergeDiscussionActionSchema,
  providerWriteMergeDiscussionSchema,
  type ProviderMergeDiscussionAction,
  type ProviderWriteMergeDiscussion,
  providerMergeRequestDiscussionsOptionsSchema,
  type ProviderMergeRequestDiscussionsOptions,
  providerMergeRequestFilesOptionsSchema,
  type ProviderMergeRequestFilesOptions,
  providerPullChecksOptionsSchema,
  providerPollingPolicySchema,
  type ProviderPullChecksOptions,
  providerEditPullCommentSchema,
  providerDeletePullCommentSchema,
  type ProviderEditPullComment,
  type ProviderDeletePullComment,
  providerPullThreadsOptionsSchema,
  providerResolvePullThreadSchema,
  type ProviderPullThreadsOptions,
  type ProviderResolvePullThread,
  providerPullMergeQueueOptionsSchema,
  providerEnqueuePullRequestSchema,
  type ProviderPullMergeQueueOptions,
  type ProviderEnqueuePullRequest,
  providerEditIssueCommentSchema,
  providerDeleteIssueCommentSchema,
  type ProviderEditIssueComment,
  type ProviderDeleteIssueComment,
  providerForkRepositorySchema,
  type ProviderForkRepository,
  providerMergeRequestVersionFilesOptionsSchema,
  type ProviderMergeRequestVersionFilesOptions,
  sshUploadedKeySchema,
  sshKeyTitleSchema,
  sshKeyFingerprintSchema,
  providerIssueOptionsSchema,
  providerIssueCommentsOptionsSchema,
  type ProviderIssueOptions,
  type ProviderIssueCommentsOptions,
  providerWriteIssueSchema,
  type ProviderWriteIssue,
  providerIssueListOptionsSchema,
  type ProviderIssueListOptions,
  providerMergePullSchema,
  type ProviderMergePull,
  providerPullTemplatesOptionsSchema,
  providerPullTemplateOptionsSchema,
  type ProviderPullTemplatesOptions,
  type ProviderPullTemplateOptions,
  providerPullSourceSchema,
  personalRepositoryTargetSchema,
  type PersonalRepositoryTarget,
  providerCreateRepositorySchema,
  type ProviderCreateRepository,
  providerCreatePullSchema,
  type ProviderPullSource,
  type ProviderCreatePull,
  providerCreateCommentSchema,
  type ProviderCreateComment,
  providerPullReviewsOptionsSchema,
  providerSubmitReviewSchema,
  type ProviderPullReviewsOptions,
  type ProviderSubmitReview,
  providerPullFilesOptionsSchema,
  type ProviderPullFilesOptions,
  providerPullListOptionsSchema,
  providerPullOptionsSchema,
  type ProviderPullListOptions,
  type ProviderPullOptions,
  providerAccountSchema,
  providerCloneUrlSchema,
  providerGitCredentialSchema,
  providerRepositoryPageNumberSchema,
  providerAccountsSchema,
  providerConnectSchema,
  type ProviderAccount,
  type ProviderAccounts,
  type ProviderConnect,
  type DeviceStart,
  type GitLabStart,
} from '@openkraken/ipc-contract';
import { GitHubProvider, ProviderError, type ProviderDriver } from './github-provider.js';
import {
  GitLabOAuth,
  GitLabFlow,
  gitlabCredentialSchema,
  type GitLabCredential,
} from './gitlab-oauth.js';
import { GitLabProvider } from './gitlab-provider.js';
import { ProviderCredentialError, ProviderVault } from './provider-vault.js';
import {
  GitHubDeviceFlow,
  GitHubOAuth,
  githubCredentialSchema,
  type GitHubCredential,
} from './github-device.js';

function scope(account: Pick<ProviderAccount, 'provider' | 'origin' | 'providerUserId'>) {
  return JSON.stringify([account.provider, account.origin, account.providerUserId]);
}
function idFor(account: Pick<ProviderAccount, 'provider' | 'origin' | 'providerUserId'>) {
  return createHash('sha256').update(scope(account)).digest('hex');
}
const MANIFEST_MAX_BYTES = 256 * 1024;
const MANIFEST_TEMP_PATTERN =
  /^provider-accounts\.json\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;
const ACCOUNT_ID_PATTERN = /^[0-9a-f]{64}$/;

/** Provider network and credentials remain in main; public results contain account metadata only. */
export class ProviderService {
  private queue: Promise<void> = Promise.resolve();
  private manifest: string;
  private recoveredCorruptMetadata = false;
  private device: GitHubDeviceFlow;
  private gitlabFlow: GitLabFlow;
  private bitbucketFlow: BitbucketFlow;
  constructor(
    private directory: string,
    private vault: ProviderVault,
    private github: ProviderDriver = new GitHubProvider(),
    private oauth = new GitHubOAuth(),
    private now = Date.now,
    private gitlab = new GitLabProvider(),
    private gitlabOAuth = new GitLabOAuth(),
    private bitbucket = new BitbucketProvider(),
    private bitbucketOAuth = new BitbucketOAuth(),
    private bitbucketDc = new BitbucketDcProvider(),
    private azure = new AzureDevOpsProvider(),
  ) {
    this.manifest = join(directory, 'provider-accounts.json');
    this.gitlabFlow = new GitLabFlow(
      (origin, credential, signal) =>
        this.connectCredential(
          { provider: 'gitlab', origin, token: credential.accessToken },
          signal,
          credential,
        ),
      gitlabOAuth,
      now,
    );
    this.bitbucketFlow = new BitbucketFlow(
      (credential, signal) =>
        this.connectCredential(
          { provider: 'bitbucket', origin: 'https://bitbucket.org', token: credential.accessToken },
          signal,
          credential,
        ),
      bitbucketOAuth,
      now,
    );
    this.device = new GitHubDeviceFlow(
      (credential, signal) =>
        this.connectCredential(
          { provider: 'github', origin: 'https://github.com', token: credential.accessToken },
          signal,
          credential,
        ),
      oauth,
      now,
    );
  }
  private accountDriver(provider: ProviderAccount['provider']) {
    return provider === 'bitbucket-dc'
      ? this.bitbucketDc
      : provider === 'azure'
        ? this.azure
        : provider === 'bitbucket'
          ? this.bitbucket
          : provider === 'gitlab'
            ? this.gitlab
            : this.github;
  }
  private repositoryDriver(account: ProviderAccount) {
    if (account.provider === 'bitbucket')
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'Choose a Bitbucket workspace to browse repositories.',
      );
    if (account.provider === 'bitbucket-dc')
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'This repository action is not available for Bitbucket Data Center.',
      );
    if (account.provider === 'azure')
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'This action uses the Azure DevOps workflow for this account.',
      );
    return account.provider === 'gitlab' ? this.gitlab : this.github;
  }
  private collaborationDriver(account: ProviderAccount) {
    if (account.provider !== 'github')
      throw new ProviderError(
        'PROVIDER_UNSUPPORTED',
        'This collaboration action is not available for this provider yet.',
      );
    return this.github;
  }
  private run<T>(work: () => Promise<T>) {
    const pending = this.queue.then(work, work);
    // Keep only completion in the queue, never a returned plaintext credential.
    this.queue = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  async idle() {
    await this.queue;
  }
  private async cleanupTempFiles(): Promise<void> {
    try {
      const dirInfo = await lstat(this.directory);
      if (dirInfo.isDirectory()) {
        const names = await readdir(this.directory);
        for (const name of names) {
          if (!MANIFEST_TEMP_PATTERN.test(name)) continue;
          const filePath = join(this.directory, name);
          try {
            const info = await lstat(filePath);
            if (
              !info.isSymbolicLink() &&
              info.isFile() &&
              info.nlink === 1 &&
              info.size <= MANIFEST_MAX_BYTES &&
              (process.platform === 'win32' || (info.mode & 0o077) === 0)
            )
              await rm(filePath, { force: true });
          } catch {
            /* Ignore transient races or unreadable files. */
          }
        }
      }
    } catch {
      /* Profile directory may not exist yet. */
    }
    await this.vault.cleanupTempFiles();
  }
  private async backupCorruptManifest(): Promise<boolean> {
    try {
      const info = await lstat(this.manifest);
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) return false;
      const backup = join(
        this.directory,
        `provider-accounts.corrupt-${Date.now()}-${randomUUID()}.json`,
      );
      await rename(this.manifest, backup);
      if (process.platform !== 'win32') await chmod(backup, 0o600).catch(() => {});
      this.recoveredCorruptMetadata = true;
      return true;
    } catch {
      return false;
    }
  }
  private async loadWithRecovery(recoverCorrupt: boolean): Promise<{
    accounts: ProviderAccount[];
    corruptRecovered: boolean;
    unreadable: boolean;
  }> {
    let file;
    try {
      file = await open(this.manifest, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { accounts: [], corruptRecovered: this.recoveredCorruptMetadata, unreadable: false };
      if (recoverCorrupt) return { accounts: [], corruptRecovered: false, unreadable: true };
      throw new ProviderError('PROVIDER_SETTINGS', 'Provider account settings could not be read.');
    }
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || metadata.size > MANIFEST_MAX_BYTES) throw new Error('size');
      const buffer = Buffer.alloc(MANIFEST_MAX_BYTES + 1);
      let bytes = 0;
      while (bytes < buffer.length) {
        const read = await file.read(buffer, bytes, buffer.length - bytes, null);
        if (!read.bytesRead) break;
        bytes += read.bytesRead;
      }
      if (bytes > MANIFEST_MAX_BYTES) throw new Error('size');
      const accounts = providerAccountsSchema.parse({
        keychainAvailable: false,
        accounts: JSON.parse(buffer.subarray(0, bytes).toString()),
      }).accounts;
      if (
        new Set(accounts.map((account) => account.id)).size !== accounts.length ||
        accounts.some((account) => idFor(account) !== account.id) ||
        accounts.some((account) => account.credentialStatus !== undefined)
      )
        throw new Error('identity');
      return { accounts, corruptRecovered: false, unreadable: false };
    } catch {
      if (!recoverCorrupt)
        throw new ProviderError(
          'PROVIDER_SETTINGS',
          'Provider account settings are damaged. Restore them before reconnecting.',
        );
    } finally {
      await file.close();
    }
    if (recoverCorrupt) {
      const backedUp = await this.backupCorruptManifest();
      return backedUp
        ? { accounts: [], corruptRecovered: true, unreadable: false }
        : { accounts: [], corruptRecovered: false, unreadable: true };
    }
    return { accounts: [], corruptRecovered: false, unreadable: true };
  }
  private async load(): Promise<ProviderAccount[]> {
    return (await this.loadWithRecovery(false)).accounts;
  }
  private async save(accounts: ProviderAccount[]) {
    const clean = accounts.map(({ credentialStatus: _credentialStatus, ...account }) => account);
    const raw = JSON.stringify(clean);
    if (Buffer.byteLength(raw, 'utf8') > MANIFEST_MAX_BYTES)
      throw new ProviderError('PROVIDER_SETTINGS', 'Provider account settings exceed the limit.');
    const temporary = `${this.manifest}.${randomUUID()}.tmp`;
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(raw);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.manifest);
      this.recoveredCorruptMetadata = false;
    } catch {
      throw new ProviderError('PROVIDER_SETTINGS', 'Provider account settings could not be saved.');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }
  private async pruneOrphanedSecrets(accounts: ProviderAccount[]): Promise<number> {
    const known = new Set(accounts.map((account) => account.id));
    const stored = await this.vault.listHashes();
    let removed = 0;
    for (const hash of stored) {
      if (known.has(hash)) continue;
      await this.vault.removeByHash(hash);
      removed++;
    }
    return removed;
  }
  private async buildAccountsState(
    accounts: ProviderAccount[],
    options: { corruptRecovered?: boolean; unreadable?: boolean } = {},
  ): Promise<ProviderAccounts> {
    const keychainAvailable = await this.vault.available();
    const annotated: ProviderAccount[] = [];
    let hasMissing = false;
    let hasCorrupt = false;
    for (const account of accounts) {
      const { credentialStatus: _ignored, ...base } = account;
      const status = await this.vault.inspect(scope(base));
      if (status === 'missing') {
        hasMissing = true;
        annotated.push({ ...base, credentialStatus: 'missing' });
      } else if (status === 'corrupt') {
        hasCorrupt = true;
        annotated.push({ ...base, credentialStatus: 'corrupt' });
      } else {
        annotated.push(base);
      }
    }
    const known = new Set(accounts.map((account) => account.id));
    const storedHashes = await this.vault.listHashes();
    const orphanedSecrets = storedHashes.filter((hash) => !known.has(hash)).length;
    const warning: ProviderAccounts['warning'] = options.unreadable
      ? 'unreadable-metadata'
      : options.corruptRecovered
        ? 'corrupt-metadata'
        : hasCorrupt
          ? 'corrupt-credentials'
          : hasMissing
            ? 'missing-credentials'
            : orphanedSecrets > 0
              ? 'orphaned-credentials'
              : undefined;
    return providerAccountsSchema.parse({
      keychainAvailable,
      accounts: annotated,
      ...(warning ? { warning } : {}),
      ...(orphanedSecrets > 0 ? { orphanedSecrets } : {}),
    });
  }
  accounts(): Promise<ProviderAccounts> {
    return this.run(async () => {
      await this.cleanupTempFiles();
      const loaded = await this.loadWithRecovery(true);
      return this.buildAccountsState(loaded.accounts, {
        corruptRecovered: loaded.corruptRecovered,
        unreadable: loaded.unreadable,
      });
    });
  }
  pruneOrphans(): Promise<ProviderAccounts> {
    return this.run(async () => {
      await this.cleanupTempFiles();
      const loaded = await this.loadWithRecovery(true);
      if (!loaded.unreadable) await this.pruneOrphanedSecrets(loaded.accounts);
      return this.buildAccountsState(loaded.accounts, {
        corruptRecovered: loaded.corruptRecovered,
        unreadable: loaded.unreadable,
      });
    });
  }
  connect(input: ProviderConnect, signal?: AbortSignal) {
    return this.connectCredential(input, signal);
  }
  async deviceStart(options: DeviceStart, signal?: AbortSignal) {
    if (!(await this.vault.available())) throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
    return this.device.start(options, signal);
  }
  devicePoll(id: string, signal?: AbortSignal) {
    return this.device.poll(id, signal);
  }
  deviceCancel(id?: string) {
    this.device.cancel(id);
  }
  deviceVerificationUri(id: string) {
    return this.device.verificationUri(id);
  }
  async gitlabStart(options: GitLabStart, signal?: AbortSignal) {
    if (!(await this.vault.available())) throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
    return this.gitlabFlow.start(options, signal);
  }
  gitlabPoll(id: string, signal?: AbortSignal) {
    return this.gitlabFlow.poll(id, signal);
  }
  gitlabCancel(id?: string) {
    this.gitlabFlow.cancel(id);
  }
  gitlabAuthorizationUri(id: string) {
    return this.gitlabFlow.authorizationUri(id);
  }
  async bitbucketStart(options: BitbucketStart, signal?: AbortSignal) {
    if (!(await this.vault.available())) throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
    return this.bitbucketFlow.start(options, signal);
  }
  bitbucketPoll(id: string, signal?: AbortSignal) {
    return this.bitbucketFlow.poll(id, signal);
  }
  bitbucketCancel(id?: string) {
    this.bitbucketFlow.cancel(id);
  }
  bitbucketAuthorizationUri(id: string) {
    return this.bitbucketFlow.authorizationUri(id);
  }
  private connectCredential(
    input: ProviderConnect,
    signal?: AbortSignal,
    credential?: GitHubCredential | GitLabCredential | BitbucketCredential,
  ) {
    return this.run(async () => {
      const options = providerConnectSchema.parse(input);
      if (!(await this.vault.available()))
        throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
      signal?.throwIfAborted();
      await this.cleanupTempFiles();
      const loaded = await this.loadWithRecovery(true);
      if (loaded.unreadable)
        throw new ProviderError(
          'PROVIDER_SETTINGS',
          'Provider account settings could not be read.',
        );
      const accounts = loaded.accounts;
      const driver = this.accountDriver(options.provider);
      driver.clearReadCache();
      const identity = await driver.identity(options.origin, options.token, signal);
      const fields = {
        provider: options.provider,
        origin: options.origin,
        providerUserId: identity.id,
        login: identity.login,
      };
      const account = providerAccountSchema.parse({
        ...fields,
        id: idFor(fields),
        ...(credential
          ? {
              authentication:
                options.provider === 'gitlab' || options.provider === 'bitbucket'
                  ? 'pkce'
                  : 'device',
              expiresAt: credential.expiresAt,
            }
          : {}),
      });
      const existing = accounts.findIndex((item) => item.id === account.id);
      if (existing < 0 && accounts.length >= 50)
        throw new ProviderError('PROVIDER_LIMIT', 'Remove an account before connecting another.');
      signal?.throwIfAborted();
      const accountScope = scope(account);
      if ((await this.vault.inspect(accountScope)) === 'corrupt')
        await this.vault.quarantineCorrupt(accountScope);
      await this.vault.write(accountScope, credential ? JSON.stringify(credential) : options.token);
      if (existing < 0) accounts.push(account);
      else accounts[existing] = account;
      try {
        await this.save(accounts);
      } catch (error) {
        if (existing < 0) await this.vault.remove(accountScope).catch(() => {});
        throw error;
      }
      await this.pruneOrphanedSecrets(accounts).catch(() => {});
      return this.buildAccountsState(accounts);
    });
  }
  verify(id: string, signal?: AbortSignal) {
    return this.run(async () => {
      const { accounts } = await this.authorize(id, signal);
      return { keychainAvailable: true, accounts };
    });
  }
  issueDraft(store: IssueDrafts, request: IssueDraftRequest) {
    return this.connectedDraft(request.scope.accountId, 'issue', () => store.request(request));
  }
  pullDraft(store: PullDrafts, request: PullDraftRequest) {
    return this.connectedDraft(request.scope.accountId, 'pull-request', () =>
      store.request(request),
    );
  }
  mergeDraft(store: MergeDrafts, request: MergeDraftRequest) {
    return this.connectedDraft(
      request.scope.accountId,
      'merge',
      () => store.request(request),
      request.method === 'mergeDraftSave' ? request.draft?.provider : undefined,
    );
  }
  private connectedDraft<T>(
    accountId: string,
    kind: string,
    action: () => Promise<T>,
    provider?: ProviderAccount['provider'],
  ) {
    return this.run(async () => {
      if (
        !(await this.load()).some(
          (account) =>
            account.id === accountId &&
            (!provider || account.provider === provider) &&
            (account.provider === 'github' ||
              account.provider === 'gitlab' ||
              account.provider === 'bitbucket' ||
              account.provider === 'bitbucket-dc'),
        )
      )
        throw new ProviderError('PROVIDER_ACCOUNT', `This ${kind} account is no longer connected.`);
      try {
        return await action();
      } catch (error) {
        if (error instanceof DraftEncryptionUnavailable)
          throw new ProviderError('DRAFT_ENCRYPTION_UNAVAILABLE', error.message);
        throw new ProviderError(
          'DRAFT_UNAVAILABLE',
          `The ${kind} draft could not be accessed or changed. Check the keychain and reopen the saved copy.`,
        );
      }
    });
  }
  reviewDraft(store: ReviewDrafts, request: ReviewDraftRequest) {
    return this.run(async () => {
      if (
        !(await this.load()).some(
          (account) => account.provider === 'github' && account.id === request.scope.accountId,
        )
      )
        throw new ProviderError('PROVIDER_ACCOUNT', 'This GitHub account is no longer connected.');
      try {
        return await store.request(request);
      } catch {
        throw new ProviderError(
          'DRAFT_UNAVAILABLE',
          'The review draft could not be accessed or changed. Check the keychain and reopen the saved copy.',
        );
      }
    });
  }
  pollingPolicy(id: string) {
    return this.run(async () => {
      const account = (await this.load()).find((account) => account.id === id);
      if (!account)
        throw new ProviderError(
          'PROVIDER_ACCOUNT',
          'This provider account is no longer connected.',
        );
      const { token } = await this.storedCredential(account);
      return providerPollingPolicySchema.parse(
        this.accountDriver(account.provider).pollingPolicy(account.origin, token),
      );
    });
  }
  bitbucketWorkspaces(id: string, page: number, signal?: AbortSignal) {
    return this.run(async () => {
      providerRepositoryPageNumberSchema.parse(page);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.workspaces(account.origin, token, page, signal);
    });
  }
  bitbucketRepositories(
    id: string,
    input: ProviderBitbucketRepositoriesOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketRepositoriesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.repositories(account.origin, token, options, signal);
    });
  }
  private async personalAccount(id: string, owner: string, signal?: AbortSignal) {
    const credentials = await this.authorize(id, signal);
    if (owner !== credentials.account.login)
      throw new ProviderError(
        'PROVIDER_ACCOUNT',
        'The account name has changed. Reopen Provider accounts.',
      );
    return credentials;
  }
  inspectRepository(id: string, input: PersonalRepositoryTarget, signal?: AbortSignal) {
    return this.run(async () => {
      const target = personalRepositoryTargetSchema.parse(input);
      const isPersonal = !target.namespaceKind || target.namespaceKind === 'personal';
      const { account, token } = isPersonal
        ? await this.personalAccount(id, target.owner, signal)
        : await this.authorize(id, signal);
      if (target.namespaceKind === 'organization' && account.provider !== 'github')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Organization repositories require a GitHub account.',
        );
      if (target.namespaceKind === 'group' && account.provider !== 'gitlab')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Group projects require a GitLab account.');
      return this.repositoryDriver(account).inspectRepository(
        account.origin,
        token,
        account.providerUserId,
        target,
        signal,
      );
    });
  }
  createRepository(id: string, input: ProviderCreateRepository, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerCreateRepositorySchema.parse(input);
      const isPersonal = !options.namespaceKind || options.namespaceKind === 'personal';
      const { account, token } = isPersonal
        ? await this.personalAccount(id, options.owner, signal)
        : await this.authorize(id, signal);
      if (options.namespaceKind === 'organization' && account.provider !== 'github')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Organization repositories require a GitHub account.',
        );
      if (options.namespaceKind === 'group' && account.provider !== 'gitlab')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Group projects require a GitLab account.');
      return this.repositoryDriver(account).createRepository(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  namespaces(id: string, page: number, signal?: AbortSignal) {
    return this.run(async () => {
      providerRepositoryPageNumberSchema.parse(page);
      const { account, token } = await this.authorize(id, signal);
      return this.repositoryDriver(account).namespaces(account.origin, token, page, signal);
    });
  }
  forkRepository(id: string, input: ProviderForkRepository, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerForkRepositorySchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.repositoryDriver(account).forkRepository(
        account.origin,
        token,
        account.login,
        options,
        signal,
      );
    });
  }
  uploadSshKey(
    id: string,
    titleInput: string,
    publicKey: string,
    fingerprintInput: string,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const title = sshKeyTitleSchema.parse(titleInput);
      const fingerprint = sshKeyFingerprintSchema.parse(fingerprintInput);
      const { account, token } = await this.authorize(id, signal);
      const uploaded =
        account.provider === 'bitbucket'
          ? await this.bitbucket.uploadSshKey(
              account.origin,
              token,
              account.providerUserId,
              title,
              publicKey,
              signal,
            )
          : account.provider === 'gitlab'
            ? await this.gitlab.uploadSshKey(account.origin, token, title, publicKey, signal)
            : await this.github.uploadSshKey(account.origin, token, title, publicKey, signal);
      return sshUploadedKeySchema.parse({
        id: uploaded.id,
        title: uploaded.title,
        fingerprint,
        provider: account.provider,
      });
    });
  }
  repositories(id: string, page: number, signal?: AbortSignal) {
    return this.run(async () => {
      providerRepositoryPageNumberSchema.parse(page);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider === 'bitbucket-dc')
        return this.bitbucketDc.repositories(account.origin, token, page, signal);
      if (account.provider === 'azure')
        return this.azure.repositories(account.origin, token, { page }, signal);
      return this.repositoryDriver(account).repositories(account.origin, token, page, signal);
    });
  }
  bitbucketDcProjects(id: string, page: number, signal?: AbortSignal) {
    return this.run(async () => {
      providerRepositoryPageNumberSchema.parse(page);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.projects(account.origin, token, page, signal);
    });
  }
  bitbucketDcRepositories(
    id: string,
    input: ProviderBitbucketDcRepositoriesOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketDcRepositoriesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.projectRepositories(account.origin, token, options, signal);
    });
  }
  private async authorizeAzure(id: string, signal?: AbortSignal) {
    const credentials = await this.authorize(id, signal);
    if (credentials.account.provider !== 'azure')
      throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose an Azure DevOps account.');
    return credentials;
  }
  azureProjects(id: string, page: number, signal?: AbortSignal) {
    return this.run(async () => {
      providerRepositoryPageNumberSchema.parse(page);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.projects(account.origin, token, page, signal);
    });
  }
  azureRepositories(id: string, input: ProviderAzureRepositoriesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureRepositoriesOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.repositories(account.origin, token, options, signal);
    });
  }
  azurePullRequests(id: string, input: ProviderAzurePullListOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullListOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullRequests(account.origin, token, options, signal);
    });
  }
  azurePullRequest(id: string, input: ProviderAzurePullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullRequest(account.origin, token, account.providerUserId, options, signal);
    });
  }
  azurePullIterations(id: string, input: ProviderAzurePullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullIterations(account.origin, token, options, signal);
    });
  }
  azurePullFiles(id: string, input: ProviderAzurePullFilesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullFiles(account.origin, token, options, signal);
    });
  }
  azurePullFileDiff(id: string, input: ProviderAzurePullFileDiffOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullFileDiffOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullFileDiff(account.origin, token, options, signal);
    });
  }
  azurePullThreads(id: string, input: ProviderAzurePullThreadsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullThreadsOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullThreads(account.origin, token, options, signal);
    });
  }
  azurePullStatuses(id: string, input: ProviderAzurePullStatusesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzurePullStatusesOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.pullStatuses(account.origin, token, options, signal);
    });
  }
  previewAzureThreadAction(id: string, input: ProviderAzureThreadIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureThreadIntentSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.previewThreadAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeAzureThreadAction(id: string, input: ProviderAzureThreadWrite, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureThreadWriteSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.writeThreadAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewAzurePullVote(id: string, input: ProviderAzureVoteIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureVoteIntentSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.previewPullVote(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  submitAzurePullVote(id: string, input: ProviderAzureVoteWrite, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureVoteWriteSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.submitPullVote(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewAzureCreatePull(id: string, input: ProviderAzureCreatePullIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureCreatePullIntentSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.previewCreatePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  createAzurePull(id: string, input: ProviderAzureCreatePullWrite, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureCreatePullWriteSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.createPull(account.origin, token, account.providerUserId, options, signal);
    });
  }
  previewAzureCompletePull(
    id: string,
    input: ProviderAzureCompletePullIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerAzureCompletePullIntentSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.previewCompletePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  completeAzurePull(id: string, input: ProviderAzureCompletePullWrite, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureCompletePullWriteSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.completePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  azureWorkItems(id: string, input: ProviderAzureWorkItemListOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureWorkItemListOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.workItems(account.origin, token, options, signal);
    });
  }
  azureWorkItem(id: string, input: ProviderAzureWorkItemOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerAzureWorkItemOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.workItem(account.origin, token, options, signal);
    });
  }
  azureWorkItemComments(
    id: string,
    input: ProviderAzureWorkItemCommentsOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerAzureWorkItemCommentsOptionsSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.workItemComments(account.origin, token, options, signal);
    });
  }
  previewAzureWorkItemComment(
    id: string,
    input: ProviderAzureWorkItemCommentIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerAzureWorkItemCommentIntentSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.previewWorkItemComment(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  createAzureWorkItemComment(
    id: string,
    input: ProviderAzureWorkItemCommentWrite,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerAzureWorkItemCommentWriteSchema.parse(input);
      const { account, token } = await this.authorizeAzure(id, signal);
      return this.azure.createWorkItemComment(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  async handleAzureRequest(request: AzureRequest, signal?: AbortSignal) {
    switch (request.method) {
      case 'providerAzureProjects':
        return {
          kind: 'providerAzureProjects' as const,
          page: await this.azureProjects(request.accountId, request.page, signal),
        };
      case 'providerAzureRepositories':
        return {
          kind: 'providerRepositories' as const,
          page: await this.azureRepositories(request.accountId, request.options, signal),
        };
      case 'providerAzurePullRequests':
        return {
          kind: 'providerAzurePullRequests' as const,
          page: await this.azurePullRequests(request.accountId, request.options, signal),
        };
      case 'providerAzurePullRequest':
        return {
          kind: 'providerAzurePullRequest' as const,
          pullRequest: await this.azurePullRequest(request.accountId, request.options, signal),
        };
      case 'providerAzurePullIterations':
        return {
          kind: 'providerAzurePullIterations' as const,
          iterations: await this.azurePullIterations(request.accountId, request.options, signal),
        };
      case 'providerAzurePullFiles':
        return {
          kind: 'providerAzurePullFiles' as const,
          page: await this.azurePullFiles(request.accountId, request.options, signal),
        };
      case 'providerAzurePullFileDiff':
        return {
          kind: 'providerAzurePullFileDiff' as const,
          diff: await this.azurePullFileDiff(request.accountId, request.options, signal),
        };
      case 'providerAzurePullThreads':
        return {
          kind: 'providerAzurePullThreads' as const,
          page: await this.azurePullThreads(request.accountId, request.options, signal),
        };
      case 'providerAzurePullStatuses':
        return {
          kind: 'providerAzurePullStatuses' as const,
          statuses: await this.azurePullStatuses(request.accountId, request.options, signal),
        };
      case 'providerAzurePullThreadPreview':
        return {
          kind: 'providerAzurePullThreadPreview' as const,
          preview: await this.previewAzureThreadAction(request.accountId, request.options, signal),
        };
      case 'providerAzurePullThreadWrite':
        return {
          kind: 'providerAzurePullThreadWritten' as const,
          result: await this.writeAzureThreadAction(request.accountId, request.options, signal),
        };
      case 'providerAzurePullVotePreview':
        return {
          kind: 'providerAzurePullVotePreview' as const,
          preview: await this.previewAzurePullVote(request.accountId, request.options, signal),
        };
      case 'providerAzurePullVoteWrite':
        return {
          kind: 'providerAzurePullVoteWritten' as const,
          reviewer: await this.submitAzurePullVote(request.accountId, request.options, signal),
        };
      case 'providerAzureCreatePullPreview':
        return {
          kind: 'providerAzureCreatePullPreview' as const,
          preview: await this.previewAzureCreatePull(request.accountId, request.options, signal),
        };
      case 'providerAzureCreatePull':
        return {
          kind: 'providerAzurePullCreated' as const,
          pullRequest: await this.createAzurePull(request.accountId, request.options, signal),
        };
      case 'providerAzureCompletePullPreview':
        return {
          kind: 'providerAzureCompletePullPreview' as const,
          preview: await this.previewAzureCompletePull(request.accountId, request.options, signal),
        };
      case 'providerAzureCompletePull':
        return {
          kind: 'providerAzurePullCompleted' as const,
          pullRequest: await this.completeAzurePull(request.accountId, request.options, signal),
        };
      case 'providerAzureWorkItems':
        return {
          kind: 'providerAzureWorkItems' as const,
          page: await this.azureWorkItems(request.accountId, request.options, signal),
        };
      case 'providerAzureWorkItem':
        return {
          kind: 'providerAzureWorkItem' as const,
          workItem: await this.azureWorkItem(request.accountId, request.options, signal),
        };
      case 'providerAzureWorkItemComments':
        return {
          kind: 'providerAzureWorkItemComments' as const,
          page: await this.azureWorkItemComments(request.accountId, request.options, signal),
        };
      case 'providerAzureWorkItemCommentPreview':
        return {
          kind: 'providerAzureWorkItemCommentPreview' as const,
          preview: await this.previewAzureWorkItemComment(
            request.accountId,
            request.options,
            signal,
          ),
        };
      case 'providerAzureWorkItemCommentWrite':
        return {
          kind: 'providerAzureWorkItemCommentWritten' as const,
          comment: await this.createAzureWorkItemComment(
            request.accountId,
            request.options,
            signal,
          ),
        };
    }
  }
  pullTemplates(id: string, input: ProviderPullTemplatesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullTemplatesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullTemplates(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  pullTemplate(id: string, input: ProviderPullTemplateOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullTemplateOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullTemplate(account.origin, token, options, signal);
    });
  }
  previewMerge(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).previewMerge(account.origin, token, options, signal);
    });
  }
  mergePull(id: string, input: ProviderMergePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).mergePull(account.origin, token, options, signal);
    });
  }
  previewPull(id: string, input: ProviderPullSource, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullSourceSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).previewPull(account.origin, token, options, signal);
    });
  }
  createPull(id: string, input: ProviderCreatePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerCreatePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).createPull(account.origin, token, options, signal);
    });
  }
  pullRequests(id: string, input: ProviderPullListOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullListOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider === 'azure')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Use Azure DevOps pull-request browsing for this account.',
        );
      const driver =
        account.provider === 'bitbucket-dc'
          ? this.bitbucketDc
          : account.provider === 'bitbucket'
            ? this.bitbucket
            : account.provider === 'gitlab'
              ? this.gitlab
              : this.github;
      return driver.pullRequests(account.origin, token, options, signal);
    });
  }
  bitbucketPullDiff(id: string, input: ProviderBitbucketDiffOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDiffOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullDiff(account.origin, token, options, signal);
    });
  }
  bitbucketPullMergeability(
    id: string,
    input: ProviderBitbucketMergeabilityOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketMergeabilityOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullMergeability(account.origin, token, options, signal);
    });
  }
  bitbucketPullStatuses(id: string, input: ProviderBitbucketStatusesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketStatusesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullStatuses(account.origin, token, options, signal);
    });
  }
  bitbucketPullComments(id: string, input: ProviderBitbucketCommentsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketCommentsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullComments(account.origin, token, options, signal);
    });
  }
  bitbucketPullFiles(id: string, input: ProviderBitbucketFilesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullFiles(account.origin, token, options, signal);
    });
  }
  bitbucketPullRequest(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.pullRequest(account.origin, token, options, signal);
    });
  }
  previewBitbucketComment(id: string, input: ProviderBitbucketCommentIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketCommentIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.previewCommentAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeBitbucketComment(id: string, input: ProviderWriteBitbucketComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteBitbucketCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.writeCommentAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketReview(id: string, input: ProviderBitbucketReviewIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketReviewIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.previewReview(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeBitbucketReview(id: string, input: ProviderWriteBitbucketReview, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteBitbucketReviewSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.writeReview(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketPull(id: string, input: ProviderBitbucketCreatePullIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketCreatePullIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.previewCreatePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  createBitbucketPull(id: string, input: ProviderBitbucketCreatePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketCreatePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.createPull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketMerge(id: string, input: ProviderBitbucketMergeIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketMergeIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.previewMerge(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  mergeBitbucketPull(id: string, input: ProviderBitbucketMergePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketMergePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.mergePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketIssueAction(
    id: string,
    input: ProviderBitbucketIssueIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketIssueIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.previewIssueAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeBitbucketIssue(id: string, input: ProviderWriteBitbucketIssue, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteBitbucketIssueSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Cloud account.');
      return this.bitbucket.writeIssue(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  bitbucketDcPullRequest(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.pullRequest(account.origin, token, options, signal);
    });
  }
  bitbucketDcPullFiles(id: string, input: ProviderBitbucketDcFilesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDcFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.pullFiles(account.origin, token, options, signal);
    });
  }
  bitbucketDcPullDiff(id: string, input: ProviderBitbucketDcDiffOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDcDiffOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.pullDiff(account.origin, token, options, signal);
    });
  }
  bitbucketDcPullComments(
    id: string,
    input: ProviderBitbucketDcCommentsOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketDcCommentsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.pullComments(account.origin, token, options, signal);
    });
  }
  bitbucketDcPullMergeability(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.pullMergeability(account.origin, token, options, signal);
    });
  }
  previewBitbucketDcComment(
    id: string,
    input: ProviderBitbucketDcCommentIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketDcCommentIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.previewCommentAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeBitbucketDcComment(
    id: string,
    input: ProviderWriteBitbucketDcComment,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerWriteBitbucketDcCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.writeCommentAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketDcReview(
    id: string,
    input: ProviderBitbucketDcReviewIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketDcReviewIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.previewReview(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeBitbucketDcReview(id: string, input: ProviderWriteBitbucketDcReview, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteBitbucketDcReviewSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.writeReview(
        account.origin,
        token,
        account.providerUserId,
        account.login,
        options,
        signal,
      );
    });
  }
  previewBitbucketDcPull(
    id: string,
    input: ProviderBitbucketDcCreatePullIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerBitbucketDcCreatePullIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.previewCreatePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  createBitbucketDcPull(id: string, input: ProviderBitbucketDcCreatePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDcCreatePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.createPull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewBitbucketDcMerge(id: string, input: ProviderBitbucketDcMergeIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDcMergeIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.previewMerge(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  mergeBitbucketDcPull(id: string, input: ProviderBitbucketDcMergePull, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerBitbucketDcMergePullSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'bitbucket-dc')
        throw new ProviderError('PROVIDER_UNSUPPORTED', 'Choose a Bitbucket Data Center account.');
      return this.bitbucketDc.mergePull(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  pullRequest(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullRequest(account.origin, token, options, signal);
    });
  }
  mergeRequest(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge requests.',
        );
      return this.gitlab.mergeRequest(account.origin, token, options, signal);
    });
  }
  mergeRequestFiles(id: string, input: ProviderMergeRequestFilesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeRequestFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge requests.',
        );
      return this.gitlab.mergeRequestFiles(account.origin, token, options, signal);
    });
  }
  mergeRequestVersions(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge-request diff versions.',
        );
      return this.gitlab.mergeRequestVersions(account.origin, token, options, signal);
    });
  }
  mergeRequestVersionFiles(
    id: string,
    input: ProviderMergeRequestVersionFilesOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerMergeRequestVersionFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge-request diff versions.',
        );
      return this.gitlab.mergeRequestVersionFiles(account.origin, token, options, signal);
    });
  }
  mergeRequestDiscussions(
    id: string,
    input: ProviderMergeRequestDiscussionsOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerMergeRequestDiscussionsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge requests.',
        );
      return this.gitlab.mergeRequestDiscussions(account.origin, token, options, signal);
    });
  }
  mergeRequestPipelines(id: string, input: ProviderMergePipelinesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergePipelinesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read pipelines.',
        );
      return this.gitlab.mergeRequestPipelines(account.origin, token, options, signal);
    });
  }
  mergeRequestPipelineJobs(
    id: string,
    input: ProviderMergePipelineJobsOptions,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerMergePipelineJobsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read pipelines.',
        );
      return this.gitlab.mergeRequestPipelineJobs(account.origin, token, options, signal);
    });
  }
  mergeRequestMergeState(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to merge requests.',
        );
      return this.gitlab.mergeRequestMergeState(account.origin, token, options, signal);
    });
  }
  previewMergeRequestMerge(
    id: string,
    input: ProviderMergeRequestMergeIntent,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerMergeRequestMergeIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to merge requests.',
        );
      return this.gitlab.previewMergeRequestMerge(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  mergeMergeRequest(id: string, input: ProviderMergeMergeRequest, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeMergeRequestSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to merge requests.',
        );
      return this.gitlab.mergeMergeRequest(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  mergeTemplates(id: string, input: ProviderPullTemplatesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullTemplatesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge-request templates.',
        );
      return this.gitlab.mergeTemplates(account.origin, token, options, signal);
    });
  }
  mergeTemplate(id: string, input: ProviderMergeTemplateOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeTemplateOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read merge-request templates.',
        );
      return this.gitlab.mergeTemplate(account.origin, token, options, signal);
    });
  }
  previewMergeCreation(id: string, input: ProviderMergeCreationIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeCreationIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to create merge requests.',
        );
      return this.gitlab.previewMergeCreation(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  createMergeRequest(id: string, input: ProviderCreateMergeRequest, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerCreateMergeRequestSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to create merge requests.',
        );
      return this.gitlab.createMergeRequest(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  mergeApprovals(id: string, input: ProviderPullOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to manage approvals.',
        );
      return this.gitlab.mergeApprovals(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewMergeApproval(id: string, input: ProviderMergeApprovalOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeApprovalOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to manage approvals.',
        );
      return this.gitlab.previewMergeApproval(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeMergeApproval(id: string, input: ProviderWriteMergeApproval, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteMergeApprovalSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to manage approvals.',
        );
      return this.gitlab.writeMergeApproval(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  previewMergeDiscussionAction(
    id: string,
    input: ProviderMergeDiscussionAction,
    signal?: AbortSignal,
  ) {
    return this.run(async () => {
      const options = providerMergeDiscussionActionSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to manage discussions.',
        );
      return this.gitlab.previewMergeDiscussionAction(account.origin, token, options, signal);
    });
  }
  writeMergeDiscussion(id: string, input: ProviderWriteMergeDiscussion, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteMergeDiscussionSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to manage discussions.',
        );
      return this.gitlab.writeMergeDiscussion(account.origin, token, options, signal);
    });
  }
  previewGitLabIssueAction(id: string, input: ProviderGitLabIssueIntent, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerGitLabIssueIntentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account for this issue action.',
        );
      return this.gitlab.previewIssueAction(
        account.origin,
        token,
        account.providerUserId,
        options,
        signal,
      );
    });
  }
  writeGitLabIssue(id: string, input: ProviderWriteGitLabIssue, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteGitLabIssueSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account for this issue action.',
        );
      return this.gitlab.writeIssue(account.origin, token, account.providerUserId, options, signal);
    });
  }
  issues(id: string, input: ProviderIssueListOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerIssueListOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider === 'bitbucket')
        return this.bitbucket.issues(account.origin, token, options, signal);
      return this.repositoryDriver(account).issues(account.origin, token, options, signal);
    });
  }
  issue(id: string, input: ProviderIssueOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerIssueOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider === 'bitbucket')
        return this.bitbucket.issue(account.origin, token, options, signal);
      return this.repositoryDriver(account).issue(account.origin, token, options, signal);
    });
  }
  issueComments(id: string, input: ProviderIssueCommentsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerIssueCommentsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider === 'bitbucket')
        return this.bitbucket.issueComments(account.origin, token, options, signal);
      return this.repositoryDriver(account).issueComments(account.origin, token, options, signal);
    });
  }
  issueTemplates(id: string, input: ProviderPullTemplatesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullTemplatesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read issue templates.',
        );
      return this.gitlab.issueTemplates(account.origin, token, options, signal);
    });
  }
  issueTemplate(id: string, input: ProviderMergeTemplateOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerMergeTemplateOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      if (account.provider !== 'gitlab')
        throw new ProviderError(
          'PROVIDER_UNSUPPORTED',
          'Choose a GitLab account to read issue templates.',
        );
      return this.gitlab.issueTemplate(account.origin, token, options, signal);
    });
  }
  editIssueComment(id: string, input: ProviderEditIssueComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerEditIssueCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.repositoryDriver(account).editIssueComment(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  deleteIssueComment(id: string, input: ProviderDeleteIssueComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerDeleteIssueCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.repositoryDriver(account).deleteIssueComment(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  writeIssue(id: string, input: ProviderWriteIssue, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerWriteIssueSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).writeIssue(account.origin, token, options, signal);
    });
  }
  previewIssueAction(id: string, input: ProviderIssueOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerIssueOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).previewIssueAction(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  pullChecks(id: string, input: ProviderPullChecksOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullChecksOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullChecks(account.origin, token, options, signal);
    });
  }
  pullFiles(id: string, input: ProviderPullFilesOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullFilesOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullFiles(account.origin, token, options, signal);
    });
  }
  createComment(id: string, input: ProviderCreateComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerCreateCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).createComment(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  editPullComment(id: string, input: ProviderEditPullComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerEditPullCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).editPullComment(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  deletePullComment(id: string, input: ProviderDeletePullComment, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerDeletePullCommentSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).deletePullComment(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  pullThreads(id: string, input: ProviderPullThreadsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullThreadsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullThreads(account.origin, token, options, signal);
    });
  }
  resolvePullThread(id: string, input: ProviderResolvePullThread, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerResolvePullThreadSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).resolvePullThread(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  pullMergeQueue(id: string, input: ProviderPullMergeQueueOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullMergeQueueOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullMergeQueue(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  enqueuePullRequest(id: string, input: ProviderEnqueuePullRequest, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerEnqueuePullRequestSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).enqueuePullRequest(
        account.origin,
        token,
        options,
        signal,
      );
    });
  }
  pullComments(id: string, input: ProviderPullReviewsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullReviewsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullComments(account.origin, token, options, signal);
    });
  }
  pullReviews(id: string, input: ProviderPullReviewsOptions, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerPullReviewsOptionsSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).pullReviews(account.origin, token, options, signal);
    });
  }
  submitReview(id: string, input: ProviderSubmitReview, signal?: AbortSignal) {
    return this.run(async () => {
      const options = providerSubmitReviewSchema.parse(input);
      const { account, token } = await this.authorize(id, signal);
      return this.collaborationDriver(account).submitReview(account.origin, token, options, signal);
    });
  }
  /** Internal main-process API; the result must never be returned to the renderer. */
  gitCredential(id: string, url: string, signal?: AbortSignal) {
    return this.run(async () => {
      const parsed = providerCloneUrlSchema.safeParse(url);
      if (!parsed.success)
        throw new ProviderError(
          'PROVIDER_CLONE_URL',
          'Choose a canonical HTTPS repository URL for this provider account.',
        );
      const candidate = (await this.load()).find((item) => item.id === id);
      if (!candidate)
        throw new ProviderError(
          'PROVIDER_ACCOUNT',
          'This provider account is no longer connected.',
        );
      if (candidate.provider === 'azure') {
        if (!providerAzureCloneUrlSchema.safeParse(parsed.data).success)
          throw new ProviderError(
            'PROVIDER_CLONE_URL',
            'Choose a canonical Azure DevOps HTTPS repository URL.',
          );
        const prefix = `${candidate.origin}/`;
        if (!parsed.data.startsWith(prefix))
          throw new ProviderError(
            'PROVIDER_CLONE_URL',
            'The repository URL does not match this Azure DevOps organization.',
          );
        const rest = parsed.data.slice(prefix.length).split('/');
        if (rest.length !== 3 || rest[1] !== '_git')
          throw new ProviderError(
            'PROVIDER_CLONE_URL',
            'The repository URL does not match this Azure DevOps organization.',
          );
      } else if (!parsed.data.endsWith('.git') || parsed.data.includes('/_git/')) {
        throw new ProviderError(
          'PROVIDER_CLONE_URL',
          'Choose a canonical HTTPS repository URL for this provider account.',
        );
      }
      const expectedOrigin =
        candidate.provider === 'azure' ? candidate.origin : new URL(parsed.data).origin;
      const { account, token } = await this.authorize(id, signal, expectedOrigin);
      const parts = new URL(parsed.data).pathname.split('/');
      if (account.provider === 'bitbucket-dc') {
        if (parts.length !== 4 || parts[1] !== 'scm')
          throw new ProviderError(
            'PROVIDER_CLONE_URL',
            'Choose a canonical Bitbucket Data Center HTTPS URL (/scm/PROJECT/repo.git).',
          );
      } else if (
        account.provider !== 'gitlab' &&
        account.provider !== 'azure' &&
        parts.length !== 3
      )
        throw new ProviderError(
          'PROVIDER_CLONE_URL',
          'Choose a repository URL with one workspace or owner and repository name.',
        );
      const credential = providerGitCredentialSchema.safeParse({
        url: parsed.data,
        username:
          account.provider === 'bitbucket'
            ? account.authentication === 'pkce'
              ? 'x-token-auth'
              : 'x-bitbucket-api-token-auth'
            : account.provider === 'azure'
              ? 'pat'
              : account.authentication === 'pkce'
                ? 'oauth2'
                : account.login,
        password: token,
      });
      if (!credential.success) throw new ProviderCredentialError('CREDENTIAL_INVALID');
      signal?.throwIfAborted();
      return credential.data;
    });
  }
  private async authorize(id: string, signal?: AbortSignal, origin?: string) {
    signal?.throwIfAborted();
    const accounts = await this.load();
    const index = accounts.findIndex((account) => account.id === id);
    const account = accounts[index];
    if (!account)
      throw new ProviderError('PROVIDER_ACCOUNT', 'This provider account is no longer connected.');
    if (origin !== undefined && origin !== account.origin)
      throw new ProviderError(
        'PROVIDER_CLONE_URL',
        'The repository URL does not match this provider account.',
      );
    const stored = await this.storedCredential(account);
    let credential = stored.credential;
    let rotated = false;
    if (credential?.expiresAt !== undefined && credential.expiresAt <= this.now() + 60000) {
      this.accountDriver(account.provider).clearReadCache();
      if ('provider' in credential && credential.provider === 'bitbucket') {
        credential = await this.bitbucketOAuth.refresh(credential, signal);
        // Bitbucket rotates refresh tokens immediately. Preserve the replacement before identity check.
        await this.vault.write(scope(account), JSON.stringify(credential));
      } else if ('redirectUri' in credential) {
        credential = await this.gitlabOAuth.refresh(account.origin, credential, signal);
        // GitLab invalidates the old refresh token immediately. Preserve the replacement
        // before another network read so an interrupted identity check is recoverable.
        await this.vault.write(scope(account), JSON.stringify(credential));
      } else {
        credential = await this.oauth.refresh(credential, signal);
        rotated = true;
      }
    }
    const identity = await this.accountDriver(account.provider).identity(
      account.origin,
      credential?.accessToken ?? stored.token,
      signal,
    );
    if (identity.id !== account.providerUserId)
      throw new ProviderError(
        'PROVIDER_ACCOUNT',
        'The authorization now identifies another account. Sign in again.',
      );
    signal?.throwIfAborted();
    if (rotated) await this.vault.write(scope(account), JSON.stringify(credential));
    const { expiresAt: _expiresAt, ...metadata } = account;
    accounts[index] = providerAccountSchema.parse({
      ...metadata,
      login: identity.login,
      ...(credential?.expiresAt ? { expiresAt: credential.expiresAt } : {}),
    });
    await this.save(accounts);
    return { accounts, account: accounts[index]!, token: credential?.accessToken ?? stored.token };
  }
  private async storedCredential(account: ProviderAccount) {
    const saved = await this.vault.read(scope(account));
    if (!saved) throw new ProviderCredentialError('CREDENTIAL_INVALID');
    let credential: GitHubCredential | GitLabCredential | BitbucketCredential | undefined;
    if (account.authentication) {
      try {
        credential = (
          account.authentication === 'pkce'
            ? account.provider === 'bitbucket'
              ? bitbucketCredentialSchema
              : gitlabCredentialSchema
            : githubCredentialSchema
        ).parse(JSON.parse(saved));
      } catch {
        throw new ProviderCredentialError('CREDENTIAL_INVALID');
      }
    }
    return { credential, token: credential?.accessToken ?? saved };
  }
  disconnect(id: string): Promise<ProviderAccounts> {
    return this.run(async () => {
      await this.cleanupTempFiles();
      const loaded = await this.loadWithRecovery(true);
      if (loaded.unreadable)
        throw new ProviderError(
          'PROVIDER_SETTINGS',
          'Provider account settings could not be read.',
        );
      const accounts = loaded.accounts;
      const account = accounts.find((item) => item.id === id);
      if (!account) {
        if (ACCOUNT_ID_PATTERN.test(id) && (await this.vault.listHashes()).includes(id)) {
          await this.vault.removeByHash(id);
          return this.buildAccountsState(accounts, {
            corruptRecovered: loaded.corruptRecovered,
          });
        }
        throw new ProviderError(
          'PROVIDER_ACCOUNT',
          'This provider account is no longer connected.',
        );
      }
      this.accountDriver(account.provider).clearReadCache();
      const accountScope = scope(account);
      if ((await this.vault.inspect(accountScope)) === 'corrupt')
        await this.vault.quarantineCorrupt(accountScope);
      else await this.vault.remove(accountScope);
      const remaining = accounts.filter((item) => item.id !== id);
      await this.save(remaining);
      await this.pruneOrphanedSecrets(remaining).catch(() => {});
      return this.buildAccountsState(remaining);
    });
  }
}
