"""Disposable auditions use the same frozen Qwen request as a Studio passage."""

import base64
import io
import logging
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf
from pydantic import Field

from ..utils.async_work import run_blocking, run_owned
from ..utils.inference import serialized_inference
from .capabilities import freeze_passage, resolve_voice
from .jobs import synthesize
from .personas import _Fields, _recording, resolve_performance
from .pronunciation import passage_pronunciation
from .storage import passage, uid
from .voices import voice_variant


class Audition(_Fields):
    revision: int = Field(ge=1)
    reading_id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=300)
    language: str = Field(default="en", min_length=1, max_length=16)
    speed: float | None = Field(default=None, ge=0.5, le=2)
    model_size: str | None = Field(default=None, max_length=32)


class _References:
    def __init__(self, root):
        self.root = Path(root)
        self.paths = {}

    def asset_path(self, key):
        return self.paths[key]

    def prepare(self, store, ident, body):
        variant = voice_variant("qwen", body.model_size)
        with store.connect() as db:
            db.execute("BEGIN")

            def copy(key):
                path = self.root / (uid() + ".wav")
                path.write_bytes(_recording(db, ident, key))
                self.paths[key] = path
                return key

            voice = resolve_performance(db, ident, body.revision, body.reading_id, variant, copy)
        line = passage(body.text, body.language)
        line.update(profile_id=ident, voice_snapshot=voice)
        line["direction"].update(speed=body.speed or voice["persona"]["speed"], seed=42)
        spoken, guides = passage_pronunciation(line, [])
        if len(spoken) > 500:
            raise ValueError("Choose a shorter line for this audition.")
        caps, direction = freeze_passage({**line, "text": spoken}, resolve_voice)
        return dict(
            passage=line,
            capabilities=caps,
            effective_direction=direction,
            spoken_text=spoken,
            pronunciation_recordings=guides,
        )


def cosine(a, b):
    a, b = np.asarray(a, dtype=np.float64).ravel(), np.asarray(b, dtype=np.float64).ravel()
    norm = np.linalg.norm(a) * np.linalg.norm(b)
    if not norm or not np.isfinite(norm) or a.shape != b.shape:
        return None
    return round(float(np.clip(np.dot(a, b) / norm, -1, 1)), 3)


async def _similarity(ref, audio, rate):
    """Compare only these two clips. Never store speaker vectors or infer identity."""
    from ..backends import get_tts_backend_for_engine

    model = get_tts_backend_for_engine("qwen").model

    def measure():
        import librosa

        original, _ = librosa.load(str(ref), sr=24000, mono=True)
        generated = librosa.resample(np.asarray(audio).flatten(), orig_sr=rate, target_sr=24000)
        if hasattr(model, "extract_speaker_embedding"):
            import mlx.core as mx

            def vector(wave):
                return np.array(model.extract_speaker_embedding(mx.array(wave)))
        else:

            def vector(wave):
                item = model.create_voice_clone_prompt(ref_audio=(wave, 24000), x_vector_only_mode=True)[0]
                return item.ref_spk_embedding.detach().float().cpu().numpy()

        return cosine(vector(original), vector(generated))

    if hasattr(model, "extract_speaker_embedding"):
        from ..backends.mlx_backend import _run_on_mlx_thread

        return await run_owned(_run_on_mlx_thread(measure))
    return await run_blocking(measure)


@serialized_inference
async def audition(store, ident, body):
    with TemporaryDirectory(dir=store.root, prefix="audition-") as directory:
        refs = _References(directory)
        request = await run_blocking(refs.prepare, store, ident, body)
        audio, rate = await synthesize(request, refs)
        if not len(audio) or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.0001:
            raise ValueError("The audition was silent or invalid. Try a clearer reference.")
        try:
            similarity = await _similarity(refs.asset_path(body.reading_id), audio, rate)
        except Exception:
            logging.getLogger(__name__).warning("Speaker comparison unavailable", exc_info=True)
            similarity = None
        output = io.BytesIO()
        sf.write(output, audio, rate, format="WAV", subtype="PCM_16")
        return dict(
            wav=base64.b64encode(output.getvalue()).decode("ascii"),
            similarity=similarity,
            spoken_text=request["spoken_text"],
            duration=len(audio) / rate,
        )
