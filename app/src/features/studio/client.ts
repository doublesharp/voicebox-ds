import { type DirectionResult, type Persona, type PersonaDraft, personaForm } from './personas';
import type {
  AuditionLevel,
  StudioAsset,
  StudioCommand,
  StudioEngine,
  StudioJob,
  StudioProject,
  StudioProjectSummary,
  StudioRevision,
  StudioTransport,
} from './types';

export interface StudioProfile {
  id: string;
  name: string;
  language: string;
  voice_type: string;
  preset_engine?: string;
  default_engine?: string;
}
export interface LegacyStory {
  id: string;
  name: string;
}
export class StudioApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly currentRevision?: number,
  ) {
    super(message);
    this.name = 'StudioApiError';
  }
}
export interface VideoScene {
  id: string;
  start: number;
  end: number;
  title: string;
  text: string;
  cue: string;
}
export class StudioClient implements StudioTransport {
  readonly baseUrl: string;
  constructor(
    baseUrl: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }
  url(path: string) {
    return `${this.baseUrl}/studio/v1${path}`;
  }
  private async request<T>(
    path: string,
    options: RequestInit = {},
    legacy = false,
    conditional = false,
  ): Promise<T> {
    const fetcher = this.fetcher;
    const response = await fetcher(legacy ? `${this.baseUrl}${path}` : this.url(path), options);
    if (conditional && response.status === 304) return null as T;
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const detail = body.detail;
      const message =
        typeof detail === 'string'
          ? detail
          : typeof detail?.message === 'string'
            ? detail.message
            : Array.isArray(detail)
              ? detail
                  .map((v: { msg?: string }) => v.msg)
                  .filter(Boolean)
                  .join('; ')
              : `Request failed (${response.status})`;
      throw new StudioApiError(message, response.status, detail?.current_revision);
    }
    return response.json() as Promise<T>;
  }
  private post<T>(path: string, body: unknown, compact = false) {
    return this.request<T>(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(compact ? { 'X-Studio-Projection': 'compact' } : {}),
      },
      body: JSON.stringify(body),
    });
  }
  projects(signal?: AbortSignal) {
    return this.request<{ items: StudioProjectSummary[] }>('/projects', { signal });
  }
  createProject(input: {
    name: string;
    client_label?: string;
    script?: string;
    chapters?: Array<string | null>;
    production?: import('./types').ProductionKind;
    language?: string;
  }) {
    return this.post<StudioProject>('/projects', input);
  }
  project(id: string, signal?: AbortSignal) {
    return this.request<StudioProject>(`/projects/${encodeURIComponent(id)}?compact=true`, {
      signal,
      cache: 'no-store',
    });
  }
  refreshProject(id: string, token?: string, signal?: AbortSignal) {
    return this.request<StudioProject | null>(
      `/projects/${encodeURIComponent(id)}?compact=true`,
      { signal, cache: 'no-store', headers: token ? { 'If-None-Match': token } : undefined },
      false,
      true,
    );
  }
  revision(projectId: string, revisionId: string, signal?: AbortSignal) {
    return this.request<StudioRevision>(
      `/projects/${encodeURIComponent(projectId)}/revisions/${encodeURIComponent(revisionId)}`,
      { signal },
    );
  }
  command(id: string, input: StudioCommand) {
    return this.post<StudioProject>(`/projects/${encodeURIComponent(id)}/commands`, input, true);
  }
  checkpoint(id: string, input: { operation_id: string; expected_revision: number; name: string }) {
    return this.post<StudioProject>(`/projects/${encodeURIComponent(id)}/revisions`, input, true);
  }
  approve(id: string, input: { operation_id: string; revision_id: string; note?: string }) {
    return this.post<StudioProject>(`/projects/${encodeURIComponent(id)}/approvals`, input, true);
  }
  engines(signal?: AbortSignal) {
    return this.request<{ items: StudioEngine[] }>('/engines', { signal });
  }
  profiles(signal?: AbortSignal) {
    return this.request<StudioProfile[]>('/profiles', { signal }, true);
  }
  checkPerformance(file: Blob, signal: AbortSignal) {
    const body = new FormData();
    body.append('file', file, 'performance.wav');
    return this.request<{
      rms_dbfs: number;
      duration_seconds: number;
      issues: Array<{ code: string; message: string; suggestion: string }>;
    }>('/sample-quality/analyze', { method: 'POST', body, signal }, true);
  }
  directPersona(
    persona: Persona,
    brief: {
      instruction: string;
      script: string;
      production: string;
      preferred_id?: string;
      preferred_speed?: number;
      use_model: boolean;
    },
    signal: AbortSignal,
  ) {
    return this.request<DirectionResult>(`/personas/${encodeURIComponent(persona.id)}/direction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: persona.revision, ...brief }),
      signal,
    });
  }
  auditionPersona(
    persona: Persona,
    reading_id: string,
    text: string,
    language: string,
    speed: number,
    signal: AbortSignal,
  ) {
    return this.request<{
      wav: string;
      similarity: number | null;
      spoken_text: string;
      duration: number;
    }>(`/personas/${encodeURIComponent(persona.id)}/audition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: persona.revision, reading_id, text, language, speed }),
      signal,
    });
  }
  versions(id: string, signal?: AbortSignal) {
    return this.request<{ items: Persona[] }>(`/personas/${encodeURIComponent(id)}/versions`, {
      signal,
    });
  }
  restorePersona(p: Persona, version: number) {
    return this.post<Persona>(
      `/personas/${encodeURIComponent(p.id)}/versions/${version}?revision=${p.revision}`,
      {},
    );
  }
  importPersona(file: File) {
    return this.upload<{ persona: Persona; preference?: { reading: string; speed: number } }>(
      '/personas/import',
      file,
    );
  }
  personas(signal?: AbortSignal) {
    return this.request<{ items: Persona[] }>('/personas', { signal });
  }
  savePersona(draft: PersonaDraft) {
    return this.request<Persona>('/personas', { method: 'POST', body: personaForm(draft) });
  }
  deletePersona(persona: Persona) {
    return this.request<{ id: string }>(
      `/personas/${encodeURIComponent(persona.id)}?revision=${persona.revision}`,
      { method: 'DELETE' },
    );
  }
  readingUrl(id: string, reading: string) {
    return this.url(`/personas/${encodeURIComponent(id)}/readings/${encodeURIComponent(reading)}`);
  }
  profileSamples(id: string, signal?: AbortSignal) {
    return this.request<Array<{ id: string; reference_text: string }>>(
      `/profiles/${encodeURIComponent(id)}/samples`,
      { signal },
      true,
    );
  }
  sampleUrl(id: string) {
    return `${this.baseUrl}/samples/${encodeURIComponent(id)}`;
  }
  stories(signal?: AbortSignal) {
    return this.request<LegacyStory[]>('/stories', { signal }, true);
  }
  generate(
    id: string,
    input: {
      idempotency_key: string;
      passage_ids: string[];
      count: 1 | 2 | 3;
      adopt: boolean;
      commercial_only?: boolean;
      start_at?: number;
      phrase_text?: string;
    },
  ) {
    return this.post<{ jobs: StudioJob[] }>(
      `/projects/${encodeURIComponent(id)}/generation-jobs`,
      input,
    );
  }
  render(
    id: string,
    input: {
      idempotency_key: string;
      revision_id: string;
      kind: 'mix' | 'stems';
      format: 'wav' | 'mp3';
      processing?: 'dry' | 'processed';
      allow_stale_audio?: boolean;
    },
  ) {
    return this.post<{ job: StudioJob }>(`/projects/${encodeURIComponent(id)}/render-jobs`, input);
  }
  excerpt(project: StudioProject, ids: string[], name: string) {
    return this.post<StudioProject>(`/projects/${encodeURIComponent(project.id)}/excerpt`, {
      revision: project.revision,
      ids,
      name,
    });
  }
  controlQueue(id: string, action: 'pause' | 'resume' | 'cancel') {
    return this.post<{ changed: number }>(
      `/projects/${encodeURIComponent(id)}/production-queue/${action}`,
      {},
    );
  }
  job(id: string) {
    return this.request<StudioJob>(`/jobs/${encodeURIComponent(id)}`);
  }
  cancelJob(id: string) {
    return this.post<StudioJob>(`/jobs/${encodeURIComponent(id)}/cancel`, {});
  }
  retryJob(id: string) {
    return this.post<StudioJob>(`/jobs/${encodeURIComponent(id)}/retry`, {});
  }
  assetAudio(id: string) {
    return this.url(`/assets/${encodeURIComponent(id)}/audio`);
  }
  pronunciationWords(projectId: string, passageId: string, assetId: string, signal: AbortSignal) {
    return this.request<{ words: import('./speech-review-client').RecognizedWord[] }>(
      `/projects/${encodeURIComponent(projectId)}/pronunciation-words`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passage_id: passageId, asset_id: assetId }),
        signal,
      },
    );
  }
  auditionLevel(id: string, signal?: AbortSignal) {
    return this.request<AuditionLevel>(`/assets/${encodeURIComponent(id)}/audition-level`, {
      signal,
    });
  }
  deliverableAudio(id: string) {
    return this.url(`/deliverables/${encodeURIComponent(id)}/audio`);
  }
  deliverableDownload(id: string) {
    return this.url(`/deliverables/${encodeURIComponent(id)}/download`);
  }
  archiveUrl(id: string) {
    return this.url(`/projects/${encodeURIComponent(id)}/archive`);
  }
  private upload<T>(path: string, file: File) {
    const body = new FormData();
    body.append('file', file);
    return this.request<T>(path, { method: 'POST', body });
  }
  importArchive(file: File) {
    return this.upload<StudioProject>('/imports/archive', file);
  }
  videoScenes(id: string) {
    return this.request<{ items: VideoScene[] }>(`/deliverables/${encodeURIComponent(id)}/scenes`);
  }
  async exportVideo(id: string, files: File[]) {
    const body = new FormData();
    for (const file of files) body.append('visuals', file);
    const fetcher = this.fetcher;
    const response = await fetcher(this.url(`/deliverables/${encodeURIComponent(id)}/video`), {
      method: 'POST',
      body,
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new StudioApiError(
        typeof problem.detail === 'string' ? problem.detail : 'Could not create this video.',
        response.status,
      );
    }
    return response.blob();
  }
  importEpub(file: File) {
    return this.upload<{ title: string; chapters: Array<{ title: string; text: string }> }>(
      '/imports/epub',
      file,
    );
  }
  importStory(id: string) {
    return this.post<StudioProject>(`/imports/story/${encodeURIComponent(id)}`, {});
  }
  uploadAsset(id: string, file: File) {
    return this.upload<StudioAsset>(`/projects/${encodeURIComponent(id)}/assets`, file);
  }
  async download(url: string, signal?: AbortSignal) {
    const fetcher = this.fetcher;
    const response = await fetcher(url, { signal });
    if (!response.ok)
      throw new StudioApiError(`Download failed (${response.status})`, response.status);
    return response.blob();
  }
}
