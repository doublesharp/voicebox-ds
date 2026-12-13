"""Local backup and history. A private pack includes original recordings."""

import io
import json
import zipfile

from .personas import Persona, _audio, _current
from .storage import NotFound, encode, uid

LIMIT = 128 * 1024 * 1024


def keys(actor):
    return [r["id"] for r in actor["readings"]] + [w["guide_id"] for w in actor["words"] if w.get("guide_id")]


def history(store, ident):
    with store.connect() as db:
        return [
            json.loads(row[0])
            for row in db.execute(
                "SELECT body FROM persona_versions WHERE persona_id=? ORDER BY revision DESC", (ident,)
            )
        ]


def audio(db, ident, key):
    row = db.execute(
        "SELECT audio FROM persona_audio WHERE persona_id=? AND id=? UNION ALL SELECT audio FROM past_audio WHERE persona_id=? AND id=? LIMIT 1",
        (ident, key, ident, key),
    ).fetchone()
    if not row:
        raise NotFound("Recording unavailable")
    return row[0]


def restore(store, ident, revision, version):
    with store.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        current = _current(db, ident, revision)
        row = db.execute(
            "SELECT body FROM persona_versions WHERE persona_id=? AND revision=?", (ident, version)
        ).fetchone()
        if not row:
            raise NotFound("Version unavailable")
        old = json.loads(row[0])
        old.update(revision=revision + 1, name=current["name"])
        db.execute("INSERT INTO persona_versions VALUES (?,?,?)", (ident, revision, encode(current)))
        db.execute("INSERT OR IGNORE INTO past_audio SELECT * FROM persona_audio WHERE persona_id=?", (ident,))
        db.execute("DELETE FROM persona_audio WHERE persona_id=?", (ident,))
        for key in keys(old):
            db.execute("INSERT INTO persona_audio VALUES (?,?,?)", (ident, key, audio(db, ident, key)))
            db.execute("DELETE FROM past_audio WHERE persona_id=? AND id=?", (ident, key))
        db.execute("UPDATE personas SET body=? WHERE id=?", (encode(old), ident))
        return old


def pack(store, ident, revision, reading=None, speed=None, all_versions=True):
    result = io.BytesIO()
    with store.connect() as db, zipfile.ZipFile(result, "w") as z:
        db.execute("BEGIN")
        actor = _current(db, ident, revision)
        versions = (
            [
                json.loads(r[0])
                for r in db.execute("SELECT body FROM persona_versions WHERE persona_id=? ORDER BY revision", (ident,))
            ]
            if all_versions
            else []
        )
        versions.append(actor)
        pref = None
        if reading and reading in {r["id"] for r in actor["readings"]} and speed is not None and 0.5 <= speed <= 2:
            pref = dict(reading=reading, speed=speed)
        manifest = encode(dict(format="voicebox.persona.v1", versions=versions, preference=pref))
        if len(versions) > 500 or len(manifest.encode()) > 4 * 1024**2:
            raise ValueError("Use a current-version pack for this library.")
        z.writestr("manifest.json", manifest)
        for key in sorted({k for v in versions for k in keys(v)}):
            z.writestr(key + ".wav", audio(db, ident, key))
            if result.tell() > LIMIT:
                raise ValueError("Use a current-version pack to stay under 128 MB.")
    if result.tell() > LIMIT:
        raise ValueError("Pack exceeds 128 MB.")
    return result.getvalue()


def unpack(store, file):
    try:
        file.seek(0, 2)
        if file.tell() > LIMIT:
            raise ValueError
        file.seek(0)
        with zipfile.ZipFile(file) as z:
            infos = z.infolist()
            if (
                len(infos) > 20001
                or len({i.filename for i in infos}) != len(infos)
                or sum(i.file_size for i in infos) > LIMIT
                or any(i.compress_type != zipfile.ZIP_STORED or i.flag_bits & 1 for i in infos)
                or z.getinfo("manifest.json").file_size > 4 * 1024**2
            ):
                raise ValueError
            data = json.loads(z.read("manifest.json"))
            versions = data["versions"]
            if (
                data["format"] != "voicebox.persona.v1"
                or not isinstance(versions, list)
                or not 1 <= len(versions) <= 500
            ):
                raise ValueError
            new_id = "persona:" + uid()
            mapping = {}
            recordings = {}
            values = []
            previous = 0
            for raw in versions:
                model = Persona.model_validate(
                    {**raw, "readings": [{k: v for k, v in r.items() if k != "duration"} for r in raw["readings"]]}
                )
                if (
                    model.revision <= previous
                    or len({w.source.casefold() for w in model.words}) != len(model.words)
                    or len({r.label.casefold() for r in model.readings}) != len(model.readings)
                ):
                    raise ValueError
                previous = model.revision
                value = model.model_dump(exclude_none=True)
                value["id"] = new_id
                for entry, field in [
                    *((r, "id") for r in value["readings"]),
                    *((w, "guide_id") for w in value["words"]),
                ]:
                    guide = field == "guide_id"
                    if guide and not entry.get(field) and entry["replacement"]:
                        continue
                    key = entry[field]
                    if key not in mapping:
                        mapping[key] = uid()
                        if z.getinfo(key + ".wav").file_size > 12 * 1024**2:
                            raise ValueError
                        content, duration = _audio(io.BytesIO(z.read(key + ".wav")), guide=guide)
                        recordings[key] = (content, duration, guide)
                    entry[field] = mapping[key]
                    if recordings[key][2] != guide:
                        raise ValueError
                    if not guide:
                        entry["duration"] = recordings[key][1]
                if len(set(keys(value))) != len(keys(value)):
                    raise ValueError
                values.append(value)
            pref = data.get("preference")
            if pref:
                pref = dict(reading=mapping[pref["reading"]], speed=pref["speed"])
                if (
                    type(pref["speed"]) not in (int, float)
                    or not 0.5 <= pref["speed"] <= 2
                    or pref["reading"] not in {r["id"] for r in values[-1]["readings"]}
                ):
                    raise ValueError
    except (TypeError, KeyError, ValueError, AttributeError, RuntimeError, RecursionError, zipfile.BadZipFile) as exc:
        raise ValueError("Choose a valid Voicebox persona pack under 128 MB.") from exc
    current = values[-1]
    with store.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        base = current["name"]
        i = 1
        while db.execute("SELECT 1 FROM personas WHERE name_key=?", (current["name"].casefold(),)).fetchone():
            i += 1
            current["name"] = base[:68] + " (" + str(i) + ")"
        db.execute("INSERT INTO personas VALUES (?,?,?)", (new_id, current["name"].casefold(), encode(current)))
        for past in values[:-1]:
            db.execute("INSERT INTO persona_versions VALUES (?,?,?)", (new_id, past["revision"], encode(past)))
        active = set(keys(current))
        for old, key in mapping.items():
            table = "persona_audio" if key in active else "past_audio"
            db.execute(f"INSERT INTO {table} VALUES (?,?,?)", (new_id, key, recordings[old][0]))
    return dict(persona=current, preference=pref or None)
