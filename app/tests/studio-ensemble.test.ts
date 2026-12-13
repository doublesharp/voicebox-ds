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
