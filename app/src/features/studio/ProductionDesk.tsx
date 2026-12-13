import { Flag, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { memoryKey, useMemory } from './actor-memory';
import { CastPanel } from './CastPanel';
import { ContextWord } from './ContextWord';
import { useStudio } from './context';
import { continuity, pronunciationRisks } from './continuity';
import { DirectionPanel } from './DirectionPanel';
import { isJobActive, takeChange } from './domain';
import { ExcerptPanel } from './ExcerptPanel';
import { GuidePlayback } from './PronunciationRecording';
import { errorMessage, operationId } from './session';
import { Field, StudioButton } from './ui';
import './production.css';

const tabs = ['Cast', 'Pronunciations', 'Continuity', 'Direct', 'Queue', 'Teaser'] as const;
type Page = (typeof tabs)[number];
export function ProductionDesk() {
  const [page, set] = useState<Page>('Cast');
  const { project, client } = useStudio();
  const seen = useMemory(memoryKey(client.baseUrl, 'checked-words', project.id), valid);
  const all = useMemo(() => pronunciationRisks(project.document), [project.document]);
  const done = new Set(seen.current);
  const count = all.filter((r) => !done.has(r.key)).length;
  const [open, show] = useState(false);
  const flagOpener = useRef<HTMLButtonElement | null>(null);
  const news = project.document.production?.kind === 'newscast';
  return (
    <Dialog open={open} onOpenChange={show}>
      <DialogTrigger asChild>
        <button type="button" className="studio-quiet" onClick={() => set('Cast')}>
          <Users size={15} /> Cast & production
        </button>
      </DialogTrigger>
      {count > 0 && (
        <button
          type="button"
          className="studio-quiet"
          aria-haspopup="dialog"
          title="Check pronunciations"
          onClick={(event) => {
            flagOpener.current = event.currentTarget;
            set('Pronunciations');
            show(true);
          }}
        >
          <Flag size={14} aria-hidden="true" /> Check {count} {count === 1 ? 'word' : 'words'}
        </button>
      )}
      {open && (
        <DialogContent
          onCloseAutoFocus={(event) => {
            if (flagOpener.current?.isConnected) {
              event.preventDefault();
              flagOpener.current.focus();
            }
            flagOpener.current = null;
          }}
          className="studio studio-modal production-panel"
        >
          <DialogHeader>
            <DialogTitle>
              {news
                ? 'Newsroom'
                : project.document.production?.kind === 'review'
                  ? 'Product review'
                  : 'Cast & production'}
            </DialogTitle>
            <DialogDescription>{project.name}</DialogDescription>
          </DialogHeader>
          <div className="production-tabs">
            {tabs.map((t) => (
              <button type="button" key={t} aria-pressed={page === t} onClick={() => set(t)}>
                {t === 'Cast' && news ? 'Rundown' : t}
              </button>
            ))}
          </div>
          {page === 'Cast' && <CastPanel close={() => show(false)} />}
          {page === 'Pronunciations' && <Words all={all} seen={seen} />}
          {page === 'Continuity' && <Checks close={() => show(false)} />}
          {page === 'Queue' && <Queue />}
          {page === 'Direct' && <DirectionPanel />}
          {page === 'Teaser' && <ExcerptPanel />}
        </DialogContent>
      )}
    </Dialog>
  );
}

function valid(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === 'string');
}
function Words({
  all,
  seen,
}: {
  all: ReturnType<typeof pronunciationRisks>;
  seen: ReturnType<typeof useMemory<string[]>>;
}) {
  const { project, client } = useStudio();
  const [search, find] = useState('');
  const [limit, more] = useState(24);
  const [showAll, toggle] = useState(false);
  const done = new Set(seen.current);
  const risks = all.filter(
    (r) =>
      (showAll || !done.has(r.key)) && r.term.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <strong>
        {risks.length === 0
          ? search
            ? 'No matching words'
            : 'No words left to check'
          : `${risks.length} ${risks.length === 1 ? 'word' : 'words'} to check`}
      </strong>
      <p>
        These suggestions use English spelling and context. Listen to the take or tag a
        pronunciation before recording. “Sounds right” clears just that mention on this device.
      </p>
      <div className="production-grid">
        <Field label="Find a flagged term">
          <Input
            type="search"
            value={search}
            onChange={(e) => find(e.target.value)}
            placeholder="Name, place or model…"
          />
        </Field>
        <label>
          <input type="checkbox" checked={showAll} onChange={() => toggle(!showAll)} /> Include
          checked mentions
        </label>
      </div>
      {seen.error && <p role="alert">{seen.error}</p>}
      {risks.slice(0, limit).map((r) => {
        const take = project.takes.find((t) => t.id === r.p.selected_take_id);
        return (
          <section
            className="production-box"
            aria-label={`${r.term}, passage ${r.index + 1}, character ${r.start + 1}`}
            key={r.key}
          >
            <div className="production-bar">
              <strong>{r.term}</strong>
              <small>{r.reason}</small>
            </div>
            <p>
              {r.p.role && `${r.p.role} · `}Passage {r.index + 1} · {r.before}
              <mark>{r.term}</mark>
              {r.after}
            </p>
            <div className="production-bar">
              <ContextWord source={r.term} passage={r.p} start={r.start} />
              <StudioButton
                onClick={() => {
                  const next = new Set(done);
                  if (next.has(r.key)) next.delete(r.key);
                  else next.add(r.key);
                  seen.save([...next]);
                }}
              >
                {done.has(r.key) ? 'Review again' : 'Sounds right'}
              </StudioButton>
              {take && (
                <>
                  <GuidePlayback
                    label={`Take for ${r.term}`}
                    url={client.assetAudio(take.asset_id)}
                  />
                  {takeChange(r.p, take) && <small>Earlier take</small>}
                </>
              )}
            </div>
          </section>
        );
      })}
      {risks.length > limit && (
        <StudioButton onClick={() => more(limit + 24)}>Show more</StudioButton>
      )}
      <p>To check any other word, highlight it in the script and choose Tag pronunciation.</p>
    </>
  );
}

function Checks({ close }: { close: () => void }) {
  const {
    project,
    client,
    setCheckedPassages,
    selectPassage,
    session,
    checkedPassages,
    canMutate,
  } = useStudio();
  const [levels, measure] = useState<Record<string, number>>({});
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  const [source, choose] = useState('');
  const doc = project.document;
  const findings = continuity(project, levels);
  const changes = doc.passages.filter(
    (p) =>
      !p.locked && project.takes.some((t) => t.id === p.selected_take_id && !!takeChange(p, t)),
  );
  const select = (ids: string[]) => {
    setCheckedPassages(ids);
    selectPassage(ids[0]);
    close();
  };
  const check = async () => {
    const job = new AbortController();
    request.current = job;
    wait(true);
    fail('');
    const result: Record<string, number> = {};
    try {
      for (const p of doc.passages) {
        if (job.signal.aborted) return;
        const t = project.takes.find((t) => t.id === p.selected_take_id);
        if (!t) continue;
        const level = await client.auditionLevel(t.asset_id, job.signal);
        result[t.asset_id] = 20 * Math.log10(Math.max(level.rms, 1e-6));
      }
      measure(result);
    } catch (e) {
      if (!job.signal.aborted) fail(errorMessage(e));
    } finally {
      wait(false);
    }
  };
  const [chosenTakes, chooseTakes] = useState<Record<string, string>>({});
  const replacements = changes.flatMap((p) => {
    const takes = project.takes.filter(
      (t) =>
        t.passage_id === p.id && !t.request.phrase_repair && !takeChange(p, t) && t.request.passage,
    );
    return takes.length ? [{ p, takes }] : [];
  });
  const approved = Object.fromEntries(
    replacements.filter(({ p }) => chosenTakes[p.id]).map(({ p }) => [p.id, chosenTakes[p.id]]),
  );
  const chosen = project.takes.find((t) => t.id === source);
  return (
    <>
      <div className="production-bar">
        <strong>{findings.length} passages to review</strong>
        <StudioButton onClick={() => (busy ? request.current?.abort() : void check())}>
          {busy ? 'Stop checking' : 'Compare levels'}
        </StudioButton>
      </div>
      <p>
        Compare each role with its first line. Flag a pace change of 0.15× or a level difference of
        6 dB. {Object.keys(levels).length} recordings measured.
      </p>
      {findings.length > 0 && (
        <div className="production-rows">
          {findings.map(({ p, index, messages }) => (
            <button
              type="button"
              className="production-row w-full text-left"
              key={p.id}
              onClick={() => select([p.id])}
            >
              <span>
                <small>
                  {index + 1} · {messages.join(' · ')}
                </small>
                {p.text.slice(0, 126)}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="production-bar">
        <StudioButton disabled={!changes.length} onClick={() => select(changes.map((p) => p.id))}>
          Select {changes.length} changed for retakes
        </StudioButton>
      </div>
      {!!replacements.length && (
        <section className="production-box">
          <strong>Review new takes</strong>
          <p>
            Replace complete clips and shift later scenes. If captions exist, this rebuilds the
            draft and clears caption edits. Undo restores the previous mix.
          </p>
          {replacements.map(({ p, takes }) => (
            <div key={p.id}>
              <Field label={p.text.slice(0, 64)}>
                <select
                  value={chosenTakes[p.id] ?? ''}
                  onChange={(e) => chooseTakes({ ...chosenTakes, [p.id]: e.target.value })}
                >
                  <option value="">Keep original</option>
                  {takes.map((t, i) => (
                    <option value={t.id} key={t.id}>
                      Retake {i + 1} · {new Date(t.created_at).toLocaleTimeString()}
                    </option>
                  ))}
                </select>
              </Field>
              {takes
                .filter((t) => chosenTakes[p.id] === t.id)
                .map((t) => (
                  <GuidePlayback
                    key={t.id}
                    label="Review retake"
                    url={client.assetAudio(t.asset_id)}
                  />
                ))}
            </div>
          ))}
          <StudioButton
            primary
            disabled={!canMutate || !Object.keys(approved).length}
            onClick={async () => {
              if (await session.command('apply_retakes', { takes: approved })) close();
              else fail(session.getSnapshot().error || 'Could not apply those retakes.');
            }}
          >
            Apply retakes and timing
          </StudioButton>
        </section>
      )}
      <div className="production-box">
        <strong>Match an approved take</strong>
        <Field
          label="Reference take"
          hint="Copies its saved voice, pronunciation defaults, pace and direction to checked passages. The original takes are kept."
        >
          <select value={source} onChange={(e) => choose(e.target.value)}>
            <option value="">Choose a take</option>
            {doc.passages.map(
              (p, i) =>
                p.selected_take_id && (
                  <option key={p.id} value={p.selected_take_id}>
                    {i + 1} · {p.text.slice(0, 60)}
                  </option>
                ),
            )}
          </select>
        </Field>
        {chosen && (
          <GuidePlayback
            key={chosen.id}
            label="Reference take"
            url={client.assetAudio(chosen.asset_id)}
          />
        )}
        <StudioButton
          disabled={!canMutate || !chosen || !checkedPassages.length}
          onClick={async () => {
            if (
              await session.command('match_take', { take_id: source, passage_ids: checkedPassages })
            )
              close();
            else fail(session.getSnapshot().error || 'Could not match the take.');
          }}
        >
          Match {checkedPassages.length} checked passages
        </StudioButton>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Queue() {
  const { project, client, session, checkedPassages, canMutate } = useStudio();
  const [when, schedule] = useState('');
  const [note, report] = useState('');
  const [busy, wait] = useState(false);
  const [cancel, confirm] = useState(false);
  const waiting = project.jobs.filter(
    (j) => j.kind === 'generation' && ['queued', 'paused', 'scheduled'].includes(j.status),
  );
  const active = new Set(
    project.jobs
      .filter((j) => isJobActive(j.status) || j.status === 'paused')
      .map((j) => j.passage_id),
  );
  const targets = project.document.passages.filter(
    (p) =>
      !p.locked &&
      !active.has(p.id) &&
      p.profile_id &&
      (checkedPassages.length ? checkedPassages.includes(p.id) : !p.selected_take_id),
  );
  const [key, rotate] = useState(operationId);
  const run = async (action: 'pause' | 'resume' | 'cancel' | 'generate') => {
    if (busy) return;
    wait(true);
    report('');
    try {
      await session.flush();
      if (session.getSnapshot().status !== 'saved') throw Error('Save the script first.');
      if (action === 'generate') {
        const time = when ? Math.floor(new Date(when).getTime() / 1000) : undefined;
        if (when && (!time || time * 1000 <= Date.now()))
          throw Error('Choose a future time or clear the start field.');
        const result = await client.generate(project.id, {
          idempotency_key: key,
          passage_ids: targets.map((p) => p.id),
          count: 1,
          adopt: false,
          start_at: time,
        });
        report(result.jobs.length + (time ? ' takes scheduled.' : ' takes queued.'));
        rotate(operationId());
      } else {
        const r = await client.controlQueue(project.id, action);
        report(`${r.changed} queue entries updated.`);
        confirm(false);
      }
      await session.refresh();
    } catch (e) {
      report(errorMessage(e));
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <div className="production-box">
        <strong>
          {waiting.length} waiting ·{' '}
          {project.jobs.filter((j) => j.kind === 'generation' && j.status === 'running').length}{' '}
          recording
        </strong>
        <p>
          Pause after the current take. Scheduled work runs while Voicebox is open or when it next
          starts. Paused work waits until you resume it.
        </p>
        <div className="production-bar">
          <StudioButton
            disabled={busy || !waiting.some((j) => j.status !== 'paused')}
            onClick={() => void run('pause')}
          >
            Pause waiting
          </StudioButton>
          <StudioButton
            disabled={busy || !waiting.some((j) => j.status !== 'queued')}
            onClick={() => void run('resume')}
          >
            Resume now
          </StudioButton>
          <StudioButton
            disabled={busy || !waiting.length}
            onClick={() => (cancel ? void run('cancel') : confirm(true))}
          >
            {cancel ? 'Confirm cancel all waiting' : 'Cancel waiting'}
          </StudioButton>
        </div>
        {waiting.length > 0 && (
          <div className="production-rows">
            {waiting.map((j) => (
              <p key={j.id}>
                {j.status}{' '}
                {j.status === 'scheduled' &&
                  j.request?.start_at &&
                  new Date(j.request.start_at * 1000).toLocaleString()}{' '}
                · {project.document.passages.find((p) => p.id === j.passage_id)?.text.slice(0, 52)}
              </p>
            ))}
          </div>
        )}
      </div>
      <Field label="Start time on this device" hint="Leave blank to start now.">
        <Input type="datetime-local" value={when} onChange={(e) => schedule(e.target.value)} />
      </Field>
      <p>
        {checkedPassages.length ? 'Checked passages' : 'Unrecorded passages'} with an assigned
        voice. Creates alternatives for review. Locked and pending lines are skipped.
      </p>
      <StudioButton
        primary
        disabled={busy || !canMutate || !targets.length}
        onClick={() => void run('generate')}
      >
        {when ? 'Schedule' : 'Queue'} {targets.length} {targets.length === 1 ? 'take' : 'takes'}
      </StudioButton>
      <output>{note}</output>
    </>
  );
}
