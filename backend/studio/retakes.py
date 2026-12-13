"""Retiming for full, untrimmed narration, plus portable excerpt projects."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .storage import Conflict, uid
from .timing import resampled_frames


def retime(store, db, pid, state, payload):
    doc = state["document"]
    choices = payload.get("takes")
    if not isinstance(choices, dict) or not choices or not choices.keys() <= {p["id"] for p in doc["passages"]}:
        raise ValueError("Choose retakes for this script.")
    linked = {}
    for clip in doc["clips"]:
        key = clip.get("passage_id")
        if key:
            linked.setdefault(key, []).append(clip)
    deltas = []
    for p in doc["passages"]:
        key = p["id"]
        if key not in choices:
            continue
        row = db.execute(
            "SELECT * FROM takes WHERE id=? AND project_id=? AND passage_id=?", (choices[key], pid, key)
        ).fetchone()
        req = json.loads(row["request"]) if row else {}
        if (
            not row
            or row["text"] != p["text"]
            or req.get("phrase_repair")
            or req.get("passage", {}).get("input_revision") != p["input_revision"]
        ):
            raise ValueError("Generate a full retake with the current script and settings first.")
        matched = linked.get(key, [])
        if len(matched) > 1 or any(c["trim_start_sample"] or c["trim_end_sample"] for c in matched):
            raise ValueError("Use the timeline to replace split or trimmed takes.")
        if matched:
            c = matched[0]
            old = store._clip_length(db, pid, doc, c)
        store._apply(db, pid, state, "select_take", dict(passage_id=key, take_id=choices[key], replace_clips=True))
        if matched:
            deltas.append((c["start_sample"] + old, store._clip_length(db, pid, doc, c) - old))

    def shift(start):
        return max(0, start + sum(diff for end, diff in deltas if end <= start))

    for c in doc["clips"]:
        c["start_sample"] = shift(c["start_sample"])
    for target in doc.get("scene_targets", {}).values():
        target["start_sample"] = shift(target["start_sample"])
        target["end_sample"] = max(target["start_sample"] + 1, shift(target["end_sample"]))
    if doc.get("captions"):
        from .captions import estimate_youtube_captions

        project = store._project(db, pid, compact=True)
        doc["captions"] = estimate_youtube_captions(doc, project["assets"], project["takes"])


def excerpt(store, pid, revision, ids, name):
    from .archive import write_archive
    from .captions import estimate_youtube_captions
    from .portability import import_archive

    project = store.get_project(pid)
    if project["revision"] != revision:
        raise Conflict("Review the updated script before making a teaser.")
    doc = project["document"]
    if not name.strip() or len(name) > 200 or not ids or len(set(ids)) != len(ids):
        raise ValueError("Choose a name and at least one passage.")
    wanted = set(ids)
    doc["passages"] = [p for p in doc["passages"] if p["id"] in wanted]
    if len(doc["passages"]) != len(ids):
        raise ValueError("Passage unavailable.")
    for k in ("captions", "scene_targets", "video_reference", "speech_reviews", "archive_scope"):
        doc.pop(k, None)
    for k in ("jobs", "deliverables", "approvals", "revisions", "reviews", "recording_acknowledgements"):
        project[k] = []
    project["name"] = name.strip()
    doc["production"] = {"kind": "video", "cues": {}}
    track = uid()
    doc["tracks"] = [dict(id=track, kind="voice", name="Narration", gain=1.0, mute=False, solo=False)]
    doc["clips"] = []
    assets = {a["id"]: a for a in project["assets"]}
    takes = {t["id"]: t for t in project["takes"]}
    cursor = 0
    for p in doc["passages"]:
        p["locked"] = False
        take = takes.get(p.get("selected_take_id"))
        if not take:
            continue
        if (
            take["text"] != p["text"]
            or take["request"].get("passage", {}).get("input_revision", p["input_revision"]) != p["input_revision"]
        ):
            raise ValueError("Resolve outdated takes before using them in a teaser.")
        audio = assets[take["asset_id"]]
        doc["clips"].append(
            dict(
                id=uid(),
                passage_id=p["id"],
                take_id=take["id"],
                asset_id=audio["id"],
                start_sample=cursor,
                track_id=track,
                trim_start_sample=0,
                trim_end_sample=0,
                gain=1,
                fade_in_samples=0,
                fade_out_samples=0,
            )
        )
        cursor += resampled_frames(audio["frames"], audio["sample_rate"], doc["sample_rate"]) + 8640
    if doc["clips"]:
        doc["captions"] = estimate_youtube_captions(doc, project["assets"], project["takes"])
    with TemporaryDirectory(dir=store.root) as temp:
        output = Path(temp) / "excerpt.zip"
        write_archive(project, project["assets"], store.asset_path, output, take_scope="used")
        return import_archive(store, output)
