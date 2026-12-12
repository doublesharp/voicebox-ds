import { Link, useBlocker, useNavigate, useParams } from '@tanstack/react-router';
import {
  BookOpen,
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  LayoutPanelLeft,
  List,
  PanelRight,
  Redo2,
  Save,
  Search,
  Undo2,
} from 'lucide-react';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { stopNative } from '@/lib/audio/playbackOwnership';
import { isCurrentServer } from '@/lib/serverScope';
import { usePlatform } from '@/platform/PlatformContext';
import { usePlayerStore } from '@/stores/playerStore';
import { useServerStore } from '@/stores/serverStore';
import { useUIStore } from '@/stores/uiStore';
import { CaptionsPanel } from './CaptionsPanel';
import { StudioClient, type StudioProfile } from './client';
import { StudioContext } from './context';
import { Deliver } from './Deliver';
import { Director } from './Director';
import { clipFrames, isJobActive, toSamples } from './domain';
import { studioShortcut } from './keyboard';
import { type ProjectTool, ProjectTools, workspaces } from './ProjectTools';
import { PronunciationPanel } from './PronunciationPanel';
import { StudioPlayback } from './playback';
import { Review } from './Review';
import { ReviewClient } from './review-client';
import { ReviewSessions } from './review-session';
import { ScriptEditor } from './ScriptEditor';
import { StudioTransport } from './StudioTransport';
import { errorMessage, ProjectSession, type RecoveryStorage } from './session';
import { useDurableSubmission } from './submissions';
import { ClipInspector, Mixer, Timeline } from './Timeline';
import type { StudioEngine } from './types';
import { Field, StudioButton } from './ui';
import './studio.css';
import './visuals.css';

type Workspace = (typeof workspaces)[number]['mode'];
const storage: RecoveryStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};
export function StudioProjectPage() {
  const params = useParams({ strict: false });
  const projectId = params.projectId ?? '';
  const workspace: Workspace =
    params.workspace === 'mix' ? 'mix' : params.workspace === 'review' ? 'review' : 'edit';
  const server = useServerStore((state) => state.serverUrl);
  const serverRevision = useServerStore((state) => state.serverRevision);
  return (
    <ProjectWorkspace
      key={`${serverRevision}:${server}:${projectId}`}
      projectId={projectId}
      workspace={workspace}
      server={server}
      serverRevision={serverRevision}
    />
  );
}
function ProjectWorkspace({
  projectId,
  workspace,
  server,
  serverRevision,
}: {
  projectId: string;
  workspace: Workspace;
  server: string;
  serverRevision: number;
}) {
  const platform = usePlatform();
  const navigate = useNavigate();
  const client = useMemo(() => new StudioClient(server), [server]);
  const session = useMemo(
    () => new ProjectSession(client, projectId, storage),
    [client, projectId],
  );
  const takeSubmission = useDurableSubmission(
    session.storage,
    client.baseUrl,
    projectId,
    'generation',
  );
  const reviewSessions = useMemo(
    () => new ReviewSessions(new ReviewClient(server), projectId, storage),
    [server, projectId],
  );
  useSyncExternalStore(reviewSessions.subscribe, reviewSessions.getSnapshot);
  const save = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const playback = useMemo(
    () =>
      new StudioPlayback(() => {
        usePlayerStore.getState().setIsPlaying(false);
        usePlayerStore.getState().clearAutoPlayFlag();
        return stopNative(() => platform.audio.stopPlayback());
      }),
    [platform.audio],
  );
  const [profiles, setProfiles] = useState<StudioProfile[]>([]);
  const [engines, setEngines] = useState<StudioEngine[]>([]);
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(true);
  const [selectedPassageId, setSelectedPassageId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [checkedPassages, setCheckedPassages] = useState<string[]>([]);
  const setPlayhead = useCallback((seconds: number) => playback.seek(seconds), [playback]);
  const [revisionId, setRevisionId] = useState('');
  const [checkpointName, setCheckpointName] = useState('');
  const checkpointNameRef = useRef('');
  const resumeDelivery = useRef<(() => void) | null>(null);
  const checkpointRequestRef = useRef(false);
  const checkpointDialogEpoch = useRef(0);
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const [checkpointOpen, setCheckpointOpen] = useState(false);
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pronunciationOpen, setPronunciationOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showTimeline, setTimelineOpen] = useState(false);
  const [outlineVisible, setOutlineVisible] = useState<boolean | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const deliveryButton = useRef<HTMLButtonElement>(null);
  const dialogOpener = useRef<HTMLElement | null>(null);
  const paletteOpener = useRef<HTMLElement | null>(null);
  const inspectorOpener = useRef<HTMLButtonElement | null>(null);
  const pronunciationOpener = useRef<HTMLButtonElement | null>(null);
  const [layout, setLayout] = useState<Record<Workspace, { outline: number; inspector: number }>>(
    () => {
      const defaults = {
        edit: { outline: 190, inspector: 300 },
        mix: { outline: 190, inspector: 280 },
        review: { outline: 190, inspector: 280 },
      };
      try {
        const saved = JSON.parse(localStorage.getItem('voicebox-studio:layout') || '{}');
        for (const mode of ['edit', 'mix', 'review'] as const) {
          if (Number.isFinite(saved[mode]?.outline))
            defaults[mode].outline = Math.max(150, Math.min(280, saved[mode].outline));
          if (Number.isFinite(saved[mode]?.inspector))
            defaults[mode].inspector = Math.max(240, Math.min(420, saved[mode].inspector));
        }
      } catch {
        /* Default layout also works without local preferences. */
      }
      return defaults;
    },
  );
  const alive = useRef(true);
  const busyRef = useRef(false);
  const shellRef = useRef<HTMLElement>(null);
  const project = save.project;
  const canMutate = !!project && ['saved', 'dirty'].includes(save.status);
  useBlocker({
    enableBeforeUnload: false,
    shouldBlockFn: ({ next }) => {
      if (next.pathname.startsWith(`/studio/projects/${encodeURIComponent(projectId)}/`))
        return false;
      const current = session.getSnapshot();
      return (
        (reviewSessions.unsafeToLeave() ||
          (!current.recoverySaved && current.status !== 'saved')) &&
        !window.confirm(
          'Local recovery storage is unavailable. Leave and lose unacknowledged edits? Cancel to export a recovery copy first.',
        )
      );
    },
  });
  useEffect(() => {
    alive.current = true;
    void session.load();
    const poll = setInterval(() => {
      if (!isCurrentServer({ serverUrl: server, serverRevision })) return;
      void session.refresh();
      void reviewSessions.refresh();
    }, 1800);
    const unsubscribe = usePlayerStore.subscribe((state, previous) => {
      if (
        (state.isPlaying && !previous.isPlaying) ||
        (state.shouldAutoPlay && !previous.shouldAutoPlay)
      )
        playback.stop();
    });
    return () => {
      alive.current = false;
      clearInterval(poll);
      unsubscribe();
      session.dispose();
      reviewSessions.dispose();
      playback.dispose();
    };
  }, [session, playback, reviewSessions, server, serverRevision]);
  useEffect(() => {
    const request = new AbortController();
    setCapabilitiesError(null);
    Promise.all([client.profiles(request.signal), client.engines(request.signal)])
      .then(([voices, capabilities]) => {
        if (!request.signal.aborted) {
          setProfiles(voices);
          setEngines(capabilities.items);
        }
      })
      .catch((error) => {
        if (!request.signal.aborted)
          setCapabilitiesError(`Voice capabilities unavailable: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (!request.signal.aborted) setCapabilitiesLoading(false);
      });
    return () => request.abort();
  }, [client]);
  useEffect(() => {
    if (
      project &&
      !selectedClipId &&
      (!selectedPassageId || !project.document.passages.some((p) => p.id === selectedPassageId))
    )
      setSelectedPassageId(project.document.passages[0]?.id ?? null);
    if (project && selectedClipId && !project.document.clips.some((c) => c.id === selectedClipId))
      setSelectedClipId(null);
  }, [project, selectedPassageId, selectedClipId]);
  useEffect(() => {
    if (project && !project.revisions.some((r) => r.id === revisionId))
      setRevisionId(project.revisions[project.revisions.length - 1]?.id ?? '');
  }, [project, revisionId]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (
        reviewSessions.unsafeToLeave() ||
        ['dirty', 'saving', 'error', 'conflict', 'recovery'].includes(session.getSnapshot().status)
      ) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [session, reviewSessions]);
  const selectPassage = useCallback((id: string) => {
    setSelectedPassageId(id);
    setSelectedClipId(null);
  }, []);
  const selectClip = useCallback(
    (id: string) => {
      setSelectedClipId(id);
      const clip = session.getSnapshot().project?.document.clips.find((c) => c.id === id);
      setSelectedPassageId(clip?.passage_id ?? null);
    },
    [session],
  );
  const runAction = useCallback(
    async (action: () => Promise<unknown>, { reportError } = { reportError: true }) => {
      const isCurrent = () => isCurrentServer({ serverUrl: server, serverRevision });
      if (busyRef.current || !isCurrent()) return;
      busyRef.current = true;
      setActionBusy(true);
      setActionError(null);
      try {
        await action();
        if (alive.current && isCurrent()) await session.refresh();
      } catch (error) {
        if (reportError && alive.current && isCurrent()) setActionError(errorMessage(error));
      } finally {
        busyRef.current = false;
        if (alive.current && isCurrent()) setActionBusy(false);
      }
    },
    [session, server, serverRevision],
  );
  const toggleTransport = useCallback(() => {
    if (playback.getSnapshot().mode !== 'idle') {
      playback.stop();
      return;
    }
    const latest = session.getSnapshot().project;
    if (latest)
      void playback.timeline(
        latest.document,
        latest.assets,
        (id) => client.assetAudio(id),
        playback.getPlayhead(),
        `Timeline preview · draft ${latest.revision}`,
      );
  }, [playback, session, client]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isCurrentServer({ serverUrl: server, serverRevision })) return;
      const target = event.target as HTMLElement | null;
      const timeline = !!target?.closest?.('[data-studio-timeline]');
      const action = studioShortcut(event, timeline);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'palette') {
        paletteOpener.current = document.activeElement as HTMLElement;
        setPaletteOpen(true);
      }
      if (action === 'transport') toggleTransport();
      if (action === 'save') void session.flush();
      if (action === 'undo' || action === 'redo') void session.command(action);
      const clip = session
        .getSnapshot()
        .project?.document.clips.find((c) => c.id === selectedClipId);
      if (!clip) return;
      if (action === 'duplicate') void session.command('duplicate_clip', { clip_id: clip.id });
      if (action === 'delete') void session.command('delete_clip', { clip_id: clip.id });
      if (action === 'split') {
        const asset = session
          .getSnapshot()
          .project?.assets.find((asset) => asset.id === clip.asset_id);
        const at = toSamples(playback.getPlayhead());
        if (asset && at > clip.start_sample && at < clip.start_sample + clipFrames(clip, asset))
          void session.command('split_clip', { clip_id: clip.id, at_sample: at });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [session, selectedClipId, playback, toggleTransport, server, serverRevision]);
  const changeWidth = (panel: 'outline' | 'inspector', value: number) => {
    const next = {
      ...layout,
      [workspace]: {
        ...layout[workspace],
        [panel]: Math.max(
          panel === 'outline' ? 150 : 240,
          Math.min(panel === 'outline' ? 280 : 420, value),
        ),
      },
    };
    setLayout(next);
    try {
      localStorage.setItem('voicebox-studio:layout', JSON.stringify(next));
    } catch {
      /* Layout is optional. */
    }
  };
  if (!project)
    return (
      <section className="studio studio-loading">
        <Link to="/studio/projects">← Projects</Link>
        <h1>
          {save.status === 'loading' ? 'Opening your project…' : 'Project could not be opened'}
        </h1>
        {save.error && <p role="alert">{save.error}</p>}
        <StudioButton onClick={() => void session.load()}>Retry</StudioButton>
      </section>
    );
  const activeJobs = project.jobs.filter((j) => isJobActive(j.status));
  const hasClips = project.document.clips.length > 0;
  const startingEdit =
    workspace === 'edit' &&
    !project.document.passages.length &&
    !hasClips &&
    !project.takes.length &&
    !project.assets.length &&
    !takeSubmission.request &&
    save.status !== 'recovery';
  const hasScript = project.document.passages.length > 0;
  const canShowOutline = hasScript && workspace !== 'review';
  const showOutline = canShowOutline && (outlineVisible ?? workspace === 'mix');
  const showDeliver = !startingEdit || project.revisions.length > 0;
  const attentionCount = project.jobs.filter((j) =>
    ['failed', 'interrupted'].includes(j.status),
  ).length;
  const takeRequestNeedsAttention =
    workspace === 'edit' && !actionBusy && !!(takeSubmission.request || takeSubmission.error);
  const showProjectActions = !startingEdit || project.revision > 0;
  const pronunciationPassage =
    project.document.passages.find((passage) => passage.id === selectedPassageId) ??
    project.document.passages[0];
  const openPronunciation = (opener: HTMLButtonElement) => {
    pronunciationOpener.current = opener;
    setPronunciationOpen(true);
  };
  const goToWorkspace = (next: Workspace) => {
    shellRef.current?.querySelector<HTMLAnchorElement>(`[data-workspace="${next}"]`)?.focus();
    void navigate({
      to: '/studio/projects/$projectId/$workspace',
      params: { projectId, workspace: next },
    });
  };
  const createVoice = async () => {
    await navigate({ to: '/voices' });
    const { setEditingProfileId, setProfileDialogOpen } = useUIStore.getState();
    setEditingProfileId(null);
    setProfileDialogOpen(true);
  };
  const statusLabels = {
    loading: 'Loading',
    saved: 'Saved',
    dirty: 'Unsaved changes',
    saving: 'Saving…',
    error: 'Save failed',
    conflict: 'Save conflict',
    recovery: 'Recovery available',
  };
  const resize = (panel: 'outline' | 'inspector') => (
    // biome-ignore lint/a11y/useSemanticElements: This is an interactive adjustable splitter with pointer and keyboard input.
    <div
      role="separator"
      aria-label={`Resize ${panel}`}
      aria-orientation="vertical"
      aria-valuenow={layout[workspace][panel]}
      aria-valuemin={panel === 'outline' ? 150 : 240}
      aria-valuemax={panel === 'outline' ? 280 : 420}
      tabIndex={0}
      className="studio-resizer"
      onKeyDown={(event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const delta = (event.key === 'ArrowRight' ? 10 : -10) * (panel === 'inspector' ? -1 : 1);
          changeWidth(
            panel,
            event.key === 'Home' ? 0 : event.key === 'End' ? 999 : layout[workspace][panel] + delta,
          );
        }
      }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.dataset.startX = String(event.clientX);
        event.currentTarget.dataset.startWidth = String(layout[workspace][panel]);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          changeWidth(
            panel,
            Number(event.currentTarget.dataset.startWidth) +
              (event.clientX - Number(event.currentTarget.dataset.startX)) *
                (panel === 'inspector' ? -1 : 1),
          );
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
    />
  );
  const rememberOpener = () => {
    dialogOpener.current = document.activeElement as HTMLElement;
  };
  const restoreDialogFocus = (event: Event) => {
    if (!dialogOpener.current) return;
    event.preventDefault();
    const target = dialogOpener.current;
    dialogOpener.current = null;
    (target.isConnected ? target : toolsButton.current)?.focus();
  };
  const createCheckpoint = () => {
    rememberOpener();
    setCheckpointOpen(true);
  };
  const projectTools: ProjectTool[] = [
    {
      label: 'Captions & video',
      icon: Captions,
      hint: 'Time captions to a reference video and set scene targets.',
      run: () => {
        rememberOpener();
        setCaptionsOpen(true);
      },
    },
  ];
  if (pronunciationPassage)
    projectTools.push({
      label: 'Pronunciation',
      icon: BookOpen,
      hint: 'Preview word replacements and edit the pronunciation dictionary.',
      run: () => {
        if (toolsButton.current) openPronunciation(toolsButton.current);
      },
    });
  if (canShowOutline)
    projectTools.push({
      label: 'Project outline',
      icon: List,
      hint:
        workspace === 'mix'
          ? 'Select a script passage to add to the timeline.'
          : 'Jump to a passage in the script.',
      run: () => {
        if (window.matchMedia('(max-width: 1199px)').matches) {
          rememberOpener();
          setOutlineOpen(true);
        } else {
          setOutlineVisible(true);
          requestAnimationFrame(() =>
            shellRef.current?.querySelector<HTMLButtonElement>('.studio-outline button')?.focus(),
          );
        }
      },
    });
  projectTools.push({
    label: 'Create checkpoint',
    icon: Save,
    hint: 'Save a named version for review or export.',
    disabled: !canMutate || checkpointBusy,
    run: createCheckpoint,
  });
  if (showDeliver)
    projectTools.push({
      label: 'Deliver',
      icon: Download,
      hint: 'Export audio, stems or a project archive.',
      run: () => deliveryButton.current?.click(),
    });
  const outline = (
    <div className="studio-outline-content">
      <h3>Outline</h3>
      <div className="studio-outline-list">
        {project.document.passages.map((p, index) => (
          <button
            type="button"
            key={p.id}
            className={selectedPassageId === p.id ? 'is-selected' : ''}
            onClick={() => {
              selectPassage(p.id);
              setOutlineOpen(false);
              const input = shellRef.current?.querySelector(
                `[aria-label="Passage ${index + 1} text"]`,
              ) as HTMLTextAreaElement | null;
              if (workspace === 'edit' && input) {
                if (outlineOpen) dialogOpener.current = input;
                else input.focus();
                input.scrollIntoView({ block: 'nearest' });
              }
            }}
          >
            <span>{String(index + 1).padStart(2, '0')}</span>
            <strong>{p.text || 'Empty passage'}</strong>
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <StudioContext.Provider
      value={{
        client,
        project,
        session,
        save,
        profiles,
        engines,
        capabilitiesError,
        capabilitiesLoading,
        playback,
        selectedPassageId,
        selectedClipId,
        checkedPassages,
        setCheckedPassages,
        selectPassage,
        selectClip,
        playhead: playback.getPlayhead?.() ?? 0,
        setPlayhead,
        revisionId,
        setRevisionId,
        actionBusy,
        actionError,
        runAction,
        canMutate,
        reviewSessions,
      }}
    >
      <section
        ref={shellRef}
        className={`studio studio-shell workspace-${workspace}`}
        style={
          {
            '--studio-outline-width': `${layout[workspace].outline}px`,
            '--studio-inspector-width': `${layout[workspace].inspector}px`,
          } as CSSProperties
        }
        aria-label={`${project.name} studio`}
      >
        <header className="studio-project-header">
          <Link to="/studio/projects" className="studio-back" aria-label="Back to projects">
            <ChevronLeft size={18} />
          </Link>
          <div className="studio-title-block">
            <Input
              aria-label="Project name"
              key={`${project.id}:${project.name}`}
              defaultValue={project.name}
              disabled={!canMutate}
              onBlur={(event) => {
                if (!isCurrentServer({ serverUrl: server, serverRevision })) return;
                const name = event.target.value.trim();
                if (!name) event.target.value = project.name;
                else if (name !== project.name) void session.command('update_project', { name });
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
            <output className={`studio-save-state state-${save.status}`}>
              {statusLabels[save.status]}
              {activeJobs.length > 0 ? ` · ${activeJobs.length} active jobs` : ''}
            </output>
          </div>
          <div className="studio-header-actions">
            {showProjectActions && (
              <div className="studio-history-actions">
                <StudioButton
                  disabled={!canMutate}
                  onClick={() => void session.command('undo')}
                  title="Undo project command"
                >
                  <Undo2 size={15} />
                  <span className="sr-only">Undo</span>
                </StudioButton>
                <StudioButton
                  disabled={!canMutate}
                  onClick={() => void session.command('redo')}
                  title="Redo project command"
                >
                  <Redo2 size={15} />
                  <span className="sr-only">Redo</span>
                </StudioButton>
              </div>
            )}
            <button
              type="button"
              ref={toolsButton}
              className="studio-quiet studio-tools-trigger"
              aria-label="Project tools"
              aria-haspopup="dialog"
              aria-keyshortcuts="Meta+K Control+K"
              onClick={(event) => {
                paletteOpener.current = event.currentTarget;
                setPaletteOpen(true);
              }}
            >
              <Search size={16} aria-hidden="true" />
              <span className="studio-tools-label">
                <span className="studio-wide-label">Project </span>tools
              </span>
            </button>
            <Dialog
              open={checkpointOpen}
              onOpenChange={(next) => {
                if (!next) {
                  checkpointDialogEpoch.current += 1;
                  resumeDelivery.current = null;
                }
                setCheckpointOpen(next);
              }}
            >
              <DialogContent
                className="studio studio-modal"
                aria-describedby={undefined}
                onCloseAutoFocus={(event) => {
                  const resume = resumeDelivery.current;
                  resumeDelivery.current = null;
                  if (!resume) restoreDialogFocus(event);
                  if (resume) {
                    event.preventDefault();
                    resume();
                  }
                }}
              >
                <DialogHeader>
                  <DialogTitle>Create a checkpoint</DialogTitle>
                </DialogHeader>
                <Field label="Checkpoint name">
                  <Input
                    autoFocus
                    value={checkpointName}
                    onChange={(e) => {
                      checkpointNameRef.current = e.target.value;
                      setCheckpointName(e.target.value);
                    }}
                    placeholder="Client review 01"
                  />
                </Field>
                <StudioButton
                  primary
                  disabled={!checkpointName.trim() || !canMutate || checkpointBusy}
                  onClick={() => {
                    const scope = { serverUrl: server, serverRevision };
                    const name = checkpointNameRef.current;
                    if (
                      checkpointRequestRef.current ||
                      !name.trim() ||
                      !canMutate ||
                      !isCurrentServer(scope)
                    )
                      return;
                    const epoch = checkpointDialogEpoch.current;
                    checkpointRequestRef.current = true;
                    setCheckpointBusy(true);
                    void session
                      .checkpoint(name.trim())
                      .then((ok) => {
                        if (
                          ok &&
                          alive.current &&
                          isCurrentServer(scope) &&
                          checkpointDialogEpoch.current === epoch &&
                          checkpointNameRef.current === name
                        ) {
                          setCheckpointOpen(false);
                          checkpointNameRef.current = '';
                          setCheckpointName('');
                          const revisions = session.getSnapshot().project?.revisions ?? [];
                          const latest = revisions[revisions.length - 1];
                          if (latest) setRevisionId(latest.id);
                        }
                      })
                      .catch((error) => {
                        if (
                          alive.current &&
                          isCurrentServer(scope) &&
                          checkpointDialogEpoch.current === epoch
                        )
                          setActionError(errorMessage(error));
                      })
                      .finally(() => {
                        checkpointRequestRef.current = false;
                        if (alive.current && isCurrentServer(scope)) setCheckpointBusy(false);
                      });
                  }}
                >
                  Create checkpoint
                </StudioButton>
                {save.error && (
                  <p role="alert" className="studio-error">
                    {save.error}
                  </p>
                )}
              </DialogContent>
            </Dialog>
            {showDeliver && (
              <Deliver
                triggerRef={deliveryButton}
                onCreateCheckpoint={(onSaved) => {
                  resumeDelivery.current = onSaved;
                  setCheckpointOpen(true);
                }}
                onGoToMix={workspace !== 'mix' ? () => goToWorkspace('mix') : undefined}
                onGoToEdit={() => goToWorkspace('edit')}
              />
            )}
          </div>
        </header>
        <div className="studio-workspace-bar">
          <nav className="studio-workspace-tabs" aria-label="Project workspace">
            {workspaces.map(({ mode, icon: Icon, label, detail, hint }) => (
              <Link
                key={mode}
                to="/studio/projects/$projectId/$workspace"
                params={{ projectId, workspace: mode }}
                className={workspace === mode ? 'is-active' : ''}
                data-workspace={mode}
                aria-current={workspace === mode ? 'page' : undefined}
                title={hint}
              >
                <Icon size={17} aria-hidden="true" />
                <span>
                  {label}
                  <small>{detail}</small>
                </span>
              </Link>
            ))}
          </nav>
          <div className="studio-action-row studio-workspace-actions">
            <Dialog open={captionsOpen} onOpenChange={setCaptionsOpen}>
              {workspace === 'mix' && (
                <DialogTrigger asChild>
                  <button
                    type="button"
                    className="studio-quiet studio-captions-action"
                    aria-label="Open captions and video timing"
                    title="Captions & video"
                  >
                    <Captions size={16} /> <span>Captions &amp; video</span>
                  </button>
                </DialogTrigger>
              )}
              <DialogContent
                className="studio studio-modal studio-caption-modal"
                onCloseAutoFocus={restoreDialogFocus}
              >
                <DialogHeader>
                  <DialogTitle>Captions &amp; video timing</DialogTitle>
                  <DialogDescription>
                    Preview a reference video, set scene targets, and review captions against the
                    final arrangement.
                  </DialogDescription>
                </DialogHeader>
                <CaptionsPanel />
              </DialogContent>
            </Dialog>
            {canShowOutline && (
              <>
                <button
                  type="button"
                  className="studio-quiet studio-outline-toggle"
                  aria-label="Toggle outline"
                  aria-pressed={showOutline}
                  title={showOutline ? 'Hide outline' : 'Show outline'}
                  onClick={() => setOutlineVisible(!showOutline)}
                >
                  <LayoutPanelLeft size={16} /> Outline
                </button>
                <Dialog open={outlineOpen} onOpenChange={setOutlineOpen}>
                  <DialogTrigger asChild>
                    <button
                      type="button"
                      className="studio-quiet studio-drawer-toggle studio-outline-trigger"
                      aria-label="Open project outline"
                    >
                      <List size={16} /> Outline
                    </button>
                  </DialogTrigger>
                  <DialogContent
                    className="studio studio-modal"
                    onCloseAutoFocus={restoreDialogFocus}
                  >
                    <DialogHeader>
                      <DialogTitle>Project outline</DialogTitle>
                      <DialogDescription>
                        {workspace === 'mix'
                          ? 'Select a passage for the timeline.'
                          : 'Jump to a passage in the script.'}
                      </DialogDescription>
                    </DialogHeader>
                    {outline}
                  </DialogContent>
                </Dialog>
              </>
            )}
            {!startingEdit && workspace !== 'review' && (
              <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    className={`studio-quiet studio-drawer-toggle${takeRequestNeedsAttention ? ' studio-recovery-trigger' : ''}`}
                  >
                    <PanelRight size={16} />
                    {takeRequestNeedsAttention
                      ? 'Review request'
                      : workspace === 'mix'
                        ? 'Mix settings'
                        : 'Voice & takes'}
                  </button>
                </DialogTrigger>
                <DialogContent
                  className={`studio studio-modal${workspace === 'mix' ? '' : ' studio-voice-inspector'}`}
                  onCloseAutoFocus={(event) => {
                    if (!inspectorOpener.current) return;
                    event.preventDefault();
                    inspectorOpener.current.focus();
                    inspectorOpener.current = null;
                  }}
                >
                  <DialogHeader>
                    <DialogTitle>
                      {workspace === 'mix' ? 'Mix settings' : 'Voice & takes'}
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      {workspace === 'mix'
                        ? 'Settings for the project mix.'
                        : 'Settings for the selected passage.'}
                    </DialogDescription>
                  </DialogHeader>
                  {workspace === 'mix' ? (
                    <Mixer showTitle={false} />
                  ) : (
                    <>
                      {selectedClipId && <ClipInspector />}
                      <Director
                        showTitle={false}
                        onCreateVoice={createVoice}
                        submission={takeSubmission}
                        onOpenPronunciation={openPronunciation}
                      />
                    </>
                  )}
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>
        {(!save.recoverySaved || ['error', 'conflict', 'recovery'].includes(save.status)) && (
          <div className="studio-banner" role="alert">
            <div>
              <strong>
                {save.status === 'recovery'
                  ? 'Unfinished edits found'
                  : save.status === 'conflict'
                    ? 'A newer draft was saved elsewhere'
                    : !save.recoverySaved
                      ? 'Local recovery storage unavailable'
                      : 'Your changes have not been saved'}
              </strong>
              <p>
                {save.error ||
                  (!save.recoverySaved
                    ? 'Text remains visible. Export a recovery copy before leaving; local durability is not guaranteed.'
                    : 'Recover the local copy, or explicitly reload the saved draft.')}
              </p>
            </div>
            <div className="studio-action-row">
              {save.status === 'error' && (
                <StudioButton onClick={() => void session.retry()}>Retry same save</StudioButton>
              )}
              {save.status === 'recovery' && session.hasRecoverableEdits() && (
                <StudioButton onClick={() => session.recover()}>Recover local edits</StudioButton>
              )}
              <StudioButton
                onClick={() =>
                  void runAction(() =>
                    platform.filesystem.saveFile(
                      `${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}.recovery.json`,
                      new Blob([session.recoveryCopy()], { type: 'application/json' }),
                      [{ name: 'Recovery journal', extensions: ['json'] }],
                    ),
                  )
                }
              >
                Export recovery copy
              </StudioButton>
              <StudioButton
                onClick={() => {
                  if (
                    window.confirm(
                      'Reload the saved draft and discard this local recovery copy? Export it first if you need to keep it.',
                    )
                  )
                    void session.reloadSaved();
                }}
              >
                Reload saved draft
              </StudioButton>
            </div>
          </div>
        )}
        {actionError && (
          <div className="studio-banner" role="alert">
            <p>{actionError}</p>
            <StudioButton onClick={() => setActionError(null)}>Dismiss</StudioButton>
          </div>
        )}
        <div className="studio-work-area">
          {!startingEdit && showOutline && <aside className="studio-outline">{outline}</aside>}
          {!startingEdit && showOutline && resize('outline')}
          <div className="studio-main-pane">
            <div className="studio-workspace-scroll" hidden={workspace !== 'edit'}>
              <ScriptEditor
                emptyAction={startingEdit ? <Timeline importOnly /> : undefined}
                onGoToMix={() => goToWorkspace('mix')}
                onOpenPronunciation={openPronunciation}
                onOpenPassageSettings={(id, opener) => {
                  selectPassage(id);
                  if (window.matchMedia?.('(max-width: 1199px)').matches) {
                    inspectorOpener.current = opener;
                    setInspectorOpen(true);
                  } else {
                    requestAnimationFrame(() => {
                      const director = shellRef.current?.querySelector(
                        '.studio-desktop-inspector .studio-inspector-content',
                      );
                      const control = director?.querySelector<HTMLElement>(
                        'select[aria-label="Passage voice"]:enabled, .studio-generate-box button:enabled',
                      );
                      control?.focus();
                    });
                  }
                }}
              />
            </div>
            <div className="studio-workspace-scroll" hidden={workspace !== 'mix'}>
              <Timeline
                onGoToEdit={(id) => {
                  selectPassage(id);
                  goToWorkspace('edit');
                }}
              />
            </div>
            <div className="studio-workspace-scroll" hidden={workspace !== 'review'}>
              <Review
                onCreateCheckpoint={createCheckpoint}
                onGoToMix={() => goToWorkspace('mix')}
                onDeliver={() => deliveryButton.current?.click()}
              />
            </div>
            {workspace === 'edit' && !startingEdit && (
              <div className="studio-bottom-timeline">
                <button
                  type="button"
                  className="studio-timeline-disclosure"
                  aria-expanded={showTimeline}
                  onClick={() => setTimelineOpen(!showTimeline)}
                >
                  {showTimeline ? <ChevronDown size={14} /> : <ChevronUp size={14} />} Timeline{' '}
                  <span>{project.document.clips.length} clips</span>
                </button>
                {showTimeline && <Timeline compact />}
              </div>
            )}
          </div>
          {!startingEdit && workspace !== 'review' && resize('inspector')}
          {!startingEdit && workspace !== 'review' && (
            <aside
              className={`studio-desktop-inspector${workspace === 'edit' ? ' studio-voice-inspector' : ''}`}
            >
              {workspace === 'mix' ? (
                <Mixer />
              ) : (
                <>
                  {selectedClipId && <ClipInspector />}
                  <Director submission={takeSubmission} onCreateVoice={createVoice} />
                </>
              )}
            </aside>
          )}
        </div>
        {!!project.jobs.length && (
          <details className="studio-jobs-disclosure">
            <summary>
              {activeJobs.length ? `${activeJobs.length} jobs running` : 'Recent jobs'}
              {attentionCount > 0 && (
                <span>
                  {attentionCount} {attentionCount === 1 ? 'needs' : 'need'} attention
                </span>
              )}
            </summary>
            <div className="studio-job-list">
              {project.jobs
                .slice(-8)
                .reverse()
                .map((job) => (
                  <div className="studio-job" key={job.id}>
                    <div>
                      <strong>
                        {job.kind === 'generation' ? 'Take generation' : 'Audio export'}
                      </strong>
                      <span>{job.phase?.replace(/_/g, ' ') ?? job.status}</span>
                      {job.error && (
                        <details className="studio-job-error">
                          <summary>Error details</summary>
                          <p>{job.error}</p>
                        </details>
                      )}
                    </div>
                    {isJobActive(job.status) && (
                      <StudioButton
                        disabled={actionBusy}
                        onClick={() => void runAction(() => client.cancelJob(job.id))}
                      >
                        Request cancel
                      </StudioButton>
                    )}
                    {['failed', 'interrupted'].includes(job.status) && (
                      <StudioButton
                        disabled={actionBusy}
                        onClick={() => void runAction(() => client.retryJob(job.id))}
                      >
                        Retry frozen request
                      </StudioButton>
                    )}
                  </div>
                ))}
            </div>
          </details>
        )}
        {!startingEdit && (
          <StudioTransport
            toggleTransport={toggleTransport}
            hideWhenIdle={
              !hasClips && (workspace === 'review' || (workspace === 'edit' && !showTimeline))
            }
          />
        )}
        {pronunciationPassage && (
          <PronunciationPanel
            passage={pronunciationPassage}
            currentText={save.drafts?.[pronunciationPassage.id]?.text ?? pronunciationPassage.text}
            dialog={{
              open: pronunciationOpen,
              onOpenChange: setPronunciationOpen,
              onCloseAutoFocus: (event) => {
                event.preventDefault();
                pronunciationOpener.current?.focus();
              },
            }}
          />
        )}
        <ProjectTools
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          restoreFocus={() => paletteOpener.current?.focus()}
          groups={[
            { title: 'Project', items: projectTools },
            {
              title: 'Workspaces',
              items: workspaces.map(({ mode, icon, label, hint }) => ({
                icon,
                label,
                hint,
                run: () => goToWorkspace(mode),
              })),
            },
            ...(showProjectActions
              ? [
                  {
                    title: 'History',
                    items: [
                      {
                        label: 'Undo',
                        icon: Undo2,
                        hint: 'Undo the last project change.',
                        disabled: !canMutate,
                        run: () => void session.command('undo'),
                      },
                      {
                        label: 'Redo',
                        icon: Redo2,
                        hint: 'Reapply the last undone change.',
                        disabled: !canMutate,
                        run: () => void session.command('redo'),
                      },
                    ],
                  },
                ]
              : []),
          ]}
          resetLayout={() => {
            setLayout({
              edit: { outline: 190, inspector: 300 },
              mix: { outline: 190, inspector: 280 },
              review: { outline: 190, inspector: 280 },
            });
            try {
              localStorage.removeItem('voicebox-studio:layout');
            } catch {
              /* Defaults still apply in memory. */
            }
          }}
        />
      </section>
    </StudioContext.Provider>
  );
}
