import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  providerBitbucketIdSchema,
  providerBitbucketReviewIntentSchema,
  providerBitbucketReviewPreviewSchema,
  providerBitbucketReviewWrittenSchema,
  providerWriteBitbucketReviewSchema,
  type ProviderBitbucketPullDetails,
  type ProviderBitbucketReviewIntent,
  type ProviderWriteBitbucketReview,
} from '@openkraken/ipc-contract';
import { loadBitbucketPull, type BitbucketRead } from './bitbucket-pulls.js';
import type { BitbucketWrite } from './bitbucket-response.js';
import { ProviderError } from './provider-error.js';

const participantResponseSchema = z.object({
  user: z
    .object({
      uuid: providerBitbucketIdSchema,
      display_name: z.string().min(1).max(255),
    })
    .nullish(),
  approved: z.boolean(),
  state: z.enum(['approved', 'changes_requested']).nullish(),
});

function reviewStateForUser(
  pullRequest: ProviderBitbucketPullDetails,
  userId: string,
): 'approved' | 'changes_requested' | 'none' {
  const entry = pullRequest.participants?.find((item) => item.user?.id === userId);
  if (!entry) return 'none';
  if (entry.approved || entry.state === 'approved') return 'approved';
  if (entry.state === 'changes_requested') return 'changes_requested';
  return 'none';
}

export async function previewBitbucketReview(
  read: BitbucketRead,
  userId: string,
  input: ProviderBitbucketReviewIntent,
) {
  const intent = providerBitbucketReviewIntentSchema.parse(input);
  const pullRequest = await loadBitbucketPull(read, {
    repository: intent.repository,
    number: intent.number,
  });
  if (
    pullRequest.repositoryId !== intent.repositoryId ||
    pullRequest.source.commit !== intent.sourceCommit
  )
    throw new ProviderError(
      'STALE_PROVIDER_APPROVAL',
      'The pull request or source commit changed. Refresh details before reviewing again.',
    );
  if (pullRequest.state !== 'open')
    throw new ProviderError(
      'PROVIDER_APPROVAL_STATE',
      'Only open pull requests can receive review state changes.',
    );
  const currentState = reviewStateForUser(pullRequest, userId);
  if (
    (intent.action === 'approve' && currentState === 'approved') ||
    (intent.action === 'unapprove' && currentState !== 'approved') ||
    (intent.action === 'request_changes' && currentState === 'changes_requested') ||
    (intent.action === 'remove_change_request' && currentState !== 'changes_requested')
  )
    throw new ProviderError(
      'PROVIDER_APPROVAL_STATE',
      'Your review state does not allow this transition. Refresh details and try again.',
    );
  const revision = createHash('sha256')
    .update(JSON.stringify({ userId, intent, pullRequest, currentState }))
    .digest('hex');
  return providerBitbucketReviewPreviewSchema.parse({ pullRequest, currentState, revision });
}

export async function writeBitbucketReview(
  read: BitbucketRead,
  write: BitbucketWrite,
  userId: string,
  input: ProviderWriteBitbucketReview,
) {
  const { intent, revision } = providerWriteBitbucketReviewSchema.parse(input);
  const current = await previewBitbucketReview(read, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_APPROVAL',
      'The pull-request review state changed. Review again before submitting.',
    );
  const path = `${intent.repository.owner}/${intent.repository.name}`;
  const isApprove = intent.action === 'approve' || intent.action === 'unapprove';
  const method =
    intent.action === 'approve' || intent.action === 'request_changes' ? 'POST' : 'DELETE';
  const endpoint = `repositories/${path}/pullrequests/${intent.number}/${isApprove ? 'approve' : 'request-changes'}`;
  const result = await write(
    endpoint,
    method,
    undefined,
    (value) => {
      if (method === 'DELETE') {
        return {
          action: intent.action,
          approved: false,
          state: null as 'approved' | 'changes_requested' | null,
        };
      }
      const data = participantResponseSchema.parse(value);
      if (data.user && data.user.uuid !== userId)
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned another participant for this review action.',
        );
      if (intent.action === 'approve' && !data.approved)
        throw new ProviderError('PROVIDER_RESPONSE', 'Bitbucket did not acknowledge approval.');
      if (intent.action === 'request_changes' && data.state !== 'changes_requested')
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket did not acknowledge the change request.',
        );
      return {
        action: intent.action,
        approved: data.approved,
        state: data.state ?? (data.approved ? 'approved' : null),
      };
    },
    method === 'DELETE' ? [200, 204] : [200, 201],
  );
  // Best-effort detail refresh after confirmed write; never turn a confirmed write uncertain.
  const pullRequest = await loadBitbucketPull(read, {
    repository: intent.repository,
    number: intent.number,
  }).catch(() => null);
  return providerBitbucketReviewWrittenSchema.parse({ ...result, pullRequest });
}
