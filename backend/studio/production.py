"""Creator project intent and non-spoken direction live with the editable document."""


def validate_production(doc):
    if "production" not in doc:
        return
    plan = doc["production"]
    if not isinstance(plan, dict) or plan.get("kind") not in ("video", "audiobook"):
        raise ValueError("Unknown production type")
    ids = {p["id"] for p in doc["passages"]}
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
    if note.strip():
        plan["cues"][key] = note.strip()
    else:
        plan["cues"].pop(key, None)
    validate_production(doc)
