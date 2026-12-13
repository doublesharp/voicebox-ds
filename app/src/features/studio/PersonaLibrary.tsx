import { AudioLines, Check, Drama, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { MemoryPanel } from './ActorMemory';
import {
  clearPersonaMemory,
  type Preference,
  preferredDelivery,
  recurringCorrections,
  selectedDeliveries,
  useActorMemory,
} from './actor-memory';
import { CharacterDirector } from './CharacterDirector';
import type { StudioClient, StudioProfile } from './client';
import { PersonaAudition } from './PersonaAudition';
import { PersonaEditor } from './PersonaEditor';
import { PersonaVersions } from './PersonaVersions';
import { GuidePlayback } from './PronunciationRecording';
import { newReading, type Persona, type PersonaDraft, type Reading } from './personas';
import { errorMessage } from './session';
import type { StudioProject } from './types';
import { Field } from './ui';
import './studio.css';
import './personas.css';

interface Props {
  client: StudioClient;
  profiles: Pick<StudioProfile, 'id' | 'name' | 'voice_type'>[];
  initialWord?: string;
  script?: string;
  project?: StudioProject;
  currentSpeed?: number;
  language?: string;
  currentId?: string | null;
  currentRevision?: number;
  currentReading?: string;
  count?: number;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  matchesSelection?: (persona: Persona, reading: Reading) => boolean;
  onCast?: (persona: Persona, reading: Reading) => Promise<void>;
}

export function PersonaLibrary(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (discard) keepEditing.current?.focus();
  }, [discard]);
  useEffect(() => {
    if (!dirty && !capturing) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, capturing]);
  const close = () => {
    setDirty(false);
    setDiscard(false);
    setOpen(false);
    props.onOpenChange?.(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
          props.onOpenChange?.(true);
        } else if (!busy && !capturing) {
          if (discard) setDiscard(false);
          else if (dirty) setDiscard(true);
          else close();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          disabled={props.disabled}
          size={props.onCast || props.initialWord ? 'sm' : 'default'}
        >
          <Drama />
          {props.initialWord
            ? 'Teach word'
            : props.onCast
              ? props.currentId
                ? 'Change persona'
                : 'Choose persona'
              : 'Personas'}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent className="studio studio-modal persona-library">
          {discard ? (
            <>
              <DialogHeader>
                <DialogTitle>Discard persona edits?</DialogTitle>
                <DialogDescription>Unsaved recordings and changes will be lost.</DialogDescription>
              </DialogHeader>
              <div className="persona-actions">
                <Button ref={keepEditing} onClick={() => setDiscard(false)}>
                  Keep editing
                </Button>
                <Button variant="destructive" onClick={close}>
                  Discard changes
                </Button>
              </div>
            </>
          ) : null}
          <div hidden={discard}>
            <Library
              hidden={discard}
              capturing={capturing}
              setCapturing={setCapturing}
              confirmDiscard={dirty ? () => setDiscard(true) : undefined}
              {...props}
              busy={busy}
              setBusy={setBusy}
              setDirty={setDirty}
              close={close}
            />
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

function Library({
  hidden,
  project,
  currentSpeed,
  script,
  language,
  initialWord,
  client,
  profiles,
  onCast,
  matchesSelection,
  capturing,
  setCapturing,
  confirmDiscard,
  currentId,
  currentRevision,
  currentReading,
  count,
  close,
  busy,
  setBusy,
  setDirty,
}: Props & {
  hidden: boolean;
  capturing: boolean;
  setCapturing: (v: boolean) => void;
  confirmDiscard?: () => void;
  close: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setDirty: (value: boolean) => void;
}) {
  const [tab, setTab] = useState('Performance');
  const [items, setItems] = useState<Persona[]>();
  const [selected, setSelected] = useState(currentId);
  const [readingId, setReadingId] = useState(currentReading);
  const [pace, setPace] = useState<number | undefined>(currentSpeed);
  const chooseReading = (id?: string, speed?: number) => {
    setReadingId(id);
    setPace(speed);
  };
  const pick = (preference: Preference) => chooseReading(preference.reading, preference.speed);
  const [suggestedWord, setSuggestedWord] = useState<string>();
  const [draft, setDraft] = useState<PersonaDraft>();
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const persona = items?.find((item) => item.id === selected) ?? items?.[0];
  const memory = useActorMemory(client.baseUrl, persona?.id, project?.id);
  const groups = useMemo(
    () => (project && persona ? selectedDeliveries(project, persona) : []),
    [project, persona],
  );
  const noteDirty = !draft && !!confirmDiscard;
  const corrections = useMemo(
    () =>
      project && persona && persona.words.length < 32 ? recurringCorrections(project, persona) : [],
    [project, persona],
  );
  const preferred = persona && preferredDelivery(persona, memory, project?.id);
  const pinned = persona?.readings.find((r) => r.id === readingId);
  const source =
    pinned ?? persona?.readings.find((r) => r.id === preferred?.reading) ?? persona?.readings[0];
  const speed = pinned ? pace : preferred?.speed;
  const reading = source && { ...source, speed: speed ?? source.speed };
  const suggested =
    groups[0] &&
    groups[0].count >= 2 &&
    groups[0].key !== memory.dismissed.current &&
    (preferred?.reading !== groups[0].pref.reading || preferred?.speed !== groups[0].pref.speed);
  const applied = persona && reading && matchesSelection?.(persona, reading);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry starts a fresh request even on the same server.
  useEffect(() => {
    const controller = new AbortController();
    client
      .personas(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items);
        if (initialWord && currentId) {
          const item = result.items.find((p) => p.id === currentId);
          if (!item) {
            setError('This persona is no longer in the library.');
            return;
          }
          const prior = item.words.find(
            (w) => w.source.toLowerCase() === initialWord.toLowerCase(),
          );
          if (!prior && item.words.length >= 32) {
            setError('Remove a pronunciation before teaching a new word.');
            return;
          }
          setDraft({
            ...item,
            words: [
              prior ?? { source: initialWord, replacement: '' },
              ...item.words.filter((w) => w !== prior),
            ],
          });
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => controller.abort();
  }, [client, reload, initialWord, currentId]);
  const run = async (action: () => Promise<void>) => {
    if (active.current) return;
    setBusy(true);
    active.current = true;
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
      active.current = false;
    }
  };
  const edit = (value?: PersonaDraft) => {
    setDirty(false);
    setError('');
    setDraft(value);
    setSuggestedWord(undefined);
    setTab('Performance');
    setDeleting(false);
    panel.current?.closest('.persona-library')?.scrollTo?.(0, 0);
  };
  const versions = (
    <PersonaVersions
      key={`${persona?.id}:${persona?.revision}`}
      actor={persona}
      client={client}
      busy={busy}
      run={run}
      update={(value) => {
        setItems((old) => [value, ...(old ?? []).filter((a) => a.id !== value.id)]);
        setSelected(value.id);
        chooseReading();
        setTab('Performance');
      }}
    />
  );
  const fresh = () =>
    edit({ name: '', description: '', revision: 0, words: [], readings: [newReading(0)] });
  const errorNotice = error && (
    <p role="alert" className="studio-error">
      {error}
    </p>
  );
  return (
    <div ref={panel} className="persona-flow">
      {!hidden && (
        <DialogHeader>
          <DialogTitle>
            {draft
              ? draft.id
                ? 'Edit persona'
                : 'Create persona'
              : onCast
                ? 'Choose a persona'
                : 'Personas'}
          </DialogTitle>
          <DialogDescription>
            {draft
              ? initialWord
                ? 'Save a word for future passages. Reapply the persona to update this project.'
                : 'Record a performance, describe the character or teach a word.'
              : onCast
                ? 'Choose a performance to guide the voice and pace of your narration.'
                : 'Build a cast for Studio with your own recordings. Each character can have several performances.'}
          </DialogDescription>
        </DialogHeader>
      )}
      {!draft && currentId && items && !items.some((item) => item.id === currentId) && (
        <p className="persona-notice">
          This persona is no longer in the library. Your project keeps its own copy of the
          performance.
        </p>
      )}
      {draft ? (
        <PersonaEditor
          client={client}
          profiles={profiles}
          initialWord={initialWord ?? suggestedWord}
          draft={draft}
          dirty={!!confirmDiscard}
          busy={busy}
          error={errorNotice}
          change={(next) => {
            setDraft(next);
            setDirty(!next.id || JSON.stringify(next) !== JSON.stringify(persona));
            setError('');
          }}
          capturing={capturing}
          setCapturing={setCapturing}
          cancel={confirmDiscard ?? (initialWord ? close : () => edit())}
          save={() =>
            void run(async () => {
              const saved = await client.savePersona(draft);
              setItems((old) => [saved, ...(old ?? []).filter((item) => item.id !== saved.id)]);
              if (initialWord) {
                close();
                return;
              }
              setSelected(saved.id);
              chooseReading();
              edit();
            })
          }
        />
      ) : !items ? (
        error ? (
          <>
            {errorNotice}
            <Button
              variant="outline"
              onClick={() => {
                setError('');
                setReload((n) => n + 1);
              }}
            >
              Try again
            </Button>
          </>
        ) : (
          <output>Loading personas…</output>
        )
      ) : !persona || !reading ? (
        <div className="persona-empty">
          <Drama size={36} />
          <h3>Who’s telling the story?</h3>
          <p>
            Start with a few seconds of speech. Record a calm narrator, an excited host or a
            character of your own.
          </p>
          <Button onClick={fresh}>
            <Plus />
            Create persona
          </Button>
          {versions}
          {errorNotice}
        </div>
      ) : (
        <>
          <div className="persona-actions">
            <label className="persona-select">
              Character
              <select
                aria-label="Character"
                disabled={busy || noteDirty}
                value={persona.id}
                onChange={(e) => {
                  setSelected(e.target.value);
                  chooseReading();
                  setDeleting(false);
                  setError('');
                }}
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="outline" disabled={busy || noteDirty} onClick={fresh}>
              <Plus />
              New persona
            </Button>
          </div>
          <div className="persona-sheet">
            <div className="persona-actions">
              <div className="persona-stamp">
                <Drama size={24} />
              </div>
              <div className="persona-name">
                <h3>{persona.name}</h3>
                <small>
                  Version {persona.revision} · {persona.readings.length}{' '}
                  {persona.readings.length === 1 ? 'performance' : 'performances'}
                </small>
              </div>
              <Button
                disabled={busy || noteDirty}
                variant="outline"
                size="sm"
                onClick={() => edit(persona)}
              >
                <Pencil />
                Edit persona
              </Button>
            </div>
            <div className="persona-tabs">
              {['Performance', 'Direct', 'Audition', 'Memory'].map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={tab === label}
                  disabled={busy || noteDirty}
                  onClick={() => setTab(label)}
                >
                  {label === 'Performance' ? 'Reading' : label}
                  {label === 'Memory' && (suggested || !!corrections.length) && (
                    <span className="persona-dot">
                      <span className="sr-only">Suggestions available</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
            {tab === 'Performance' && persona.description && <p>{persona.description}</p>}
            {tab === 'Performance' && persona.words.length > 0 && (
              <details>
                <summary>Pronunciations ({persona.words.length})</summary>
                {persona.words.map((word) => (
                  <div key={word.source}>
                    {word.source} → {word.replacement || 'Recorded guide'}
                    {word.guide_id && (
                      <GuidePlayback
                        url={client.readingUrl(persona.id, word.guide_id)}
                        label={`${word.source} pronunciation`}
                      />
                    )}
                  </div>
                ))}
              </details>
            )}
            {tab !== 'Direct' && (
              <fieldset className="persona-choices" aria-label="Performances">
                {persona.readings.map((item, i) => (
                  <button
                    key={item.id}
                    disabled={busy || noteDirty}
                    type="button"
                    aria-pressed={item === source}
                    onClick={() => chooseReading(item.id)}
                  >
                    {item === source ? <Check size={16} /> : <AudioLines size={16} />}
                    <span>{item.label}</span>
                    {i === 0 && <small>Default</small>}
                  </button>
                ))}
              </fieldset>
            )}
            {preferred && tab === 'Performance' && (
              <div className="persona-actions">
                <small>
                  Remembered · {persona.readings.find((r) => r.id === preferred.reading)?.label} ·{' '}
                  {preferred.speed.toFixed(2)}×
                </small>
                {(preferred.reading !== reading.id || preferred.speed !== reading.speed) && (
                  <Button size="sm" variant="outline" onClick={() => pick(preferred)}>
                    Use memory
                  </Button>
                )}
              </div>
            )}
            {(tab === 'Audition' || tab === 'Memory') && (
              <Field label={`Pace · ${reading.speed.toFixed(2)}×`}>
                <input
                  aria-label="Performance pace"
                  type="range"
                  min="0.5"
                  max="2"
                  step="0.05"
                  value={reading.speed}
                  onChange={(e) => chooseReading(reading.id, e.currentTarget.valueAsNumber)}
                />
              </Field>
            )}
            {tab === 'Memory' &&
              corrections.map((rule) => (
                <div key={rule.id} className="persona-notice">
                  <p>You corrected “{rule.source}” for this character in multiple passages.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || noteDirty}
                    onClick={() =>
                      void run(async () => {
                        const file = rule.recording_asset_id
                          ? new File(
                              [await client.download(client.assetAudio(rule.recording_asset_id))],
                              'guide.wav',
                              { type: 'audio/wav' },
                            )
                          : undefined;
                        edit({
                          ...persona,
                          words: [
                            { source: rule.source, replacement: rule.replacement, file },
                            ...persona.words,
                          ],
                        });
                        setSuggestedWord(rule.source);
                        setDirty(true);
                      })
                    }
                  >
                    Review for persona dictionary
                  </Button>
                </div>
              ))}
            {tab === 'Direct' ? (
              <CharacterDirector
                key={persona.id}
                client={client}
                actor={persona}
                script={script}
                production={memory.notes.current}
                preferred={preferred}
                onPick={(pref, listen) => {
                  pick(pref);
                  setTab(listen ? 'Audition' : 'Performance');
                }}
              />
            ) : tab === 'Memory' ? (
              <MemoryPanel
                key={persona.id}
                memory={memory}
                actor={persona}
                project={project}
                reading={reading}
                client={client}
                onPick={pick}
                groups={groups}
                setDirty={setDirty}
              />
            ) : tab === 'Audition' ? (
              <PersonaAudition
                key={persona.id + persona.revision}
                client={client}
                persona={persona}
                reading={reading}
                script={script}
                language={language}
                onSelect={chooseReading}
              />
            ) : (
              <>
                <p className="persona-quote">“{reading.transcript}”</p>
                <div className="persona-actions">
                  <GuidePlayback
                    key={reading.id}
                    label={`${reading.label} reference`}
                    url={client.readingUrl(persona.id, reading.id)}
                  />
                  <span className="studio-note">Generation speed {reading.speed.toFixed(2)}×</span>
                </div>
              </>
            )}
          </div>
          {tab === 'Performance' && versions}
          {currentId === persona.id && currentRevision !== persona.revision && (
            <p className="persona-notice">
              Your passage uses version {currentRevision}. Choosing a performance applies version{' '}
              {persona.revision} to the selection.
            </p>
          )}
          <p className="studio-note">
            {onCast
              ? 'Studio copies this recording and its pronunciations into the project. Existing takes stay available.'
              : 'In Projects, select a passage and open Choose persona under Voice & takes. Saving changes here leaves existing projects unchanged.'}{' '}
            Speech uses Qwen Base.
          </p>
          {errorNotice}
          {deleting ? (
            <div className="persona-notice">
              <p>
                Remove {persona.name} and all its readings from the library? Copies in projects will
                remain.
              </p>
              <div className="persona-actions">
                <Button
                  variant="outline"
                  disabled={busy || noteDirty}
                  onClick={() => setDeleting(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy || noteDirty}
                  onClick={() =>
                    void run(async () => {
                      await client.deletePersona(persona);
                      clearPersonaMemory(client.baseUrl, persona.id);
                      setItems(items.filter((item) => item.id !== persona.id));
                      setSelected(null);
                      chooseReading();
                      setDeleting(false);
                    })
                  }
                >
                  Delete persona
                </Button>
              </div>
            </div>
          ) : (
            <div className="persona-actions persona-end">
              {!onCast && (
                <Button
                  variant="ghost"
                  disabled={busy || noteDirty}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 />
                  Delete
                </Button>
              )}
              <Button variant="outline" disabled={busy} onClick={confirmDiscard ?? close}>
                {onCast ? 'Cancel' : 'Done'}
              </Button>
              {onCast && tab !== 'Direct' && (
                <Button
                  disabled={busy || applied || noteDirty}
                  onClick={() =>
                    void run(async () => {
                      await onCast(persona, reading);
                      close();
                    })
                  }
                >
                  {busy
                    ? 'Applying…'
                    : applied
                      ? 'Already applied'
                      : count === 1
                        ? 'Use for passage'
                        : `Use for ${count} passages`}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
