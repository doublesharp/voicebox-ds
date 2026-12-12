import { audioBufferToWav } from '@/lib/utils/audio';
import type { PronunciationRule } from './pronunciation';
import type { RecognizedWord } from './speech-review-client';
import type { StudioPassage } from './types';

export interface VoiceSample {
  asset_id: string;
  reference_text: string;
}

export function guideSamples(passage: StudioPassage): VoiceSample[] {
  const voice = passage.voice_snapshot;
  if (
    !passage.profile_id ||
    voice?.engine !== 'qwen' ||
    voice.voice_type !== 'cloned' ||
    !Array.isArray(voice.samples)
  )
    return [];
  const missing = Array.isArray(voice.unavailable_references) ? voice.unavailable_references : [];
  return voice.samples.filter(
    (sample): sample is VoiceSample =>
      typeof sample?.asset_id === 'string' &&
      !!sample.asset_id &&
      !missing.includes(sample.asset_id) &&
      typeof sample.reference_text === 'string',
  );
}

export function findVoiceRule(rules: PronunciationRule[], profileId: string, word: string) {
  return rules.find(
    (rule) =>
      rule.profile_id === profileId &&
      (rule.case_sensitive
        ? rule.source === word
        : rule.source.toLowerCase() === word.toLowerCase()),
  );
}

export const maxGuideSeconds = 8;
export type GuideRange = { start: number; end: number };

export function guideSpelling(text: string) {
  return text.trim().replace(/^[\p{Pi}\p{Ps}"']+|[\p{Pf}\p{Pe}"'.,!?;:。！？、，]+$/gu, '');
}

// Estimate a selection from pauses and the transcript, never claim word alignment.
// The user can audition and correct it, or request local recognizer timings.
export function sampleWords(samples: Float32Array, rate: number, text: string): RecognizedWord[] {
  const tokens = text.split(/\s+/).filter((token) => guideSpelling(token));
  const words = tokens.map(guideSpelling);
  if (!words.length || !samples.length) return [];
  const frame = Math.max(1, Math.round(rate / 100));
  const peaks: number[] = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += frame) {
    let level = 0;
    for (let j = i; j < Math.min(i + frame, samples.length); j++)
      level = Math.max(level, Math.abs(samples[j]));
    peaks.push(level);
    peak = Math.max(peak, level);
  }
  const threshold = Math.max(0.001, peak * 0.025);
  const first = peaks.findIndex((value) => value >= threshold);
  if (first === -1) return [];
  let last = first;
  const runs: GuideRange[] = [];
  const startTime = (i: number) => Math.max(0, (i * frame) / rate - 0.04);
  const endTime = (i: number) => Math.min(samples.length / rate, ((i + 1) * frame) / rate + 0.04);
  let start = startTime(first);
  for (let i = first + 1; i < peaks.length; i++) {
    if (peaks[i] < threshold) continue;
    if (i - last > 8) {
      runs.push({ start, end: endTime(last) });
      start = startTime(i);
    }
    last = i;
  }
  runs.push({ start, end: endTime(last) });
  if (runs.length === words.length) return words.map((word, i) => ({ word, ...runs[i] }));

  // Respect sentence pauses when the number of phrases agrees with the recording.
  const boundaries = tokens.flatMap((token, i) =>
    /[.!?。！？][\p{Pf}\p{Pe}"']*$/u.test(token) || i === words.length - 1 ? [i + 1] : [],
  );
  if (boundaries.length !== runs.length) {
    boundaries.splice(0, boundaries.length, words.length);
    runs[0].end = endTime(last);
  }
  return boundaries.flatMap((until, i) => {
    const segment = words.slice(boundaries[i - 1] ?? 0, until);
    const weights = segment.map((word) => Math.sqrt([...word].length));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const { start, end } = runs[i];
    let offset = 0;
    return segment.map((word, j) => {
      const from = start + ((end - start) * offset) / total;
      offset += weights[j];
      return { word, start: from, end: start + ((end - start) * offset) / total };
    });
  });
}

// Whisper can hear "Neve" for a transcript's "Niamh". Keep that spelling when
// the timing overlaps and the surrounding words agree. Don't shift words over gaps.
export function guideWordTimes(transcript: RecognizedWord[], recognized: RecognizedWord[]) {
  const times = recognized.map((token) => ({
    ...token,
    word: guideSpelling(token.word) || token.word,
  }));
  if (times.length !== transcript.length) return times;
  const matches = times.map(
    (token, i) => token.word.toLowerCase() === transcript[i].word.toLowerCase(),
  );
  return times.map((token, i) => {
    const original = transcript[i];
    const anchored = (i === 0 || matches[i - 1]) && (i === times.length - 1 || matches[i + 1]);
    const overlaps = token.start < original.end && token.end > original.start;
    return matches[i] || (anchored && overlaps) ? { ...token, word: original.word } : token;
  });
}

export function guideClip(audio: AudioBuffer, range: GuideRange) {
  const { sampleRate, length, numberOfChannels } = audio;
  const first = Math.round(range.start * sampleRate);
  const last = Math.round(range.end * sampleRate);
  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first < 0 ||
    last > length ||
    last - first < sampleRate * 0.05 ||
    last - first > sampleRate * maxGuideSeconds
  )
    return null;
  const clip = new AudioBuffer({ sampleRate, length: last - first, numberOfChannels });
  let peak = 0;
  for (let channel = 0; channel < numberOfChannels; channel++) {
    const source = audio.getChannelData(channel).subarray(first, last);
    const output = clip.getChannelData(channel);
    const fade = Math.round(sampleRate * 0.004);
    for (let i = 0; i < source.length; i++) {
      output[i] = source[i] * Math.min(1, i / fade, (source.length - i - 1) / fade);
      peak = Math.max(peak, Math.abs(output[i]));
    }
  }
  return peak >= 0.001 ? audioBufferToWav(clip) : null;
}
