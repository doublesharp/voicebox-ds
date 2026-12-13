import { expect, test } from 'bun:test';
import {
  exportPronunciationAliases,
  mentions,
  mergePronunciationAliases,
  parsePronunciationImport,
  previewPronunciation,
} from '../src/features/studio/pronunciation';

test('context tags distinguish guest, location and untagged spelling with unicode offsets', () => {
  const rules = ['Guest', 'Town'].map((context, i) => ({
    context,
    source: 'Mira',
    id: context,
    replacement: i ? 'Meera' : 'Myra',
    profile_id: null,
    whole_word: true,
    case_sensitive: false,
  }));
  const text = '🎙 Mira visits Mira. Mira or Miranda?';
  const matches = mentions(text, 'Mira');
  expect(matches.map((m) => m.start)).toEqual([2, 14, 20]);
  const tags = rules.map((r, i) => ({ rule_id: r.id, start: matches[i].start }));
  expect(previewPronunciation(text, rules, null, false, tags).text).toBe(
    '🎙 Myra visits Meera. Mira or Miranda?',
  );
  const imported = parsePronunciationImport(exportPronunciationAliases(rules), () =>
    crypto.randomUUID(),
  );
  expect(
    mergePronunciationAliases([], imported, () => crypto.randomUUID()).map((v) => v.context),
  ).toEqual(['Guest', 'Town']);
});

import { cadence } from '../src/features/studio/cadence';
import { breakdown } from '../src/features/studio/casting';
import { pronunciationRisks, riskReason } from '../src/features/studio/continuity';
import type { StudioProject } from '../src/features/studio/types';

test('dialogue, unresolved quotes and labeled newscasts retain every character until approval', () => {
  const split = (text: string) =>
    breakdown({
      document: { passages: [{ id: 'p', text }] },
      takes: [],
    } as unknown as StudioProject);
  for (const [text, names] of [
    ['“Wait!” Mira shouted. “Where?”', ['Mira', 'Narrator', '']],
    ['Mira said, “Come home.”', ['Narrator', 'Mira']],
    ['Host: Hi.\nGuest: Hello!', ['Host', 'Guest']],
    ['Anchor: Hello.\nReporter: Live from Mira.', ['Anchor', 'Reporter']],
  ] as const) {
    const parts = split(text);
    expect(parts.map((l) => l.role)).toEqual([...names]);
    expect(parts.map((l) => l.raw).join('')).toBe(text);
  }
});
test('advisory predictions distinguish ambiguous words, places, products, technical units and plain text', () => {
  expect(riskReason('Mira', '')).toContain('Multiple');
  expect(riskReason('Worcester', '')).toContain('Often');
  expect(riskReason('Paris', 'Live from ')).toContain('place');
  expect(riskReason('RX-100', '')).toContain('Model');
  expect(riskReason('GPIO', '')).toContain('Acronym');
  expect(riskReason('today', '')).toBe('');
});
test('read-along measures pauses while ignoring leading silence', () => {
  const samples = new Float32Array(2000);
  samples.fill(0.4, 200, 700);
  samples.fill(0.15, 1000, 1700);
  expect(cadence(samples, 1000)).toMatchObject({ duration: 1.5, pauses: 1 });
  expect(() => cadence(new Float32Array(500), 1000)).toThrow();
});

test('review skips resolved mentions and recording guides only for voices that can use them', () => {
  const passage = {
    id: 'p',
    text: '🎙 Mira reports from Mira. Live from Worcester. GPIO and RX-100.',
    profile_id: 'speaker',
    input_revision: 1,
    voice_snapshot: { engine: 'qwen', voice_type: 'cloned' },
    pronunciation_tags: [{ start: 2, rule_id: 'one' }],
  };
  const doc = {
    passages: [passage],
    pronunciation_rules: [
      { source: 'Mira', id: 'one', replacement: 'Myra', context: 'Reporter', whole_word: true },
      {
        source: 'Worcester',
        id: 'two',
        replacement: '',
        recording_asset_id: 'audio',
        whole_word: true,
      },
      {
        source: 'GPIO',
        id: 'three',
        replacement: 'G P I O',
        profile_id: 'other',
        whole_word: true,
      },
    ],
  } as unknown as StudioProject['document'];
  const flags = pronunciationRisks(doc);
  expect(flags.map((f) => f.term)).toEqual(['Mira', 'Live', 'GPIO', 'RX-100']);
  expect(flags[0].start).toBe(20);
  passage.voice_snapshot.voice_type = 'preset';
  expect(pronunciationRisks(doc).map((f) => f.term)).toContain('Worcester');
  expect(riskReason('U.S', '')).toContain('Acronym');
  expect(riskReason('Bring', '')).toBe('');
  passage.pronunciation_tags[0].start = 0;
  passage.text = 'Mira’s review of Xiaomi’s USB-C adapter [pause 500ms] in Boise.';
  expect(pronunciationRisks(doc).map((r) => r.term)).toEqual(['Xiaomi', 'USB-C', 'Boise']);
});
