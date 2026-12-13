import { useMemo, useState, useSyncExternalStore } from 'react';
import type { Persona } from './personas';
import type { StudioPassage, StudioProject } from './types';

export interface Preference {
  reading: string;
  speed: number;
  example?: { project: string; take: string };
}
export interface GenerationDefaults {
  count: 1 | 2 | 3;
  commercialOnly: boolean;
  adopt: boolean | null;
}
export interface ExportDefaults {
  format: 'mp3' | 'wav';
  processing: 'dry' | 'processed';
}

const channel = 'voicebox-studio-memory';
export function memoryKey(server: string, scope: string, ...ids: string[]) {
  return [channel, 'v1', server, scope, ...ids].map(encodeURIComponent).join(':');
}

function subscribe(update: () => void) {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {};
  window.addEventListener(channel, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(channel, update);
    window.removeEventListener('storage', update);
  };
}
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function parseMemory<T>(
  raw: string | null,
  valid: (v: unknown) => v is T,
): { current?: T; previous?: T } {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!valid(value.current)) return {};
    return { current: value.current, previous: valid(value.previous) ? value.previous : undefined };
  } catch {
    return {};
  }
}
export function useMemory<T>(key: string, valid: (value: unknown) => value is T) {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const data = useMemo(() => parseMemory(raw, valid), [raw, valid]);
  const [error, setError] = useState('');
  function write(next?: T, keep = false) {
    try {
      if (next === undefined) localStorage.removeItem(key);
      else {
        if (!valid(next)) throw new Error();
        localStorage.setItem(
          key,
          JSON.stringify({ current: next, previous: keep ? data.current : undefined }),
        );
      }
      setError('');
      window.dispatchEvent(new Event(channel));
      return true;
    } catch {
      setError('Could not update local memory. Check available storage and try again.');
      return false;
    }
  }
  return {
    ...data,
    error,
    save: (next: T) => write(next, true),
    forget: () => write(),
    revert: () => data.previous !== undefined && write(data.previous),
  };
}

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function validPreference(value: unknown): value is Preference {
  return (
    object(value) &&
    typeof value.reading === 'string' &&
    !!value.reading &&
    typeof value.speed === 'number' &&
    value.speed >= 0.5 &&
    value.speed <= 2 &&
    (value.example === undefined ||
      (object(value.example) &&
        typeof value.example.project === 'string' &&
        typeof value.example.take === 'string'))
  );
}
export function validDefaults(value: unknown): value is GenerationDefaults {
  return (
    object(value) &&
    (value.count === 1 || value.count === 2 || value.count === 3) &&
    typeof value.commercialOnly === 'boolean' &&
    (value.adopt === null || typeof value.adopt === 'boolean')
  );
}
export function validExport(value: unknown): value is ExportDefaults {
  return (
    object(value) &&
    (value.format === 'mp3' || value.format === 'wav') &&
    (value.processing === 'processed' || value.processing === 'dry')
  );
}
const validNote = (s: unknown): s is string =>
  typeof s === 'string' && !!s.trim() && s.length <= 1200;
export function useActorMemory(server: string, actor?: string, project?: string) {
  const persona = useMemory(memoryKey(server, 'persona', actor ?? ''), validPreference);
  const production = useMemory(
    memoryKey(server, 'cast', actor ?? '', project ?? ''),
    validPreference,
  );
  const notes = useMemory(memoryKey(server, 'production', project ?? ''), validNote);
  const dismissed = useMemory(
    memoryKey(server, 'dismissed', actor ?? '', project ?? ''),
    validNote,
  );
  return { persona, production, notes, dismissed };
}
export type ActorMemory = ReturnType<typeof useActorMemory>;
export function preferredDelivery(actor: Persona, memory: ActorMemory, project?: string) {
  for (const pref of [project ? memory.production.current : undefined, memory.persona.current]) {
    if (pref && actor.readings.some((r) => r.id === pref.reading)) return pref;
  }
}
export function clearPersonaMemory(server: string, actor: string) {
  try {
    const prefixes = ['persona', 'cast', 'dismissed'].map((scope) =>
      memoryKey(server, scope, actor),
    );
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}:`)))
        localStorage.removeItem(key);
    }
    window.dispatchEvent(new Event(channel));
  } catch {
    /* Storage may be unavailable on this device. */
  }
}

// Only selected, still-current takes count. A rerender, retry or a second
// candidate for the same passage cannot increment the evidence.
export function selectedDeliveries(project: StudioProject, actor: Persona) {
  const takes = new Map(project.takes.map((t) => [t.id, t]));
  const groups = new Map<string, { pref: Preference; count: number; label: string; key: string }>();
  for (const p of project.document.passages) {
    if (!p.selected_take_id || p.profile_id !== actor.id) continue;
    const take = takes.get(p.selected_take_id);
    const frozen = take?.request?.passage as StudioPassage | undefined;
    if (
      !take ||
      take.passage_id !== p.id ||
      take.text !== p.text ||
      frozen?.input_revision !== p.input_revision ||
      frozen.profile_id !== actor.id ||
      take.request.phrase_repair
    )
      continue;
    const item = actor.readings.find((r) => r.id === frozen.voice_snapshot?.persona?.reading_id);
    if (!item) continue;
    const speed = frozen.direction?.speed ?? 1;
    const key = JSON.stringify([item.id, speed]);
    const entry = groups.get(key);
    if (entry) entry.count++;
    else
      groups.set(key, {
        key,
        count: 1,
        label: item.label,
        pref: { reading: item.id, speed, example: { project: project.id, take: take.id } },
      });
  }
  return Array.from(groups.values()).sort((a, b) => b.count - a.count);
}

// Recommend corrections already made for this actor. Never teach a project
// alias belonging to another character or silently change its matching scope.
export function recurringCorrections(project: StudioProject, actor: Persona) {
  const known = new Set(actor.words.map((w) => w.source.toLowerCase()));
  const lines = project.document.passages
    .filter((p) => p.profile_id === actor.id)
    .map((p) => p.text.toLowerCase());
  const result = [];
  for (const rule of project.document.pronunciation_rules ?? []) {
    const word = rule.source.toLowerCase();
    if (
      !word ||
      known.has(word) ||
      rule.profile_id !== actor.id ||
      rule.context ||
      rule.case_sensitive ||
      !rule.whole_word
    )
      continue;
    const matches = new RegExp(
      `(?<![\\p{L}\\p{N}_])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`,
      'u',
    );
    let count = 0;
    for (const text of lines) if (matches.test(text) && ++count === 2) break;
    if (count === 2) {
      result.push(rule);
      known.add(word);
    }
    if (result.length >= 3) break;
  }
  return result;
}
