"""Commit a reviewed script breakdown as one undoable project edit."""

import copy
import math
import re

from .pronunciation import refresh_tags
from .storage import passage


def _set_voice(p, voice, profile_id, speed):
    if type(speed) not in (int, float) or not math.isfinite(speed) or not 0.5 <= speed <= 2:
        raise ValueError("Choose a pace between 0.5 and 2.")
    p["voice_snapshot"] = copy.deepcopy(voice)
    p["profile_id"] = profile_id
    p["direction"]["speed"] = speed
    if voice.get("persona"):
        p["voice_snapshot"]["persona"]["speed"] = speed


def apply_cast(store, db, pid, doc, payload, published, profiles):
    from .personas import cast
    from .voices import voice_variant

    chunks = payload.get("passages")
    if not isinstance(chunks, dict) or not chunks or not chunks.keys() <= {p["id"] for p in doc["passages"]}:
        raise ValueError("Choose passages to cast.")
    recorded = {r[0] for r in db.execute("SELECT passage_id FROM takes WHERE project_id=?", (pid,))}
    cache = {}
    output = []
    for original in doc["passages"]:
        key = original["id"]
        if key not in chunks:
            output.append(original)
            continue
        parts = chunks[key]
        if (
            original["locked"]
            or not isinstance(parts, list)
            or not 1 <= len(parts) <= 500
            or any(not isinstance(c, dict) or not isinstance(c.get("raw"), str) for c in parts)
        ):
            raise ValueError("Check the script and unlock the passages to cast.")
        if "".join(c["raw"] for c in parts) != original["text"]:
            raise ValueError("The script changed. Review the cast again.")
        split = len(parts) > 1 or any(c.get("strip_label") for c in parts)
        if split and (
            key in recorded or key in doc.get("scene_targets", {}) or key in doc.get("production", {}).get("cues", {})
        ):
            raise ValueError("Keep recorded or timed passages together.")
        offset = 0
        tags = original.get("pronunciation_tags", [])
        copied = 0
        for i, part in enumerate(parts):
            text = part["raw"]
            removed = 0
            if part.get("strip_label"):
                text = re.sub(r"^\s*[^:\n]{1,60}:\s*", "", text, count=1)
                removed = len(part["raw"]) - len(text)
            if split:
                removed += len(text) - len(text.lstrip())
                text = text.strip()
            if not text:
                raise ValueError("Cannot create an empty line.")
            p = original if i == 0 else passage(text, original["language"])
            before = copy.deepcopy(p)
            p["text"] = text
            if tags:
                left = offset + removed
                protected = [dict(t, start=t["start"] - left) for t in tags if left <= t["start"] < left + len(text)]
                p["pronunciation_tags"] = protected
                copied += len(protected)
            offset += len(part["raw"])
            role = part.get("role", "")
            if not isinstance(role, str) or len(role) > 80 or not role.isprintable():
                raise ValueError("Choose a valid character name.")
            if role:
                p["role"] = role
            ident = part.get("profile_id")
            if ident:
                if not isinstance(ident, str):
                    raise ValueError("Invalid voice.")
                if part.get("reading_id"):
                    reading = part["reading_id"]
                    revision = part.get("revision")
                    if not isinstance(reading, str) or type(revision) is not int:
                        raise ValueError("Choose a saved performance.")
                    spec = (ident, reading, revision)
                    if spec not in cache:
                        cache[spec] = cast(
                            store, db, pid, part, published, voice_variant("qwen", payload.get("model_size"))
                        )
                    voice = cache[spec]
                else:
                    voice = profiles[ident]
                _set_voice(p, voice, ident, part.get("speed", voice.get("persona", {}).get("speed", 1)))
                refresh_tags(p, doc.get("pronunciation_rules", []))
            if any(p[field] != before[field] for field in ("text", "direction", "voice_snapshot", "profile_id")):
                p["selection_token"] += 1
                p["input_revision"] += 1
            output.append(p)
        if copied != len(tags):
            raise ValueError("Remove a pronunciation tag from the speaker label before splitting.")
    doc["passages"] = output
    if "sound_palette" in payload:
        doc["sound_palette"] = payload["sound_palette"]


def match_take(db, pid, doc, payload):
    import json

    ids = payload.get("passage_ids")
    row = db.execute("SELECT request FROM takes WHERE id=? AND project_id=?", (payload.get("take_id"), pid)).fetchone()
    if (
        not row
        or not isinstance(ids, list)
        or not ids
        or not all(isinstance(i, str) for i in ids)
        or not set(ids) <= {p["id"] for p in doc["passages"]}
    ):
        raise ValueError("Choose a take and target passages.")
    source = json.loads(row[0]).get("passage", {})
    voice = source.get("voice_snapshot")
    if not voice or voice.get("unavailable_references") or not source.get("profile_id"):
        raise ValueError("Choose a take with available voice references.")
    for p in doc["passages"]:
        if p["id"] in ids:
            if p["locked"]:
                raise ValueError("Passage is locked")
            p["direction"] = copy.deepcopy(source["direction"])
            p["voice_snapshot"] = copy.deepcopy(voice)
            p["profile_id"] = source["profile_id"]
            refresh_tags(p, doc.get("pronunciation_rules", []))
            p["selection_token"] += 1
            p["input_revision"] += 1
