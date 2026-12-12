import { expect, test } from 'bun:test';
import {
  exportPronunciationAliases,
  mergePronunciationAliases,
  type PronunciationRule,
  parsePronunciationImport,
  previewPronunciation,
  scanScriptJargon,
} from '../src/features/studio/pronunciation';
import {
  findVoiceRule,
  guideSamples,
  guideSpelling,
  guideWordTimes,
  sampleWords,
} from '../src/features/studio/pronunciation-guide';
import type { StudioPassage } from '../src/features/studio/types';

const alias: PronunciationRule = {
  id: 'a',
  source: 'Niamh',
  replacement: 'Neev',
  profile_id: 'a',
  case_sensitive: false,
  whole_word: true,
};

test('alias packs retain voice scope, disambiguate names and do not export recordings', () => {
  const rules = [
    alias,
    { ...alias, id: 'b', profile_id: 'b', replacement: 'Neve' },
    { ...alias, id: 'guide', replacement: '', recording_asset_id: 'private' },
  ];
  const saved = exportPronunciationAliases(rules);
  expect(saved).not.toContain('private');
  let sequence = 0;
  const imported = parsePronunciationImport(saved, () => String(++sequence));
  const merged = mergePronunciationAliases(
    [{ ...alias, id: '1', profile_id: null, replacement: 'project' }],
    [...imported, ...imported],
    () => String(++sequence),
  );
  expect(merged.length).toBe(3);
  expect(new Set(merged.map((item) => item.id)).size).toBe(3);
  expect(previewPronunciation('Niamh', merged, 'a').text).toBe('Neev');
  expect(previewPronunciation('Niamh', merged, 'b').text).toBe('Neve');
  expect(previewPronunciation('Niamh', merged, 'c').text).toBe('project');
});

test('imports preserve distinct matching options and reject ambiguous scope or missing aliases', () => {
  const parse = (item: unknown) => parsePronunciationImport(JSON.stringify([item]), () => 'new');
  for (const change of [
    { profile_id: 2 },
    { profile_id: ' ' },
    { case_sensitive: 'false' },
    { replacement: '' },
  ]) {
    expect(() => parse({ ...alias, ...change })).toThrow();
  }
  const precise = { ...alias, case_sensitive: true };
  expect(mergePronunciationAliases([alias], parse(precise), () => 'new')).toHaveLength(2);
});

test('jargon suggestions count only the passages missing the matching voice rule', () => {
  const passages = [
    { text: 'API API', profile_id: 'a' },
    { text: 'API', profile_id: 'b' },
  ];
  const rules = [
    { ...alias, source: 'API' },
    { ...alias, profile_id: null, source: 'api', case_sensitive: true },
  ];
  expect(scanScriptJargon(passages, rules).map(({ source, count }) => [source, count])).toEqual([
    ['API', 1],
  ]);
});

test('a voice guide can replace a matching alias without affecting project rules or another voice', () => {
  const rules = [{ ...alias, id: 'project', profile_id: null }, alias];
  expect(findVoiceRule(rules, 'a', 'NIAMH')).toBe(alias);
  expect(findVoiceRule(rules, 'b', 'Niamh')).toBeUndefined();
  const guide = { ...alias, replacement: '', recording_asset_id: 'guide' };
  const next = [rules[0], guide];
  const spoken = previewPronunciation('Niamh and NIAMH.', next, 'a', true);
  expect(spoken.text).toBe('Niamh and NIAMH.');
  expect([...spoken.recordings]).toEqual(['a']);
  expect(previewPronunciation('Niamh', next, 'b', true).text).toBe('Neev');
  expect(previewPronunciation('Niamh', next, 'a', false).text).toBe('Neev');
});

test('only present reference samples of an assigned Qwen clone can be selected', () => {
  const sample = { asset_id: 'ready', reference_text: 'Voice sample.' };
  const voice = {
    engine: 'qwen',
    voice_type: 'cloned',
    samples: [sample, { ...sample, asset_id: 'missing' }, null],
    unavailable_references: ['missing'],
  };
  const passage = { profile_id: 'a', voice_snapshot: voice } as unknown as StudioPassage;
  expect(guideSamples(passage)).toEqual([sample]);
  expect(guideSamples({ ...passage, voice_snapshot: { ...voice, engine: 'other' } })).toEqual([]);
  expect(guideSamples({ ...passage, voice_snapshot: { ...voice, voice_type: 'preset' } })).toEqual(
    [],
  );
  expect(guideSamples({ ...passage, profile_id: null })).toEqual([]);
});

test('Whisper times preserve an anchored name without relabelling shifted or unrelated words', () => {
  const transcript = ['Hello', 'Niamh', 'today'].map((word, i) => ({ word, start: i, end: i + 1 }));
  const heard = [transcript[0], { word: 'Neve.', start: 1.1, end: 1.8 }, transcript[2]];
  expect(guideWordTimes(transcript, heard)[1]).toEqual({ word: 'Niamh', start: 1.1, end: 1.8 });
  expect(guideWordTimes(transcript, heard.slice(1))[0].word).toBe('Neve');
  expect(
    guideWordTimes(transcript, [{ ...heard[0], word: 'Goodbye' }, ...heard.slice(1)])[1].word,
  ).toBe('Neve');
  expect(
    guideWordTimes(transcript, [heard[0], { ...heard[1], start: 2.1, end: 2.3 }, heard[2]])[1].word,
  ).toBe('Neve');
});

test('pauses around a word override text length and clean punctuation without changing its spelling', () => {
  const data = new Float32Array(3000);
  data.fill(0.1, 100, 850);
  data.fill(0.15, 1100, 1500);
  data.fill(0.3, 1800, 2950);
  const words = sampleWords(data, 1000, 'Wait for the ferry. “Niamh.” At noon.');
  expect(words[4]).toEqual({ word: 'Niamh', start: 1.06, end: 1.54 });
  expect(guideSpelling('O’Neill,')).toBe('O’Neill');
  expect(guideSpelling('C++')).toBe('C++');
  expect(sampleWords(data, 1000, 'One two three')[1]).toEqual({
    word: 'two',
    start: 1.06,
    end: 1.54,
  });
  expect(sampleWords(new Float32Array(1000), 1000, 'Silence')).toEqual([]);
  expect(sampleWords(data, 1000, '')).toEqual([]);
});
