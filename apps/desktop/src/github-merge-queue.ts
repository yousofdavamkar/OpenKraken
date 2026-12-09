import { z } from 'zod';
import type { Octokit } from '@octokit/rest';
import {
  oidSchema,
  providerBranchNameSchema,
  providerMergeQueueEntrySchema,
  providerPullMergeQueueStateSchema,
  providerPullThreadIdSchema,
  type ProviderEnqueuePullRequest,
  type ProviderPullMergeQueueOptions,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';

const mergeQueueQuery = `query OpenKrakenPullMergeQueue($owner: String!, $name: String!, $number: Int!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    mergeQueue(branch: $branch) {
      id
      entries(first: 1) {
        totalCount
      }
    }
    pullRequest(number: $number) {
      id
      headRefOid
      baseRefName
      state
      isDraft
      mergeable
      mergeStateStatus
      autoMergeRequest {
        enabledAt
        mergeMethod
      }
      mergeQueueEntry {
        id
        position
        state
        estimatedTimeToMerge
        enqueuedAt
      }
    }
  }
}`;

const enqueueMutation = `mutation OpenKrakenEnqueuePullRequest($pullRequestId: ID!, $expectedHeadOid: GitObjectID!, $jump: Boolean) {
  enqueuePullRequest(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid, jump: $jump }) {
    mergeQueueEntry {
      id
      position
      state
      estimatedTimeToMerge
      enqueuedAt
    }
  }
}`;

const entryNodeSchema = z.object({
  id: providerPullThreadIdSchema,
  position: z.number().int().nonnegative().nullable().optional(),
  state: z.string().min(1).max(64),
  estimatedTimeToMerge: z.number().int().nonnegative().nullable().optional(),
  enqueuedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const queryEnvelope = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({
    repository: z.object({
      mergeQueue: z
        .object({
          id: z.string().min(1).max(256),
          entries: z.object({ totalCount: z.number().int().nonnegative() }).nullable().optional(),
        })
        .nullable(),
      pullRequest: z.object({
        id: providerPullThreadIdSchema,
        headRefOid: oidSchema,
        baseRefName: providerBranchNameSchema,
        state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
        isDraft: z.boolean(),
        mergeable: z.string().nullable().optional(),
        mergeStateStatus: z.string().min(1).max(64).optional(),
        autoMergeRequest: z
          .object({
            enabledAt: z.string().datetime({ offset: true }).nullable().optional(),
            mergeMethod: z.string().min(1).max(32).nullable().optional(),
          })
          .nullable()
          .optional(),
        mergeQueueEntry: entryNodeSchema.nullable().optional(),
      }),
    }),
  }),
});

const graphqlErrorEnvelope = z.object({
  errors: z
    .array(
      z.object({
        type: z.string().optional(),
        message: z.string().optional(),
      }),
    )
    .min(1),
});

function graphqlUrl(host: string) {
  return host === 'https://github.com' ? 'https://api.github.com/graphql' : `${host}/api/graphql`;
}

function parseEntry(raw: z.infer<typeof entryNodeSchema>) {
  return providerMergeQueueEntrySchema.parse({
    id: raw.id,
    position: raw.position ?? null,
    state: raw.state,
    estimatedTimeToMerge: raw.estimatedTimeToMerge ?? null,
    enqueuedAt: raw.enqueuedAt ?? null,
  });
}

export async function loadPullMergeQueue(
  client: Octokit,
  headers: Record<string, string>,
  host: string,
  options: ProviderPullMergeQueueOptions,
) {
  const { data } = await client.request('POST {url}', {
    url: graphqlUrl(host),
    headers,
    query: mergeQueueQuery,
    variables: {
      owner: options.repository.owner,
      name: options.repository.name,
      number: options.number,
      branch: options.baseRef,
    },
  });
  const parsed = queryEnvelope.safeParse(data);
  if (!parsed.success)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Merge queue state could not be read. Check account permissions and provider support.',
    );
  const { mergeQueue, pullRequest } = parsed.data.data.repository;
  if (pullRequest.headRefOid !== options.head || pullRequest.baseRefName !== options.baseRef)
    throw new ProviderError(
      'STALE_PROVIDER_PULL',
      'The pull-request commits or target branch changed. Refresh the merge preview before checking the merge queue.',
    );
  const entry = pullRequest.mergeQueueEntry ? parseEntry(pullRequest.mergeQueueEntry) : null;
  const queueAvailable = mergeQueue !== null;
  const eligible =
    queueAvailable &&
    pullRequest.state === 'OPEN' &&
    !pullRequest.isDraft &&
    entry === null &&
    pullRequest.mergeable !== 'CONFLICTING';
  const result = providerPullMergeQueueStateSchema.safeParse({
    pullRequestId: pullRequest.id,
    head: pullRequest.headRefOid,
    baseRef: pullRequest.baseRefName,
    state: pullRequest.state,
    draft: pullRequest.isDraft,
    mergeStateStatus: pullRequest.mergeStateStatus ?? 'UNKNOWN',
    queueAvailable,
    queueEntriesCount: mergeQueue?.entries?.totalCount ?? null,
    autoMerge: pullRequest.autoMergeRequest
      ? {
          enabledAt: pullRequest.autoMergeRequest.enabledAt ?? null,
          mergeMethod: pullRequest.autoMergeRequest.mergeMethod ?? null,
        }
      : null,
    entry,
    eligible,
  });
  if (!result.success)
    throw new ProviderError('PROVIDER_RESPONSE', 'GitHub returned invalid merge queue metadata.');
  return result.data;
}

export async function mutateEnqueuePullRequest(
  client: Octokit,
  headers: Record<string, string>,
  host: string,
  pullRequestId: string,
  options: ProviderEnqueuePullRequest,
) {
  try {
    const { data } = await client.request('POST {url}', {
      url: graphqlUrl(host),
      headers,
      query: enqueueMutation,
      variables: {
        pullRequestId,
        expectedHeadOid: options.head,
        ...(options.jump !== undefined ? { jump: options.jump } : {}),
      },
    });
    const gqlErrors = graphqlErrorEnvelope.safeParse(data);
    if (gqlErrors.success) {
      const types = gqlErrors.data.errors.map((entry) => entry.type ?? '');
      if (
        types.some((type) =>
          ['FORBIDDEN', 'NOT_FOUND', 'UNPROCESSABLE', 'INSUFFICIENT_SCOPES'].includes(type),
        )
      )
        throw new ProviderError(
          'PROVIDER_MERGE_QUEUE_REJECTED',
          'GitHub rejected adding this pull request to the merge queue. Check required reviews, checks and permissions.',
        );
      throw new ProviderError(
        'PROVIDER_WRITE_UNCERTAIN',
        'GitHub may have added this pull request to the merge queue. Check the merge queue status before trying again.',
      );
    }
    const parsed = z
      .object({
        data: z.object({
          enqueuePullRequest: z.object({
            mergeQueueEntry: entryNodeSchema,
          }),
        }),
      })
      .safeParse(data);
    if (!parsed.success) throw new Error('Unexpected merge queue acknowledgment');
    return parseEntry(parsed.data.data.enqueuePullRequest.mergeQueueEntry);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const status =
      typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
    if ([400, 401, 403, 404, 422, 429].includes(status))
      throw new ProviderError(
        'PROVIDER_MERGE_QUEUE_REJECTED',
        'GitHub rejected adding this pull request to the merge queue. Check required reviews, checks and permissions.',
      );
    throw new ProviderError(
      'PROVIDER_WRITE_UNCERTAIN',
      'GitHub may have added this pull request to the merge queue. Check the merge queue status before trying again.',
    );
  }
}
