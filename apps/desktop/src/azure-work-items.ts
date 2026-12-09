import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  encodeAzurePathSegment,
  providerAzureOriginSchema,
  providerAzureWorkItemCommentIntentSchema,
  providerAzureWorkItemCommentPreviewSchema,
  providerAzureWorkItemCommentSchema,
  providerAzureWorkItemCommentsOptionsSchema,
  providerAzureWorkItemCommentsPageSchema,
  providerAzureWorkItemCommentWriteSchema,
  providerAzureWorkItemDetailsSchema,
  providerAzureWorkItemListOptionsSchema,
  providerAzureWorkItemOptionsSchema,
  providerAzureWorkItemPageSchema,
  providerAzureWorkItemSummarySchema,
  type ProviderAzureWorkItemCommentIntent,
  type ProviderAzureWorkItemCommentsOptions,
  type ProviderAzureWorkItemCommentWrite,
  type ProviderAzureWorkItemListOptions,
  type ProviderAzureWorkItemOptions,
} from '@openkraken/ipc-contract';
import { normalizeAzureDate, type AzureReadJson, type AzureWriteJson } from './azure-pulls.js';
import { ProviderError } from './provider-error.js';

export type AzureReadPostJson = <T>(
  pathAndQuery: string,
  body: unknown,
  parse: (data: unknown, headers: Headers) => T,
  options?: { maxBytes?: number },
) => Promise<T>;

const positiveInt = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nonNegInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

const workItemFieldsParam = [
  'System.Id',
  'System.Title',
  'System.WorkItemType',
  'System.State',
  'System.AssignedTo',
  'System.CreatedBy',
  'System.CreatedDate',
  'System.ChangedDate',
  'System.Description',
  'System.Tags',
].join(',');

/** Convert Azure DevOps HTML/rich-text work item fields to safe bounded plain text. */
export function azureHtmlToPlainText(value: string): string {
  const withoutBlocks = value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '');
  const decoded = withoutBlocks
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return decoded.length > 262144 ? decoded.slice(0, 262144) : decoded;
}

const rawPersonFieldSchema = z
  .union([z.string().min(1).max(255), z.object({ displayName: z.string().min(1).max(255) })])
  .nullish();

function extractDisplayName(value: z.infer<typeof rawPersonFieldSchema>): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.displayName;
}

const rawWorkItemSchema = z.object({
  id: positiveInt,
  rev: nonNegInt.nullish(),
  fields: z.object({
    'System.Title': z.string().min(1).max(4096),
    'System.WorkItemType': z.string().min(1).max(255),
    'System.State': z.string().min(1).max(255),
    'System.AssignedTo': rawPersonFieldSchema,
    'System.CreatedBy': rawPersonFieldSchema,
    'System.CreatedDate': z.string().min(1).max(128).nullish(),
    'System.ChangedDate': z.string().min(1).max(128).nullish(),
    'System.Description': z.string().max(524288).nullish(),
    'System.Tags': z.string().max(4096).nullish(),
  }),
});

function workItemWebUrl(origin: string, project: string, id: number): string {
  const base = providerAzureOriginSchema.parse(origin);
  return `${base}/${encodeAzurePathSegment(project)}/_workitems/edit/${id}`;
}

function toWorkItemSummary(
  raw: z.infer<typeof rawWorkItemSchema>,
  origin: string,
  project: string,
) {
  const f = raw.fields;
  const tags = (f['System.Tags'] ?? '')
    .split(';')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, 100);
  return providerAzureWorkItemSummarySchema.parse({
    id: raw.id,
    rev: raw.rev ?? 0,
    title: f['System.Title'],
    workItemType: f['System.WorkItemType'],
    state: f['System.State'],
    assignedTo: extractDisplayName(f['System.AssignedTo']),
    createdBy: extractDisplayName(f['System.CreatedBy']),
    createdAt: f['System.CreatedDate'] ? normalizeAzureDate(f['System.CreatedDate']) : null,
    changedAt: f['System.ChangedDate'] ? normalizeAzureDate(f['System.ChangedDate']) : null,
    tags,
    url: workItemWebUrl(origin, project, raw.id),
  });
}

function toWorkItemDetails(
  raw: z.infer<typeof rawWorkItemSchema>,
  origin: string,
  project: string,
) {
  return providerAzureWorkItemDetailsSchema.parse({
    ...toWorkItemSummary(raw, origin, project),
    description: azureHtmlToPlainText(raw.fields['System.Description'] ?? ''),
  });
}

const wiqlQueries: Record<ProviderAzureWorkItemListOptions['state'], string> = {
  open: "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Done', 'Resolved', 'Removed', 'Completed') ORDER BY [System.ChangedDate] DESC",
  closed:
    "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] IN ('Closed', 'Done', 'Resolved', 'Completed') ORDER BY [System.ChangedDate] DESC",
  all: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
};

export async function loadAzureWorkItems(
  read: AzureReadJson,
  readPost: AzureReadPostJson,
  origin: string,
  input: ProviderAzureWorkItemListOptions,
) {
  const options = providerAzureWorkItemListOptionsSchema.parse(input);
  const projectSegment = encodeAzurePathSegment(options.project);
  const wiql = await readPost(
    `/${projectSegment}/_apis/wit/wiql?api-version=7.1&$top=200`,
    { query: wiqlQueries[options.state] },
    (data) =>
      z
        .object({
          workItems: z.array(z.object({ id: positiveInt })).max(200),
        })
        .parse(data),
  );

  const pageSize = 50;
  const start = (options.page - 1) * pageSize;
  const sliceIds = wiql.workItems.slice(start, start + pageSize).map((item) => item.id);
  if (!sliceIds.length)
    return providerAzureWorkItemPageSchema.parse({
      workItems: [],
      nextPage: null,
      limited: false,
    });

  const batch = await read(
    `/${projectSegment}/_apis/wit/workitems?ids=${sliceIds.join(',')}&fields=${workItemFieldsParam}&api-version=7.1`,
    (data) => z.object({ value: z.array(rawWorkItemSchema).max(100) }).parse(data),
  );
  const byId = new Map<number, z.infer<typeof rawWorkItemSchema>>();
  for (const item of batch.value) {
    if (byId.has(item.id))
      throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned duplicate work items.');
    byId.set(item.id, item);
  }
  const workItems = sliceIds
    .map((id) => byId.get(id))
    .filter((item): item is z.infer<typeof rawWorkItemSchema> => item !== undefined)
    .map((item) => toWorkItemSummary(item, origin, options.project));

  const hasMore = start + pageSize < wiql.workItems.length;
  return providerAzureWorkItemPageSchema.parse({
    workItems,
    nextPage: hasMore && options.page < 4 ? options.page + 1 : null,
    limited: wiql.workItems.length === 200 && !hasMore,
  });
}

export async function loadAzureWorkItem(
  read: AzureReadJson,
  origin: string,
  input: ProviderAzureWorkItemOptions,
) {
  const options = providerAzureWorkItemOptionsSchema.parse(input);
  const projectSegment = encodeAzurePathSegment(options.project);
  return read(
    `/${projectSegment}/_apis/wit/workitems/${options.id}?fields=${workItemFieldsParam}&api-version=7.1`,
    (data) => {
      const raw = rawWorkItemSchema.parse(data);
      if (raw.id !== options.id)
        throw new ProviderError('PROVIDER_RESPONSE', 'Azure DevOps returned another work item.');
      return toWorkItemDetails(raw, origin, options.project);
    },
  );
}

const rawWorkItemCommentSchema = z.object({
  id: positiveInt,
  workItemId: positiveInt.optional(),
  text: z.string().max(524288).nullish(),
  createdBy: rawPersonFieldSchema,
  createdDate: z.string().min(1).max(128).nullish(),
  modifiedDate: z.string().min(1).max(128).nullish(),
});

function toWorkItemComment(
  raw: z.infer<typeof rawWorkItemCommentSchema>,
  expectedWorkItemId: number,
) {
  if (raw.workItemId !== undefined && raw.workItemId !== expectedWorkItemId)
    throw new ProviderError(
      'PROVIDER_RESPONSE',
      'Azure DevOps returned a comment for another work item.',
    );
  return providerAzureWorkItemCommentSchema.parse({
    id: raw.id,
    workItemId: raw.workItemId ?? expectedWorkItemId,
    author: extractDisplayName(raw.createdBy),
    text: azureHtmlToPlainText(raw.text ?? ''),
    createdAt: raw.createdDate ? normalizeAzureDate(raw.createdDate) : null,
    modifiedAt: raw.modifiedDate ? normalizeAzureDate(raw.modifiedDate) : null,
  });
}

export async function loadAzureWorkItemComments(
  read: AzureReadJson,
  input: ProviderAzureWorkItemCommentsOptions,
) {
  const options = providerAzureWorkItemCommentsOptionsSchema.parse(input);
  const projectSegment = encodeAzurePathSegment(options.project);
  return read(
    `/${projectSegment}/_apis/wit/workItems/${options.id}/comments?api-version=7.1-preview.4&$top=200`,
    (data) => {
      const parsed = z
        .object({
          totalCount: nonNegInt.optional(),
          count: nonNegInt.optional(),
          comments: z.array(rawWorkItemCommentSchema).max(200),
        })
        .parse(data);
      const seen = new Set<number>();
      const all = parsed.comments.map((comment) => {
        if (seen.has(comment.id))
          throw new ProviderError(
            'PROVIDER_RESPONSE',
            'Azure DevOps returned duplicate work-item comments.',
          );
        seen.add(comment.id);
        return toWorkItemComment(comment, options.id);
      });
      const pageSize = 50;
      const start = (options.page - 1) * pageSize;
      const slice = all.slice(start, start + pageSize);
      const hasMore = start + pageSize < all.length;
      const totalCount = parsed.totalCount ?? all.length;
      return providerAzureWorkItemCommentsPageSchema.parse({
        comments: slice,
        totalCount,
        nextPage: hasMore && options.page < 4 ? options.page + 1 : null,
        limited: totalCount > all.length && !hasMore,
      });
    },
  );
}

export async function previewAzureWorkItemComment(
  read: AzureReadJson,
  origin: string,
  userId: string,
  input: ProviderAzureWorkItemCommentIntent,
) {
  const intent = providerAzureWorkItemCommentIntentSchema.parse(input);
  const workItem = await loadAzureWorkItem(read, origin, {
    project: intent.project,
    id: intent.id,
  });
  const revision = createHash('sha256')
    .update(JSON.stringify({ origin, userId, intent, workItem }))
    .digest('hex');
  return providerAzureWorkItemCommentPreviewSchema.parse({ workItem, revision });
}

export async function createAzureWorkItemComment(
  read: AzureReadJson,
  write: AzureWriteJson,
  origin: string,
  userId: string,
  input: ProviderAzureWorkItemCommentWrite,
) {
  const { intent, revision } = providerAzureWorkItemCommentWriteSchema.parse(input);
  const current = await previewAzureWorkItemComment(read, origin, userId, intent);
  if (current.revision !== revision)
    throw new ProviderError(
      'STALE_PROVIDER_ISSUE',
      'This work item changed while reviewing your comment. Review again before posting.',
    );
  const projectSegment = encodeAzurePathSegment(intent.project);
  return write(
    `/${projectSegment}/_apis/wit/workItems/${intent.id}/comments?api-version=7.1-preview.4`,
    'POST',
    { text: intent.body },
    (data) => toWorkItemComment(rawWorkItemCommentSchema.parse(data), intent.id),
    { expectedStatuses: [200, 201] },
  );
}
