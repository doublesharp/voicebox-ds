"""Creator project intent and non-spoken direction live with the editable document."""


def validate_production(doc):
    for p in doc["passages"]:
        if "role" in p and (not isinstance(p["role"], str) or not p["role"].isprintable() or len(p["role"]) > 80):
            raise ValueError("Invalid cast role")
    if doc.get("sound_palette", "") not in ("", "knock", "rain", "wind", "steps", "bell"):
        raise ValueError("Unknown sound palette")
    for c in doc["clips"]:
        if "anchor" in c:
            a = c["anchor"]
            if (
                not isinstance(a, dict)
                or set(a) != {"passage_id", "phrase", "offset"}
                or type(a["offset"]) is not int
                or abs(a["offset"]) > 48000 * 7200
                or c.get("passage_id")
                or not any(p["id"] == a["passage_id"] for p in doc["passages"])
            ):
                raise ValueError("Invalid effect anchor")
            phrase_position("", a["phrase"])
    if "production" not in doc:
        return
    plan = doc["production"]
    if not isinstance(plan, dict) or plan.get("kind") not in ("video", "audiobook", "podcast", "newscast", "review"):
        raise ValueError("Unknown production type")
    ids = {p["id"] for p in doc["passages"]}
    anchors = plan.get("anchors", {})
    if not isinstance(anchors, dict) or not anchors.keys() <= ids:
        raise ValueError("Invalid cue anchor")
    for phrase in anchors.values():
        phrase_position("", phrase)
    cues = plan.get("cues")
    if not isinstance(cues, dict) or any(
        key not in ids or not isinstance(value, str) or len(value) > 600 for key, value in cues.items()
    ):
        raise ValueError("Invalid passage cues")


def edit_production(doc, payload):
    plan = doc.get("production")
    if not plan:
        raise ValueError("Missing production type")
    key = payload.get("passage_id")
    note = payload.get("note")
    if not isinstance(note, str) or not any(key == p["id"] for p in doc["passages"]):
        raise ValueError("Choose a passage and enter a cue")
    phrase = payload.get("phrase")
    if phrase and note.strip():
        if phrase_position(next(p["text"] for p in doc["passages"] if p["id"] == key), phrase) is None:
            raise ValueError("Choose a phrase occurring once in the passage.")
        plan.setdefault("anchors", {})[key] = phrase
    else:
        plan.get("anchors", {}).pop(key, None)
    if note.strip():
        plan["cues"][key] = note.strip()
    else:
        plan["cues"].pop(key, None)
    validate_production(doc)


def phrase_position(text, phrase):
    if not isinstance(phrase, str) or not phrase.strip() or len(phrase) > 160:
        raise ValueError("Enter a short phrase.")
    if text.count(phrase) != 1:
        return None
    return text.index(phrase) / max(1, len(text))


def align_effects(store, db, pid, doc):
    first = {}
    for clip in sorted(doc["clips"], key=lambda c: c["start_sample"]):
        if clip.get("passage_id"):
            first.setdefault(clip["passage_id"], clip)
    words = {p["id"]: p["text"] for p in doc["passages"]}
    for clip in doc["clips"]:
        anchor = clip.get("anchor")
        if not anchor:
            continue
        if (
            not isinstance(anchor, dict)
            or not isinstance(anchor.get("passage_id"), str)
            or type(anchor.get("offset")) is not int
        ):
            raise ValueError("Invalid effect anchor")
        key = anchor["passage_id"]
        if key not in words:
            clip.pop("anchor")
            continue
        source = first.get(key)
        fraction = phrase_position(words[key], anchor.get("phrase"))
        if source and fraction is not None:
            clip["start_sample"] = max(
                0,
                source["start_sample"] + round(fraction * store._clip_length(db, pid, doc, source)) + anchor["offset"],
            )
