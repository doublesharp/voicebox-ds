import type { PronunciationRule } from './pronunciation';

export interface PersonaWord {
  source: string;
  replacement: string;
  guide_id?: string;
  recording_asset_id?: string;
  file?: File;
}

export interface Reading {
  id: string;
  label: string;
  speed: number;
  transcript: string;
  duration: number;
}

export type CharacterTraits = Partial<
  Record<'personality' | 'style' | 'cadence' | 'range', string>
>;
export interface DirectionResult {
  reading_id: string;
  label: string;
  speed: number;
  reason: string;
  model: 'local' | 'uncached' | 'fallback' | 'off';
  pace: 'slow' | 'normal' | 'fast';
}

export interface Persona {
  character?: CharacterTraits;
  id: string;
  revision: number;
  name: string;
  description: string;
  words: PersonaWord[];
  readings: Reading[];
}

export interface PersonaSnapshot {
  revision: number;
  label: string;
  reading_id: string;
  speed: number;
  words: PersonaWord[];
}

export type DraftReading = Omit<Reading, 'id' | 'duration'> & { id?: string; file?: File };
export type PersonaDraft = Omit<Persona, 'id' | 'readings'> & {
  id?: string;
  readings: DraftReading[];
};

export const prompts = [
  {
    label: 'Narration',
    text: 'The last ferry left the harbor this morning. I can still hear the bell.',
  },
  {
    label: 'Conversation',
    text: 'Tell me about your day. I have a little time before the next boat comes in.',
  },
  {
    label: 'Question',
    text: 'Did you really sail all that way just to bring me this letter?',
  },
  {
    label: 'Excitement',
    text: 'We did it! Look at those lights dancing all the way across the water!',
  },
  {
    label: 'Sadness',
    text: 'I still set a place at the table for him. It’s hard to let go of old habits.',
  },
  {
    label: 'Emphasis',
    text: 'You must follow the blue lights. The red lights lead to the rocks.',
  },
  {
    label: 'Relief',
    text: 'You came back. I kept the light on, just in case you found your way home.',
  },
  {
    label: 'Urgency',
    text: 'Wait! There’s still time. If we leave now, we can catch the last train.',
  },
];

export function newReading(index: number): DraftReading {
  const prompt = prompts[index];
  return {
    label: prompt?.label ?? `Reading ${index + 1}`,
    transcript: prompt?.text ?? '',
    speed: 1,
  };
}

export function nextLesson(readings: DraftReading[]) {
  const labels = new Set(readings.map((item) => item.label.trim().toLowerCase()));
  return prompts.findIndex((prompt) => !labels.has(prompt.label.toLowerCase()));
}

export function validateDraft(draft: PersonaDraft) {
  if (!draft.name.trim()) return 'Name your persona.';
  const labels = new Set<string>();
  for (const [index, r] of draft.readings.entries()) {
    const label = r.label.trim().toLowerCase();
    if (!label) return `Name performance ${index + 1}.`;
    if (labels.has(label)) return 'Give each performance a different name.';
    labels.add(label);
    if (!r.id && !r.file) return `Add a recording for ${r.label}.`;
    if (!r.transcript.trim()) return `Enter the words spoken in ${r.label}.`;
  }
  const words = new Set<string>();
  for (const w of draft.words) {
    const key = w.source.trim().toLowerCase();
    if (!key || (!w.replacement.trim() && !w.guide_id && !w.file))
      return 'Enter the spelling and a recording or spoken alias.';
    if (words.has(key)) return `Keep one pronunciation for “${w.source}”.`;
    words.add(key);
  }
  return null;
}

export function personaForm(draft: PersonaDraft) {
  const body = new FormData();
  const readings = draft.readings.map(({ id, file, label, speed, transcript }) => {
    if (file) body.append('files', file);
    return { id: file ? undefined : id, label, speed, transcript };
  });
  const words = draft.words.map(({ source, replacement, file, guide_id }) => {
    if (file) body.append('guides', file);
    return { source, replacement, guide_id: file ? 'upload' : guide_id };
  });
  body.append('manifest', JSON.stringify({ ...draft, readings, words }));
  return body;
}

export function withPersonaWords(rules: PronunciationRule[], persona?: PersonaSnapshot) {
  if (!persona?.words.length) return rules;
  const inherited: PronunciationRule[] = persona.words.map((word, index) => ({
    ...word,
    id: `persona-${index}`,
    profile_id: null,
    case_sensitive: false,
    whole_word: true,
  }));
  // Keep equal-length project rules ahead of defaults, as in the synthesis worker.
  return [...rules, ...inherited];
}
