import { createHash } from 'node:crypto';
import {
  providerBitbucketMergeIntentSchema,
  providerBitbucketMergePreviewSchema,
  providerBitbucketMergePullSchema,
  providerBitbucketMergedSchema,
  type ProviderBitbucketMergeIntent,
  type ProviderBitbucketMergePull,
} from '@openkraken/ipc-contract';
import { loadBitbucketMergeability } from './bitbucket-mergeability.js';
import {
  loadBitbucketPull,
  parseBitbucketPullDetails,
  parseBitbucketPullSummary,
  type BitbucketRead,
} from './bitbucket-pulls.js';
import type { BitbucketWrite } from './bitbucket-response.js';
import { ProviderError } from './provider-error.js';

export async function previewBitbucketMerge(
  read: BitbucketRead,
  userId: string,
  input: ProviderBitbucketMergeIntent,
) {
  const intent = providerBitbucketMergeIntentSchema.parse(input);
  const pullRequest = await loadBitbucketPull(read, {
    repository: intent.repository,
    number: intent.number,
  });
  if (
    pullRequest.repositoryId !== intent.repositoryId ||
    pullRequest.source.commit !== intent.sourceCommit ||
    pullRequest.destination.commit !== intent.destinationCommit
  )
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull-request comparison changed. Refresh pull-request details before merging.',
    );
  if (pullRequest.state !== 'open')
    throw new ProviderError('PROVIDER_MERGE_STATE', 'This pull request is no longer open.');
  if (pullRequest.draft)
    throw new ProviderError('PROVIDER_MERGE_STATE', 'Draft pull requests cannot be merged.');
  if (pullRequest.queued)
    throw new ProviderError(
      'PROVIDER_MERGE_STATE',
      'This pull request is already queued for merge. Manage it on Bitbucket.',
    );
  const checks = await loadBitbucketMergeability(read, {
    repository: intent.repository,
    number: intent.number,
    repositoryId: pullRequest.repositoryId,
    source: pullRequest.source,
    destination: pullRequest.destination,
  });
  const blocking = checks.find(
    (check) => check.blocking && check.status !== 'PASSED' && check.status !== 'SKIPPED',
  );
  if (blocking)
    throw new ProviderError(
      'PROVIDER_MERGE_STATE',
      `Bitbucket merge check blocked merge (${blocking.name ?? blocking.type}: ${blocking.status.toLowerCase()}). Resolve it and refresh.`,
    );
  const latest = await loadBitbucketPull(read, {
    repository: intent.repository,
    number: intent.number,
  });
  if (
    latest.repositoryId !== pullRequest.repositoryId ||
    latest.state !== pullRequest.state ||
    latest.draft !== pullRequest.draft ||
    latest.queued !== pullRequest.queued ||
    JSON.stringify(latest.source) !== JSON.stringify(pullRequest.source) ||
    JSON.stringify(latest.destination) !== JSON.stringify(pullRequest.destination)
  )
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull request changed while loading merge checks. Review again.',
    );
  const revision = createHash('sha256')
    .update(JSON.stringify({ userId, intent, pullRequest: latest, checks }))
    .digest('hex');
  return providerBitbucketMergePreviewSchema.parse({ pullRequest: latest, checks, revision });
}

export async function mergeBitbucketPull(
  read: BitbucketRead,
  write: BitbucketWrite,
  userId: string,
  input: ProviderBitbucketMergePull,
) {
  const options = providerBitbucketMergePullSchema.parse(input);
  const current = await previewBitbucketMerge(read, userId, options.intent);
  if (current.revision !== options.revision)
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull request, merge checks or merge options changed. Review again before merging.',
    );
  const { intent } = options;
  const path = `${intent.repository.owner}/${intent.repository.name}`;
  const repo = { uuid: current.pullRequest.repositoryId, full_name: path };
  const payload = {
    type: 'pullrequest',
    merge_strategy: intent.strategy,
    close_source_branch: intent.closeSourceBranch,
    ...(intent.message !== undefined ? { message: intent.message } : {}),
  };
  return write(
    `repositories/${path}/pullrequests/${intent.number}/merge`,
    'POST',
    payload,
    (value) => {
      const details = parseBitbucketPullDetails(value, repo, intent.number);
      if (details.state !== 'merged')
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket did not acknowledge this direct merge. Check the pull request before retrying.',
        );
      return providerBitbucketMergedSchema.parse({
        pullRequest: parseBitbucketPullSummary(value, repo),
        mergeCommit: details.mergeCommit,
      });
    },
    // Bitbucket returns 200 on direct merge completion; 202 async task is treated as uncertain.
    [200],
  );
}
