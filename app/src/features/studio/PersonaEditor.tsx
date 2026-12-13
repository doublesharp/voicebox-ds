import { Check, Mic, Plus, Square, Upload, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { MicrophonePermissionHelp } from '@/components/MicrophoneSelector/MicrophonePermissionHelp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAudioRecording } from '@/lib/hooks/useAudioRecording';
import type { StudioClient, StudioProfile } from './client';
import { GuidePlayback } from './PronunciationRecording';
import {
  type DraftReading,
  newReading,
  type PersonaDraft,
  prompts,
  validateDraft,
} from './personas';
import { errorMessage } from './session';
import { Field } from './ui';

interface Props {
  client: StudioClient;
  profiles: Pick<StudioProfile, 'id' | 'name' | 'voice_type'>[];
  draft: PersonaDraft;
  dirty: boolean;
  busy: boolean;
  change: (value: PersonaDraft) => void;
  cancel: () => void;
  save: () => void;
  capturing: boolean;
  setCapturing: (v: boolean) => void;
  error: ReactNode;
}

export function PersonaEditor({
  client,
  profiles,
  draft,
  dirty,
  capturing,
  setCapturing,
  busy,
  change,
  cancel,
  save,
  error,
}: Props) {
  const [index, setIndex] = useState(0);

  const [attempted, setAttempted] = useState(false);
  const reading = draft.readings[index];
  const locked = busy || capturing;
  const issue = validateDraft(draft);

  const update = (patch: Partial<DraftReading>) =>
    change({
      ...draft,
      readings: draft.readings.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    });
  const without = () => draft.readings.filter((_, i) => i !== index);
  const select = (i: number) => {
    setIndex(i);
    setAttempted(false);
  };
  return (
    <>
      <div className="persona-intro">
        <Field label="Character name">
          <Input
            disabled={locked}
            autoFocus
            maxLength={80}
            placeholder="Mara Vale"
            value={draft.name}
            onChange={(e) => change({ ...draft, name: e.target.value })}
          />
        </Field>
        <Field label="Character notes (optional)">
          <Input
            disabled={locked}
            value={draft.description}
            maxLength={600}
            placeholder="A curious guide who takes her time"
            onChange={(e) => change({ ...draft, description: e.target.value })}
          />
        </Field>
      </div>
      <div className="persona-sheet">
        <div className="persona-actions">
          <strong className="persona-name">Performances</strong>
          <Button
            size="sm"
            variant="outline"
            disabled={locked || draft.readings.length >= 8}
            onClick={() => {
              const next = draft.readings.length;
              change({ ...draft, readings: [...draft.readings, newReading(next)] });
              select(next);
            }}
          >
            <Plus />
            Add performance
          </Button>
        </div>
        {draft.readings.length > 1 && (
          <fieldset className="persona-choices" aria-label="Edit a performance">
            {draft.readings.map((item, i) => (
              <button
                key={item.id ?? i}
                disabled={locked}
                type="button"
                aria-pressed={i === index}
                onClick={() => select(i)}
              >
                {i === index && <Check size={15} />}
                <span>{item.label || `Performance ${i + 1}`}</span>
                {i === 0 && <small>Default</small>}
              </button>
            ))}
          </fieldset>
        )}
        <div className="persona-intro">
          <Field label="Performance name">
            <Input
              disabled={locked}
              value={reading.label}
              placeholder="Warm and calm"
              maxLength={48}
              onChange={(event) => update({ label: event.target.value })}
            />
          </Field>
          <Field label={`Generation speed · ${reading.speed.toFixed(2)}×`}>
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.05}
              value={reading.speed}
              disabled={locked}
              onChange={(e) => update({ speed: e.currentTarget.valueAsNumber })}
            />
          </Field>
        </div>
        <Field
          label="Recording script"
          hint="Read this line or write your own. The transcript must match your recording."
        >
          <Textarea
            disabled={locked}
            value={reading.transcript}
            rows={2}
            maxLength={1200}
            onChange={(event) => update({ transcript: event.target.value })}
          />
        </Field>
        <Recording
          key={`${draft.readings.length}-${index}`}
          client={client}
          profiles={profiles}
          personaId={draft.id}
          reading={reading}
          update={update}
          capturing={capturing}
          setCapturing={setCapturing}
          busy={busy}
        />
        {draft.readings.length > 1 && (
          <div className="persona-actions">
            {index > 0 && (
              <Button
                size="sm"
                disabled={locked}
                variant="outline"
                onClick={() => {
                  change({ ...draft, readings: [reading, ...without()] });
                  select(0);
                }}
              >
                Make default
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => {
                change({ ...draft, readings: without() });
                select(0);
              }}
            >
              Remove performance
            </Button>
          </div>
        )}
      </div>
      <section className="persona-words">
        <div className="persona-actions">
          <strong className="persona-name">Pronunciations</strong>
          <Button
            size="sm"
            variant="outline"
            disabled={locked || draft.words.length >= 32}
            onClick={() =>
              change({ ...draft, words: [...draft.words, { source: '', replacement: '' }] })
            }
          >
            <Plus />
            Add word
          </Button>
        </div>
        {draft.words.map((word, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: All inputs are controlled and the spelling itself is editable.
          <div className="persona-word" key={i}>
            {(['source', 'replacement'] as const).map((key) => (
              <Input
                key={key}
                disabled={locked}
                aria-label={`${key === 'source' ? 'Spelling' : 'Say as'} ${i + 1}`}
                placeholder={key === 'source' ? 'Spelling' : 'Say as'}
                value={word[key]}
                maxLength={key === 'source' ? 200 : 500}
                onChange={(event) =>
                  change({
                    ...draft,
                    words: draft.words.map((w, n) =>
                      n === i ? { ...w, [key]: event.target.value } : w,
                    ),
                  })
                }
              />
            ))}
            <Button
              size="icon"
              variant="ghost"
              disabled={locked}
              aria-label={`Remove word ${i + 1}`}
              onClick={() => change({ ...draft, words: draft.words.filter((_, n) => n !== i) })}
            >
              <X />
            </Button>
          </div>
        ))}
      </section>
      <p className="studio-note">
        Save only voices you have permission to use. Your Voicebox server stores the recordings.
        Qwen uses the selected performance as its reference. Character notes are for you.
      </p>
      {attempted && issue && (
        <p role="alert" className="studio-error">
          {issue}
        </p>
      )}
      {error}
      <div className="persona-actions persona-end">
        <Button disabled={locked} variant="outline" onClick={cancel}>
          Cancel
        </Button>
        <Button
          disabled={locked || (!!draft.id && !dirty)}
          onClick={() => {
            setAttempted(true);
            if (!issue) save();
          }}
        >
          {busy ? 'Saving…' : draft.id ? `Save version ${draft.revision + 1}` : 'Save persona'}
        </Button>
      </div>
    </>
  );
}

function Recording({
  client,
  profiles,
  personaId,
  reading,
  update,
  capturing,
  setCapturing,
  busy,
}: Pick<Props, 'client' | 'profiles' | 'busy'> & {
  personaId?: string;
  reading: DraftReading;
  update: (value: Partial<DraftReading>) => void;
  capturing: boolean;
  setCapturing: (value: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [localUrl, setLocalUrl] = useState('');
  const [profile, setProfile] = useState('');
  const [samples, setSamples] = useState<{ id: string; reference_text: string }[]>();
  const [sampleId, setSampleId] = useState('');
  const [copying, setCopying] = useState(false);
  const sample = samples?.find((item) => item.id === sampleId);
  const clones = profiles.filter((p) => p.voice_type === 'cloned');
  const picker = useRef<AbortController>();
  const attach = (file: File, transcript: string) => {
    if (file.size > 12 * 1024 * 1024) {
      setError('Choose a file of 12 MB or less.');
      return;
    }
    setError('');
    setProfile('');
    setSampleId('');
    setSamples(undefined);
    update({ id: undefined, file, transcript });
  };
  const recorder = useAudioRecording({
    maxDurationSeconds: 30,
    processing: 'clean',
    onRecordingComplete: (blob, duration) => {
      setCapturing(false);
      setRecording(false);
      if (duration !== undefined && duration < 2) {
        setError('Record at least two seconds of speech.');
        return;
      }
      attach(new File([blob], 'performance.wav', { type: blob.type }), reading.transcript);
    },
  });
  useEffect(() => {
    if (recording && recorder.error) {
      setRecording(false);
      setCapturing(false);
      setError(recorder.error);
    }
  }, [recording, recorder.error, setCapturing]);
  useEffect(() => {
    if (!reading.file) {
      setLocalUrl('');
      return;
    }
    const src = URL.createObjectURL(reading.file);
    setLocalUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [reading.file]);
  useEffect(() => () => picker.current?.abort(), []);
  const chooseProfile = async (id: string) => {
    picker.current?.abort();
    setProfile(id);
    setSamples(undefined);
    setSampleId('');
    setError('');
    if (!id) return;
    const request = new AbortController();
    picker.current = request;
    try {
      const result = await client.profileSamples(id, request.signal);
      if (!request.signal.aborted) {
        setSamples(result);
        setSampleId(result[0]?.id || '');
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(errorMessage(reason));
    }
  };
  const copy = async () => {
    if (!sample) return;
    const request = new AbortController();
    picker.current = request;
    setCopying(true);
    setCapturing(true);
    try {
      const blob = await client.download(client.sampleUrl(sample.id), request.signal);
      if (!request.signal.aborted)
        attach(new File([blob], 'voice.wav', { type: blob.type }), sample.reference_text);
    } catch (reason) {
      if (!request.signal.aborted) setError(errorMessage(reason));
    } finally {
      if (!request.signal.aborted) {
        setCopying(false);
        setCapturing(false);
      }
    }
  };
  const url = localUrl || (reading.id && personaId ? client.readingUrl(personaId, reading.id) : '');
  const locked = busy || capturing;
  return (
    <div className="persona-recording">
      {url && !recording && <GuidePlayback key={url} label="Performance preview" url={url} />}
      <div className="persona-actions">
        {recording ? (
          <>
            <Button
              variant="destructive"
              disabled={!recorder.isRecording}
              onClick={() => recorder.stopRecording()}
            >
              <Square />
              {recorder.isRecording
                ? `Stop · ${Math.floor(recorder.duration)}s`
                : recorder.isStarting
                  ? 'Opening microphone…'
                  : 'Processing…'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                recorder.cancelRecording();
                setRecording(false);
                setCapturing(false);
              }}
            >
              Cancel recording
            </Button>
          </>
        ) : (
          <>
            <Button
              disabled={locked || !reading.transcript.trim()}
              onClick={(event) => {
                for (const audio of event.currentTarget
                  .closest('.persona-library')
                  ?.querySelectorAll('audio') ?? [])
                  audio.pause();
                setError('');
                setCapturing(true);
                setRecording(true);
                void recorder.startRecording();
              }}
            >
              <Mic />
              {url ? 'Record again' : 'Record'}
            </Button>
            <Button disabled={locked} variant="outline" onClick={() => input.current?.click()}>
              <Upload />
              Upload audio
            </Button>
            <input
              hidden
              type="file"
              aria-label="Performance audio"
              ref={input}
              accept="audio/wav,audio/flac,audio/mpeg,.wav,.flac,.mp3"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file)
                  attach(
                    file,
                    prompts.some((p) => p.text === reading.transcript) ? '' : reading.transcript,
                  );
              }}
            />
            <small>2–30 seconds · 12 MB max</small>
          </>
        )}
      </div>
      {!!clones.length && !recording && (
        <details>
          <summary>Use a sample from an existing voice</summary>
          <Field label="Cloned voice">
            <select
              value={profile}
              onChange={(e) => void chooseProfile(e.target.value)}
              disabled={locked}
            >
              <option value="">Choose a cloned voice</option>
              {clones.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          {profile && samples && !samples.length && <p>This voice has no samples.</p>}
          {sample && (
            <>
              <Field label="Reference sample">
                <select
                  value={sampleId}
                  onChange={(e) => setSampleId(e.target.value)}
                  disabled={locked}
                >
                  {samples?.map((item, i) => (
                    <option key={item.id} value={item.id}>
                      {i + 1}. {item.reference_text.slice(0, 65)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="persona-actions">
                <GuidePlayback
                  key={sample.id}
                  label="Voice sample"
                  url={client.sampleUrl(sample.id)}
                />
                <Button disabled={locked} size="sm" onClick={() => void copy()}>
                  {copying ? 'Copying…' : 'Use sample and transcript'}
                </Button>
              </div>
            </>
          )}
        </details>
      )}
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {recorder.permissionDenied && <MicrophonePermissionHelp />}
    </div>
  );
}
