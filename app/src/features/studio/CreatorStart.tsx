import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Clapperboard,
  FileUp,
  Mic,
  PackageOpen,
  Radio,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudioClient } from './client';
import { bookSections } from './creator-cues';
import { errorMessage } from './session';
import type { ProductionKind } from './types';
import { StudioButton } from './ui';
import './creator.css';

export const formats = [
  {
    id: 'video',
    title: 'YouTube video',
    detail: 'Pair a voiceover with images and clips. Export an MP4 and captions.',
    icon: Clapperboard,
  },
  {
    id: 'audiobook',
    title: 'Audiobook',
    detail: 'Turn an EPUB or text into chapters with a narrator and sound effects.',
    icon: BookOpen,
  },
  {
    id: 'podcast',
    title: 'Podcast',
    detail: 'Cast a host and guests. Tag names and places as you go.',
    icon: Mic,
  },
  {
    id: 'newscast',
    title: 'Newscast',
    detail: 'Build a rundown, assign reporters and check names and locations.',
    icon: Radio,
  },
  {
    id: 'review',
    title: 'Product review',
    detail: 'Plan hands-on tests, check technical terms and film a verdict.',
    icon: PackageOpen,
  },
  {
    id: 'audio',
    title: 'Audio project',
    detail: 'Start with a blank timeline, recorded audio or a script.',
    icon: AudioLines,
  },
] as const;
export type Format = ProductionKind | 'audio';

function Illustration({ kind }: { kind: Format }) {
  return (
    <svg
      viewBox="0 0 240 100"
      aria-hidden="true"
      className="creator-art"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      {kind === 'video' ? (
        <>
          <g transform="rotate(-7 114 48)" opacity=".4">
            <rect x="68" y="17" width="100" height="59" rx="7" />
            <path d="m69 62 25-24 15 13 20-10 32 24" />
          </g>
          <g transform="rotate(4 128 53)">
            <rect x="79" y="22" width="96" height="57" rx="7" fill="var(--art-paper)" />
            <circle cx="150" cy="37" r="5" fill="currentColor" />
            <path
              d="m80 65 30-24 23 19 10-10 31 20v4l-5 5H85l-5-5Z"
              fill="currentColor"
              fillOpacity=".22"
            />
            <path d="m119 39 17 11-17 10Z" fill="currentColor" />
          </g>
        </>
      ) : kind === 'review' ? (
        <g>
          <path d="m75 36 45-21 45 21-45 20z M75 36v31l45 20 45-20V36M120 56v31M96 26l45 20v13" />
          <path d="m144 54 8 8 17-19" strokeWidth={5} />
        </g>
      ) : kind === 'newscast' ? (
        <g>
          <circle cx={120} cy={46} r={7} fill="currentColor" />
          <path d="M103 29a24 24 0 0 0 0 34m34-34a24 24 0 0 1 0 34M93 19a38 38 0 0 0 0 54m54-54a38 38 0 0 1 0 54M107 90l13-44 13 44m-21-15h16" />
        </g>
      ) : kind === 'podcast' ? (
        <g stroke="currentColor">
          <rect x={98} y={10} width={44} height={58} rx={22} />
          <path d="M87 42a33 33 0 0 0 66 0 M120 75v14m-18 0h36 M99 29h9m-9 11h9m-9 11h9m34-22h-9m9 11h-9m9 11h-9" />
          {[13, 26, 44, 29, 15].map((h, i) => (
            <path
              key={h}
              d={`M${25 + i * 10} ${48 - h / 2}v${h}M${175 + i * 10} ${48 - h / 2}v${h}`}
            />
          ))}
        </g>
      ) : kind === 'audiobook' ? (
        <>
          <path d="M65 37v41q28-7 55 5 27-12 55-5V37" opacity=".6" />
          <path
            d="M120 79Q94 64 71 69V22q27-2 49 13 22-15 49-13v47q-23-5-49 10Z"
            fill="var(--art-paper)"
          />
          <path d="M120 35v44M82 36q12 0 26 7M82 45q12 0 26 7M82 54q8 0 17 4" opacity=".65" />
          {[9, 17, 28, 12, 22, 7].map((h, i) => (
            <path key={h} d={`M${132 + i * 5} ${48 - h / 2}v${h}`} strokeWidth="3" />
          ))}
        </>
      ) : (
        <>
          <rect
            x="46"
            y="23"
            width="148"
            height="56"
            rx="10"
            fill="var(--art-paper)"
            strokeOpacity=".35"
          />
          {[5, 13, 20, 8, 26, 41, 29, 11, 18, 7, 16, 33, 23, 10, 19, 34, 12, 6, 9].map((h, i) => (
            <path
              key={h}
              d={`M${57 + i * 7} ${51 - h / 2}v${h}`}
              strokeWidth="4"
              opacity={i < 11 ? 1 : 0.5}
            />
          ))}
        </>
      )}
    </svg>
  );
}

export function CreatorStart({ onChoose }: { onChoose: (kind: Format) => void }) {
  return (
    <section className="creator-start" aria-label="Project starters">
      <h2>What do you want to make?</h2>
      <div className="creator-starters">
        {formats.map(({ id, title, detail }) => (
          <button
            className="creator-starter"
            type="button"
            data-medium={id}
            key={id}
            onClick={() => onChoose(id)}
          >
            <Illustration kind={id} />
            <span>
              <strong>
                {title}
                <ArrowUpRight size={17} />
              </strong>
              <span className="studio-note">{detail}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function EpubImport({
  client,
  onImport,
  onPending,
  hasScript,
}: {
  client: StudioClient;
  onImport: (name: string, text: string) => void;
  onPending: (pending: boolean) => void;
  hasScript: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [book, setBook] = useState<Awaited<ReturnType<StudioClient['importEpub']>>>();
  const [included, setIncluded] = useState<boolean[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = loading || !!book;
  useEffect(() => {
    onPending(pending);
    return () => onPending(false);
  }, [pending, onPending]);
  const read = async (file: File) => {
    setLoading(true);
    setError('');
    setBook(undefined);
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Choose an EPUB of 64 MB or less.');
      const result = await client.importEpub(file);
      setBook(result);
      setIncluded(result.chapters.map(() => true));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };
  const count = included.filter(Boolean).length;
  const { words, sections } = useMemo(() => bookSections(book?.chapters ?? []), [book]);
  const minutes = Math.ceil(words.reduce((sum, n, i) => sum + (included[i] ? n : 0), 0) / 150);
  return (
    <div className="creator-import">
      <input
        ref={input}
        type="file"
        accept=".epub,application/epub+zip"
        aria-label="Book file"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void read(file);
        }}
      />
      <div className="studio-action-row">
        <StudioButton disabled={loading} onClick={() => input.current?.click()}>
          <FileUp size={15} />
          {loading ? 'Reading book…' : book ? 'Change book' : 'Import EPUB'}
        </StudioButton>
        <span className="studio-note">{book?.title || 'Unencrypted EPUB, up to 64 MB'}</span>
      </div>
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {book && (
        <>
          <p className="studio-note" aria-live="polite">
            {minutes > 0 && `About ${minutes} min at 150 words per minute. `}
            Each mix can run up to 2 hours.
            {minutes > 120 && ' Use separate projects for shorter sections.'}
          </p>
          {sections.length > 1 && (
            <select
              aria-label="Select a section of the book"
              value=""
              onChange={(event) => {
                const section = sections[Number(event.target.value)];
                if (section)
                  setIncluded(included.map((_, i) => i >= section.from && i <= section.to));
              }}
            >
              <option value="" disabled>
                Select a shorter section…
              </option>
              {sections.map(({ from, to, words: size }, i) => (
                <option key={from} value={i}>
                  {from === to ? `Chapter ${from + 1}` : `Chapters ${from + 1}–${to + 1}`} · ~
                  {Math.ceil(size / 150)} min
                </option>
              ))}
            </select>
          )}
          <div className="creator-chapters">
            {book.chapters.map((part, i) => (
              <label key={`${i}-${part.title}`}>
                <input
                  type="checkbox"
                  checked={included[i]}
                  onChange={() => setIncluded((prev) => prev.map((v, n) => (n === i ? !v : v)))}
                />
                <span>
                  {part.title}
                  <small>{part.text.slice(0, 100)}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="studio-action-row">
            <StudioButton onClick={() => setBook(undefined)}>Cancel import</StudioButton>
            <StudioButton
              onClick={() => setIncluded(included.map(() => count !== included.length))}
            >
              {count === included.length ? 'Clear all' : 'Select all'}
            </StudioButton>
            <StudioButton
              primary
              disabled={!count}
              onClick={() => {
                const text = book.chapters
                  .filter((_, i) => included[i])
                  .map((part) => `## ${part.title}\n${part.text}`)
                  .join('\n\n');
                onImport(book.title, text);
                setBook(undefined);
              }}
            >
              {hasScript ? 'Append' : 'Use'} {count} {count === 1 ? 'chapter' : 'chapters'}
            </StudioButton>
          </div>
        </>
      )}
    </div>
  );
}
