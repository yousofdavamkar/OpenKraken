import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  providerBitbucketCommitSchema,
  providerBitbucketCreatePullIntentSchema,
  providerBitbucketCreatePullPreviewSchema,
  providerBitbucketCreatePullSchema,
  providerBranchNameSchema,
  type ProviderBitbucketCreatePull,
  type ProviderBitbucketCreatePullIntent,
} from '@openkraken/ipc-contract';
import {
  parseBitbucketPullDetails,
  parseBitbucketPullSummary,
  resolveBitbucketRepository,
  type BitbucketRead,
} from './bitbucket-pulls.js';
import type { BitbucketWrite } from './bitbucket-response.js';
import { ProviderError } from './provider-error.js';

const branchSchema = z.object({
  name: providerBranchNameSchema,
  target: z.object({ hash: providerBitbucketCommitSchema }),
});

async function resolveBranch(read: BitbucketRead, fullName: string, name: string) {
  return read(`repositories/${fullName}/refs/branches/${encodeURIComponent(name)}`, (value) => {
    const data = branchSchema.parse(value);
    if (data.name !== name)
      throw new ProviderError('PROVIDER_RESPONSE', 'Bitbucket returned another branch.');
    return data.target.hash;
  });
}

export async function previewBitbucketCreatePull(
  read: BitbucketRead,
  userId: string,
  input: ProviderBitbucketCreatePullIntent,
) {
  const intent = providerBitbucketCreatePullIntentSchema.parse(input);
  const sourceRepo = await resolveBitbucketRepository(read, intent.source);
  const targetRepo = await resolveBitbucketRepository(read, intent.repository);
  if (sourceRepo.uuid === targetRepo.uuid && intent.head === intent.base)
    throw new ProviderError('PROVIDER_PULL_EMPTY', 'Choose different source and target branches.');
  const head = await resolveBranch(read, sourceRepo.full_name, intent.head);
  const base = await resolveBranch(read, targetRepo.full_name, intent.base);
  if (head === base)
    throw new ProviderError(
      'PROVIDER_PULL_EMPTY',
      'The branches point to the same commit. Push changes or choose different branches.',
    );
  const revision = createHash('sha256')
    .update(JSON.stringify({ userId, intent, sourceRepo, targetRepo, head, base }))
    .digest('hex');
  return providerBitbucketCreatePullPreviewSchema.parse({
    head,
    base,
    sourceRepositoryId: sourceRepo.uuid,
    targetRepositoryId: targetRepo.uuid,
    revision,
  });
}

export async function createBitbucketPull(
  read: BitbucketRead,
  write: BitbucketWrite,
  userId: string,
  input: ProviderBitbucketCreatePull,
) {
  const options = providerBitbucketCreatePullSchema.parse(input);
  const current = await previewBitbucketCreatePull(read, userId, options.intent);
  if (current.revision !== options.revision)
    throw new ProviderError(
      'STALE_PROVIDER_CREATION',
      'The draft, repositories or branch commits changed. Preview the pull request again.',
    );
  const { intent } = options;
  const targetPath = `${intent.repository.owner}/${intent.repository.name}`;
  const sourcePath = `${intent.source.owner}/${intent.source.name}`;
  const targetRepo = { uuid: current.targetRepositoryId, full_name: targetPath };
  const payload = {
    title: intent.title,
    description: intent.body,
    source: {
      branch: { name: intent.head },
      ...(current.sourceRepositoryId !== current.targetRepositoryId
        ? { repository: { full_name: sourcePath } }
        : {}),
    },
    destination: {
      branch: { name: intent.base },
    },
    close_source_branch: intent.closeSourceBranch,
    draft: intent.draft,
  };
  return write(
    `repositories/${targetPath}/pullrequests`,
    'POST',
    payload,
    (value) => {
      const details = parseBitbucketPullDetails(value, targetRepo);
      if (
        details.state !== 'open' ||
        details.title !== intent.title ||
        details.draft !== intent.draft ||
        details.source.branch !== intent.head ||
        details.destination.branch !== intent.base ||
        (details.source.repository && details.source.repository.id !== current.sourceRepositoryId)
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned a different pull request. Check existing pull requests before retrying.',
        );
      return parseBitbucketPullSummary(value, targetRepo);
    },
    [200, 201],
  );
}
