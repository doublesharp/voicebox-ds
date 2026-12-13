import { useEffect, useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { memoryKey, useMemory } from './actor-memory';
import {
  breakdown,
  descriptionFor,
  type Ensemble,
  type RolePlan,
  resolveLine,
  suggestRole,
} from './casting';
import { useStudio } from './context';
import { sounds } from './creator-cues';
import { PersonaLibrary } from './PersonaLibrary';
import type { Persona } from './personas';
import { mergePronunciationAliases } from './pronunciation';
import { errorMessage, operationId } from './session';
import { Field, StudioButton } from './ui';

function isLibrary(v: unknown): v is Ensemble[] {
  return (
    Array.isArray(v) &&
    v.every(
      (t) =>
        t &&
        typeof t.name === 'string' &&
        t.roles &&
        t.mix &&
        Array.isArray(t.rules) &&
        typeof t.palette === 'string',
    )
  );
}
export function CastPanel({ close }: { close: () => void }) {
  const { project, client, session, canMutate, save, profiles, engines } = useStudio();
  const doc = project.document;
  const lines = useMemo(() => breakdown(project), [project]);
  const [actors, load] = useState<Persona[]>([]);
  const [_version, refresh] = useState(0);
  const [error, fail] = useState('');
  useEffect(() => {
    const job = new AbortController();
    client
      .personas(job.signal)
      .then((v) => {
        if (!job.signal.aborted) load(v.items);
      })
      .catch((e) => {
        if (!job.signal.aborted) fail(errorMessage(e));
      });
    return () => job.abort();
  }, [client]);
  const [overrides, setRoles] = useState<Record<number, string>>({});
  const [plans, setPlans] = useState<Record<string, RolePlan>>({});
  const [extra, add] = useState<string[]>(
    doc.production?.kind === 'newscast'
      ? ['Anchor', 'Reporter', 'Correspondent']
      : doc.production?.kind === 'podcast'
        ? ['Host', 'Guest']
        : [],
  );
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [all, include] = useState(false);
  const [stripLabels, setStripLabels] = useState(
    doc.production?.kind === 'newscast' || doc.production?.kind === 'podcast',
  );
  const [filter, show] = useState(false);
  const [page, go] = useState(0);
  const [template, pick] = useState<Ensemble>();
  const [palette, setPalette] = useState(doc.sound_palette ?? '');
  const [message, notice] = useState('');
  const library = useMemory(memoryKey(client.baseUrl, 'ensembles'), isLibrary);
  const templates = library.current ?? [];
  const assigned = lines.map((l, i) => ({ ...l, role: overrides[i] ?? l.role, i }));
  const names = [
    ...new Set([...assigned.map((l) => l.role), ...extra, ...Object.keys(plans)].filter(Boolean)),
  ];
  const resolved = new Map(
    names.map((n) => [
      n,
      Object.keys(plans).includes(n) ? plans[n] : suggestRole(n, lines, actors, doc.passages),
    ]),
  );
  const enabled = (i: number) => !doc.passages[i].locked && (all || !doc.passages[i].profile_id);
  const unknown = assigned.filter((l) => !l.role && enabled(l.index));
  const visible = filter ? unknown : assigned;
  const chapters = new Set(lines.map((l) => l.chapter));
  const final = lines[lines.length - 1]?.chapter;
  const groups: Record<string, unknown[]> = {};
  const unavailable = new Set<string>();
  let voiced = 0;
  for (const l of assigned) {
    if (!enabled(l.index)) continue;
    const plan = resolved.get(l.role);
    const actor = actors.find((a) => a.id === plan?.voice);
    if (plan?.voice) {
      if (
        (!actor && !profiles.some((p) => p.id === plan.voice)) ||
        (actor &&
          [plan.reading, plan.end].some((id) => id && !actor.readings.some((r) => r.id === id)))
      )
        unavailable.add(l.role);
      voiced++;
    }
    const ending = chapters.size > 1 && l.chapter === final;
    groups[l.id] ??= [];
    groups[l.id].push({
      raw: l.raw,
      strip_label: stripLabels && l.strip_label,
      role: l.role,
      ...resolveLine(l, plan, actor, ending),
    });
  }
  const update = (role: string, patch: Partial<RolePlan>) =>
    setPlans({ ...plans, [role]: { ...resolved.get(role)!, ...patch } });
  const apply = async () => {
    const variant =
      engines.find((e) => e.id === 'qwen' && e.ready) ?? engines.find((e) => e.id === 'qwen');
    const ok = await session.command('cast_script', {
      passages: groups,
      model_size: variant?.model_size,
      sound_palette: palette,
      ...(template
        ? {
            mix: template.mix,
            rules: mergePronunciationAliases(
              doc.pronunciation_rules ?? [],
              template.rules,
              operationId,
            ),
          }
        : {}),
    });
    if (ok) close();
    else fail(session.getSnapshot().error || 'Check the cast and try again.');
  };
  return (
    <>
      <div className="production-bar">
        <strong>
          {names.length} {names.length === 1 ? 'role' : 'roles'} · {lines.length}{' '}
          {lines.length === 1 ? 'line' : 'lines'}
        </strong>
        <PersonaLibrary
          client={client}
          profiles={profiles}
          onOpenChange={(open) => {
            if (!open) refresh((v) => v + 1);
          }}
        />
      </div>
      <p>
        Check the speakers before applying. Quoted dialogue becomes separate passages. Existing
        voices are kept unless you opt in.
      </p>
      {templates.length > 0 && (
        <div className="production-bar">
          <Field label="Reuse a production">
            <select
              value={template?.name ?? ''}
              onChange={(e) => {
                const t = templates.find((t) => t.name === e.target.value);
                pick(t);
                setPlans(t?.roles ?? {});
                setPalette(t?.palette ?? doc.sound_palette ?? '');
                notice('');
              }}
            >
              <option value="">Current project</option>
              {templates.map((t) => (
                <option key={t.name}>{t.name}</option>
              ))}
            </select>
          </Field>
          {template && (
            <StudioButton
              onClick={() => {
                if (library.save(templates.filter((t) => t !== template))) {
                  pick(undefined);
                  setPlans({});
                  setPalette(doc.sound_palette ?? '');
                }
              }}
            >
              Remove template
            </StudioButton>
          )}
        </div>
      )}
      {template && (
        <small>
          Applies the saved mix, sound palette and new dictionary entries. Current dictionary
          entries take priority.
        </small>
      )}
      {names.map((n) => {
        const p = resolved.get(n)!;
        const actor = actors.find((a) => a.id === p.voice);
        const desc = descriptionFor(n, lines);
        const count = assigned.filter((l) => l.role === n).length;
        const menu = actor?.readings.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ));
        return (
          <section className="production-box" key={n}>
            <div className="production-bar">
              <strong>{n}</strong>
              <small>
                {count} {count === 1 ? 'line' : 'lines'}
              </small>
            </div>
            {desc && <small>{desc}</small>}
            <div className="production-grid">
              <Field label={`Voice for ${n}`}>
                <select
                  value={p.voice}
                  onChange={(e) =>
                    update(n, {
                      voice: e.target.value,
                      reading: '',
                      end: '',
                      automatic: true,
                      pace: 1,
                    })
                  }
                >
                  <option value="">Keep current voice</option>
                  <optgroup label="Personas">
                    {actors.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · v{a.revision}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Voices">
                    {profiles.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </Field>
              {actor && (
                <Field label="Performance">
                  <select
                    value={p.automatic ? 'auto' : p.reading}
                    onChange={(e) =>
                      update(n, {
                        automatic: e.target.value === 'auto',
                        reading: e.target.value === 'auto' ? '' : e.target.value,
                        pace: actor.readings.find((r) => r.id === e.target.value)?.speed ?? 1,
                      })
                    }
                  >
                    <option value="auto">Follow the scene</option>
                    <option value="">Default reading</option>
                    {menu}
                  </select>
                </Field>
              )}
              {actor && chapters.size > 1 && (
                <Field label="Final chapter">
                  <select value={p.end} onChange={(e) => update(n, { end: e.target.value })}>
                    <option value="">Continue as before</option>
                    {menu}
                  </select>
                </Field>
              )}
              {p.voice && (!actor || !p.automatic) && (
                <Field label={`Pace · ${p.pace.toFixed(2)}×`}>
                  <input
                    type="range"
                    min=".5"
                    max="2"
                    step=".05"
                    value={p.pace}
                    onChange={(e) => update(n, { pace: +e.target.value, automatic: false })}
                  />
                </Field>
              )}
            </div>
            {unavailable.has(n) && (
              <p role="alert">Choose an available voice and reading for {n}.</p>
            )}
          </section>
        );
      })}
      <div className="production-grid">
        <Field label="Additional role">
          <Input
            value={name}
            maxLength={80}
            placeholder="Host, guest, reporter…"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <StudioButton
          disabled={!name.trim() || names.includes(name.trim())}
          onClick={() => {
            add([...extra, name.trim()]);
            setName('');
          }}
        >
          Add role
        </StudioButton>
      </div>
      <div className="production-bar">
        <strong>Review dialogue</strong>
        <label>
          <input
            type="checkbox"
            checked={filter}
            onChange={() => {
              show(!filter);
              go(0);
            }}
          />{' '}
          Unclear only ({unknown.length})
        </label>
      </div>
      {assigned.some((l) => l.strip_label && enabled(l.index)) && (
        <label>
          <input
            type="checkbox"
            checked={stripLabels}
            onChange={() => setStripLabels(!stripLabels)}
          />{' '}
          Remove speaker labels such as “Host:” from the script
        </label>
      )}
      <div className="production-rows">
        {visible.slice(page * 35, page * 35 + 35).map((l) => (
          <label className="production-row" key={l.i}>
            <span>
              <small>
                {l.chapter && `${l.chapter} · `}Line {l.i + 1}
                {l.cue && ` · ${l.cue}`}
                {!enabled(l.index) && ' · Kept'}
              </small>
              {l.raw}
            </span>
            <select
              aria-label={`Speaker for line ${l.i + 1}`}
              disabled={!enabled(l.index)}
              value={l.role}
              onChange={(e) => setRoles({ ...overrides, [l.i]: e.target.value })}
            >
              <option value="">Review later</option>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        ))}
        {!visible.length && <p>All speakers identified.</p>}
      </div>
      {(page > 0 || visible.length > 35) && (
        <div className="production-bar">
          <StudioButton disabled={!page} onClick={() => go(page - 1)}>
            Previous
          </StudioButton>
          <StudioButton disabled={visible.length <= (page + 1) * 35} onClick={() => go(page + 1)}>
            Next lines
          </StudioButton>
        </div>
      )}
      <label>
        <input type="checkbox" checked={all} onChange={() => include(!all)} /> Recast passages that
        already have a voice
      </label>
      <details className="production-box">
        <summary>Sound palette & series template</summary>
        <Field label="Default sound when no cue matches">
          <select value={palette} onChange={(e) => setPalette(e.target.value)}>
            <option value="">Project default</option>
            {sounds.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Template name"
          hint="Saves the roles, performance choices, mix, sound palette and typed dictionary on this device."
        >
          <Input maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <StudioButton
          disabled={
            !title.trim() || templates.some((x) => x.name === title.trim()) || !!unavailable.size
          }
          onClick={() => {
            if (
              library.save([
                ...templates,
                {
                  name: title.trim(),
                  mix: template?.mix ?? doc.mix,
                  roles: Object.fromEntries(resolved),
                  palette,
                  rules: (doc.pronunciation_rules ?? []).filter((r) => !r.recording_asset_id),
                },
              ])
            ) {
              setTitle('');
              notice('Template saved.');
            }
          }}
        >
          Save template
        </StudioButton>
        {message}
      </details>
      {(error || library.error) && <p role="alert">{error || library.error}</p>}
      <footer>
        <small>
          {unknown.length
            ? `${unknown.length} ${unknown.length === 1 ? 'unclear line stays' : 'unclear lines stay'} unassigned. `
            : ''}
          {voiced} {voiced === 1 ? 'line' : 'lines'} with a voice
        </small>
        <StudioButton
          primary
          disabled={
            !canMutate ||
            save.status !== 'saved' ||
            !Object.keys(groups).length ||
            !!unavailable.size
          }
          onClick={() => void apply()}
        >
          Apply cast
        </StudioButton>
      </footer>
    </>
  );
}
