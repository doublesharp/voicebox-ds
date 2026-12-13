import { takeChange } from './domain';
import { withPersonaWords } from './personas';
import { previewPronunciation } from './pronunciation';
import type { StudioDocument, StudioPassage, StudioProject } from './types';

const alternatives = new Map(
  Object.entries({
    read: 'reed / red',
    live: 'liv / lyve',
    wind: 'wind / wynd',
    lead: 'leed / led',
    bass: 'base / bass',
    bow: 'boh / bau',
    tear: 'teer / tair',
    close: 'klohs / klohz',
    route: 'root / rowt',
    record: 'REK-ord / ree-KORD',
    produce: 'PROH-doos / pruh-DOOS',
    present: 'PREZ-ent / pri-ZENT',
    minute: 'MIN-it / my-NOOT',
    content: 'KON-tent / kun-TENT',
    polish: 'PAH-lish / POH-lish',
    reading: 'REE-ding / RED-ing',
    mira: 'My-ra / Mee-ra',
    either: 'EE-ther / EYE-ther',
    desert: 'DEZ-ert / dih-ZERT',
    resume: 'ri-ZOOM / REZ-oo-may',
    project: 'PROJ-ekt / pruh-JEKT',
    object: 'OB-jekt / ub-JEKT',
    wound: 'woond / wownd',
    dove: 'duv / dohv',
    data: 'DAY-ta / DAH-ta',
  }),
);
const commonly = new Set(
  'worcester worcestershire leicester loughborough greenwich edinburgh louisville arkansas boise spokane yosemite glasgow thames quay qatar kiribati reykjavík nguyen siobhan niamh saoirse aoife eoin cillian porsche hyundai huawei xiaomi asus ikea nike adobe moog bose nvidia quinoa epitome segue cache hyperbole colonel rural anemone subtle solder niche yacht schedule facade gaol pronunciation mischievous espresso'.split(
    ' ',
  ),
);
const skip = new Set(
  'the today i you we he she it they here our this that from there in on but a an at welcome hello thanks good tonight what why who how when where yes no said as to and is will my your its then if now anchor host guest reporter correspondent narrator first next for new last after finally'.split(
    ' ',
  ),
);
export function riskReason(word: string, before: string) {
  const key = word.toLowerCase();
  const readings = alternatives.get(key);
  if (readings) return `Multiple readings · ${readings}`;
  if (commonly.has(key)) return 'Often mispronounced in English';
  if (/^(?:\p{Lu}[.-]?){2,}$/u.test(word)) return 'Acronym or initials';
  if (/\d/.test(word) && /\p{L}/u.test(word)) return 'Model number or unit';
  if (skip.has(key)) return '';
  if (/^(?:\p{Lu}|\p{L}+\p{Lu})/u.test(word)) {
    if (/\b(in|near|outside|from|across|toward|city of|county of)\s+$/i.test(before))
      return 'Possible place name';
    if (/[\p{Lu}].*[\p{Lu}]/u.test(word)) return 'Brand or organization';
    // A sentence's initial capital alone is weak evidence.
    if (word.length > 2 && before.trim() && !/[.!?…:]["'”’]*\s*$/u.test(before))
      return 'Possible name, place or brand';
  }
  return '';
}
export function pronunciationRisks(doc: StudioDocument) {
  const rules = doc.pronunciation_rules ?? [];
  return doc.passages
    .flatMap((p, index) => {
      const inherited = withPersonaWords(rules, p.voice_snapshot?.persona);
      const covered = inherited.length
        ? previewPronunciation(
            p.text,
            inherited,
            p.profile_id,
            p.voice_snapshot?.engine === 'qwen' && p.voice_snapshot?.voice_type === 'cloned',
            p.pronunciation_tags,
          ).covered
        : [];
      const results = [];
      let offset = 0,
        last = 0,
        span = 0;
      for (const m of p.text.matchAll(
        /\[[^\]\n]*\]|[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[.'’/-][\p{L}\p{N}]+)*/gu,
      )) {
        const term = m[0].replace(/['’]s$/iu, ''),
          pos = m.index ?? 0;
        offset += [...p.text.slice(last, pos)].length;
        last = pos;
        if (
          term.startsWith('[') ||
          term.length > 120 ||
          (p.text[pos + term.length] === ':' && (pos === 0 || p.text[pos - 1] === '\n'))
        )
          continue;
        const start = offset;
        const reason = riskReason(term, p.text.slice(Math.max(0, pos - 24), pos));
        while (span < covered.length && covered[span].end <= start) span++;
        if (!reason || covered[span]?.start <= start) continue;
        const key = JSON.stringify([
          p.id,
          p.profile_id,
          p.voice_snapshot?.persona?.revision,
          start,
          term,
          p.text.slice(Math.max(0, pos - 14), pos),
          p.text.slice(pos + term.length, pos + term.length + 14),
        ]);
        results.push({
          key,
          term,
          reason,
          start,
          p,
          index,
          before: (pos > 34 ? '…' : '') + p.text.slice(Math.max(0, pos - 34), pos),
          after:
            p.text.slice(pos + term.length, pos + term.length + 34) +
            (p.text.length > pos + term.length + 34 ? '…' : ''),
          priority: reason.startsWith('Multiple') ? 0 : reason.startsWith('Possible name') ? 2 : 1,
        });
      }
      return results;
    })
    .sort((a, b) => a.priority - b.priority);
}
export function continuity(project: StudioProject, levels: Record<string, number> = {}) {
  const references = new Map<string, StudioPassage>();
  const volume = new Map<string, number>();
  const takes = new Map(project.takes.map((t) => [t.id, t]));
  return project.document.passages.flatMap((p, index) => {
    const take = takes.get(p.selected_take_id ?? '');
    const messages: string[] = [];
    const role = p.role || p.profile_id;
    const anchor = project.document.production?.anchors?.[p.id];
    if (
      (anchor && p.text.split(anchor).length !== 2) ||
      project.document.clips.some(
        (c) => c.anchor?.passage_id === p.id && p.text.split(c.anchor.phrase).length !== 2,
      )
    )
      messages.push('Pinned phrase needs review');
    if (!p.profile_id) messages.push('No voice');
    if (take && takeChange(p, take)) messages.push('Retake after edits');
    if (
      project.document.clips.some((c) => c.passage_id === p.id && c.take_id !== p.selected_take_id)
    )
      messages.push('Different take in mix');
    if (role) {
      const first = references.get(role);
      if (!first) references.set(role, p);
      else {
        if (first.profile_id !== p.profile_id) messages.push('Voice changed');
        if (first.voice_snapshot?.persona?.revision !== p.voice_snapshot?.persona?.revision)
          messages.push('Persona version changed');
        if (Math.abs((first.direction.speed ?? 1) - (p.direction.speed ?? 1)) >= 0.15)
          messages.push('Pace changed');
        const words = first.voice_snapshot?.persona?.words ?? [];
        if (
          p.voice_snapshot?.persona?.words.some(
            (w) =>
              p.text.toLowerCase().includes(w.source.toLowerCase()) &&
              words.some((a) => a.source === w.source && a.replacement !== w.replacement),
          )
        )
          messages.push('Pronunciation changed');
      }
      const db = take && levels[take.asset_id];
      if (db !== undefined) {
        const ref = volume.get(role);
        if (ref === undefined) volume.set(role, db);
        else if (Math.abs(ref - db) >= 6)
          messages.push(`Level differs by ${Math.abs(db - ref).toFixed(1)} dB`);
      }
    }
    return messages.length ? [{ p, index, messages }] : [];
  });
}
