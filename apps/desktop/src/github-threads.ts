import { z } from 'zod';
import type { Octokit } from '@octokit/rest';
import {
  providerPullThreadIdSchema,
  providerPullThreadSchema,
  providerPullThreadsPageSchema,
  type ProviderPullThreadsOptions,
  type ProviderResolvePullThread,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';

const threadsQuery = `query OpenKrakenPullThreads($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          isResolved
          isOutdated
          resolvedBy { login }
          comments(first: 1) { nodes { databaseId } }
        }
      }
    }
  }
}`;

const threadNodeQuery = `query OpenKrakenPullThread($threadId: ID!) {
  node(id: $threadId) {
    ... on PullRequestReviewThread {
      id
      isResolved
      isOutdated
      resolvedBy { login }
      comments(first: 1) { nodes { databaseId } }
      pullRequest {
        number
        repository {
          owner { login }
          name
        }
      }
    }
  }
}`;

const resolveMutation = `mutation OpenKrakenResolveReviewThread($threadId: ID!) {
  resolveReviewThread(input: { threadId: $threadId }) {
    thread {
      id
      isResolved
      isOutdated
      resolvedBy { login }
      comments(first: 1) { nodes { databaseId } }
    }
  }
}`;

const unresolveMutation = `mutation OpenKrakenUnresolveReviewThread($threadId: ID!) {
  unresolveReviewThread(input: { threadId: $threadId }) {
    thread {
      id
      isResolved
      isOutdated
      resolvedBy { login }
      comments(first: 1) { nodes { databaseId } }
    }
  }
}`;

const threadFields = z.object({
  id: providerPullThreadIdSchema,
  isResolved: z.boolean(),
  isOutdated: z.boolean().optional(),
  resolvedBy: z
    .object({ login: z.string().min(1).max(255) })
    .nullable()
    .optional(),
  comments: z.object({
    nodes: z.array(z.object({ databaseId: z.number().int().positive().nullable() })).max(1),
  }),
});

const listEnvelope = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviewThreads: z.object({
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullable(),
          }),
          nodes: z.array(threadFields).max(100),
        }),
      }),
    }),
  }),
});

const nodeEnvelope = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({
    node: threadFields
      .extend({
        pullRequest: z.object({
          number: z.number().int().positive(),
          repository: z.object({
            owner: z.object({ login: z.string().min(1).max(255) }),
            name: z.string().min(1).max(255),
          }),
        }),
      })
      .nullable(),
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

function toThread(node: z.infer<typeof threadFields>) {
  const rootCommentId = node.comments.nodes[0]?.databaseId;
  if (!rootCommentId) return null;
  return providerPullThreadSchema.parse({
    id: node.id,
    rootCommentId,
    resolved: node.isResolved,
    outdated: node.isOutdated ?? false,
    resolvedBy: node.resolvedBy?.login ?? null,
  });
}

export async function loadPullThreads(
  client: Octokit,
  headers: Record<string, string>,
  host: string,
  options: ProviderPullThreadsOptions,
) {
  const { data } = await client.request('POST {url}', {
    url: graphqlUrl(host),
    headers,
    query: threadsQuery,
    variables: {
      owner: options.repository.owner,
      name: options.repository.name,
      number: options.number,
      after: options.after,
    },
  });
  const parsed = listEnvelope.safeParse(data);
  const invalid = () =>
    new ProviderError(
      'PROVIDER_RESPONSE',
      'Review thread resolution state could not be read. Check account permissions and retry.',
    );
  if (!parsed.success) throw invalid();
  const reviewThreads = parsed.data.data.repository.pullRequest.reviewThreads;
  if (
    reviewThreads.pageInfo.hasNextPage &&
    (!reviewThreads.nodes.length ||
      !reviewThreads.pageInfo.endCursor ||
      reviewThreads.pageInfo.endCursor === options.after)
  )
    throw invalid();
  const threads = reviewThreads.nodes
    .map(toThread)
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  const result = providerPullThreadsPageSchema.safeParse({
    threads,
    nextCursor: reviewThreads.pageInfo.hasNextPage ? reviewThreads.pageInfo.endCursor : null,
  });
  if (!result.success) throw invalid();
  return result.data;
}

export async function inspectPullThread(
  client: Octokit,
  headers: Record<string, string>,
  host: string,
  options: ProviderResolvePullThread,
) {
  const { data } = await client.request('POST {url}', {
    url: graphqlUrl(host),
    headers,
    query: threadNodeQuery,
    variables: { threadId: options.threadId },
  });
  const parsed = nodeEnvelope.safeParse(data);
  if (!parsed.success)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'The review thread could not be inspected. Refresh comments and try again.',
    );
  const node = parsed.data.data.node;
  if (
    !node ||
    node.id !== options.threadId ||
    node.pullRequest.number !== options.number ||
    node.pullRequest.repository.owner.login.toLowerCase() !==
      options.repository.owner.toLowerCase() ||
    node.pullRequest.repository.name.toLowerCase() !== options.repository.name.toLowerCase()
  )
    throw new ProviderError(
      'PROVIDER_THREAD_TARGET',
      'The selected review thread does not belong to this pull request. Refresh comments before retrying.',
    );
  if (node.isResolved === options.resolved)
    throw new ProviderError(
      'PROVIDER_THREAD_STATE',
      options.resolved
        ? 'This review thread is already resolved. Refresh thread states.'
        : 'This review thread is already unresolved. Refresh thread states.',
    );
  const thread = toThread(node);
  if (!thread)
    throw new ProviderError(
      'PROVIDER_THREAD_TARGET',
      'The selected review thread no longer has a root comment.',
    );
  return thread;
}

export async function mutatePullThreadResolution(
  client: Octokit,
  headers: Record<string, string>,
  host: string,
  options: ProviderResolvePullThread,
) {
  try {
    const { data } = await client.request('POST {url}', {
      url: graphqlUrl(host),
      headers,
      query: options.resolved ? resolveMutation : unresolveMutation,
      variables: { threadId: options.threadId },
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
          'PROVIDER_THREAD_REJECTED',
          'GitHub rejected the thread resolution update. Check repository permissions and refresh comments.',
        );
      throw new ProviderError(
        'PROVIDER_WRITE_UNCERTAIN',
        'GitHub may have updated this thread. Refresh thread states before trying again.',
      );
    }
    const key = options.resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
    const parsed = z
      .object({
        data: z.object({
          [key]: z.object({
            thread: threadFields,
          }),
        }),
      })
      .safeParse(data);
    if (!parsed.success) throw new Error('Unexpected thread resolution acknowledgment');
    const updated = toThread(parsed.data.data[key]!.thread);
    if (!updated || updated.id !== options.threadId || updated.resolved !== options.resolved)
      throw new Error('Unexpected thread resolution acknowledgment');
    return updated;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const status =
      typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
    if ([400, 401, 403, 404, 422, 429].includes(status))
      throw new ProviderError(
        'PROVIDER_THREAD_REJECTED',
        'GitHub rejected the thread resolution update. Check repository permissions and refresh comments.',
      );
    throw new ProviderError(
      'PROVIDER_WRITE_UNCERTAIN',
      'GitHub may have updated this thread. Refresh thread states before trying again.',
    );
  }
}
