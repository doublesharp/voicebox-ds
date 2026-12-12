import { AudioLines } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { useStudio } from './context';
import { GuidePlayback } from './PronunciationRecording';
import type { PronunciationRule } from './pronunciation';
import {
  findVoiceRule,
  type GuideRange,
  guideClip,
  guideSpelling,
  guideWordTimes,
  maxGuideSeconds,
  sampleWords,
  type VoiceSample,
} from './pronunciation-guide';
import { errorMessage } from './session';
import type { RecognizedWord } from './speech-review-client';
import type { StudioPassage } from './types';
import { Field, StudioButton } from './ui';

interface GuideProps {
  passage: StudioPassage;
  profileId: string;
  rules: PronunciationRule[];
  disabled: boolean;
  onUse: (file: File, word: string, existing?: PronunciationRule) => Promise<void>;
  onCancel: () => void;
}

export function VoiceSampleGuide({ samples, ...props }: GuideProps & { samples: VoiceSample[] }) {
  const { actionBusy } = useStudio();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [id, setId] = useState(samples[0].asset_id);
  const sample = samples.find((item) => item.asset_id === id) ?? samples[0];
  const name = String(props.passage.voice_snapshot?.name || 'this voice');
  return (
    <section className="studio-sample-guide" aria-label="Learn from voice">
      <div className="studio-pronunciation-rule-heading">
        <h3 ref={heading} tabIndex={-1}>
          Learn from {name}
        </h3>
        <StudioButton disabled={actionBusy} onClick={props.onCancel}>
          Cancel
        </StudioButton>
      </div>
      {samples.length > 1 && (
        <Field label="Voice sample">
          <select
            value={sample.asset_id}
            disabled={props.disabled}
            onChange={(event) => setId(event.target.value)}
          >
            {samples.map((item, i) => (
              <option key={item.asset_id} value={item.asset_id}>
                {i + 1}. {item.reference_text.slice(0, 60)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <SampleEditor key={sample.asset_id} sample={sample} {...props} />
    </section>
  );
}

function SampleEditor({
  sample,
  passage,
  profileId,
  rules,
  disabled,
  onUse,
}: GuideProps & { sample: VoiceSample }) {
  const { client, project } = useStudio();
  const [audio, setAudio] = useState<AudioBuffer>();
  const [transcript, setTranscript] = useState<RecognizedWord[]>([]);
  const [recognized, setRecognized] = useState<RecognizedWord[]>([]);
  const [word, setWord] = useState('');
  const [selected, setSelected] = useState<number>();
  const [range, setRange] = useState<GuideRange>({ start: 0, end: 0 });
  const [timing, setTiming] = useState<'estimate' | 'finding' | 'recognized' | 'manual'>(
    'estimate',
  );
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const recognition = useRef<AbortController | null>(null);
  const duration = project.assets.find((item) => item.id === sample.asset_id)?.duration;
  const source = word.trim();
  const previous = findVoiceRule(rules, profileId, source);
  const busy = disabled || timing === 'finding';
  const words = timing === 'recognized' ? recognized : transcript;

  useEffect(() => {
    if (!duration || !(duration > 0 && duration <= 120)) {
      setError('Choose an available voice sample of up to two minutes.');
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    async function prepare() {
      try {
        const blob = await client.download(client.assetAudio(sample.asset_id), signal);
        if (signal.aborted) return;
        const context = new OfflineAudioContext(1, 1, 24000);
        const buffer = await context.decodeAudioData(await blob.arrayBuffer());
        if (signal.aborted) return;
        const tokens = sampleWords(
          buffer.getChannelData(0),
          buffer.sampleRate,
          sample.reference_text,
        );
        setAudio(buffer);
        setTranscript(tokens);
        setRange({ start: 0, end: Math.min(maxGuideSeconds, buffer.duration) });
        if (tokens.length === 1) {
          setRange({ start: tokens[0].start, end: tokens[0].end });
          setWord(tokens[0].word);
          setSelected(0);
        }
      } catch {
        if (!signal.aborted)
          setError('Could not open the voice sample. Try another sample or record a guide.');
      }
    }
    void prepare();
    return () => {
      controller.abort();
      recognition.current?.abort();
    };
  }, [client, sample.asset_id, sample.reference_text, duration]);

  const peaks = useMemo(() => {
    if (!audio) return [];
    const data = audio.getChannelData(0);
    const count = 144;
    const values = Array.from({ length: count }, (_, i) => {
      let peak = 0;
      for (
        let j = Math.floor((i * data.length) / count);
        j < Math.floor(((i + 1) * data.length) / count);
        j++
      )
        peak = Math.max(peak, Math.abs(data[j]));
      return peak;
    });
    const max = Math.max(0.001, ...values);
    return values.map((value) => Math.max(1.5, (value / max) * 38));
  }, [audio]);
  const clip = useMemo(() => audio && guideClip(audio, range), [audio, range]);
  useEffect(() => {
    if (!clip) {
      setUrl('');
      return;
    }
    const next = URL.createObjectURL(clip);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [clip]);

  const choose = (token: RecognizedWord, index: number) => {
    setWord(guideSpelling(token.word));
    setSelected(index);
    setRange({ start: token.start, end: token.end });
    setError('');
  };

  const switchTiming = (mode: 'estimate' | 'recognized', next: RecognizedWord[]) => {
    setTiming(mode);
    // Retain the written spelling, including corrections made in the text field.
    if (
      selected !== undefined &&
      words.length === next.length &&
      words[selected].word === next[selected].word
    ) {
      const { start, end } = next[selected];
      setRange({ start, end });
    } else {
      setSelected(undefined);
    }
  };

  const recognize = async () => {
    const controller = new AbortController();
    recognition.current = controller;
    setTiming('finding');
    setError('');
    try {
      const result = await client.pronunciationWords(
        project.id,
        passage.id,
        sample.asset_id,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!result.words.length) {
        setTiming('manual');
        return;
      }
      const timed = guideWordTimes(transcript, result.words);
      setRecognized(timed);
      switchTiming('recognized', timed);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setTiming('estimate');
        setError(errorMessage(reason));
      }
    }
  };
  if (!audio)
    return error ? (
      <p role="alert" className="studio-error">
        {error}
      </p>
    ) : (
      <output>Opening sample…</output>
    );
  const tooLong = range.end - range.start > maxGuideSeconds;
  return (
    <>
      <p>
        Pick a word in the sample. Listen and adjust the clip to include just the sound you want.
      </p>
      {!!words.length && (
        <div className="studio-guide-words">
          {words.map((token, index) => (
            <button
              key={`${token.start}-${index}`}
              type="button"
              disabled={busy}
              aria-pressed={selected === index}
              onClick={() => choose(token, index)}
            >
              {token.word}
            </button>
          ))}
        </div>
      )}
      <div className="studio-guide-timing">
        <span className="studio-note">
          {timing === 'recognized'
            ? 'Whisper word times'
            : timing === 'manual'
              ? 'Local word times unavailable. Adjust the estimated clip by ear.'
              : 'Estimated word times'}
        </span>
        {recognized.length > 0 && transcript.length > 0 ? (
          <StudioButton
            disabled={busy}
            onClick={() =>
              timing === 'recognized'
                ? switchTiming('estimate', transcript)
                : switchTiming('recognized', recognized)
            }
          >
            {timing === 'recognized' ? 'Use sample timing' : 'Use Whisper timing'}
          </StudioButton>
        ) : (
          (timing === 'estimate' || timing === 'finding') && (
            <StudioButton
              disabled={busy}
              onClick={recognize}
              title="Use a local Whisper model to locate words in this sample"
            >
              <AudioLines size={14} />{' '}
              {timing === 'finding' ? 'Finding words…' : 'Find with Whisper'}
            </StudioButton>
          )
        )}
      </div>
      <Field label="Written in the script">
        <Input
          maxLength={200}
          value={word}
          disabled={busy}
          placeholder="Word or phrase"
          onChange={(e) => setWord(e.target.value)}
        />
      </Field>
      <div className="studio-guide-clip">
        <svg
          className="studio-guide-wave"
          viewBox={`0 0 ${peaks.length * 3} 42`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {peaks.map((height, index) => {
            const position = ((index + 0.5) / peaks.length) * audio.duration;
            return (
              <rect
                key={position}
                x={index * 3}
                y={(42 - height) / 2}
                width="2"
                height={height}
                rx="1"
                opacity={position >= range.start && position <= range.end ? 1 : 0.23}
              />
            );
          })}
        </svg>
        {(['start', 'end'] as const).map((edge) => (
          <label key={edge}>
            <span>{edge === 'start' ? 'Start' : 'End'}</span>
            <input
              type="range"
              min={0}
              max={audio.duration}
              step={0.01}
              value={range[edge]}
              disabled={busy}
              aria-label={edge === 'start' ? 'Clip start' : 'Clip end'}
              aria-valuetext={`${range[edge].toFixed(2)} seconds`}
              onChange={(e) => {
                const value = e.currentTarget.valueAsNumber;
                setRange(
                  edge === 'start'
                    ? { start: Math.max(0, Math.min(value, range.end - 0.05)), end: range.end }
                    : {
                        start: range.start,
                        end: Math.min(audio.duration, Math.max(value, range.start + 0.05)),
                      },
                );
              }}
            />
            <span>{range[edge].toFixed(2)} s</span>
          </label>
        ))}
        {clip && url ? (
          <GuidePlayback key={url} url={url} label="Selected pronunciation" />
        ) : (
          <p className="studio-note">
            {tooLong ? 'Choose up to eight seconds.' : 'Select a section with audible speech.'}
          </p>
        )}
      </div>
      {source.length > 200 && (
        <p className="studio-error">Use at most 200 characters for the written phrase.</p>
      )}
      {previous && (
        <p className="studio-note">
          This replaces the existing pronunciation for “{previous.source}” in this voice.
        </p>
      )}
      {!previous && rules.length >= 200 && (
        <p className="studio-error">Remove a rule to add a new guide.</p>
      )}
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      <StudioButton
        primary
        disabled={
          busy || !source || source.length > 200 || !clip || (!previous && rules.length >= 200)
        }
        onClick={async () => {
          if (!clip) return;
          setError('');
          try {
            await onUse(new File([clip], 'word-guide.wav', { type: clip.type }), source, previous);
          } catch (reason) {
            setError(errorMessage(reason));
          }
        }}
      >
        {previous ? 'Replace pronunciation' : 'Use voice clip'}
      </StudioButton>
      <p className="studio-note">
        Only this voice in this project uses the guide. Project archives include the clip.
      </p>
    </>
  );
}
