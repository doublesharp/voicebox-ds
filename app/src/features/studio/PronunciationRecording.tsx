import { Mic, Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MicrophonePermissionHelp } from '@/components/MicrophoneSelector/MicrophonePermissionHelp';
import { useAudioRecording } from '@/lib/hooks/useAudioRecording';
import { errorMessage } from './session';
import { StudioButton } from './ui';

// Native controls round short guides to 0:00. Show hundredths for these word clips.
export function GuidePlayback({ url, label }: { url: string; label: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const audio = ref.current;
    return () => audio?.pause();
  }, []);
  return (
    <div className="studio-guide-playback">
      {/* biome-ignore lint/a11y/useMediaCaption: The adjacent editable field transcribes the user-selected pronunciation. */}
      <audio
        ref={ref}
        aria-label={label}
        preload="metadata"
        src={url}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        className="studio-quiet"
        aria-label={playing ? 'Stop clip' : 'Play clip'}
        onClick={() => {
          const audio = ref.current;
          if (!audio) return;
          if (!audio.paused) {
            audio.pause();
            return;
          }
          for (const other of audio
            .closest('.studio-pronunciation, .persona-library')
            ?.querySelectorAll('audio') ?? []) {
            if (other !== audio) other.pause();
          }
          setFailed(false);
          audio.currentTime = 0;
          void audio.play().catch((error) => {
            if (error.name !== 'AbortError') setFailed(true);
          });
        }}
      >
        {playing ? (
          <>
            <Square size={14} />
            Stop clip
          </>
        ) : (
          <>
            <Play size={14} />
            Play clip
          </>
        )}
      </button>
      {failed ? (
        <span role="alert" className="studio-error">
          Could not play this clip.
        </span>
      ) : (
        Number.isFinite(duration) && duration > 0 && <span>{duration.toFixed(2)} s</span>
      )}
    </div>
  );
}

export function PronunciationRecording({
  source,
  audioUrl,
  disabled,
  onStart,
  onFinish,
  onAttach,
  onRemove,
}: {
  source: string;
  audioUrl: string | undefined;
  disabled: boolean;
  onStart: () => boolean;
  onFinish: () => void;
  onAttach: (file: File) => Promise<void>;
  onRemove: () => void;
}) {
  const [recording, setRecording] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string>();
  const [attempting, setAttempting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const recorder = useAudioRecording({
    maxDurationSeconds: 8,
    onRecordingComplete: (blob) => setRecording(blob),
  });

  useEffect(() => {
    if (!recording) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(recording);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [recording]);

  const start = () => {
    if (!onStart()) return;
    setAttempting(true);
    setRecording(null);
    setSaveError('');
    void recorder.startRecording();
  };

  const attach = async () => {
    if (!recording || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onAttach(new File([recording], 'pronunciation.wav', { type: recording.type }));
      setRecording(null);
      setAttempting(false);
      onFinish();
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    recorder.cancelRecording();
    setRecording(null);
    setAttempting(false);
    setSaveError('');
    onFinish();
  };

  const player = preview ?? audioUrl;
  const recordingError = attempting ? recorder.error : null;
  return (
    <div className="studio-pronunciation-recording">
      {player && (
        <GuidePlayback key={player} url={player} label={`Pronunciation recording for ${source}`} />
      )}
      <div className="studio-action-row">
        {recorder.isRecording ? (
          <StudioButton onClick={recorder.stopRecording}>
            <Square size={13} /> Stop recording
          </StudioButton>
        ) : recording ? (
          <StudioButton disabled={disabled || saving} onClick={() => void attach()}>
            {saving ? 'Attaching…' : 'Use recording'}
          </StudioButton>
        ) : (
          <StudioButton
            disabled={disabled || !source.trim() || (attempting && !recordingError)}
            onClick={start}
          >
            <Mic size={14} />
            {recorder.isStarting
              ? 'Opening microphone…'
              : attempting && !recordingError
                ? 'Preparing recording…'
                : audioUrl
                  ? 'Record again'
                  : 'Record pronunciation'}
          </StudioButton>
        )}
        {attempting ? (
          <StudioButton disabled={saving} onClick={cancel}>
            Cancel recording
          </StudioButton>
        ) : audioUrl ? (
          <StudioButton disabled={disabled} onClick={onRemove}>
            Remove recording
          </StudioButton>
        ) : null}
      </div>
      {recorder.isRecording && <p className="studio-note">Say “{source}” naturally.</p>}
      {recordingError && recorder.permissionDenied ? (
        <MicrophonePermissionHelp />
      ) : (
        (recordingError || saveError) && (
          <p className="studio-error" role="alert">
            {recordingError || saveError}
          </p>
        )
      )}
    </div>
  );
}
