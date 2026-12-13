import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { Preference } from './actor-memory';
import type { StudioClient } from './client';
import type { DirectionResult, Persona } from './personas';
import { errorMessage } from './session';
import { Field } from './ui';

export function CharacterDirector({
  client,
  actor,
  script,
  preferred,
  production,
  onPick,
}: {
  client: StudioClient;
  actor: Persona;
  script?: string;
  preferred?: Preference;
  production?: string;
  onPick: (pref: Preference, listen: boolean) => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [useModel, setUseModel] = useState(true);
  const [result, setResult] = useState<DirectionResult>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);
  const suggest = async () => {
    if (pending) return;
    const job = new AbortController();
    active.current = job;
    setPending(true);
    setError('');
    setResult(undefined);
    try {
      const response = await client.directPersona(
        actor,
        {
          instruction,
          script: script?.slice(0, 600) ?? '',
          production: production ?? '',
          preferred_id: preferred?.reading,
          preferred_speed: preferred?.speed,
          use_model: useModel,
        },
        job.signal,
      );
      if (!job.signal.aborted) setResult(response);
    } catch (e) {
      if (!job.signal.aborted) setError(errorMessage(e));
    } finally {
      if (active.current === job) setPending(false);
    }
  };
  const traits = Object.values(actor.character ?? {}).filter(Boolean);
  return (
    <div className="persona-words">
      {traits.length > 0 && <p className="persona-quote">{traits.join(' · ')}</p>}
      {production && (
        <details>
          <summary>Production notes</summary>
          <p>{production}</p>
        </details>
      )}
      <Field
        label="How should this sound?"
        hint={
          script
            ? 'Uses the selected passage as context. Only the performance and pace will change.'
            : 'Describe the scene and delivery in your own words.'
        }
      >
        <Textarea
          rows={3}
          disabled={pending}
          value={instruction}
          maxLength={600}
          placeholder="She just found the letter. Read it softly and a little slower."
          onChange={(e) => {
            setInstruction(e.target.value);
            setResult(undefined);
          }}
        />
      </Field>
      <label className="studio-check">
        <input
          type="checkbox"
          checked={useModel}
          disabled={pending}
          onChange={(e) => {
            setUseModel(e.target.checked);
            setResult(undefined);
          }}
        />{' '}
        Use local Qwen when installed
      </label>
      <div className="persona-actions">
        <Button
          disabled={pending || (!instruction.trim() && !script?.trim())}
          onClick={() => void suggest()}
        >
          {pending ? 'Choosing a reading…' : 'Suggest delivery'}
        </Button>
        {pending && (
          <Button variant="outline" onClick={() => active.current?.abort()}>
            Cancel direction
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {result && (
        <div className="persona-notice" aria-live="polite">
          <strong>
            {result.label} · {result.speed.toFixed(2)}×
          </strong>
          <p>
            Based on {result.reason}.{' '}
            {result.pace === 'slow'
              ? 'Slowed down for a more deliberate delivery.'
              : result.pace === 'fast'
                ? 'Sped up for a brisker delivery.'
                : ''}
          </p>
          {result.model !== 'local' && (
            <small>
              {result.model === 'uncached'
                ? 'Local Qwen is not installed. '
                : result.model === 'fallback'
                  ? 'Qwen couldn’t suggest a reading. '
                  : ''}
              Matched using recording names and wording.
            </small>
          )}
          {actor.readings.length === 1 && (
            <small>Add another performance in Train for more variety.</small>
          )}
          <div className="persona-actions">
            <Button
              onClick={() => onPick({ reading: result.reading_id, speed: result.speed }, true)}
            >
              Try in audition
            </Button>
            <Button
              variant="outline"
              onClick={() => onPick({ reading: result.reading_id, speed: result.speed }, false)}
            >
              Choose delivery
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
