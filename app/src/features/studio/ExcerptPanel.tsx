import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { useStudio } from './context';
import { errorMessage } from './session';
import { Field, StudioButton } from './ui';
export function ExcerptPanel() {
  const { project, client, save, checkedPassages } = useStudio();
  const [name, rename] = useState(`${project.name.slice(0, 180)} · Teaser`);
  const [busy, wait] = useState(false);
  const [status, report] = useState('');
  const [url, created] = useState('');
  const lines = project.document.passages;
  const [selected, set] = useState(
    new Set(checkedPassages.length ? checkedPassages : lines.slice(0, 1).map((p) => p.id)),
  );
  const make = async () => {
    wait(true);
    report('');
    try {
      const video = await client.excerpt(project, [...selected], name);
      created(video.id);
    } catch (e) {
      report(errorMessage(e));
    } finally {
      wait(false);
    }
  };
  const duration = lines
    .filter((p) => selected.has(p.id))
    .reduce(
      (n, p) =>
        n +
        (project.assets.find(
          (a) => a.id === project.takes.find((t) => t.id === p.selected_take_id)?.asset_id,
        )?.duration ?? p.text.split(/\s+/).length / 2.5),
      0,
    );
  return url ? (
    <Link
      className="studio-quiet"
      to="/studio/projects/$projectId/$workspace"
      params={{ projectId: url, workspace: 'edit' }}
    >
      Open the new video project →
    </Link>
  ) : (
    <>
      <Field label="New video project">
        <Input maxLength={200} value={name} onChange={(e) => rename(e.target.value)} />
      </Field>
      <p>
        Copy a chapter or select highlights. Reuse selected narration and estimate captions for a
        new video. Music, effects and timeline trims stay in this project.
      </p>
      {lines.some((p) => p.chapter) && (
        <Field label="Use a chapter">
          <select
            value=""
            onChange={(e) => {
              const ix = Number(e.target.value);
              set(
                new Set(
                  lines
                    .filter((_, i) => i >= ix && !lines.slice(ix + 1, i + 1).some((l) => l.chapter))
                    .map((p) => p.id),
                ),
              );
            }}
          >
            <option disabled value="">
              Choose chapter
            </option>
            {lines.map(
              (p, i) =>
                p.chapter && (
                  <option key={p.id} value={i}>
                    {p.chapter}
                  </option>
                ),
            )}
          </select>
        </Field>
      )}
      <div className="production-rows">
        {lines.map((p, i) => (
          <label key={p.id} className="production-row">
            <input
              type="checkbox"
              checked={selected.has(p.id)}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(p.id)) next.delete(p.id);
                else next.add(p.id);
                set(next);
              }}
            />
            <span>
              <small>
                {i + 1} · {p.chapter} {p.selected_take_id ? 'Recorded' : 'Script'}
              </small>
              {p.text.slice(0, 160)}
            </span>
          </label>
        ))}
      </div>
      <small>
        {selected.size} passages · about {Math.round(duration)} s
      </small>
      <StudioButton
        primary
        disabled={busy || !selected.size || !name.trim() || save.status !== 'saved'}
        onClick={() => void make()}
      >
        Create video teaser
      </StudioButton>
      {status && <p role="alert">{status}</p>}
    </>
  );
}
