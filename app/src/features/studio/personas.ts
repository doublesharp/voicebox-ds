import type { PronunciationRule } from './pronunciation';

export interface PersonaWord {
  source: string;
  replacement: string;
}

export interface Reading {
  id: string;
  label: string;
  speed: number;
  transcript: string;
  duration: number;
}

export interface Persona {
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
    label: 'Relief',
    text: 'You came back. I kept the light on, just in case you found your way home.',
  },
  {
    label: 'Urgency',
    text: 'Wait! There’s still time. If we leave now, we can catch the last train.',
  },
  {
    label: 'Wonder',
    text: 'For a moment the whole sky went quiet. Then every star lit up at once.',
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
    if (!key || !w.replacement.trim()) return 'Complete both sides of each pronunciation.';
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
  body.append('manifest', JSON.stringify({ ...draft, readings }));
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
