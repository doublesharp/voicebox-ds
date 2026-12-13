import { useEffect, useRef, useState } from 'react';
import { useAudioRecording } from '@/lib/hooks/useAudioRecording';
import { cadence } from './cadence';
import { useStudio } from './context';
import { GuidePlayback } from './PronunciationRecording';
import { errorMessage } from './session';
import { Field, StudioButton } from './ui';

async function analyze(blob: Blob) {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    return cadence(audio.getChannelData(0), audio.sampleRate);
  } finally {
    await context.close();
  }
}
export function DirectionPanel() {
  const { project, session, selectedPassageId, client, canMutate } = useStudio();
  const [key, select] = useState(selectedPassageId ?? project.document.passages[0]?.id);
  const p = project.document.passages.find((l) => l.id === key);
  const [guide, setGuide] = useState<Blob>();
  const [url, setUrl] = useState('');
  const [result, set] = useState<{
    speed: number;
    duration: number;
    pauses: number;
    reading?: string;
    revision?: number;
    label?: string;
  }>();
  const [status, report] = useState('');
  const [busy, wait] = useState(false);
  const job = useRef<AbortController>();
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (!guide) return;
    const src = URL.createObjectURL(guide);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [guide]);
  const recorder = useAudioRecording({
    maxDurationSeconds: 30,
    onRecordingComplete: (blob) => setGuide(blob),
  });
  if (!p) return null;
  const match = async () => {
    if (!guide) return;
    const ctrl = new AbortController();
    job.current = ctrl;
    wait(true);
    report('');
    try {
      const sample = await analyze(guide);
      let base = p.text.trim().split(/\s+/).length / 2.5;
      let reading: string | undefined, revision: number | undefined, label: string | undefined;
      const selected = project.takes.find((t) => t.id === p.selected_take_id);
      const take = project.assets.find((a) => a.id === selected?.asset_id);
      if (p.voice_snapshot?.persona) {
        const actor = (await client.personas(ctrl.signal)).items.find(
          (a) => a.id === p.profile_id && a.revision === p.voice_snapshot?.persona?.revision,
        );
        if (!actor) throw Error('Select the current persona version before matching a reading.');
        let distance = Infinity;
        for (const r of actor.readings) {
          const reference = await analyze(
            await client.download(client.readingUrl(actor.id, r.id), ctrl.signal),
          );
          const seconds =
            (reference.duration / Math.max(1, r.transcript.trim().split(/\s+/).length)) *
            p.text.trim().split(/\s+/).length;
          const score =
            Math.abs(Math.log(sample.duration / seconds)) +
            Math.abs(sample.pauseRatio - reference.pauseRatio) +
            Math.abs(sample.contrast - reference.contrast) / 24;
          if (score < distance) {
            distance = score;
            reading = r.id;
            label = r.label;
            revision = actor.revision;
            base = seconds;
          }
        }
      }
      if (
        take &&
        selected?.text === p.text &&
        (!reading || p.voice_snapshot?.persona?.reading_id === reading)
      )
        base = take.duration * (p.direction.speed ?? 1);
      if (!ctrl.signal.aborted)
        set({
          speed: Math.max(0.5, Math.min(2, Math.round((100 * base) / sample.duration) / 100)),
          duration: sample.duration,
          pauses: sample.pauses,
          reading,
          label,
          revision,
        });
    } catch (e) {
      if (!ctrl.signal.aborted) report(errorMessage(e));
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <Field label="Direct by reading">
        <select
          value={key}
          disabled={busy || recorder.isRecording}
          onChange={(e) => {
            select(e.target.value);
            setGuide(undefined);
            set(undefined);
            report('');
          }}
        >
          {project.document.passages.map((l, i) => (
            <option key={l.id} value={l.id}>
              {i + 1} · {l.text.slice(0, 70)}
            </option>
          ))}
        </select>
      </Field>
      <div className="production-box">
        <strong>{p.text}</strong>
        <p>
          Read the line at the pace you want. Timing, pauses and emphasis help match a saved
          performance. Your guide stays on this device.
        </p>
        <div className="production-bar">
          <StudioButton
            disabled={busy || recorder.isStarting}
            onClick={() => {
              if (recorder.isRecording) recorder.stopRecording();
              else {
                setGuide(undefined);
                set(undefined);
                void recorder.startRecording();
              }
            }}
          >
            {recorder.isRecording ? 'Stop reading' : 'Record reading'}
          </StudioButton>
          <input
            type="file"
            aria-label="Upload guide reading"
            accept="audio/*"
            disabled={busy || recorder.isRecording}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 12000000) {
                report('Choose a guide under 12 MB.');
                return;
              }
              setGuide(file);
              set(undefined);
            }}
          />
        </div>
        {guide && url && <GuidePlayback key={url} label="Guide reading" url={url} />}
        <StudioButton disabled={!guide || busy} onClick={() => void match()}>
          {busy ? 'Matching…' : 'Match delivery'}
        </StudioButton>
      </div>
      {result && (
        <>
          <strong>
            {result.label ?? 'Current voice'} · {result.duration.toFixed(1)} s · {result.pauses}{' '}
            pauses
          </strong>
          <Field
            label={`Estimated pace · ${result.speed.toFixed(2)}×`}
            hint="Applies the selected performance and pace. Exact pauses may differ."
          >
            <input
              type="range"
              min=".5"
              max="2"
              step=".01"
              value={result.speed}
              onChange={(e) => set({ ...result, speed: +e.target.value })}
            />
          </Field>
          <StudioButton
            primary
            disabled={!canMutate || !p.profile_id || p.locked}
            onClick={async () => {
              const ok = result.reading
                ? await session.command('assign_persona', {
                    profile_id: p.profile_id,
                    passage_ids: [p.id],
                    reading_id: result.reading,
                    revision: result.revision,
                    speed: result.speed,
                    model_size: p.voice_snapshot?.model_size,
                  })
                : await session.command('update_passage', {
                    passage_id: p.id,
                    direction: { speed: result.speed },
                  });
              report(
                ok
                  ? 'Direction applied. Generate an alternative to listen.'
                  : session.getSnapshot().error || 'Check this voice and try again.',
              );
            }}
          >
            Use delivery
          </StudioButton>
        </>
      )}
      {!p.profile_id && <p>Assign a voice before applying the reading.</p>}
      {(status || recorder.error) && <output>{status || String(recorder.error)}</output>}
    </>
  );
}
