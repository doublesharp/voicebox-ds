import { Check, Mic, Plus, Square, Upload } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { MicrophonePermissionHelp } from '@/components/MicrophoneSelector/MicrophonePermissionHelp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAudioRecording } from '@/lib/hooks/useAudioRecording';
import type { StudioClient, StudioProfile } from './client';
import { TrainingCheck, WordEditor } from './PersonaTraining';
import { GuidePlayback } from './PronunciationRecording';
import {
  type DraftReading,
  newReading,
  nextLesson,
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
  initialWord?: string;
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
  initialWord,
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
  const [section, setSection] = useState(initialWord ? 'Words' : 'Train');
  const lesson = nextLesson(draft.readings);
  const complete = draft.readings.filter((r) => (r.file || r.id) && r.transcript.trim()).length;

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
      <div className="persona-tabs">
        {['Train', 'Character', 'Words'].map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={section === label}
            disabled={locked}
            onClick={() => setSection(label)}
          >
            {label}
          </button>
        ))}
      </div>
      {section === 'Train' && (
        <div className="persona-sheet">
          <div className="persona-actions">
            <strong className="persona-name">Performances · {complete} of 8 recorded</strong>
            <Button
              size="sm"
              variant="outline"
              disabled={locked || draft.readings.length >= 8}
              onClick={() => {
                const next = draft.readings.length;
                change({
                  ...draft,
                  readings: [...draft.readings, newReading(lesson < 0 ? next : lesson)],
                });
                select(next);
              }}
            >
              <Plus />
              Add performance
            </Button>
          </div>
          <small>
            Start with a natural reading. Add a new mood when you’re ready, or save after one line.
          </small>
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
          <TrainingCheck
            client={client}
            reading={reading}
            baseline={draft.readings[0]}
            personaId={draft.id}
          />
          {complete === draft.readings.length && lesson >= 0 && draft.readings.length < 8 && (
            <div className="persona-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => {
                  change({ ...draft, readings: [...draft.readings, newReading(lesson)] });
                  select(draft.readings.length);
                }}
              >
                Next · {prompts[lesson].label}
              </Button>
              <small>Optional training prompt</small>
            </div>
          )}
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
      )}
      {section === 'Character' && (
        <div className="persona-sheet">
          <p>
            Describe how this character speaks. Direct uses these traits to suggest a recorded
            performance and pace.
          </p>
          {(
            [
              ['personality', 'Personality', 'Curious, warm and slyly funny'],
              ['style', 'Speaking style', 'Conversational, like telling a story to one friend'],
              ['cadence', 'Cadence', 'Measured, with a pause before the last word'],
              ['range', 'Emotional range', 'Quiet wonder, rarely angry, easily moved to laughter'],
            ] as const
          ).map(([key, label, placeholder]) => (
            <Field key={key} label={label}>
              <Textarea
                rows={2}
                maxLength={300}
                placeholder={placeholder}
                value={draft.character?.[key] ?? ''}
                disabled={locked}
                onChange={(event) =>
                  change({ ...draft, character: { ...draft.character, [key]: event.target.value } })
                }
              />
            </Field>
          ))}
        </div>
      )}
      {section === 'Words' && (
        <section className="persona-words">
          <p>
            Record a name or phrase as this character says it. You can also type a spoken alias.
            Studio keeps the original script.
          </p>
          <div className="persona-actions">
            <strong className="persona-name">Pronunciations</strong>
            <Button
              size="sm"
              variant="outline"
              disabled={locked || draft.words.length >= 32}
              onClick={() =>
                change({ ...draft, words: [{ source: '', replacement: '' }, ...draft.words] })
              }
            >
              <Plus />
              Add word
            </Button>
          </div>
          {draft.words.map((word, i) => (
            <WordEditor
              // biome-ignore lint/suspicious/noArrayIndexKey: Reordering is disabled during recording. Spelling can change.
              key={i}
              word={word}
              index={i}
              client={client}
              personaId={draft.id}
              locked={locked}
              setCapturing={setCapturing}
              change={(next) =>
                change({ ...draft, words: draft.words.map((w, n) => (i === n ? next : w)) })
              }
              remove={() => change({ ...draft, words: draft.words.filter((_, n) => i !== n) })}
            />
          ))}
        </section>
      )}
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
            else if (issue.includes('pronunciation')) setSection('Words');
            else setSection('Train');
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
