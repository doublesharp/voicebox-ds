import './creator.css';
import { BookAudio, Clapperboard, Film, Images } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { usePlatform } from '@/platform/PlatformContext';
import type { VideoScene } from './client';
import { useStudio } from './context';
import { formatTime } from './domain';
import { errorMessage } from './session';
import type { ProductionKind, StudioDeliverable } from './types';
import { StudioButton } from './ui';

function SceneMedia({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);
  if (!url) return null;
  return /\.(mp4|mov)$/i.test(file.name) ? (
    <video muted controls preload="metadata" playsInline aria-label={file.name} src={url} />
  ) : (
    <img alt={file.name} src={url} />
  );
}

export function CreatorExport({
  file,
  kind,
  name,
}: {
  file: StudioDeliverable;
  kind: ProductionKind;
  name: string;
}) {
  const studio = useStudio();
  const { filesystem } = usePlatform();
  const { client } = studio;
  const [scenes, setScenes] = useState<VideoScene[]>([]);
  const [media, setMedia] = useState<Record<string, File>>({});
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const book = kind === 'audiobook';
  const filled = scenes.filter((s) => media[s.id]).length;
  const feedback = failure ? (
    <p role="alert" className="studio-error">
      {failure}
    </p>
  ) : (
    note && <output>{note}</output>
  );
  const perform = async (action: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setFailure('');
    setNote('');
    try {
      await action();
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  const save = async () => {
    const extension = book ? 'm4b' : 'mp4';
    const filename = `${name}.${extension}`;
    const filters = [{ name: book ? 'Audiobook' : 'Video', extensions: [extension] }];
    const url = client.url(`/deliverables/${encodeURIComponent(file.id)}/audiobook`);
    if (!book && scenes.reduce((size, scene) => size + media[scene.id].size, 0) > 1024 ** 3)
      throw new Error('Use up to 1 GB of media in total. Repeated files count once per scene.');
    setNote(book ? 'Creating audiobook…' : 'Rendering video… Keep this window open.');
    const status =
      book && filesystem.saveFromUrl
        ? await filesystem.saveFromUrl(filename, url, filters)
        : await filesystem.saveFile(
            filename,
            book
              ? await client.download(url)
              : await client.exportVideo(
                  file.id,
                  scenes.map((s) => media[s.id]),
                ),
            filters,
          );
    setNote(
      status?.status === 'saved'
        ? 'Saved.'
        : status?.status === 'cancelled'
          ? 'Save cancelled.'
          : status?.status === 'download_started'
            ? 'Download started.'
            : 'Save requested.',
    );
  };
  return (
    <section className="creator-export">
      {book ? (
        <>
          <StudioButton primary disabled={busy} onClick={() => void perform(save)}>
            <BookAudio size={15} />
            Export M4B
          </StudioButton>
          <p className="studio-note">
            Uses this mix and its saved chapter titles. Requires FFmpeg.
          </p>
        </>
      ) : (
        <div ref={opener}>
          <StudioButton
            primary
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                if (!scenes.length) setScenes((await client.videoScenes(file.id)).items);
                setOpen(true);
              })
            }
          >
            <Clapperboard size={15} />
            Build video from this mix
          </StudioButton>
          <Dialog
            open={open}
            onOpenChange={(value) => {
              if (!busy) setOpen(value);
            }}
          >
            <DialogContent
              className="studio studio-modal creator-storyboard"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                opener.current?.querySelector('button')?.focus();
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  Storyboard · {filled} of {scenes.length} scenes
                </DialogTitle>
                <DialogDescription>
                  Choose an image or video for each scene. Clips are muted and hold their last frame
                  if short. Files go to your Voicebox server on export. Selections last until you
                  close Deliver.
                </DialogDescription>
              </DialogHeader>
              <div className="creator-shots">
                {scenes.map((scene, i) => (
                  <div key={scene.id} className="creator-shot">
                    <strong>{scene.title || `Scene ${i + 1}`}</strong>
                    <span className="creator-time">
                      {formatTime(scene.start)} – {formatTime(scene.end)}
                    </span>
                    <p className="studio-note">{scene.text}</p>
                    {scene.cue && <p>{scene.cue}</p>}
                    {media[scene.id] && <SceneMedia file={media[scene.id]} />}
                    <label className="creator-file">
                      <Images size={15} />
                      <span>{media[scene.id]?.name || 'Choose image or video'}</span>
                      <input
                        type="file"
                        aria-label={`Visual for scene ${i + 1}`}
                        accept=".png,.jpg,.jpeg,.mp4,.mov"
                        disabled={busy}
                        onChange={(e) => {
                          const selected = e.target.files?.[0];
                          e.target.value = '';
                          if (selected) {
                            setMedia((old) => ({ ...old, [scene.id]: selected }));
                            setNote('');
                            setFailure('');
                          }
                        }}
                      />
                    </label>
                    {media[scene.id] && filled < scenes.length && (
                      <StudioButton
                        disabled={busy}
                        onClick={() =>
                          setMedia((old) =>
                            Object.fromEntries(
                              scenes.map((s) => [s.id, old[s.id] ?? old[scene.id]]),
                            ),
                          )
                        }
                      >
                        Fill empty scenes with this file
                      </StudioButton>
                    )}
                  </div>
                ))}
              </div>
              <div className="studio-action-row">
                <StudioButton
                  primary
                  disabled={busy || filled !== scenes.length}
                  onClick={() => void perform(save)}
                >
                  <Film size={15} />
                  Export MP4
                </StudioButton>
                <p className="studio-note">
                  1080p · 30 fps · up to 1 GB of media · requires FFmpeg
                </p>
              </div>
              {feedback}
            </DialogContent>
          </Dialog>
        </div>
      )}
      {!open && feedback}
    </section>
  );
}
