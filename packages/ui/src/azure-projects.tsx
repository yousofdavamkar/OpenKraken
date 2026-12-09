import { useEffect, useId, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  encodeAzurePathSegment,
  type ProviderAzureProject,
  type ProviderRepository,
} from '@openkraken/ipc-contract';

export function AzureProjects({
  accountId,
  onSelect,
  onBrowseAll,
}: {
  accountId: string;
  onSelect: (project: ProviderAzureProject) => void;
  onBrowseAll?: () => void;
}) {
  const [projects, setProjects] = useState<ProviderAzureProject[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({ id, method: 'providerAzureProjects', accountId, page })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') setError(result.message);
        else if (result.kind === 'providerAzureProjects') {
          setProjects((current) => {
            const unique = new Map(
              (page === 1 ? [] : current).map((project) => [project.id, project]),
            );
            for (const project of result.page.projects) unique.set(project.id, project);
            return [...unique.values()];
          });
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        }
      })
      .catch(() => {
        if (alive) setError('Azure DevOps projects could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [accountId, page, attempt]);

  const search = query.trim().toLocaleLowerCase();
  const visible = projects.filter((project) =>
    `${project.name} ${project.description}`.toLocaleLowerCase().includes(search),
  );
  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 56,
    overscan: 3,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...(visible[active] ? [active] : [])])].sort(
        (a, b) => a - b,
      ),
  });
  const activate = (index: number) => {
    const bounded = Math.max(0, Math.min(index, visible.length - 1));
    setActive(bounded);
    virtual.scrollToIndex(bounded);
  };

  return (
    <section aria-label="Azure DevOps projects">
      {onBrowseAll && (
        <div className="dialog-actions">
          <button type="button" onClick={onBrowseAll}>
            Browse all organization repositories
          </button>
        </div>
      )}
      <label>
        Search loaded projects
        <input
          type="search"
          value={query}
          maxLength={1000}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            scroll.current?.scrollTo(0, 0);
          }}
        />
      </label>
      <p role="status">
        {projects.length} projects loaded · {visible.length} match{pending ? ' · Loading…' : ''}
      </p>
      <div
        ref={scroll}
        className="provider-repositories"
        role="listbox"
        aria-label="Projects"
        tabIndex={0}
        aria-activedescendant={visible[active] ? `${listId}-${visible[active].id}` : undefined}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') activate(active + 1);
          else if (event.key === 'ArrowUp') activate(active - 1);
          else if (event.key === 'Home') activate(0);
          else if (event.key === 'End') activate(visible.length - 1);
          else if (event.key === 'Enter' || event.key === ' ') {
            if (visible[active]) onSelect(visible[active]);
          } else return;
          event.preventDefault();
        }}
      >
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const project = visible[item.index]!;
            return (
              <div
                key={project.id}
                id={`${listId}-${project.id}`}
                role="option"
                aria-posinset={item.index + 1}
                aria-setsize={visible.length}
                aria-selected={item.index === active}
                aria-label={`Select project ${project.name}`}
                className="provider-repository"
                style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
                onClick={() => onSelect(project)}
              >
                <strong>{project.name}</strong>
                <span>
                  {project.visibility === 'public' ? 'Public' : 'Private'}
                  {project.description ? ` · ${project.description}` : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {!pending && !error && visible.length === 0 && (
        <p>
          {projects.length ? 'No loaded projects match.' : 'No projects available to this account.'}
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
            Retry projects
          </button>
        </p>
      )}
      {nextPage !== null && !error && (
        <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
          Load more projects
        </button>
      )}
      {limited && <p>Showing at most 10,000 projects.</p>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setProjects([]);
          setNextPage(null);
          setLimited(false);
          setPage(1);
          setAttempt((value) => value + 1);
          setActive(0);
          scroll.current?.scrollTo(0, 0);
        }}
      >
        Refresh projects
      </button>
      <p>Choose a project to browse. Search covers loaded projects. Use arrow keys and Enter.</p>
    </section>
  );
}

function AzureRepositoryPages({
  accountId,
  project,
  onSelect,
}: {
  accountId: string;
  project?: ProviderAzureProject;
  onSelect: (repository: ProviderRepository) => void;
}) {
  const [repositories, setRepositories] = useState<ProviderRepository[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limited, setLimited] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const id = crypto.randomUUID();
    let alive = true;
    setPending(true);
    setError('');
    void window.openkraken
      .request({
        id,
        method: 'providerAzureRepositories',
        accountId,
        options: { ...(project ? { project } : {}), page },
      })
      .then((result) => {
        if (!alive) return;
        if (result.kind === 'error') setError(result.message);
        else if (result.kind === 'providerRepositories') {
          setRepositories((current) => {
            const unique = new Map((page === 1 ? [] : current).map((repo) => [repo.id, repo]));
            for (const repo of result.page.repositories) unique.set(repo.id, repo);
            return [...unique.values()];
          });
          setNextPage(result.page.nextPage);
          setLimited(result.page.limited);
        }
      })
      .catch(() => {
        if (alive) setError('Azure DevOps repositories could not be loaded.');
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
      void window.openkraken.cancel(id);
    };
  }, [accountId, project, page, attempt]);

  const search = query.trim().toLocaleLowerCase();
  const visible = repositories.filter((repo) =>
    `${repo.owner}/${repo.name} ${repo.description}`.toLocaleLowerCase().includes(search),
  );
  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 56,
    overscan: 3,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...(visible[active] ? [active] : [])])].sort(
        (a, b) => a - b,
      ),
  });
  const activate = (index: number) => {
    const bounded = Math.max(0, Math.min(index, visible.length - 1));
    setActive(bounded);
    virtual.scrollToIndex(bounded);
  };

  return (
    <section aria-label="Azure DevOps repositories">
      <label>
        Search loaded repositories
        <input
          type="search"
          value={query}
          maxLength={1000}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            scroll.current?.scrollTo(0, 0);
          }}
        />
      </label>
      <p role="status">
        {repositories.length} repositories loaded · {visible.length} match
        {pending ? ' · Loading…' : ''}
      </p>
      <div
        ref={scroll}
        className="provider-repositories"
        role="listbox"
        aria-label="Repositories"
        tabIndex={0}
        aria-activedescendant={visible[active] ? `${listId}-${visible[active].id}` : undefined}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') activate(active + 1);
          else if (event.key === 'ArrowUp') activate(active - 1);
          else if (event.key === 'Home') activate(0);
          else if (event.key === 'End') activate(visible.length - 1);
          else if (event.key === 'Enter' || event.key === ' ') {
            if (visible[active]) onSelect(visible[active]);
          } else return;
          event.preventDefault();
        }}
      >
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => {
            const repo = visible[item.index]!;
            return (
              <div
                key={repo.id}
                id={`${listId}-${repo.id}`}
                role="option"
                aria-posinset={item.index + 1}
                aria-setsize={visible.length}
                aria-selected={item.index === active}
                aria-label={`Select ${repo.owner}/${repo.name}`}
                className="provider-repository"
                style={{ position: 'absolute', top: item.start, height: item.size, width: '100%' }}
                onClick={() => onSelect(repo)}
              >
                <strong>
                  {repo.owner}/{repo.name}
                </strong>
                <span>
                  {repo.private ? 'Private' : 'Public'}
                  {repo.archived ? ' · Disabled' : ''}
                  {repo.description ? ` · ${repo.description}` : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {!pending && !error && visible.length === 0 && (
        <p>
          {repositories.length ? 'No loaded repositories match.' : 'No Git repositories available.'}
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" disabled={pending} onClick={() => setAttempt((value) => value + 1)}>
            Retry repositories
          </button>
        </p>
      )}
      {nextPage !== null && !error && (
        <button type="button" disabled={pending} onClick={() => setPage(nextPage)}>
          Load more repositories
        </button>
      )}
      {limited && <p>Showing at most 10,000 repositories.</p>}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setRepositories([]);
          setNextPage(null);
          setPage(1);
          setAttempt((value) => value + 1);
          setActive(0);
          scroll.current?.scrollTo(0, 0);
        }}
      >
        Refresh repositories
      </button>
      <p>Search covers loaded repositories. Use arrow keys in the list and Enter to choose.</p>
    </section>
  );
}

export function AzureRepositories({
  accountId,
  origin,
  collaboration,
  onSelect,
}: {
  accountId: string;
  origin: string;
  collaboration?: 'pulls' | 'issues';
  onSelect: (repository: ProviderRepository) => void;
}) {
  const [scope, setScope] = useState<'projects' | 'all' | ProviderAzureProject>('projects');

  if (collaboration === 'issues') {
    return (
      <AzureProjects
        accountId={accountId}
        onSelect={(project) =>
          onSelect({
            id: project.id,
            owner: project.name,
            name: project.name,
            description: project.description,
            private: project.visibility !== 'public',
            visibility: project.visibility,
            archived: false,
            cloneUrl: `${origin}/${encodeAzurePathSegment(project.name)}/_git/${encodeAzurePathSegment(project.name)}`,
          })
        }
      />
    );
  }

  if (scope === 'projects') {
    return (
      <AzureProjects
        accountId={accountId}
        onSelect={(project) => setScope(project)}
        onBrowseAll={() => setScope('all')}
      />
    );
  }

  return (
    <>
      <p>{scope === 'all' ? 'Scope: All organization repositories' : `Project: ${scope.name}`}</p>
      <button type="button" onClick={() => setScope('projects')}>
        Change project
      </button>
      <AzureRepositoryPages
        key={scope === 'all' ? 'all' : `${scope.id}/${scope.name}`}
        accountId={accountId}
        project={scope === 'all' ? undefined : scope}
        onSelect={onSelect}
      />
    </>
  );
}
