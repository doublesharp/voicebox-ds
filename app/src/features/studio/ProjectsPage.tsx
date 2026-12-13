import { Link, useNavigate } from '@tanstack/react-router';
import {
  BookOpen,
  ChevronRight,
  Ellipsis,
  FileArchive,
  FolderOpen,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useServerStore } from '@/stores/serverStore';
import { CreatorStart, EpubImport, type Format, formats } from './CreatorStart';
import { type LegacyStory, StudioClient } from './client';
import { splitScriptWithChapters } from './domain';
import { StorageCleanupDialog } from './StorageCleanupDialog';
import { errorMessage } from './session';
import type { StudioProject, StudioProjectSummary } from './types';
import { Field, StudioButton } from './ui';
import './studio.css';

export function ProjectsPage() {
  const serverUrl = useServerStore((state) => state.serverUrl);
  const client = useMemo(() => new StudioClient(serverUrl), [serverUrl]);
  const navigate = useNavigate();
  const [projects, setProjects] = useState<StudioProjectSummary[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('recent');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [stories, setStories] = useState<LegacyStory[]>([]);
  const [storiesLoading, setStoriesLoading] = useState(false);
  const [storyId, setStoryId] = useState('');
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const scriptBox = useRef<HTMLTextAreaElement>(null);
  const [script, setScript] = useState('');
  const [format, setFormat] = useState<Format>('audio');
  const [bookPending, setBookPending] = useState(false);
  const [language, setLanguage] = useState('en');
  const archiveInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const desktopCreateButton = useRef<HTMLButtonElement>(null);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof document !== 'undefined')
      setToolbarTarget(document.getElementById('desktop-toolbar-context-actions'));
  }, []);
  const epoch = useRef(0);
  const busyRef = useRef(false);
  const activeClient = useRef(client);
  useEffect(() => {
    activeClient.current = client;
    epoch.current++;
    busyRef.current = false;
    setBusy(false);
    return () => {
      epoch.current++;
    };
  }, [client]);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const token = epoch.current;
      setLoading(true);
      setError(null);
      try {
        const response = await client.projects(signal);
        if (!signal?.aborted && token === epoch.current && activeClient.current === client)
          setProjects(response.items);
      } catch (error) {
        if (!signal?.aborted && token === epoch.current && activeClient.current === client)
          setError(errorMessage(error));
      } finally {
        if (!signal?.aborted && token === epoch.current && activeClient.current === client)
          setLoading(false);
      }
    },
    [client],
  );
  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);
  useEffect(() => {
    if (!storyOpen) return;
    const request = new AbortController();
    setStoriesLoading(true);
    setError(null);
    client
      .stories(request.signal)
      .then((items) => {
        if (!request.signal.aborted) setStories(items);
      })
      .catch((error) => {
        if (!request.signal.aborted) setError(errorMessage(error));
      })
      .finally(() => {
        if (!request.signal.aborted) setStoriesLoading(false);
      });
    return () => request.abort();
  }, [client, storyOpen]);
  const openProject = async (action: () => Promise<StudioProject>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const token = epoch.current;
    setBusy(true);
    setError(null);
    try {
      const project = await action();
      if (token !== epoch.current) return;
      await navigate({
        to: '/studio/projects/$projectId/$workspace',
        params: { projectId: project.id, workspace: 'edit' },
      });
    } catch (error) {
      if (token === epoch.current) setError(errorMessage(error));
    } finally {
      if (token === epoch.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  const query = search.trim().toLowerCase();
  const filtered = projects
    .filter((p) => `${p.name} ${p.client_label ?? ''}`.toLowerCase().includes(query))
    .sort((a, b) =>
      sort === 'recent'
        ? Date.parse(b.updated_at) - Date.parse(a.updated_at)
        : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
  const paragraphs = useMemo(() => splitScriptWithChapters(script), [script]);
  const hasChapters = paragraphs.some((item) => item.chapter);
  const missingNarration = !!script.trim() && !paragraphs.length;
  const projectMenus = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="studio-quiet" disabled={busy}>
            <Upload size={15} aria-hidden="true" /> Import
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => archiveInput.current?.click()}>
            <FileArchive size={15} className="mr-2" /> Project archive…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setStoryOpen(true)}>
            <BookOpen size={15} className="mr-2" /> Copy from Story…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <details className="studio-project-more">
        <summary className="studio-quiet" aria-label="More project actions">
          <Ellipsis size={16} aria-hidden="true" />
        </summary>
        <div className="absolute right-0 z-20 mt-1 rounded-lg border bg-popover p-2 shadow-md">
          <StorageCleanupDialog key={client.baseUrl} baseUrl={client.baseUrl} projects={projects} />
        </div>
      </details>
    </>
  );
  return (
    <section className="studio studio-projects" aria-label="Studio projects">
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <header className="studio-landing-header">
          <div>
            <h1>Projects</h1>
            <p className="studio-note">Create a show, review a product or narrate a book.</p>
          </div>
          <div className="studio-project-actions">
            {!toolbarTarget && projectMenus}
            <DialogTrigger asChild>
              <button className="studio-primary" type="button" hidden={!!toolbarTarget}>
                <Plus size={16} aria-hidden="true" /> New project
              </button>
            </DialogTrigger>
          </div>
        </header>
        <DialogContent
          className="studio studio-modal creator-modal"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (toolbarTarget && desktopCreateButton.current) {
              event.preventDefault();
              desktopCreateButton.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (missingNarration || bookPending) return;
              void openProject(() =>
                client.createProject({
                  name: name.trim(),
                  ...(format === 'audio' ? {} : { production: format }),
                  client_label: label.trim() || undefined,
                  script: hasChapters ? paragraphs.map((part) => part.text).join('\n\n') : script,
                  ...(hasChapters ? { chapters: paragraphs.map((part) => part.chapter) } : {}),
                  language,
                }),
              );
            }}
          >
            <fieldset className="creator-formats" aria-label="Project type">
              {formats.map(({ id, title, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={format === id}
                  onClick={() => setFormat(id)}
                >
                  <Icon size={17} />
                  {title}
                </button>
              ))}
            </fieldset>
            <Field label="Project name">
              <Input
                autoFocus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={200}
              />
            </Field>
            {format === 'audiobook' && (
              <EpubImport
                key={serverUrl}
                client={client}
                onPending={setBookPending}
                hasScript={!!script.trim()}
                onImport={(title, content) => {
                  setName((prev) => (prev.trim() ? prev : title));
                  setScript((prev) =>
                    prev.trim() ? [prev.trim(), content].join('\n\n') : content,
                  );
                }}
              />
            )}
            {(format === 'review' || format === 'newscast' || format === 'podcast') && (
              <section className="creator-import">
                <strong>
                  {format === 'newscast'
                    ? 'Build the rundown'
                    : format === 'review'
                      ? 'Build your review'
                      : 'Build the episode'}
                </strong>
                <small>Add a section, then write the lines. Headings stay out of narration.</small>
                <div className="studio-action-row">
                  {(format === 'newscast'
                    ? ['Headlines', 'Top story', 'Live report', 'Weather', 'Sign-off']
                    : format === 'review'
                      ? ['Hook', 'Design', 'Hands-on tests', 'Trade-offs', 'Verdict']
                      : ['Introduction', 'Interview', 'Recap']
                  ).map((part) => (
                    <StudioButton
                      key={part}
                      onClick={() => {
                        setScript((prev) =>
                          [prev.trimEnd(), `## ${part}\n`].filter(Boolean).join('\n\n'),
                        );
                        requestAnimationFrame(() => {
                          const el = scriptBox.current;
                          if (el) {
                            el.focus();
                            el.setSelectionRange(el.value.length, el.value.length);
                            el.scrollTop = el.scrollHeight;
                          }
                        });
                      }}
                    >
                      {part}
                    </StudioButton>
                  ))}
                </div>
              </section>
            )}
            <Field
              label="Script"
              hint={
                format === 'newscast'
                  ? 'Use ## for a story headline, then label your lines Anchor:, Reporter: or Correspondent:.'
                  : format === 'podcast'
                    ? 'Start each line with a speaker name, such as Host: or Guest:. Review speakers in Cast & production.'
                    : 'Use ## for a chapter title. Leave blank to start with audio.'
              }
            >
              <Textarea
                ref={scriptBox}
                value={script}
                onChange={(e) => setScript(e.target.value)}
                rows={5}
                placeholder={
                  format === 'newscast'
                    ? '## Top story\nAnchor: We go live to Mira.\nReporter: Good evening.'
                    : format === 'podcast'
                      ? 'Host: Welcome to the show.\nGuest: Thanks for having me.'
                      : format === 'video'
                        ? 'One scene per paragraph. Leave a blank line between scenes.'
                        : 'Separate passages with a blank line.'
                }
              />
            </Field>
            {missingNarration && (
              <p className="studio-note">Add narration after the chapter title.</p>
            )}
            {(paragraphs.length > 1 || hasChapters) && (
              <details className="studio-paste-preview">
                <summary>
                  {paragraphs.length} {paragraphs.length === 1 ? 'passage' : 'passages'}
                </summary>
                <ol>
                  {paragraphs.slice(0, 20).map(({ text, chapter }, index) => (
                    <li key={`${index}-${text.slice(0, 20)}`}>
                      {chapter && <strong>[{chapter}] </strong>}
                      {text}
                    </li>
                  ))}
                </ol>
                {paragraphs.length > 20 && (
                  <p className="studio-note">Showing the first 20 passages.</p>
                )}
              </details>
            )}
            <details className="studio-project-options">
              <summary>Client and language</summary>
              <div className="studio-field-grid">
                <Field label="Client / collection">
                  <Input value={label} onChange={(event) => setLabel(event.target.value)} />
                </Field>
                <Field label="Language code">
                  <Input
                    required
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                  />
                </Field>
              </div>
            </details>
            {error && (
              <p role="alert" className="studio-error">
                {error}
              </p>
            )}
            <button
              className="studio-primary"
              type="submit"
              disabled={busy || !name.trim() || !language.trim() || missingNarration || bookPending}
            >
              {busy ? 'Creating…' : 'Create project'}
            </button>
          </form>
        </DialogContent>
      </Dialog>
      {toolbarTarget &&
        createPortal(
          <div className="studio studio-project-actions is-desktop">
            <button
              type="button"
              className="desktop-toolbar-button"
              aria-label="Focus project search"
              hidden={!projects.length}
              onClick={() => searchInput.current?.focus()}
            >
              <Search size={16} aria-hidden="true" />
            </button>
            {projectMenus}
            <button
              ref={desktopCreateButton}
              type="button"
              className="desktop-toolbar-primary"
              aria-haspopup="dialog"
              onClick={() => setCreateOpen(true)}
            >
              <Plus size={15} aria-hidden="true" /> New project
            </button>
          </div>,
          toolbarTarget,
        )}
      <div className="studio-project-toolbar" hidden={!projects.length}>
        <div className="studio-search">
          <Search size={16} aria-hidden="true" />
          <Input
            ref={searchInput}
            aria-label="Search projects"
            placeholder="Project or client"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              className="studio-icon-button"
              onClick={() => {
                setSearch('');
                searchInput.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Last updated</option>
          <option value="name">Name (A–Z)</option>
        </select>
      </div>
      <Dialog open={storyOpen} onOpenChange={setStoryOpen}>
        <DialogContent className="studio studio-modal" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Copy from Story</DialogTitle>
          </DialogHeader>
          <Field label="Story">
            <select
              value={storyId}
              onChange={(event) => setStoryId(event.target.value)}
              disabled={storiesLoading || busy}
            >
              <option value="">{storiesLoading ? 'Loading Stories…' : 'Choose a Story'}</option>
              {stories.map((story) => (
                <option key={story.id} value={story.id}>
                  {story.name}
                </option>
              ))}
            </select>
          </Field>
          {!storiesLoading && !stories.length && <p>No Stories yet.</p>}
          {error && (
            <p role="alert" className="studio-error">
              {error}
            </p>
          )}
          <StudioButton
            primary
            disabled={!storyId || busy}
            onClick={() => void openProject(() => client.importStory(storyId))}
          >
            {busy ? 'Importing…' : 'Create studio copy'}
          </StudioButton>
        </DialogContent>
      </Dialog>
      <input
        ref={archiveInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        aria-label="Import studio archive"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void openProject(() => client.importArchive(file));
        }}
      />
      {error && !createOpen && !storyOpen && (
        <div className="studio-banner" role="alert">
          <span>{error}</span>
          <StudioButton onClick={() => void load()}>Retry loading</StudioButton>
        </div>
      )}
      {busy && !createOpen && !storyOpen && <output>Importing project…</output>}
      {!loading && !error && !projects.length && (
        <CreatorStart
          onChoose={(id) => {
            setFormat(id);
            setCreateOpen(true);
          }}
        />
      )}
      {loading ? (
        <p aria-live="polite" className="studio-loading">
          Loading projects…
        </p>
      ) : filtered.length ? (
        <div className="studio-project-grid">
          {filtered.map((project) => (
            <Link
              key={project.id}
              to="/studio/projects/$projectId/$workspace"
              params={{ projectId: project.id, workspace: 'edit' }}
              className="studio-project-card"
            >
              <span className="studio-project-icon" aria-hidden="true">
                <FolderOpen size={19} />
              </span>
              <div className="min-w-0">
                <h2>{project.name}</h2>
                <p className="studio-project-meta">
                  {project.client_label && (
                    <>
                      <span>{project.client_label}</span>
                      <span>·</span>
                    </>
                  )}
                  <time dateTime={project.updated_at}>
                    {new Date(project.updated_at).toLocaleDateString()}
                  </time>
                </p>
              </div>
              <ChevronRight size={16} className="studio-card-arrow" aria-hidden="true" />
            </Link>
          ))}
        </div>
      ) : (
        !error && (
          <div className={query ? 'studio-project-empty' : 'creator-resume'}>
            {query && <h2>No matching projects</h2>}
            {query ? (
              <output>Try a different project or client name.</output>
            ) : (
              <>
                <p className="studio-note">Already started?</p>
                <div className="studio-start-actions">
                  <StudioButton disabled={busy} onClick={() => setStoryOpen(true)}>
                    <BookOpen size={16} /> Copy from Story
                  </StudioButton>
                  <StudioButton disabled={busy} onClick={() => archiveInput.current?.click()}>
                    <FileArchive size={16} /> Import archive
                  </StudioButton>
                </div>
              </>
            )}
          </div>
        )
      )}
    </section>
  );
}
