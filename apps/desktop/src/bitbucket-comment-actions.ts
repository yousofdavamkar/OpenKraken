import { createHash } from 'node:crypto';
import {
  bitbucketPatchLines,
  providerBitbucketCommentIntentSchema,
  providerBitbucketCommentPreviewSchema,
  providerBitbucketCommentWrittenSchema,
  providerWriteBitbucketCommentSchema,
  type ProviderBitbucketCommentIntent,
  type ProviderBitbucketInlineTarget,
  type ProviderWriteBitbucketComment,
} from '@openkraken/ipc-contract';
import { parseBitbucketComment } from './bitbucket-comments.js';
import { loadBitbucketDiff } from './bitbucket-files.js';
import { loadBitbucketPull, type BitbucketRead } from './bitbucket-pulls.js';
import type { BitbucketWrite } from './bitbucket-response.js';
import { ProviderError } from './provider-error.js';

type Redirect = (endpoint: string) => Promise<string>;
type TextRead = (endpoint: string) => Promise<string>;

export function resolveBitbucketInlineSnippet(
  diffText: string,
  target: ProviderBitbucketInlineTarget,
) {
  const anchors = bitbucketPatchLines(diffText);
  if (!anchors.size) return null;
  const entries = [...anchors.entries()];
  const findLine = (oldLine: number | null, newLine: number | null) =>
    entries.find(([, entry]) => {
      if (oldLine !== null && newLine !== null)
        return entry.oldLine === oldLine && entry.newLine === newLine;
      if (oldLine !== null) return entry.oldLine === oldLine;
      return entry.newLine === newLine;
    });
  const endMatch = findLine(target.oldLine, target.newLine);
  if (!endMatch) return null;
  const hasStart =
    (target.oldStart !== undefined && target.oldStart !== null) ||
    (target.newStart !== undefined && target.newStart !== null);
  if (!hasStart) return endMatch[1].text;
  const startMatch = findLine(target.oldStart ?? null, target.newStart ?? null);
  if (!startMatch || startMatch[0] > endMatch[0]) return null;
  return entries
    .filter(([row]) => row >= startMatch[0] && row <= endMatch[0])
    .map(([, entry]) => entry.text)
    .join('\n');
}

export async function previewBitbucketCommentAction(
  read: BitbucketRead,
  redirect: Redirect,
  text: TextRead,
  userId: string,
  input: ProviderBitbucketCommentIntent,
) {
  const intent = providerBitbucketCommentIntentSchema.parse(input);
  const pullRequest = await loadBitbucketPull(read, {
    repository: intent.repository,
    number: intent.number,
  });
  if (pullRequest.repositoryId !== intent.repositoryId)
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The pull-request repository changed. Refresh pull-request details before continuing.',
    );
  const path = `${intent.repository.owner}/${intent.repository.name}`;
  let targetComment = null;
  if (intent.action === 'reply' || intent.action === 'edit' || intent.action === 'delete') {
    const commentId = intent.action === 'reply' ? intent.parentId : intent.commentId;
    targetComment = await read(
      `repositories/${path}/pullrequests/${intent.number}/comments/${commentId}`,
      (value) => {
        const parsed = parseBitbucketComment(value, {
          number: intent.number,
          repositoryId: intent.repositoryId,
          path,
        });
        if (parsed.id !== commentId)
          throw new ProviderError('PROVIDER_RESPONSE', 'Bitbucket returned another comment.');
        return parsed;
      },
    );
    if (targetComment.deleted)
      throw new ProviderError(
        'PROVIDER_COMMENT_STATE',
        'Deleted comments cannot receive replies, edits or deletion.',
      );
    if (
      (intent.action === 'edit' || intent.action === 'delete') &&
      targetComment.author?.id !== userId
    )
      throw new ProviderError(
        'PROVIDER_COMMENT_PERMISSION',
        'Only your own comments can be edited or deleted.',
      );
  }
  let inline = null;
  if (intent.action === 'inline') {
    const diff = await loadBitbucketDiff(read, redirect, text, {
      repository: intent.repository,
      number: intent.number,
      revision: intent.revision,
      page: intent.page,
      path: intent.inline.path,
    });
    if (!diff.text || diff.truncated)
      throw new ProviderError(
        'PROVIDER_COMMENT_TARGET',
        'A complete text diff is required for inline comments. Refresh files before commenting.',
      );
    const snippet = resolveBitbucketInlineSnippet(diff.text, intent.inline);
    if (snippet === null)
      throw new ProviderError(
        'PROVIDER_COMMENT_TARGET',
        'The selected line is not present in the current diff. Select a line again.',
      );
    const latest = await loadBitbucketPull(read, {
      repository: intent.repository,
      number: intent.number,
    });
    if (
      latest.repositoryId !== pullRequest.repositoryId ||
      JSON.stringify(latest.source) !== JSON.stringify(pullRequest.source) ||
      JSON.stringify(latest.destination) !== JSON.stringify(pullRequest.destination)
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The pull-request comparison changed while reviewing this line. Review again.',
      );
    inline = { target: intent.inline, text: snippet };
  }
  const revision = createHash('sha256')
    .update(JSON.stringify({ userId, intent, pullRequest, targetComment, inline }))
    .digest('hex');
  return providerBitbucketCommentPreviewSchema.parse({
    pullRequest,
    targetComment,
    inline,
    revision,
  });
}

export async function writeBitbucketCommentAction(
  read: BitbucketRead,
  redirect: Redirect,
  text: TextRead,
  write: BitbucketWrite,
  userId: string,
  input: ProviderWriteBitbucketComment,
) {
  const { intent, revision } = providerWriteBitbucketCommentSchema.parse(input);
  const current = await previewBitbucketCommentAction(read, redirect, text, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_COMMENT',
      'The pull request, target comment or draft changed. Review the action again before submitting.',
    );
  const path = `${intent.repository.owner}/${intent.repository.name}`;
  const endpoint = `repositories/${path}/pullrequests/${intent.number}/comments`;
  const context = {
    number: intent.number,
    repositoryId: intent.repositoryId,
    path,
  };
  if (intent.action === 'delete') {
    return write(
      `${endpoint}/${intent.commentId}`,
      'DELETE',
      undefined,
      () =>
        providerBitbucketCommentWrittenSchema.parse({
          kind: 'deleted',
          commentId: intent.commentId,
        }),
      [200, 204],
    );
  }
  if (intent.action === 'edit') {
    return write(
      `${endpoint}/${intent.commentId}`,
      'PUT',
      { content: { raw: intent.body } },
      (value) => {
        const comment = parseBitbucketComment(value, context);
        if (comment.id !== intent.commentId || comment.deleted || comment.body !== intent.body)
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Bitbucket did not acknowledge the edited comment.',
          );
        return providerBitbucketCommentWrittenSchema.parse({ kind: 'updated', comment });
      },
      [200],
    );
  }
  const payload =
    intent.action === 'reply'
      ? { content: { raw: intent.body }, parent: { id: intent.parentId } }
      : intent.action === 'inline'
        ? {
            content: { raw: intent.body },
            inline: {
              path: intent.inline.path,
              ...(intent.inline.oldLine !== null ? { from: intent.inline.oldLine } : {}),
              ...(intent.inline.newLine !== null ? { to: intent.inline.newLine } : {}),
              ...(intent.inline.oldStart !== undefined && intent.inline.oldStart !== null
                ? { start_from: intent.inline.oldStart }
                : {}),
              ...(intent.inline.newStart !== undefined && intent.inline.newStart !== null
                ? { start_to: intent.inline.newStart }
                : {}),
            },
          }
        : { content: { raw: intent.body } };
  return write(
    endpoint,
    'POST',
    payload,
    (value) => {
      const comment = parseBitbucketComment(value, context);
      if (
        comment.deleted ||
        comment.body !== intent.body ||
        (intent.action === 'reply' && comment.parentId !== intent.parentId) ||
        (intent.action === 'comment' && (comment.parentId !== null || comment.inline !== null)) ||
        (intent.action === 'inline' && comment.inline?.path !== intent.inline.path)
      )
        throw new ProviderError(
          'PROVIDER_RESPONSE',
          'Bitbucket returned an unexpected comment response.',
        );
      return providerBitbucketCommentWrittenSchema.parse({ kind: 'created', comment });
    },
    [200, 201],
  );
}
