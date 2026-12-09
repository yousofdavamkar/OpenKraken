import { MergeRequests } from '@gitbeaker/rest';
import { z } from 'zod';
import {
  providerMergeRequestFilesOptionsSchema,
  providerMergeRequestFilesPageSchema,
  providerMergeRequestVersionFilesOptionsSchema,
  providerMergeRequestVersionFilesSchema,
  providerMergeRequestVersionSchema,
  providerMergeRequestVersionsSchema,
  providerPullOptionsSchema,
  type ProviderMergeRequestFilesOptions,
  type ProviderMergeRequestVersionFilesOptions,
  type ProviderPullOptions,
} from '@openkraken/ipc-contract';
import { loadMergeRequest, type GitLabRead } from './gitlab-merges.js';
import { ProviderError } from './provider-error.js';

const oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const integer = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.string().datetime({ offset: true });

const fileSchema = z
  .object({
    old_path: z.string().min(1).max(4096),
    new_path: z.string().min(1).max(4096),
    a_mode: z.string().regex(/^(?:0|[0-7]{6})$/),
    b_mode: z.string().regex(/^(?:0|[0-7]{6})$/),
    new_file: z.boolean(),
    renamed_file: z.boolean(),
    deleted_file: z.boolean(),
    generated_file: z.boolean().optional(),
    collapsed: z.boolean().optional(),
    too_large: z.boolean().optional(),
    diff: z.string().nullish(),
  })
  .refine(
    (file) => Number(file.new_file) + Number(file.renamed_file) + Number(file.deleted_file) <= 1,
  );

const versionSchema = z.object({
  id: integer,
  head_commit_sha: oid,
  base_commit_sha: oid,
  start_commit_sha: oid,
  created_at: date,
  state: z.string().min(1).max(64),
  real_size: z.string().max(32).nullish(),
});

function mapFile(file: z.infer<typeof fileSchema>) {
  return {
    path: file.new_path,
    previousPath: file.old_path === file.new_path ? null : file.old_path,
    status: (file.new_file
      ? 'added'
      : file.deleted_file
        ? 'removed'
        : file.renamed_file
          ? 'renamed'
          : 'modified') as 'added' | 'removed' | 'modified' | 'renamed',
    oldMode: file.a_mode,
    newMode: file.b_mode,
    generated: file.generated_file ?? null,
    collapsed: file.collapsed ?? null,
    tooLarge: file.too_large ?? null,
    patch: file.diff ? file.diff.slice(0, 262144) : null,
    patchTruncated: (file.diff?.length ?? 0) > 262144,
  };
}

function mapVersion(version: z.infer<typeof versionSchema>) {
  return providerMergeRequestVersionSchema.parse({
    id: version.id,
    head: version.head_commit_sha,
    base: version.base_commit_sha,
    start: version.start_commit_sha,
    createdAt: version.created_at,
    state: version.state,
    realSize: version.real_size ?? null,
  });
}

export async function loadMergeRequestFiles(
  read: GitLabRead,
  origin: string,
  input: ProviderMergeRequestFilesOptions,
) {
  const options = providerMergeRequestFilesOptionsSchema.parse(input);
  const check = async () => {
    const current = await loadMergeRequest(read, origin, {
      repository: options.repository,
      number: options.number,
    });
    const revision = current.diffRefs;
    if (
      !revision ||
      revision.base !== options.revision.base ||
      revision.head !== options.revision.head ||
      revision.start !== options.revision.start ||
      (current.source.sha !== null && current.source.sha !== revision.head)
    )
      throw new ProviderError(
        'STALE_PROVIDER_MERGE',
        'The merge-request diff changed or is still being prepared. Refresh details before loading files.',
      );
    return current.target.projectId;
  };
  const project = await check();
  const result = await read(
    `projects/${project}/merge_requests/${options.number}/diffs`,
    async (client) => {
      const data = z
        .array(fileSchema)
        .max(100)
        .parse(
          await new MergeRequests(client).allDiffs(Number(project), options.number, {
            page: options.page,
            perPage: 100,
            maxPages: 1,
            pagination: 'offset',
          }),
        );
      return providerMergeRequestFilesPageSchema.parse({
        files: data.map(mapFile),
        nextPage: data.length === 100 && options.page < 30 ? options.page + 1 : null,
        limited: data.length === 100 && options.page === 30,
      });
    },
  );
  if ((await check()) !== project)
    throw new ProviderError(
      'STALE_PROVIDER_MERGE',
      'The merge-request project changed. Choose the repository again.',
    );
  return result;
}

export async function loadMergeRequestVersions(
  read: GitLabRead,
  origin: string,
  input: ProviderPullOptions,
) {
  const options = providerPullOptionsSchema.parse(input);
  const merge = await loadMergeRequest(read, origin, options);
  const project = merge.target.projectId;
  return read(`projects/${project}/merge_requests/${options.number}/versions`, async (client) => {
    const data = z
      .array(versionSchema)
      .max(100)
      .parse(await new MergeRequests(client).allDiffVersions(Number(project), options.number));
    if (new Set(data.map((entry) => entry.id)).size !== data.length)
      throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned duplicate diff versions.');
    return providerMergeRequestVersionsSchema.parse({
      versions: data.map(mapVersion),
    });
  });
}

export async function loadMergeRequestVersionFiles(
  read: GitLabRead,
  origin: string,
  input: ProviderMergeRequestVersionFilesOptions,
) {
  const options = providerMergeRequestVersionFilesOptionsSchema.parse(input);
  const merge = await loadMergeRequest(read, origin, {
    repository: options.repository,
    number: options.number,
  });
  const project = merge.target.projectId;
  return read(
    `projects/${project}/merge_requests/${options.number}/versions/${options.versionId}`,
    async (client) => {
      const data = versionSchema
        .extend({ diffs: z.array(fileSchema).max(1000) })
        .parse(
          await new MergeRequests(client).showDiffVersion(
            Number(project),
            options.number,
            options.versionId,
          ),
        );
      if (data.id !== options.versionId)
        throw new ProviderError('PROVIDER_RESPONSE', 'GitLab returned another diff version.');
      return providerMergeRequestVersionFilesSchema.parse({
        version: mapVersion(data),
        files: data.diffs.map(mapFile),
      });
    },
  );
}
