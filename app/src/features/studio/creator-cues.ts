import { audioBufferToWav } from '@/lib/utils/audio';
import type { StudioDocument } from './types';

// Keep suggested sections below Studio's two-hour mix limit with room for
// pauses and slower delivery. The user can still pick any set of chapters.
export function bookSections(chapters: { text: string }[]) {
  const words = chapters.map(({ text }) => {
    let count = 0;
    const tokens =
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
    while (tokens.exec(text)) count++;
    return count;
  });
  const sections: { from: number; to: number; words: number }[] = [];
  for (const [i, n] of words.entries()) {
    const last = sections[sections.length - 1];
    if (!last || last.words + n > 90 * 150) sections.push({ from: i, to: i, words: n });
    else {
      last.to = i;
      last.words += n;
    }
  }
  return { words, sections };
}

export const sounds = [
  { id: 'knock', name: 'Door knock', match: /\b(knock(?:ed|ing|s)?|rapped)\b/i },
  { id: 'rain', name: 'Soft rain', match: /\b(rain(?:ed|ing|fall|y)?|downpour|drizzle|storm)\b/i },
  { id: 'bell', name: 'Bell', match: /\b(bell[s]?|rang|chime[ds]?|toll(?:ing|ed)?)\b/i },
  { id: 'steps', name: 'Footsteps', match: /\b(footsteps?|walk(?:s|ed|ing)?|tiptoed|paced)\b/i },
  { id: 'wind', name: 'Wind', match: /\b(wind[y]?|breeze|gusts?|howl(?:ed|ing)?)\b/i },
] as const;
export type Sound = (typeof sounds)[number]['id'];
export const suggestSound = (text: string) => sounds.find((s) => s.match.test(text));
export function suggestShot(text: string, index: number) {
  if (/\b(show|click|select|button|screen|menu|software|app)\b/i.test(text))
    return 'Screen recording · follow the action on screen';
  if (/\b(then|before|after|versus|compared|difference)\b/i.test(text))
    return 'Side by side · show the change';
  if (/\b\d+(?:[.,]\d+)?\s*(?:%|(?:million|billion|hours|minutes|seconds|years)\b)/i.test(text))
    return 'Motion graphic · highlight the key number';
  if (/\b(valley|ocean|city|mountains?|forest|river|island|sunrise|sea)\b/i.test(text))
    return 'Wide shot · establish the setting';
  return index === 0
    ? 'Opening shot · introduce the subject'
    : 'Cutaway · show a detail from the narration';
}
export function soundStart(doc: StudioDocument, passageId: string, offset: number) {
  const first = doc.clips
    .filter((c) => c.passage_id === passageId)
    .sort((a, b) => a.start_sample - b.start_sample)[0];
  if (!first || !Number.isFinite(offset)) return null;
  return Math.max(0, first.start_sample + Math.round(offset * doc.sample_rate));
}

// Small original sounds. Preview and placement use the same deterministic PCM.
export function soundSamples(kind: Sound, rate = 24000) {
  const duration =
    kind === 'rain' || kind === 'wind' ? 8 : kind === 'steps' ? 3 : kind === 'bell' ? 3.4 : 1.35;
  const samples = new Float32Array(Math.round(rate * duration));
  let seed = 317,
    low = 0,
    slow = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low += 0.18 * (noise - low);
    slow += 0.036 * (low - slow);
    const sine = (hz: number) => Math.sin(2 * Math.PI * hz * t);
    let value = 0;
    if (kind === 'rain') value = 0.036 * (noise + low * 2.6) + (noise > 0.995 ? 0.026 : 0);
    if (kind === 'wind') value = 0.54 * slow * (0.65 + 0.24 * sine(0.28) + 0.08 * sine(0.57));
    if (kind === 'bell')
      value = 0.14 * (sine(659) + 0.47 * sine(1321) + 0.12 * sine(1772)) * Math.exp(-1.65 * t);
    if (kind === 'steps' || kind === 'knock') {
      const step = kind === 'steps';
      const interval = step ? 0.55 : 0.32;
      const hit = Math.floor(t / interval);
      const age = t % interval;
      if (hit < (step ? 5 : 3))
        value =
          Math.min(1, age * 600) *
          Math.exp(-age * (step ? 16 : 26)) *
          (step
            ? 0.12 * sine(85 + hit * 3) + 0.2 * low
            : 0.16 * sine(183 + hit * 5) + 0.07 * sine(341) + 0.1 * noise);
    }
    const fade = duration > 6 ? 0.65 : 0.012;
    samples[i] = value * Math.min(1, t / fade, (duration - t) / fade);
  }
  return samples;
}
export function soundFile(kind: Sound) {
  const samples = soundSamples(kind);
  const buffer = new AudioBuffer({
    numberOfChannels: 1,
    length: samples.length,
    sampleRate: 24000,
  });
  buffer.getChannelData(0).set(samples);
  return new File([audioBufferToWav(buffer)], kind + '.wav', { type: 'audio/wav' });
}
