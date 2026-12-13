import { useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useStudio } from './context';
import { mentions, type PronunciationRule, type PronunciationTag } from './pronunciation';
import { operationId } from './session';
import type { StudioPassage } from './types';
import { Field, StudioButton } from './ui';
import './production.css';

export function ContextWord({
  passage,
  source,
  start,
}: {
  passage: StudioPassage;
  source: string;
  start: number;
}) {
  const studio = useStudio();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="studio-quiet"
          disabled={!studio.canMutate || passage.locked}
        >
          Tag pronunciation
        </button>
      </DialogTrigger>
      {open && (
        <DialogContent className="studio studio-modal production-panel">
          <DialogHeader>
            <DialogTitle>How should “{source}” sound?</DialogTitle>
            <DialogDescription>
              Tag the person, place or topic. Only checked mentions change. Captions keep the
              original spelling.
            </DialogDescription>
          </DialogHeader>
          <TagForm source={source} passage={passage} start={start} close={() => setOpen(false)} />
        </DialogContent>
      )}
    </Dialog>
  );
}
function TagForm({
  source,
  passage,
  start,
  close,
}: {
  source: string;
  passage: StudioPassage;
  start: number;
  close: () => void;
}) {
  const { project, canMutate, session, setCheckedPassages, selectPassage, save } = useStudio();
  const rules = project.document.pronunciation_rules ?? [];
  const variants = rules.filter(
    (r) =>
      r.context &&
      (r.case_sensitive ? r.source === source : r.source.toLowerCase() === source.toLowerCase()) &&
      (!r.profile_id || r.profile_id === passage.profile_id),
  );
  const existing = passage.pronunciation_tags?.find((t) => t.start === start)?.rule_id;
  const [id, setId] = useState(existing ?? variants[0]?.id ?? 'new');
  const [label, setLabel] = useState('');
  const [sound, setSound] = useState('');
  const [checked, check] = useState(new Set([`${passage.id}@${start}`]));
  const [error, fail] = useState('');
  const [limit, more] = useState(40);
  const choice = variants.find((r) => r.id === id);
  const matches = useMemo(
    () =>
      project.document.passages
        .flatMap((p, i) =>
          mentions(p.text, source).map((m) => ({ ...m, p, i, key: `${p.id}@${m.start}` })),
        )
        .sort(
          (a, b) =>
            Number(b.p.id === passage.id && b.start === start) -
            Number(a.p.id === passage.id && a.start === start),
        ),
    [project.document.passages, source, passage.id, start],
  );
  const enabled = matches.filter(
    (m) =>
      !m.p.locked &&
      (!choice?.profile_id || choice.profile_id === m.p.profile_id) &&
      (!choice?.case_sensitive || choice.source === m.text) &&
      (!choice?.recording_asset_id ||
        choice.replacement ||
        (m.p.voice_snapshot?.engine === 'qwen' && m.p.voice_snapshot.voice_type === 'cloned')),
  );
  const available = new Set(enabled.map((m) => m.key));
  const selected = enabled.filter((m) => checked.has(m.key));
  const duplicate = variants.some((r) => r.context?.toLowerCase() === label.trim().toLowerCase());
  const submit = async () => {
    const fresh: PronunciationRule = {
      id: operationId(),
      context: label.trim(),
      source,
      replacement: sound.trim(),
      whole_word: true,
      profile_id: null,
      case_sensitive: false,
    };
    const assignments: Record<string, PronunciationTag[]> = {};
    for (const m of selected) {
      const list = assignments[m.p.id] ?? m.p.pronunciation_tags ?? [];
      const without = list.filter(
        (t) =>
          t.start >= m.end ||
          t.start + [...(rules.find((r) => r.id === t.rule_id)?.source ?? '')].length <= m.start,
      );
      if (id !== 'default') without.push({ start: m.start, rule_id: choice?.id ?? fresh.id });
      assignments[m.p.id] = without.sort((a, b) => a.start - b.start);
    }
    const ids = Object.keys(assignments);
    if (
      await session.command('set_pronunciation_rules', {
        rules: id === 'new' ? [...rules, fresh] : rules,
        assignments,
      })
    ) {
      setCheckedPassages(ids);
      selectPassage(ids[0]);
      close();
    } else
      fail(
        session.getSnapshot().error || 'Could not save these tags. Check the script and try again.',
      );
  };
  return (
    <>
      <Field label="Pronunciation">
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.context} · {v.replacement || 'Recorded guide'}
            </option>
          ))}
          <option value="new">New context</option>
          <option value="default">Use the default pronunciation</option>
        </select>
      </Field>
      {id === 'new' && (
        <>
          <div className="studio-field-grid">
            <Field label="Context">
              <Input
                placeholder="Guest or city"
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </Field>
            <Field label="Say as">
              <Input
                placeholder="My-ra or Mee-ra"
                maxLength={500}
                value={sound}
                onChange={(e) => setSound(e.target.value)}
              />
            </Field>
          </div>
          <small>For a recorded guide, add a context tag to a recording in Pronunciation.</small>
          {duplicate && <p role="alert">Choose the existing context or name a new one.</p>}
        </>
      )}
      <div className="production-bar">
        <strong>
          {selected.length} of {matches.length} mentions
        </strong>
        <StudioButton
          onClick={() =>
            check(
              new Set(
                enabled.filter((m) => m.p.profile_id === passage.profile_id).map((m) => m.key),
              ),
            )
          }
        >
          Same speaker
        </StudioButton>
        <StudioButton
          onClick={() => check(checked.size === available.size ? new Set() : available)}
        >
          {checked.size === available.size ? 'Clear' : 'All unlocked'}
        </StudioButton>
      </div>
      <div className="production-rows">
        {matches.slice(0, limit).map((m) => {
          const tag = rules.find(
            (r) => r.id === m.p.pronunciation_tags?.find((t) => t.start === m.start)?.rule_id,
          );
          return (
            <label className="production-row" key={m.key}>
              <input
                type="checkbox"
                disabled={!available.has(m.key)}
                checked={available.has(m.key) && checked.has(m.key)}
                onChange={() => {
                  const next = new Set(checked);
                  if (next.has(m.key)) next.delete(m.key);
                  else next.add(m.key);
                  check(next);
                }}
              />
              <span>
                <small>
                  {m.i + 1} · {String(m.p.role || m.p.voice_snapshot?.name || 'Script')} ·{' '}
                  {tag?.context ?? 'Default'}
                  {m.p.locked ? ' · Locked' : ''}
                </small>
                {m.before}
                <b>{m.text}</b>
                {m.after}
              </span>
            </label>
          );
        })}
        {limit < matches.length && (
          <StudioButton onClick={() => more(limit + 80)}>Show more</StudioButton>
        )}
      </div>
      {!available.size && (
        <output>
          No unlocked mentions can use this pronunciation. Recorded guides need a cloned Qwen voice
          or a spoken alias.
        </output>
      )}
      <small>Tagged passages will be selected for review. Existing takes stay available.</small>
      {error && <p role="alert">{error}</p>}
      <div className="production-bar">
        <StudioButton onClick={close}>Cancel</StudioButton>
        <StudioButton
          primary
          disabled={
            !canMutate ||
            save.status !== 'saved' ||
            !selected.length ||
            (id === 'new' && (!sound.trim() || !label.trim() || duplicate || rules.length >= 200))
          }
          onClick={() => void submit()}
        >
          Apply to {selected.length} {selected.length === 1 ? 'mention' : 'mentions'}
        </StudioButton>
      </div>
    </>
  );
}
