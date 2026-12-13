import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { StudioClient } from './client';
import { GuidePlayback } from './PronunciationRecording';
import type { Persona, Reading } from './personas';
import { errorMessage } from './session';
import { Field } from './ui';

const clipKey = (reading: Reading) => JSON.stringify([reading.id, reading.speed]);
type Result = Awaited<ReturnType<StudioClient['auditionPersona']>>;
export function PersonaAudition({
  client,
  persona,
  reading,
  script,
  language,
  onSelect,
}: {
  client: StudioClient;
  persona: Persona;
  reading: Reading;
  script?: string;
  language?: string;
  onSelect: (id: string) => void;
}) {
  const [text, setText] = useState(
    script?.slice(0, 300) || 'I thought I knew this place. Then I saw the lights across the water.',
  );
  const [other, setOther] = useState(persona.readings.find((r) => r.id !== reading.id)?.id);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [active, setActive] = useState('');
  const [error, setError] = useState('');
  const clips = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  const b =
    persona.readings.find((r) => r.id === other && r.id !== reading.id) ??
    persona.readings.find((r) => r.id !== reading.id);
  const pair = b ? [reading, b] : [reading];
  const audition = async () => {
    if (active) return;
    const job = new AbortController();
    controller.current = job;
    setError('');
    setResults({});
    try {
      for (const item of pair) {
        setActive(item.label);
        const result = await client.auditionPersona(
          persona,
          item.id,
          text.trim(),
          language ?? 'en',
          item.speed,
          job.signal,
        );
        if (job.signal.aborted) return;
        setResults((old) => ({ ...old, [clipKey(item)]: result }));
      }
    } catch (reason) {
      if (!job.signal.aborted) setError(errorMessage(reason));
    } finally {
      if (controller.current === job) {
        setActive('');
        if (!job.signal.aborted)
          requestAnimationFrame(() => clips.current?.scrollIntoView({ block: 'nearest' }));
      }
    }
  };
  return (
    <div className="persona-words">
      <Field
        label="Audition script"
        hint="Try the same line with different readings. Auditions use the persona dictionary and stay out of your project."
      >
        <Textarea
          rows={3}
          maxLength={300}
          value={text}
          disabled={!!active}
          onChange={(e) => {
            setText(e.target.value);
            setResults({});
          }}
        />
      </Field>
      {b && (
        <Field label="Compare with">
          <select disabled={!!active} value={b.id} onChange={(e) => setOther(e.target.value)}>
            {persona.readings
              .filter((r) => r.id !== reading.id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
          </select>
        </Field>
      )}
      <div className="persona-actions">
        <Button disabled={!!active || !text.trim()} onClick={() => void audition()}>
          {active ? `Rendering ${active}…` : b ? 'Compare readings' : 'Generate audition'}
        </Button>
        {active && (
          <Button variant="outline" onClick={() => controller.current?.abort()}>
            Cancel audition
          </Button>
        )}
      </div>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      <div ref={clips} className={b ? 'persona-pair' : 'persona-words'}>
        {pair.map((item, i) => {
          const result = results[clipKey(item)];
          return (
            <div key={item.id} className="persona-sheet">
              <strong>
                {i ? 'B' : 'A'} · {item.label} · {item.speed.toFixed(2)}×
              </strong>
              <small>Original recording</small>
              <GuidePlayback
                label={`${item.label} recording`}
                url={client.readingUrl(persona.id, item.id)}
              />
              {result && (
                <>
                  <small>Generated · {result.duration.toFixed(1)} s</small>
                  <GuidePlayback
                    key={result.wav.slice(-96) + result.duration}
                    label={`${item.label} audition`}
                    url={`data:audio/wav;base64,${result.wav}`}
                  />
                  {result.similarity != null && (
                    <span>Voice match · {result.similarity.toFixed(3)}</span>
                  )}
                  {i === 1 && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!active}
                      onClick={() => {
                        setOther(reading.id);
                        onSelect(item.id);
                      }}
                    >
                      Use {item.label}
                    </Button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
      {results[clipKey(reading)]?.spoken_text &&
        results[clipKey(reading)].spoken_text !== text.trim() && (
          <small>Spoken line · {results[clipKey(reading)].spoken_text}</small>
        )}
      {results[clipKey(reading)] && (
        <small>
          Voice match compares each generated clip with its original recording. Closer to 1 means
          more similar vocal features. Listen for delivery and clarity too.
        </small>
      )}
    </div>
  );
}
