import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { StudioClient } from './client';
import { PronunciationRecording } from './PronunciationRecording';
import type { DraftReading, PersonaWord } from './personas';

type Report = Awaited<ReturnType<StudioClient['checkPerformance']>>;

export function TrainingCheck({
  client,
  personaId,
  reading,
  baseline,
}: {
  client: StudioClient;
  personaId?: string;
  reading: DraftReading;
  baseline: DraftReading;
}) {
  const [check, setCheck] = useState<{ report: Report; difference?: number } | 'error'>();
  useEffect(() => {
    const control = new AbortController();
    const measure = async (file?: File, id?: string) => {
      const blob =
        file ??
        (id && personaId
          ? await client.download(client.readingUrl(personaId, id), control.signal)
          : undefined);
      return blob ? client.checkPerformance(blob, control.signal) : undefined;
    };
    setCheck(undefined);
    void (async () => {
      const report = await measure(reading.file, reading.id);
      if (!report || control.signal.aborted) return;
      const reference =
        reading.file !== baseline.file || reading.id !== baseline.id
          ? await measure(baseline.file, baseline.id)
          : undefined;
      if (!control.signal.aborted)
        setCheck({
          report,
          difference: reference ? report.rms_dbfs - reference.rms_dbfs : undefined,
        });
    })().catch(() => {
      if (!control.signal.aborted) setCheck('error');
    });
    return () => control.abort();
  }, [client, personaId, reading.file, reading.id, baseline.file, baseline.id]);
  if (!reading.id && !reading.file) return null;
  if (!check || check === 'error')
    return (
      <small>
        {check === 'error'
          ? 'Audio check unavailable. Listen to the clip before saving.'
          : 'Checking recording levels…'}
      </small>
    );
  const { report, difference } = check;
  const issues = report.issues.map(
    ({ code, suggestion }) =>
      (
        ({
          possible_noise:
            'Listen for steady background noise. Try a quieter room if you hear a hum.',
          clipping: 'Peaks are clipping. Lower the input gain and record again.',
          silence: 'Trim long pauses or start speaking sooner.',
          short: 'Try a complete line of at least three seconds.',
          quiet: 'Move closer to the microphone for a stronger signal.',
        }) as Record<string, string>
      )[code] ?? suggestion,
  );
  if (report.duration_seconds < 2 || report.duration_seconds > 30)
    return (
      <p className="studio-error" role="alert">
        Replace this {report.duration_seconds.toFixed(1)} s recording with a clip between 2 and 30
        seconds.
      </p>
    );
  if (difference !== undefined && Math.abs(difference) >= 6)
    issues.push(
      `This reading is ${Math.abs(difference).toFixed(1)} dB ${difference > 0 ? 'louder' : 'quieter'} than the default. Check your mic distance.`,
    );
  return (
    <div className="persona-check" aria-live="polite">
      <strong>{issues.length ? 'Listen again' : 'Levels look good'}</strong> ·{' '}
      {report.rms_dbfs.toFixed(1)} dBFS average
      {issues.map((issue) => (
        <p key={issue}>{issue}</p>
      ))}
    </div>
  );
}

export function WordEditor({
  word,
  index,
  client,
  personaId,
  change,
  locked,
  setCapturing,
  remove,
}: {
  word: PersonaWord;
  index: number;
  personaId?: string;
  client: StudioClient;
  change: (word: PersonaWord) => void;
  locked: boolean;
  setCapturing: (value: boolean) => void;
  remove: () => void;
}) {
  const [own, setOwn] = useState(false);
  const [clip, setClip] = useState<string>();
  useEffect(() => {
    if (!word.file) {
      setClip(undefined);
      return;
    }
    const url = URL.createObjectURL(word.file);
    setClip(url);
    return () => URL.revokeObjectURL(url);
  }, [word.file]);
  return (
    <div className="persona-sheet">
      <div className="persona-word">
        {(['source', 'replacement'] as const).map((key) => (
          <Input
            key={key}
            disabled={locked}
            aria-label={`${key === 'source' ? 'Spelling' : 'Say as'} ${index + 1}`}
            placeholder={key === 'source' ? 'Spelling' : 'Say as (optional)'}
            value={word[key]}
            maxLength={key === 'source' ? 200 : 500}
            onChange={(e) => change({ ...word, [key]: e.target.value })}
          />
        ))}
        <Button
          size="sm"
          variant="ghost"
          disabled={locked}
          aria-label={`Remove word ${index + 1}`}
          onClick={remove}
        >
          Remove
        </Button>
      </div>
      <PronunciationRecording
        source={word.source}
        audioUrl={
          clip ??
          (word.guide_id && personaId ? client.readingUrl(personaId, word.guide_id) : undefined)
        }
        disabled={locked && !own}
        onStart={() => {
          if (locked) return false;
          setOwn(true);
          setCapturing(true);
          return true;
        }}
        onFinish={() => {
          setOwn(false);
          setCapturing(false);
        }}
        onAttach={async (file) => change({ ...word, guide_id: undefined, file })}
        onRemove={() => change({ source: word.source, replacement: word.replacement })}
      />
    </div>
  );
}
