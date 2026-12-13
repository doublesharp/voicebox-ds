"""Loopback agent operations share the Studio store and inference scheduler."""

import json
from typing import Literal

from ..utils.async_work import run_blocking
from .character_direction import Brief, direct
from .persona_audition import Audition, audition


def list_cast(store):
    with store.connect() as db:
        items = [json.loads(row[0]) for row in db.execute("SELECT body FROM personas ORDER BY name_key")]
    return {
        "items": [
            dict(
                id=item["id"],
                revision=item["revision"],
                name=item["name"],
                readings=[{k: r[k] for k in ("id", "label", "speed")} for r in item["readings"]],
            )
            for item in items
        ]
    }


def register_persona_tools(mcp, get_store):
    @mcp.tool(name="voicebox_personas")
    async def personas(
        action: Literal["list", "direction", "audition"],
        persona_id: str = "",
        revision: int = 0,
        reading_id: str = "",
        text: str = "",
        instruction: str = "",
        language: str = "en",
        speed: float | None = None,
        use_model: bool = True,
    ) -> dict:
        """List local cast, suggest a delivery, or audition a short line (base64 WAV).
        Use the saved persona_id and revision for direction and audition. Audition requires a reading_id.
        This never changes a persona or project.
        """
        from ..mcp_server.context import request_is_loopback

        if not request_is_loopback():
            raise ValueError("Persona tools are available only on this device.")
        store = get_store()
        if action == "list":
            return await run_blocking(list_cast, store)
        if action == "direction":
            return await direct(
                store,
                persona_id,
                Brief(
                    revision=revision,
                    instruction=instruction,
                    script=text,
                    preferred_id=reading_id or None,
                    preferred_speed=speed,
                    use_model=use_model,
                ),
            )
        return await audition(
            store,
            persona_id,
            Audition(revision=revision, reading_id=reading_id, text=text, language=language, speed=speed),
        )
