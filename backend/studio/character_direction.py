"""Translate a creative brief into an auditionable, bounded performance choice."""

import asyncio
import json
import logging
import re

from pydantic import Field

from ..utils.async_work import run_blocking
from .personas import _current, _Fields

# The fallback uses the recorded labels, never a synthetic extra performance.
STYLES = (
    (
        "calm",
        "soft",
        "softly",
        "hushed",
        "whisper",
        "quiet",
        "quietly",
        "gentle",
        "tender",
        "reassuring",
        "warm",
        "sleep",
        "bedtime",
    ),
    ("urgent", "urgency", "urgently", "frantic", "hurry", "quick", "quickly", "danger", "warning", "rush"),
    ("happy", "excitement", "excited", "joy", "joyful", "cheerful", "bright", "thrilled", "celebrate", "celebratory"),
    ("sad", "sadness", "somber", "grief", "mourning", "wistful", "sorrow", "melancholy"),
    ("question", "questioning", "curious", "curiosity", "wonder", "ask", "asking"),
    ("emphasis", "emphasize", "emphatic", "firm", "stress", "stern"),
    ("relief", "relieved", "relax", "relaxed"),
    ("narration", "narrator", "narrate", "documentary", "neutral", "storytelling"),
    ("conversational", "conversation", "chatty", "casual", "friendly", "informal"),
)
SLOW = {"slow", "slowly", "slower", "unhurried", "deliberate", "measured", "linger"}
FAST = {"fast", "faster", "rapid", "brisk", "quickly", "quicker", "hurried", "rushed", "hurry", "urgently"}


class Brief(_Fields):
    revision: int = Field(ge=1)
    instruction: str = Field(default="", max_length=600)
    script: str = Field(default="", max_length=600)
    production: str = Field(default="", max_length=1200)
    preferred_id: str | None = Field(default=None, max_length=64)
    preferred_speed: float | None = Field(default=None, ge=0.5, le=2)
    use_model: bool = True


def _tokens(text):
    raw = re.findall(r"\w+", text.casefold())
    return {word for i, word in enumerate(raw) if i == 0 or raw[i - 1] not in {"not", "no", "avoid", "never"}}


def _rank(label, words):
    name = _tokens(label)
    return 3 * len(name & words) + sum(bool(name.intersection(group) and words.intersection(group)) for group in STYLES)


def _pace(words):
    if words.intersection(SLOW):
        return "slow"
    if words.intersection(FAST):
        return "fast"
    return None


async def model_choice(actor, body):
    from ..backends import get_llm_backend_for_engine

    # Never use the configured OpenAI-compatible endpoint for private scripts.
    backend = get_llm_backend_for_engine("qwen_llm")
    size = backend.model_size
    if not backend.is_loaded() and not backend._is_model_cached(size):
        return None
    readings = actor["readings"]
    data = {
        "character": actor.get("character", {}),
        "continuity": body.production,
        "line": body.script,
        "direction": body.instruction,
    }
    context = {k: v for k, v in data.items() if v and k != "direction"}
    prefix = f"Context: {json.dumps(context, ensure_ascii=False)}\n" if context else ""
    labels = ", ".join(r["label"] for r in readings)
    text = await backend.generate(
        prompt=f"{prefix}Direction: {body.instruction}\nWhich voice suits the situation best? "
        f"Choose one: {labels}. Answer with the name only.",
        system="Classify the emotion. Return only one label.",
        model_size=size,
        temperature=0,
        max_tokens=32,
    )
    selected = next((r for r in readings if r["label"].casefold() == text.strip().casefold()), None)
    if selected is None:
        raise ValueError("Unknown performance")
    return selected["id"]


async def direct(store, ident, body):
    def read():
        with store.connect() as db:
            return _current(db, ident, body.revision)

    actor = await run_blocking(read)
    recordings = actor["readings"]
    if not (body.instruction or body.script):
        raise ValueError("Write a direction or a passage to interpret.")
    preferred = next((r for r in recordings if r["id"] == body.preferred_id), None)
    model = None
    status = "off"
    if body.use_model and len(recordings) > 1:
        try:
            model = await asyncio.wait_for(model_choice(actor, body), 30)
            status = "local" if model else "uncached"
        except Exception:
            logging.getLogger(__name__).info("Local direction unavailable, using saved labels")
            status = "fallback"

    character = actor.get("character") or {}
    instruction = _tokens(body.instruction)
    contextual = _tokens(body.production + " " + " ".join(character.values()))
    line = _tokens(body.script)
    if body.script.endswith("?"):
        line.add("question")
    elif body.script.endswith("!"):
        line.add("excitement")

    # An explicit performance request always beats a model inference.
    def score(r):
        label = r["label"]
        return (
            _rank(label, instruction),
            r["id"] == model,
            _rank(label, line),
            _rank(label, contextual),
            r is preferred,
        )

    selected = max(recordings, key=score)
    exact, inferred, script, style, remembered = score(selected)
    reason = (
        "your direction"
        if exact
        else "the local model's suggestion"
        if inferred
        else "the passage"
        if script
        else "the character and production notes"
        if style
        else "your saved preference"
        if remembered
        else "the default reading"
    )
    pace = _pace(instruction) or _pace(_tokens(body.production)) or _pace(_tokens(character.get("cadence", "")))
    pace = pace or "normal"
    base = body.preferred_speed if selected is preferred and body.preferred_speed else selected["speed"]
    speed = round(max(0.5, min(2, base * {"slow": 0.9, "normal": 1, "fast": 1.1}[pace])), 2)
    return dict(reading_id=selected["id"], label=selected["label"], speed=speed, reason=reason, model=status, pace=pace)
