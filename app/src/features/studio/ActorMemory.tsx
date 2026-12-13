import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { ActorMemory, Preference, selectedDeliveries, useMemory } from './actor-memory';
import type { StudioClient } from './client';
import { GuidePlayback } from './PronunciationRecording';
import type { Persona, Reading } from './personas';
import type { StudioProject } from './types';
import { Field } from './ui';

type Entry<T> = ReturnType<typeof useMemory<T>>;
export function Remember<T>({
  entry,
  choice,
  label,
  describe,
}: {
  entry: Entry<T>;
  choice: T;
  label: string;
  describe: (value: T) => string;
}) {
  const same = JSON.stringify(choice) === JSON.stringify(entry.current);
  return (
    <div className="studio-memory">
      <div className="studio-action-row">
        <Button size="sm" variant="outline" disabled={same} onClick={() => entry.save(choice)}>
          {same ? 'Remembered' : label}
        </Button>
        {entry.previous !== undefined && (
          <Button
            size="sm"
            variant="ghost"
            title={`Restore ${describe(entry.previous)}`}
            onClick={entry.revert}
          >
            Revert
          </Button>
        )}
        {entry.current !== undefined && (
          <Button size="sm" variant="ghost" onClick={entry.forget}>
            Forget
          </Button>
        )}
      </div>
      {entry.current !== undefined && <small>On this device · {describe(entry.current)}</small>}
      {entry.error && <p role="alert">{entry.error}</p>}
    </div>
  );
}

export function MemoryPanel({
  memory,
  actor,
  project,
  reading,
  client,
  onPick,
  groups,
  setDirty,
}: {
  memory: ActorMemory;
  actor: Persona;
  project?: StudioProject;
  reading: Reading;
  client: StudioClient;
  onPick: (value: Preference) => void;
  groups: ReturnType<typeof selectedDeliveries>;
  setDirty: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const note = draft ?? memory.notes.current ?? '';
  const finish = () => {
    setDraft(undefined);
    setDirty(false);
  };
  const best = groups[0];
  const choice = groups.find((x) => x.pref.reading === reading.id && x.pref.speed === reading.speed)
    ?.pref ?? { reading: reading.id, speed: reading.speed };
  const describe = (value: Preference) =>
    `${actor.readings.find((item) => item.id === value.reading)?.label ?? 'Removed performance'} · ${value.speed.toFixed(2)}×`;
  const already = [memory.persona, memory.production].some(
    (x) => x.current?.reading === best?.pref.reading && x.current?.speed === best?.pref.speed,
  );
  function delivery(title: string, entry: Entry<Preference>) {
    const saved = entry.current;
    const example = saved?.example;
    const take =
      project && project.id === example?.project
        ? project.takes.find((t) => t.id === example.take)
        : undefined;
    return (
      <div className="persona-sheet">
        <strong>{title}</strong>
        <Remember
          entry={entry}
          label={saved ? 'Update preference' : 'Remember delivery'}
          choice={choice}
          describe={describe}
        />
        {saved && actor.readings.some((r) => r.id === saved.reading) && (
          <Button variant="outline" size="sm" onClick={() => onPick(saved)}>
            Use saved delivery
          </Button>
        )}
        {take && (
          <div className="persona-actions">
            <small>Selected example</small>
            <GuidePlayback url={client.assetAudio(take.asset_id)} label={`Example for ${title}`} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="persona-words">
      {best && best.count >= 2 && !already && memory.dismissed.current !== best.key && (
        <div className="persona-notice">
          <strong>
            {best.count} selected takes use {describe(best.pref)}
          </strong>
          <p>Start new passages this way?</p>
          <div className="persona-actions">
            <Button
              size="sm"
              onClick={() => {
                if (memory.persona.save(best.pref)) onPick(best.pref);
              }}
            >
              Remember for persona
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (memory.production.save(best.pref)) onPick(best.pref);
              }}
            >
              Only this project
            </Button>
            <Button size="sm" variant="ghost" onClick={() => memory.dismissed.save(best.key)}>
              Ignore
            </Button>
          </div>
        </div>
      )}
      {memory.dismissed.current && (
        <Button size="sm" variant="ghost" onClick={memory.dismissed.forget}>
          Show ignored suggestions
        </Button>
      )}
      {memory.dismissed.error && <p role="alert">{memory.dismissed.error}</p>}
      <small>
        Choose a reading and pace above. Project preferences take priority over the persona. Earlier
        passages stay as recorded.
      </small>
      {delivery('Across projects', memory.persona)}
      {project && (
        <>
          {delivery(project.name, memory.production)}
          <Field
            label="Production notes"
            hint="Save character relationships, recurring terms and direction for this project."
          >
            <Textarea
              value={note}
              maxLength={1200}
              placeholder="Mara speaks softly to her brother. Keep the harbor scenes unhurried."
              onChange={(e) => {
                setDraft(e.target.value);
                setDirty(e.target.value !== (memory.notes.current ?? ''));
              }}
            />
          </Field>
          <div className="persona-actions">
            <Button
              size="sm"
              disabled={!note.trim() || note.trim() === memory.notes.current}
              onClick={() => {
                if (memory.notes.save(note.trim())) finish();
              }}
            >
              Save notes
            </Button>
            {draft !== undefined && (
              <Button variant="ghost" size="sm" onClick={finish}>
                Discard draft
              </Button>
            )}
            {memory.notes.previous && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (memory.notes.revert()) finish();
                }}
              >
                Revert notes
              </Button>
            )}
            {memory.notes.current && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (memory.notes.forget()) finish();
                }}
              >
                Forget notes
              </Button>
            )}
          </div>
          {memory.notes.error && <p role="alert">{memory.notes.error}</p>}
        </>
      )}
    </div>
  );
}
