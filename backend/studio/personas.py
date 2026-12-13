"""Reusable actor readings. Only the selected performance is copied into a project."""

import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .publication import publish_audio
from .storage import Conflict, NotFound, encode, uid


class _Fields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True, allow_inf_nan=False)


class Alias(_Fields):
    source: str = Field(min_length=1, max_length=200, pattern=r"^[^\r\n\x00]+$")
    replacement: str = Field(max_length=500, pattern=r"^[^\r\n\x00]*$")


class Word(Alias):
    guide_id: str | None = Field(default=None, min_length=1, max_length=64)


class FrozenWord(Alias):
    recording_asset_id: str | None = Field(default=None, min_length=1, max_length=128)


class Reading(_Fields):
    id: str | None = Field(default=None, min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=48)
    transcript: str = Field(min_length=1, max_length=1200)
    speed: float = Field(ge=0.5, le=2.0)


class FrozenPersona(_Fields):
    revision: int = Field(ge=1, le=2**31)
    reading_id: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=48)
    speed: float = Field(ge=0.5, le=2.0)
    words: list[FrozenWord] = Field(max_length=32)


class Character(_Fields):
    personality: str = Field(default="", max_length=300)
    style: str = Field(default="", max_length=300)
    cadence: str = Field(default="", max_length=300)
    range: str = Field(default="", max_length=300)


class Persona(_Fields):
    character: Character | None = None
    id: str | None = Field(default=None, min_length=1, max_length=64)
    revision: int = Field(ge=0, le=2**31)
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(max_length=600)
    readings: list[Reading] = Field(min_length=1, max_length=8)
    words: list[Word] = Field(max_length=32)


def _audio(file, *, guide=False):
    # Decode a bounded clip before acquiring the library write lock.
    data = file.read(12 * 1024 * 1024 + 1)
    if len(data) > 12 * 1024 * 1024:
        raise ValueError("Choose a recording of 12 MB or less.")
    try:
        with sf.SoundFile(io.BytesIO(data)) as audio:
            if audio.channels not in (1, 2) or not 8000 <= audio.samplerate <= 96000:
                raise ValueError("Choose a mono or stereo recording between 8 and 96 kHz.")
            rate = audio.samplerate
            if guide and not 0.15 * rate <= audio.frames <= 8 * rate:
                raise ValueError("Record each pronunciation for 0.15 to 8 seconds.")
            if not guide and not 2 * rate <= audio.frames <= 30 * rate:
                raise ValueError("Each performance must last between 2 and 30 seconds.")
            samples = audio.read(dtype="float32", always_2d=True).mean(axis=1)
            if len(samples) != audio.frames:
                raise ValueError("The recording ended early. Try recording again.")
    except (OSError, RuntimeError) as exc:
        raise ValueError("Could not read this recording. Try a WAV file.") from exc
    if not np.isfinite(samples).all() or np.max(np.abs(samples)) < 0.004:
        raise ValueError("This recording is too quiet. Check the microphone and try again.")
    result = io.BytesIO()
    sf.write(result, samples, rate, format="WAV", subtype="PCM_16")
    return result.getvalue(), len(samples) / rate


def _current(db, ident, revision):
    row = db.execute("SELECT body FROM personas WHERE id=?", (ident,)).fetchone()
    if not row:
        raise NotFound("Persona no longer available. Reopen Personas to refresh.")
    current = json.loads(row[0])
    if type(revision) is not int or revision != current["revision"]:
        raise Conflict("This persona changed. Reopen Personas to review the latest version.")
    return current


def save_persona(store, manifest, uploads, guides=()):
    try:
        model = Persona.model_validate_json(manifest)
    except ValidationError as exc:
        raise ValueError("Check the persona name, performance labels, transcripts and pronunciations.") from exc
    if len({r.label.casefold() for r in model.readings}) != len(model.readings):
        raise ValueError("Give each performance a different name.")
    if len({w.source.casefold() for w in model.words}) != len(model.words):
        raise ValueError("Keep one pronunciation per word.")
    retained = [r.id for r in model.readings if r.id is not None]
    if len(set(retained)) != len(retained) or len(retained) + len(uploads) != len(model.readings):
        raise ValueError("Attach one recording per new performance.")
    if any(not w.replacement and not w.guide_id for w in model.words):
        raise ValueError("Add a spoken alias or recording for each pronunciation.")
    if sum(w.guide_id == "upload" for w in model.words) != len(guides):
        raise ValueError("Attach one recording per new word guide.")
    word_audio = iter([_audio(g.file, guide=True)[0] for g in guides])
    files = iter([_audio(upload.file) for upload in uploads])
    data = model.model_dump(exclude_none=True)
    # Preserve the explicit nullable reading id expected below.
    data["readings"] = [reading.model_dump() for reading in model.readings]
    old_guides = set()
    with store.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if model.id:
            previous = _current(db, model.id, model.revision)
            db.execute("INSERT INTO persona_versions VALUES (?,?,?)", (model.id, model.revision, encode(previous)))
            old_guides = {w["guide_id"] for w in previous["words"] if w.get("guide_id")}
            saved = {r["id"]: r["duration"] for r in previous["readings"]}
        else:
            if model.revision != 0:
                raise ValueError("A new persona must start at revision zero.")
            data["id"] = "persona:" + uid()
            saved = {}
        ident = data["id"]
        if db.execute("SELECT 1 FROM personas WHERE name_key=? AND id<>?", (model.name.casefold(), ident)).fetchone():
            raise ValueError("A persona already uses this name.")
        for reading in data["readings"]:
            if reading["id"] is None:
                audio, duration = next(files)
                reading.update(id=uid(), duration=duration)
                db.execute("INSERT INTO persona_audio VALUES (?,?,?)", (ident, reading["id"], audio))
            elif reading["id"] in saved:
                reading["duration"] = saved[reading["id"]]
            else:
                raise ValueError("This performance is not part of the persona.")
        kept_guides = set()
        for word in data["words"]:
            guide_id = word.get("guide_id")
            if not guide_id:
                continue
            if guide_id == "upload":
                guide_id = word["guide_id"] = uid()
                db.execute("INSERT INTO persona_audio VALUES (?,?,?)", (ident, guide_id, next(word_audio)))
            elif guide_id not in old_guides or guide_id in kept_guides:
                raise ValueError("Choose a recording from the persona dictionary.")
            kept_guides.add(guide_id)
        for removed in (set(saved) - set(retained)) | (old_guides - kept_guides):
            db.execute(
                "INSERT INTO past_audio SELECT * FROM persona_audio WHERE persona_id=? AND id=?", (ident, removed)
            )
            db.execute("DELETE FROM persona_audio WHERE persona_id=? AND id=?", (ident, removed))
        data["revision"] += 1
        db.execute(
            "INSERT INTO personas VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name_key=excluded.name_key, body=excluded.body",
            (ident, model.name.casefold(), encode(data)),
        )
    return data


def _recording(db, ident, reading):
    row = db.execute("SELECT audio FROM persona_audio WHERE persona_id=? AND id=?", (ident, reading)).fetchone()
    if not row:
        raise NotFound("Performance recording unavailable.")
    return row[0]


def resolve_performance(db, ident, revision, reading_id, variant, copy_recording):
    current = _current(db, ident, revision)
    reading = next((r for r in current["readings"] if r["id"] == reading_id), None)
    if not reading:
        raise ValueError("Choose a performance from this persona.")
    words = []
    for entry in current["words"]:
        word = dict(entry)
        guide = word.pop("guide_id", None)
        if guide:
            word["recording_asset_id"] = copy_recording(guide)
        words.append(word)
    asset_id = copy_recording(reading_id)
    return {
        **variant,
        "id": ident,
        "name": current["name"],
        "voice_type": "cloned",
        "samples": [{"asset_id": asset_id, "reference_text": reading["transcript"]}],
        "persona": {
            "revision": current["revision"],
            "reading_id": reading["id"],
            "label": reading["label"],
            "speed": reading["speed"],
            "words": words,
        },
    }


def cast(store, db, project_id, payload, published, variant):
    """Freeze one take with its own transcript. Recasting is an explicit project edit."""
    ident = payload.get("profile_id")
    if not isinstance(ident, str):
        raise ValueError("Choose a persona.")

    def copy_recording(key):
        asset_id = uid()
        with TemporaryDirectory(dir=store.root) as temp:
            source = Path(temp) / "reference.wav"
            source.write_bytes(_recording(db, ident, key))
            publish_audio(db, store.asset_dir, project_id, source, asset_id)
            published.append(store.asset_dir / asset_id)
        return asset_id

    # Reject only this selection, without putting the project journal in conflict.
    try:
        return resolve_performance(
            db, ident, payload.get("revision"), payload.get("reading_id"), variant, copy_recording
        )
    except (NotFound, Conflict) as exc:
        raise ValueError(str(exc)) from exc


def make_persona_router(store, call):
    router = APIRouter(prefix="/personas")

    from .character_direction import Brief, direct
    from .persona_audition import Audition, audition

    @router.post("/{ident}/direction")
    async def direction(ident: str, body: Brief):
        try:
            return await direct(store, ident, body)
        except (Conflict, NotFound, ValueError) as exc:
            status = 409 if isinstance(exc, Conflict) else 404 if isinstance(exc, NotFound) else 422
            raise HTTPException(status, detail=str(exc)) from exc

    @router.post("/{ident}/audition")
    async def listen(ident: str, body: Audition, response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            return await audition(store, ident, body)
        except (Conflict, NotFound, ValueError, RuntimeError) as exc:
            status = 409 if isinstance(exc, Conflict) else 404 if isinstance(exc, NotFound) else 422
            raise HTTPException(status, detail=str(exc)) from exc

    from .persona_packs import audio, history, pack, restore, unpack

    @router.get("/{ident}/versions")
    def versions(ident: str):
        return {"items": call(history, store, ident)}

    @router.get("/{ident}/versions/audio/{key}")
    def previous_audio(ident: str, key: str):
        with store.connect() as db:
            return Response(call(audio, db, ident, key), media_type="audio/wav", headers={"Cache-Control": "no-store"})

    @router.post("/{ident}/versions/{version}")
    def restore_version(ident: str, version: int, revision: int):
        return call(restore, store, ident, revision, version)

    @router.get("/{ident}/pack")
    def export_pack(
        ident: str, revision: int, reading: str | None = None, speed: float | None = None, all_versions: bool = True
    ):
        return Response(
            call(pack, store, ident, revision, reading, speed, all_versions),
            media_type="application/zip",
            headers={"Cache-Control": "no-store"},
        )

    @router.post("/import")
    def import_pack(file: UploadFile = File(...)):
        return call(unpack, store, file.file)

    @router.get("")
    def library():
        with store.connect() as db:
            return {"items": [json.loads(row[0]) for row in db.execute("SELECT body FROM personas ORDER BY name_key")]}

    @router.post("")
    def save(
        manifest: str = Form(...),
        files: list[UploadFile] | None = File(None),
        guides: list[UploadFile] | None = File(None),
    ):
        return call(save_persona, store, manifest, files or [], guides or [])

    @router.get("/{ident}/readings/{reading}")
    def get_audio(ident: str, reading: str):
        with store.connect() as db:
            audio = call(_recording, db, ident, reading)
        return Response(audio, media_type="audio/wav", headers={"Cache-Control": "no-store"})

    @router.delete("/{ident}")
    def delete(ident: str, revision: int):
        with store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            call(_current, db, ident, revision)
            db.execute("DELETE FROM persona_versions WHERE persona_id=?", (ident,))
            db.execute("DELETE FROM past_audio WHERE persona_id=?", (ident,))
            db.execute("DELETE FROM persona_audio WHERE persona_id=?", (ident,))
            db.execute("DELETE FROM personas WHERE id=?", (ident,))
        return {"id": ident}

    return router
