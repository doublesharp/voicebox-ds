import { expect, test } from 'bun:test';
import {
  bookSections,
  soundSamples,
  soundStart,
  sounds,
  suggestShot,
  suggestSound,
} from '../src/features/studio/creator-cues';
import { formatTime } from '../src/features/studio/domain';
import type { StudioDocument } from '../src/features/studio/types';

test('suggests consecutive sections without splitting a chapter', () => {
  const { sections } = bookSections(
    [8000, 5000, 4000, 16000].map((n) => ({ text: 'word '.repeat(n) })),
  );
  expect(sections).toEqual([
    { from: 0, to: 1, words: 13000 },
    { from: 2, to: 2, words: 4000 },
    { from: 3, to: 3, words: 16000 },
  ]);
});

test('rounds scene clocks through the next minute', () => {
  expect(formatTime(4.18)).toBe('0:04.2');
  expect(formatTime(59.97)).toBe('1:00.0');
});

test('suggests optional cues from the words in the passage', () => {
  expect(suggestSound('Somebody knocked twice.')?.id).toBe('knock');
  expect(suggestSound('It was raining outside.')?.id).toBe('rain');
  expect(suggestSound('The train passed the window.')).toBeUndefined();
  expect(suggestShot('Click the menu.', 0)).toContain('Screen recording');
  expect(suggestShot('Growth was 24%.', 1)).toContain('Motion graphic');
  expect(suggestShot('Along the river.', 1)).toContain('Wide shot');
});

test('positions effects relative to the first clip, including split passages', () => {
  const doc = {
    sample_rate: 48000,
    clips: [
      { passage_id: 'two', start_sample: 96000 },
      { passage_id: 'one', start_sample: 0 },
      { passage_id: 'two', start_sample: 48000 },
    ],
  } as StudioDocument;
  expect(soundStart(doc, 'two', 0.5)).toBe(72000);
  expect(soundStart(doc, 'two', -5)).toBe(0);
  expect(soundStart(doc, 'three', 0)).toBeNull();
  expect(soundStart(doc, 'two', NaN)).toBeNull();
  expect(doc.clips[0].start_sample).toBe(96000);
});

test('built-in previews reproduce audible, unclipped samples with soft edges', () => {
  for (const { id } of sounds) {
    const samples = soundSamples(id);
    expect(samples).toEqual(soundSamples(id));
    const peak = samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
    expect(peak).toBeGreaterThan(0.01);
    expect(peak).toBeLessThan(1);
    expect(Math.abs(samples[0])).toBe(0);
    expect(Math.abs(samples[samples.length - 1])).toBeLessThan(0.001);
  }
});
