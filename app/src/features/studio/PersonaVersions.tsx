import { useRef, useState } from 'react';
import { usePlatform } from '@/platform/PlatformContext';
import { memoryKey, useActorMemory, validPreference } from './actor-memory';
import type { StudioClient } from './client';
import { GuidePlayback } from './PronunciationRecording';
import type { Persona } from './personas';
import { Field, StudioButton } from './ui';
export function PersonaVersions({
  actor,
  client,
  busy,
  update,
  run,
}: {
  actor?: Persona;
  client: StudioClient;
  busy: boolean;
  update: (a: Persona) => void;
  run: (fn: () => Promise<void>) => Promise<void>;
}) {
  const [versions, load] = useState<Persona[]>();
  const [version, pick] = useState<number>();
  const [status, note] = useState('');
  const [all, include] = useState(false);
  const [approved, approve] = useState(false);
  const { filesystem } = usePlatform();
  const input = useRef<HTMLInputElement>(null);
  const { persona: memory } = useActorMemory(client.baseUrl, actor?.id);
  const old = versions?.find((v) => v.revision === version);
  const importer = (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".vbpersona,.zip"
        aria-label="Persona pack"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          void run(async () => {
            const record = await client.importPersona(file);
            update(record.persona);
            if (validPreference(record.preference)) {
              try {
                localStorage.setItem(
                  memoryKey(client.baseUrl, 'persona', record.persona.id),
                  JSON.stringify({ current: record.preference }),
                );
                window.dispatchEvent(new Event('voicebox-studio-memory'));
              } catch {
                throw Error('Imported the persona. Could not save the preferred delivery.');
              }
            }
          });
        }}
      />
      <StudioButton disabled={busy} onClick={() => input.current?.click()}>
        Import persona pack
      </StudioButton>
    </>
  );
  if (!actor) return importer;
  const prefix = `/personas/${encodeURIComponent(actor.id)}`;
  return (
    <details
      className="persona-sheet"
      onToggle={(e) => {
        if (e.currentTarget.open && !versions)
          void run(async () => load((await client.versions(actor.id)).items));
      }}
    >
      <summary>Versions & private backup</summary>
      {versions?.length ? (
        <>
          <Field label="Previous version">
            <select disabled={busy} value={version ?? ''} onChange={(e) => pick(+e.target.value)}>
              <option value="">Compare a previous version</option>
              {versions.map((v) => (
                <option key={v.revision} value={v.revision}>
                  v{v.revision} · {v.name} · {v.readings.length} readings · {v.words.length} words
                </option>
              ))}
            </select>
          </Field>
          {old && (
            <div className="persona-words">
              <p>
                {Object.values(old.character ?? {})
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {old.readings.map((r) => (
                <div key={r.id} className="persona-actions">
                  <span>
                    {r.label} · {r.speed.toFixed(2)}×
                  </span>
                  <GuidePlayback
                    label={`Archived ${r.label}`}
                    url={client.url(`${prefix}/versions/audio/${encodeURIComponent(r.id)}`)}
                  />
                </div>
              ))}
              {old.words.map((w) => (
                <span key={w.source}>
                  {w.source} → {w.replacement || 'Recording'}
                </span>
              ))}
              <StudioButton
                disabled={busy}
                onClick={() =>
                  void run(async () => update(await client.restorePersona(actor, old.revision)))
                }
              >
                Restore as version {actor.revision + 1}
              </StudioButton>
            </div>
          )}
        </>
      ) : (
        <small>
          Future edits keep a copy of the previous version, including removed recordings. Deleting
          the persona clears its library history.
        </small>
      )}
      <p>
        Private packs contain original voice recordings, pronunciations, character notes and the
        preferred delivery. Import creates a separate character.
      </p>
      <label className="studio-check">
        <input type="checkbox" checked={all} onChange={() => include(!all)} /> Include past versions
        and recordings
      </label>
      <label className="studio-check">
        <input type="checkbox" checked={approved} onChange={() => approve(!approved)} /> I have
        permission to export these recordings
      </label>
      <div className="persona-actions">
        <StudioButton
          disabled={!approved || busy}
          onClick={() =>
            void run(async () => {
              const query = new URLSearchParams({
                revision: String(actor.revision),
                all_versions: String(all),
              });
              if (memory.current) {
                query.set('reading', memory.current.reading);
                query.set('speed', String(memory.current.speed));
              }
              const result = await filesystem.saveFile(
                `persona-v${actor.revision}.vbpersona`,
                await client.download(client.url(`${prefix}/pack?${query}`)),
                [{ name: 'Voicebox persona', extensions: ['vbpersona'] }],
              );
              note(result?.status === 'cancelled' ? 'Save cancelled.' : 'Pack exported.');
            })
          }
        >
          Export private pack
        </StudioButton>
        {importer}
      </div>
      <output>{status}</output>
    </details>
  );
}
