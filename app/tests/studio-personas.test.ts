import { expect, test } from 'bun:test';
import { StudioClient } from '../src/features/studio/client';
import {
  newReading,
  nextLesson,
  type Persona,
  type PersonaDraft,
  personaForm,
  prompts,
  validateDraft,
  withPersonaWords,
} from '../src/features/studio/personas';
import { previewPronunciation } from '../src/features/studio/pronunciation';

const character: Persona = {
  id: 'persona:1',
  name: 'Mara',
  description: 'A storyteller',
  revision: 3,
  readings: [{ ...newReading(0), id: 'existing', duration: 4 }],
  words: [{ source: 'Mira', replacement: 'Myra' }],
};

test('an actor can keep an existing recording and replace just the selected performances', async () => {
  const requests: Array<{ url: string; options: RequestInit }> = [];
  const client = new StudioClient('http://studio/', (async (url: string, options: RequestInit) => {
    requests.push({ url, options });
    return Response.json(character);
  }) as typeof fetch);
  const draft: PersonaDraft = {
    ...character,
    readings: [
      { ...newReading(1), id: 'replaced', file: new File(['first'], 'relief.wav') },
      character.readings[0],
      { ...newReading(2), file: new File(['last'], 'urgent.wav') },
    ],
  };
  await client.savePersona(draft);
  await client.deletePersona(character);
  const url = 'http://studio/studio/v1/personas';
  expect(requests.map((r) => [r.url, r.options.method])).toEqual([
    [url, 'POST'],
    [`${url}/persona%3A1?revision=3`, 'DELETE'],
  ]);
  const body = requests[0].options.body as FormData;
  const manifest = JSON.parse(String(body.get('manifest')));
  expect(manifest.readings).toEqual([
    newReading(1),
    { ...newReading(0), id: 'existing' },
    newReading(2),
  ]);
  expect((body.getAll('files') as File[]).map((file) => file.name)).toEqual([
    'relief.wav',
    'urgent.wav',
  ]);
  expect(client.readingUrl(character.id, 'a/b')).toBe(`${url}/persona%3A1/readings/a%2Fb`);
});

test('each performance needs a different name, a transcript and audio', () => {
  expect(validateDraft(character)).toBeNull();
  const saved = character.readings[0];
  const validate = (reading: PersonaDraft['readings'][number]) =>
    validateDraft({ ...character, readings: [saved, reading] });
  expect(validate(newReading(1))).toContain('recording');
  expect(validate({ ...newReading(1), id: 'b', transcript: ' ' })).toContain('words spoken');
  expect(validate({ ...newReading(1), label: ' narration ' })).toContain('different name');
  expect(
    validateDraft({
      ...character,
      words: [...character.words, { source: 'MIRA', replacement: 'Meera' }],
    }),
  ).toContain('one pronunciation');
});

test('the script preview honors project overrides without leaking defaults into the dictionary', () => {
  const persona = {
    revision: 3,
    label: 'Narration',
    reading_id: 'existing',
    speed: 1,
    words: character.words,
  };
  const script = 'Mira, MIRANDA and mira.';
  const project = [
    {
      id: 'rule',
      source: 'Mira',
      replacement: 'Meera',
      case_sensitive: false,
      whole_word: true,
      profile_id: null,
    },
  ];
  expect(previewPronunciation(script, withPersonaWords([], persona), character.id).text).toBe(
    'Myra, MIRANDA and Myra.',
  );
  expect(previewPronunciation(script, withPersonaWords(project, persona), character.id).text).toBe(
    'Meera, MIRANDA and Meera.',
  );
  expect(withPersonaWords(project)).toBe(project);
  expect(project).toHaveLength(1);
});

test('a spoken word works without an alias and attaches only fresh audio', () => {
  const file = new File(['word'], 'word.wav');
  const draft = {
    ...character,
    words: [
      { source: 'Mira', replacement: '', file },
      { source: 'Harbor', replacement: '', guide_id: 'kept' },
    ],
  };
  expect(validateDraft(draft)).toBeNull();
  const form = personaForm(draft);
  expect(form.getAll('guides')).toHaveLength(1);
  expect(
    JSON.parse(String(form.get('manifest'))).words.map((w: { guide_id: string }) => w.guide_id),
  ).toEqual(['upload', 'kept']);
  const snapshot = {
    revision: 3,
    label: 'Quiet',
    reading_id: 'a',
    speed: 1,
    words: [{ source: 'Mira', replacement: '', recording_asset_id: 'clip' }],
  };
  const preview = previewPronunciation('Mira', withPersonaWords([], snapshot), character.id, true);
  expect(preview.text).toBe('Mira');
  expect(preview.recordings.size).toBe(1);
});

test('guided training skips completed styles even if the actor changed their order', () => {
  const custom = { ...newReading(1), label: 'Custom' };
  expect(nextLesson([newReading(2), custom, newReading(0)])).toBe(1);
  expect(nextLesson(prompts.map((_, i) => newReading(i)))).toBe(-1);
});
