import './creator.css';
import {
  BookOpen,
  Clapperboard,
  Headphones,
  Image as ImageIcon,
  Music2,
  Plus,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useStudio } from './context';
import {
  type Sound,
  soundFile,
  soundStart,
  sounds,
  suggestShot,
  suggestSound,
} from './creator-cues';
import { formatTime, takeChange } from './domain';
import { GuidePlayback } from './PronunciationRecording';
import { errorMessage } from './session';
import type { StudioPassage } from './types';
import { Field, StudioButton } from './ui';

export function ProductionGuide({
  openSettings,
  goToMix,
}: {
  openSettings?: (id: string, opener: HTMLButtonElement) => void;
  goToMix?: () => void;
}) {
  const studio = useStudio();
  const { project, save } = studio;
  const doc = project.document;
  const plan = doc.production;
  if (!plan || !doc.passages.length) return null;
  const book = plan.kind !== 'video' && plan.kind !== 'review';
  const byId = new Map(project.takes.map((t) => [t.id, t]));
  const unassigned = doc.passages.filter((p) => !p.locked && !p.profile_id);
  const needs = doc.passages.filter((p) => {
    const take = byId.get(p.selected_take_id ?? '');
    return !take || takeChange(p, take, save.drafts[p.id]?.text ?? p.text);
  });
  const placed = new Set(doc.clips.map((c) => c.passage_id));
  const pending = doc.passages.filter((p) => !placed.has(p.id));
  const targets = unassigned.length ? unassigned : needs.filter((p) => !p.locked);
  const Icon = book ? BookOpen : Clapperboard;
  const done = doc.passages.length - needs.length;
  const chapterCount = doc.passages.filter((p) => p.chapter).length;
  const disabled = studio.actionBusy || !studio.canMutate;
  return (
    <section className="production-guide" aria-label="Production progress">
      <div className="production-head">
        <Icon size={18} />
        <strong>
          {plan.kind === 'review'
            ? 'Product review'
            : plan.kind === 'newscast'
              ? 'Newscast'
              : plan.kind === 'podcast'
                ? 'Podcast'
                : book
                  ? 'Audiobook'
                  : 'YouTube video'}
        </strong>
        <span>
          {done} of {doc.passages.length} ready
        </span>
      </div>
      <progress value={done} max={doc.passages.length} aria-label="Current takes" />
      <div className="studio-action-row">
        {targets.length ? (
          <button
            type="button"
            className="studio-quiet"
            disabled={disabled}
            onClick={(e) => {
              studio.setCheckedPassages(targets.map((p) => p.id));
              studio.selectPassage(targets[0].id);
              openSettings?.(targets[0].id, e.currentTarget);
            }}
          >
            {unassigned.length ? 'Choose narrator' : 'Review generation'} ({targets.length})
          </button>
        ) : needs.length ? (
          <span>Unlock unfinished passages to continue.</span>
        ) : pending.length ? (
          <StudioButton
            disabled={disabled}
            onClick={() =>
              void studio.runAction(async () => {
                if (
                  await studio.session.command('insert_passages', {
                    passage_ids: pending.map((p) => p.id),
                    gap_ms: book ? 380 : 180,
                  })
                )
                  goToMix?.();
              })
            }
          >
            Append {pending.length} to mix
          </StudioButton>
        ) : (
          <StudioButton onClick={goToMix}>Review mix</StudioButton>
        )}
        {studio.checkedPassages.length > 0 && (
          <StudioButton onClick={() => studio.setCheckedPassages([])}>
            Clear selection ({studio.checkedPassages.length})
          </StudioButton>
        )}
        {chapterCount > 0 && (
          <select
            value=""
            aria-label="Jump to chapter"
            onChange={(e) => {
              const id = e.currentTarget.value;
              if (!id) return;
              studio.selectPassage(id);
              const i = doc.passages.findIndex((p) => p.id === id);
              const input = document.querySelector<HTMLTextAreaElement>(
                `[aria-label="Passage ${i + 1} text"]`,
              );
              input?.focus();
              input?.scrollIntoView({ block: 'center' });
            }}
          >
            <option value="">
              {chapterCount} {chapterCount === 1 ? 'chapter' : 'chapters'}
            </option>
            {doc.passages.map((p) =>
              p.chapter ? (
                <option key={p.id} value={p.id}>
                  {p.chapter}
                </option>
              ) : null,
            )}
          </select>
        )}
      </div>
      <p className="studio-note">
        {plan.kind === 'review'
          ? 'Check brands and specs in Cast & production. Plan a shot for each test or comparison.'
          : plan.kind === 'newscast'
            ? 'Open Cast & production to review the rundown, assign reporters and check pronunciations.'
            : plan.kind === 'podcast'
              ? 'Assign hosts and guests in Cast & production. Select a name in the script to tag how it sounds.'
              : book
                ? 'Add sound cues below. Place effects after adding narration to the mix.'
                : 'Plan a shot below each passage. Pair images or video with a WAV mix in Deliver.'}
      </p>
    </section>
  );
}

export function PassageCue({
  passage,
  index,
  text,
}: {
  passage: StudioPassage;
  index: number;
  text: string;
}) {
  const { project, canMutate, actionBusy } = useStudio();
  const [open, setOpen] = useState(false);
  const plan = project.document.production;
  if (!plan) return null;
  const book = plan.kind !== 'video' && plan.kind !== 'review';
  const saved = plan.cues[passage.id];
  const sound = suggestSound(text);
  const Icon = book ? Music2 : ImageIcon;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button className="passage-cue" type="button" onClick={() => setOpen(true)}>
        <Icon size={15} />
        <span>
          {saved ||
            (book ? (sound ? `Try ${sound.name.toLowerCase()}` : 'Add sound cue') : 'Plan a shot')}
        </span>
      </button>
      {open && (
        <DialogContent className="studio studio-modal creator-modal">
          <DialogHeader>
            <DialogTitle>
              {book ? 'Sound cue' : 'Plan a shot'} · Passage {index + 1}
            </DialogTitle>
            <DialogDescription className="creator-excerpt">{text}</DialogDescription>
          </DialogHeader>
          <CueEditor
            passage={passage}
            book={book}
            saved={saved || ''}
            suggestion={
              book
                ? sound?.name || ''
                : (plan.kind === 'review' &&
                    (
                      {
                        Hook: 'Show the product in use before revealing the name.',
                        Design: 'Close-up of materials, ports and controls.',
                        'Hands-on tests': 'Show the test setup and actual result in one shot.',
                        'Trade-offs':
                          'Side by side with the alternative under the same conditions.',
                        Verdict: 'Product in context with the final recommendation.',
                      } as Record<string, string>
                    )[passage.chapter ?? '']) ||
                  suggestShot(text, index)
            }
            disabled={!canMutate || actionBusy}
            close={() => setOpen(false)}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

function CueEditor({
  passage,
  book,
  saved,
  suggestion,
  disabled,
  close,
}: {
  passage: StudioPassage;
  book: boolean;
  saved: string;
  suggestion: string;
  disabled: boolean;
  close: () => void;
}) {
  const studio = useStudio();
  const { project, session } = studio;
  const [note, setNote] = useState(saved || suggestion);
  const previous = project.document.production?.anchors?.[passage.id] ?? '';
  const [phrase, pin] = useState(previous);
  const ambiguous = !!phrase.trim() && passage.text.split(phrase.trim()).length !== 2;
  const [error, setError] = useState('');
  return (
    <div className="creator-cues">
      <Field
        label={book ? 'Sound direction' : 'Visual direction'}
        hint="This note stays out of the narration."
      >
        <Textarea
          maxLength={600}
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={book ? 'Distant footsteps, fading slowly' : 'Close-up of the subject'}
        />
      </Field>
      <Field
        label="Pin to phrase"
        hint={
          ambiguous
            ? 'Use exact words that occur just once.'
            : book
              ? 'Estimate timing from the phrase. Move the effect manually to unpin it.'
              : 'Start a new shot near these words. Timing is estimated from the scene length.'
        }
      >
        <Input
          maxLength={160}
          placeholder="Optional words from this passage"
          value={phrase}
          onChange={(e) => pin(e.target.value)}
        />
      </Field>
      <div className="studio-action-row">
        <StudioButton
          primary
          disabled={disabled || ambiguous || (note.trim() === saved && phrase.trim() === previous)}
          onClick={async () => {
            if (
              await session.command('set_production_cue', {
                passage_id: passage.id,
                note,
                phrase: phrase.trim(),
              })
            )
              close();
            else setError('Could not save the cue. Check the project and try again.');
          }}
        >
          {saved && !note.trim() ? 'Remove cue' : 'Save cue'}
        </StudioButton>
        <StudioButton onClick={close}>Cancel</StudioButton>
      </div>
      {book && (
        <SoundPicker
          phrase={phrase.trim()}
          passage={passage}
          disabled={disabled || ambiguous}
          report={setError}
        />
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      {project.document.production?.cues[passage.id] !== undefined && !book && (
        <p className="studio-note">
          Save a checkpoint after editing to include this direction in Deliver.
        </p>
      )}
    </div>
  );
}

function SoundPicker({
  phrase,
  passage,
  disabled,
  report,
}: {
  passage: StudioPassage;
  disabled: boolean;
  phrase: string;
  report: (value: string) => void;
}) {
  const studio = useStudio();
  const [kind, setKind] = useState<Sound>(
    suggestSound(passage.text)?.id ??
      sounds.find((s) => s.id === studio.project.document.sound_palette)?.id ??
      'rain',
  );
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState('');
  const [offset, setOffset] = useState('0');
  const [notice, setNotice] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const doc = studio.project.document;
  const at = soundStart(doc, passage.id, offset.trim() ? Number(offset) : NaN);
  const [preview, setPreview] = useState<File>();
  useEffect(() => {
    const audio = file ?? soundFile(kind);
    const source = URL.createObjectURL(audio);
    setPreview(audio);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file, kind]);
  return (
    <div className="creator-sound">
      <h3>
        <Headphones size={16} /> Add an effect to the mix
      </h3>
      <div className="studio-action-row">
        {sounds.map((s) => (
          <button
            key={s.id}
            type="button"
            className="studio-quiet"
            aria-pressed={!file && kind === s.id}
            onClick={() => {
              setKind(s.id);
              setFile(undefined);
              setNotice('');
            }}
          >
            {s.name}
          </button>
        ))}
        <input
          ref={upload}
          type="file"
          accept="audio/*"
          hidden
          aria-label="Custom sound"
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) {
              setFile(chosen);
              setNotice('');
            }
          }}
        />
        <StudioButton onClick={() => upload.current?.click()}>
          <Upload size={14} />
          Choose audio
        </StudioButton>
      </div>
      {file && <p className="studio-note">{file.name}</p>}
      {url && <GuidePlayback key={url} url={url} label="Sound effect preview" />}
      {at === null && !doc.clips.some((c) => c.passage_id === passage.id) ? (
        <p className="studio-note">Add the narration to Mix first to position this effect.</p>
      ) : (
        <>
          <Field
            label={
              phrase ? 'Seconds after the phrase' : 'Seconds from the first clip of this passage'
            }
          >
            <Input
              type="number"
              value={offset}
              step="0.1"
              onChange={(e) => {
                setOffset(e.target.value);
                setNotice('');
              }}
            />
          </Field>
          <StudioButton
            disabled={disabled || at === null || !preview || !!notice}
            onClick={() =>
              void studio.runAction(async () => {
                if (!preview || at === null) return;
                report('');
                try {
                  const asset = await studio.client.uploadAsset(studio.project.id, preview);
                  if (
                    await studio.session.command('insert_asset', {
                      asset_id: asset.id,
                      kind: 'sfx',
                      name: preview.name,
                      start_sample: at,
                      ...(phrase
                        ? {
                            anchor: {
                              passage_id: passage.id,
                              phrase,
                              offset: Math.round(Number(offset) * doc.sample_rate),
                            },
                          }
                        : {}),
                    })
                  )
                    setNotice('Added to Mix. Adjust the clip there or use Undo to remove it.');
                  else report('Could not place the effect. Check the timeline and try again.');
                } catch (e) {
                  report(errorMessage(e));
                }
              })
            }
          >
            <Plus size={14} />
            {phrase
              ? 'Add at phrase'
              : `Add at ${at === null ? '…' : formatTime(at / doc.sample_rate)}`}
          </StudioButton>
        </>
      )}
      {notice && <output>{notice}</output>}
    </div>
  );
}
