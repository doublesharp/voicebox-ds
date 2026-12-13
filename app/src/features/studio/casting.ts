import type { Persona } from './personas';
import type { PronunciationRule } from './pronunciation';
import type { StudioDocument, StudioPassage, StudioProject } from './types';

export interface CastLine {
  raw: string;
  role: string;
  cue: string;
  strip_label: boolean;
  id: string;
  index: number;
  chapter: string;
  context: string;
}
export interface RolePlan {
  voice: string;
  reading: string;
  end: string;
  pace: number;
  automatic: boolean;
}
export interface Ensemble {
  name: string;
  roles: Record<string, RolePlan>;
  mix: StudioDocument['mix'];
  rules: PronunciationRule[];
  palette: string;
}

const says =
  '(?:said|asked|replied|whispered|shouted|cried|called|murmured|exclaimed|answered|warned|added|laughed)';
const speaker = "([\\p{Lu}][\\p{L}’'-]*)";
function attribute(left: string, right: string) {
  const before = left.match(new RegExp(`${speaker}\\s+${says}[,: ]*$`, 'u'));
  const after = right.match(
    new RegExp(`^[,;:.\\s—-]*(?:${says}\\s+${speaker}|${speaker}\\s+${says}\\b)`, 'u'),
  );
  const name = after?.[1] ?? after?.[2] ?? before?.[1] ?? '';
  return /^(He|She|They|It|I|We|You|Then|The|Someone)$/.test(name) ? '' : name;
}
export function emotion(line: string) {
  if (/\b(whisper\w*|softly|gently|quiet\w*|hush\w*)\b/i.test(line)) return 'Soft';
  if (/\b(urgent\w*|hurry|warned|shout\w*|danger|run)\b/i.test(line)) return 'Urgent';
  if (/\b(tear\w*|sad\w*|sob\w*|grief|cried)\b/i.test(line)) return 'Sadness';
  if (line.includes('?')) return 'Question';
  if (line.includes('!')) return 'Excitement';
  return '';
}
export function breakdown(project: StudioProject) {
  const doc = project.document;
  const taken = new Set(project.takes.map((t) => t.passage_id));
  let chapter = '';
  return doc.passages.flatMap((p, index) => {
    if (p.chapter) chapter = p.chapter;
    const lines: CastLine[] = [];
    const full = p.text;
    const push = (raw: string, role: string, context: string, strip_label = false) => {
      if (!raw.trim()) {
        if (lines.length) lines[lines.length - 1].raw += raw;
        return;
      }
      lines.push({
        raw,
        role,
        context,
        cue: emotion(context),
        strip_label,
        id: p.id,
        index,
        chapter,
      });
    };
    const labelled = /^\s*([\p{Lu}][\p{L}\p{N} .’'-]{0,46}):[ \t]+(?=\S)/u;
    const prefix = full.match(labelled);
    if (
      p.role ||
      p.locked ||
      taken.has(p.id) ||
      doc.scene_targets?.[p.id] ||
      doc.production?.cues[p.id]
    ) {
      push(full, p.role || prefix?.[1] || (full.match(/["“]/) ? '' : 'Narrator'), full);
    } else if (prefix) {
      for (const raw of full.split(/\n(?=[ \t]*[\p{Lu}][\p{L}\p{N} .’'-]{0,46}:[ \t]+\S)/u)) {
        const label = raw.match(labelled);
        if (lines.length) lines[lines.length - 1].raw += '\n';
        push(raw, label?.[1].trim() ?? '', raw, !!label);
      }
    } else {
      let start = 0;
      for (const match of full.matchAll(/“[^”]+”|"[^"\n]+"|«[^»]+»/gu)) {
        const i = match.index ?? 0,
          end = i + match[0].length;
        const left = full.slice(start, i),
          right = full.slice(end, end + 100).split(/[“"«\n]/)[0];
        if (left.trim())
          push(
            left,
            doc.production?.kind === 'newscast'
              ? 'Anchor'
              : doc.production?.kind === 'podcast'
                ? 'Host'
                : 'Narrator',
            left,
          );
        const role = attribute(left, right);
        push(
          (!left.trim() ? left : '') + match[0],
          role,
          [left.slice(-52), match[0], right.split(/[.!?]/)[0]].join(' '),
        );
        start = end;
      }
      push(
        full.slice(start),
        doc.production?.kind === 'newscast'
          ? 'Anchor'
          : doc.production?.kind === 'podcast'
            ? 'Host'
            : 'Narrator',
        full.slice(start),
      );
    }
    return lines;
  });
}
export function descriptionFor(name: string, lines: CastLine[]) {
  if (!name || name === 'Narrator') return '';
  const evidence = lines
    .flatMap((l) => l.raw.split(/(?<=[.!?])\s+/))
    .find(
      (s) =>
        s.includes(name) &&
        /\b(?:was|is|wore|had|looked|works|lived|an?|the)\b/i.test(s) &&
        !s.includes(':'),
    );
  return evidence?.slice(0, 190) ?? '';
}
export function suggestRole(
  role: string,
  lines: CastLine[],
  actors: Persona[],
  passages: StudioPassage[],
): RolePlan {
  const first = lines.find((l) => l.role === role && passages[l.index].profile_id);
  const pinned = first && passages[first.index];
  const desc = descriptionFor(role, lines);
  const tokens = `${role} ${desc}`.toLowerCase().match(/[\p{L}]{4,}/gu) ?? [];
  const ranked = actors
    .map((a) => {
      const words = `${a.name} ${a.description} ${Object.values(a.character ?? {}).join(' ')}`
        .toLowerCase()
        .split(/[^\p{L}]+/u);
      return {
        a,
        score:
          (a.name.toLowerCase() === role.toLowerCase() ? 100 : 0) +
          tokens.filter((w) => words.includes(w)).length,
      };
    })
    .sort((a, b) => b.score - a.score);
  const pick = ranked[0]?.score > 0 ? ranked[0].a : undefined;
  return {
    voice: pinned?.profile_id ?? pick?.id ?? '',
    reading: pinned?.voice_snapshot?.persona?.reading_id ?? '',
    end: '',
    pace: pinned?.direction.speed ?? 1,
    automatic: !pinned,
  };
}
export function resolveLine(
  line: CastLine,
  plan: RolePlan | undefined,
  actor: Persona | undefined,
  final: boolean,
) {
  if (!plan?.voice) return {};
  const byId = (id: string) => actor?.readings.find((r) => r.id === id);
  const cue = (
    {
      Soft: /soft|whisper|calm|quiet|gentle/i,
      Urgent: /urgent|urgency|warning|emphasis/i,
      Sadness: /sad|sorrow/i,
      Question: /question|curious/i,
      Excitement: /excit|joy|happy/i,
    } as Record<string, RegExp>
  )[line.cue];
  const performance =
    (final && byId(plan.end)) ||
    (plan.automatic && cue && actor?.readings.find((r) => cue.test(r.label))) ||
    byId(plan.reading) ||
    actor?.readings[0];
  return {
    profile_id: plan.voice,
    reading_id: performance?.id,
    revision: actor?.revision,
    speed: plan.automatic && performance ? performance.speed : plan.pace,
  };
}
