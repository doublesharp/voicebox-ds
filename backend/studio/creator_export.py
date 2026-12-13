"""Finish a frozen Studio WAV. Scene timings never come from an edited draft."""

import math
import subprocess
import tempfile
from pathlib import Path

import soundfile as sf
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from ..utils.ffmpeg import encode_audio, find_ffmpeg
from .storage import NotFound


def timeline(wav: Path, meta: dict, kind: str):
    recipe = meta.get("recipe") or {}
    doc = recipe.get("document") or {}
    plan = doc.get("production", {})
    if (
        meta.get("format") != "wav"
        or recipe.get("kind") != "mix"
        or (plan.get("kind") != kind and not (kind == "video" and plan.get("kind") == "review"))
    ):
        raise ValueError("Render a stereo WAV mix for this production first.")
    duration = sf.info(wav).duration
    tracks = doc["tracks"]
    solo = any(t["solo"] and not t["mute"] for t in tracks)
    audible = {t["id"] for t in tracks if not t["mute"] and (not solo or t["solo"]) and t["gain"] > 0}
    passages = {p["id"]: p for p in doc["passages"]}
    spoken = {item["clip_id"]: item["text"] for item in meta.get("recordings", [])}
    rows = []
    seen = set()
    for clip in sorted(doc["clips"], key=lambda c: c["start_sample"]):
        pid = clip.get("passage_id")
        if pid not in passages or clip["track_id"] not in audible or clip["gain"] <= 0:
            continue
        p = passages[pid]
        if kind == "audiobook" and (pid in seen or not p.get("chapter")):
            continue
        start = clip["start_sample"] / doc["sample_rate"]
        if start >= duration or (rows and rows[-1]["start"] == start):
            continue
        phrase = plan.get("anchors", {}).get(pid)
        if phrase and kind == "video" and pid not in seen:
            from .production import phrase_position

            fraction = phrase_position(p["text"], phrase)
            if fraction is None:
                raise ValueError("Review the phrase pinned to this shot.")
            end = next(
                (
                    c["start_sample"] / doc["sample_rate"]
                    for c in sorted(doc["clips"], key=lambda c: c["start_sample"])
                    if c.get("passage_id") and c["start_sample"] > clip["start_sample"] and c["track_id"] in audible
                ),
                duration,
            )
            change = start + fraction * (min(duration, end) - start)
            if change - start > 1 / 30 and min(duration, end) - change > 1 / 30:
                rows.append(
                    dict(
                        id=clip["id"] + "-lead",
                        start=start,
                        title=p.get("chapter", ""),
                        text=p["text"].split(phrase, 1)[0],
                        cue="Lead-in",
                    )
                )
                start = change
        seen.add(pid)
        rows.append(
            dict(
                id=clip["id"],
                start=start,
                title=p.get("chapter", ""),
                text=spoken.get(clip["id"], p["text"]),
                cue=plan["cues"].get(pid, ""),
            )
        )
    if not rows:
        rows.append(dict(id="mix", start=0, title="Opening", text="Full mix", cue=""))
    rows[0]["start"] = 0
    for index, row in enumerate(rows):
        row["end"] = rows[index + 1]["start"] if index + 1 < len(rows) else duration
    return rows


def audiobook(wav, meta, work):
    rows = timeline(wav, meta, "audiobook")
    lines = [";FFMETADATA1"]
    for row in rows:
        title = "".join("\\" + c if c in "\\=;#" else c for c in row["title"])
        start, end = round(row["start"] * 1000), round(row["end"] * 1000)
        if end > start:
            lines.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={start}", f"END={end}", f"title={title}"])
    metadata = work / "book.txt"
    metadata.write_text("\n".join(lines) + "\n", encoding="utf-8")
    result = work / "book.m4b"
    encode_audio(wav, result, "m4b", metadata_path=metadata)
    return result


def video(wav, meta, work, visuals):
    rows = timeline(wav, meta, "video")
    if len(visuals) != len(rows):
        raise ValueError("Choose one image or clip for each scene.")
    encoder = find_ffmpeg()
    if not encoder:
        raise RuntimeError("Install FFmpeg with H.264 support to export a video.")

    def run(args):
        # All media inputs use a specific demuxer, system-generated filenames and local files only.
        try:
            subprocess.run(
                [encoder, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *args],
                cwd=work,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=900,
                check=True,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise RuntimeError("Could not encode the video. Check the media files and FFmpeg installation.") from exc

    demuxers = {".jpg": "mjpeg", ".jpeg": "mjpeg", ".png": "png_pipe", ".mp4": "mov", ".mov": "mov"}
    segments = []
    used = 0
    for i, (row, upload) in enumerate(zip(rows, visuals, strict=True)):
        demuxer = demuxers.get(Path(upload.filename or "").suffix.lower())
        if not demuxer:
            raise ValueError("Choose a JPEG, PNG, MP4 or MOV for every scene.")
        frames = math.ceil(row["end"] * 30) - math.ceil(row["start"] * 30)
        if frames < 1:
            continue
        source = work / "source"
        with source.open("wb") as dest:
            while chunk := upload.file.read(1024 * 1024):
                used += len(chunk)
                if used > 1024**3:
                    raise ValueError("Use up to 1 GB of source media per video.")
                dest.write(chunk)
        output = f"part{i}.mp4"
        run(
            [
                "-protocol_whitelist",
                "file",
                "-f",
                demuxer,
                "-i",
                "source",
                "-map",
                "0:v:0",
                "-an",
                "-vf",
                "scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,"
                "pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,tpad=stop_mode=clone:stop=-1",
                "-frames:v",
                str(frames),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "19",
                "-pix_fmt",
                "yuv420p",
                output,
            ]
        )
        segments.append(f"file '{output}'")
    (work / "scenes.txt").write_text("\n".join(segments) + "\n", encoding="ascii")
    # The parts already cover the mix to the next frame. -shortest can drop
    # buffered H.264 frames during stream copy when the WAV ends between frames.
    run(
        [
            "-f",
            "concat",
            "-safe",
            "1",
            "-i",
            "scenes.txt",
            "-i",
            str(wav.resolve()),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            "video.mp4",
        ]
    )
    return work / "video.mp4"


def creator_router(store, get_delivery):
    router = APIRouter()

    def load(ident):
        try:
            return get_delivery().path(ident)
        except NotFound as exc:
            raise HTTPException(404, str(exc)) from exc

    def export(ident, fmt, writer, *args):
        source, meta = load(ident)
        work = tempfile.TemporaryDirectory(prefix=".creator-", dir=store.root)
        try:
            result = writer(source, meta, Path(work.name), *args)
            return FileResponse(
                result,
                filename=Path(meta.get("filename") or "project").stem + "." + fmt,
                media_type="video/mp4" if fmt == "mp4" else "audio/mp4",
                background=BackgroundTask(work.cleanup),
            )
        except BaseException as exc:
            work.cleanup()
            if isinstance(exc, (RuntimeError, ValueError)):
                raise HTTPException(422 if isinstance(exc, ValueError) else 503, str(exc)) from exc
            raise

    @router.get("/deliverables/{ident}/audiobook")
    def export_book(ident: str):
        return export(ident, "m4b", audiobook)

    @router.get("/deliverables/{ident}/scenes")
    def scenes(ident: str):
        try:
            return {"items": timeline(*load(ident), "video")}
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/deliverables/{ident}/video")
    def export_video(ident: str, visuals: list[UploadFile] = File(...)):
        return export(ident, "mp4", video, visuals)

    return router
