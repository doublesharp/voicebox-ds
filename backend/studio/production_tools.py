"""Device-only production tools. Audio backups stay in the file picker or CLI."""

from typing import Literal

from ..utils.async_work import run_blocking
from .api import Command, Create, Excerpt, Generate
from .jobs import job_worker
from .persona_packs import history, restore
from .retakes import excerpt


def project_summary(project):
    doc = project["document"]
    return {
        "id": project["id"],
        "name": project["name"],
        "revision": project["revision"],
        "production": doc.get("production"),
        "pronunciation_rules": doc.get("pronunciation_rules", []),
        "passages": [
            {
                k: p.get(k)
                for k in ("id", "text", "role", "profile_id", "pronunciation_tags", "selected_take_id", "locked")
            }
            for p in doc["passages"]
        ],
        "takes": [{k: t[k] for k in ("id", "passage_id")} for t in project["takes"]],
        "jobs": [{k: j[k] for k in ("id", "passage_id", "status")} for j in project["jobs"]],
    }


def register_production_tools(mcp, get_runtime):
    @mcp.tool(name="voicebox_production")
    async def production(
        action: Literal[
            "list",
            "create",
            "project",
            "versions",
            "restore",
            "excerpt",
            "generate",
            "pause",
            "resume",
            "cancel",
            "command",
        ],
        project_id: str = "",
        persona_id: str = "",
        body: dict | None = None,
    ) -> dict:
        """Manage a local Studio production using the Studio v1 request body.
        Create with name, production and script. Read project before edits. Command needs
        operation_id, expected_revision, type (cast_script, set_pronunciation_rules,
        apply_retakes, match_take, insert_asset or set_production_cue) and payload.
        Generate needs idempotency_key, passage_ids, count, adopt and optional start_at
        (Unix seconds). Queue controls affect all waiting takes. Excerpt takes revision,
        ids and name. For versions and restore use persona_id. Restore takes revision
        and version. Audio files are never returned.
        """
        from ..mcp_server.context import request_is_loopback

        if not request_is_loopback():
            raise ValueError("Production tools are available only on this device.")
        runtime = get_runtime()
        store = runtime.store
        data = body or {}
        if action == "list":
            return {"items": await run_blocking(store.list_projects)}
        if action == "create":
            return project_summary(await run_blocking(store.create_project, **Create.model_validate(data).model_dump()))
        if action in ("versions", "restore"):
            if not persona_id:
                raise ValueError("Choose a persona.")
            if action == "versions":
                old = await run_blocking(history, store, persona_id)
                return {"items": [{"name": v["name"], "revision": v["revision"]} for v in old]}
            if any(type(data.get(k)) is not int for k in ("revision", "version")):
                raise ValueError("Specify the current revision and the version to restore.")
            updated = await run_blocking(restore, store, persona_id, data["revision"], data["version"])
            return {"id": updated["id"], "revision": updated["revision"]}
        if not project_id:
            raise ValueError("Choose a project.")
        if action == "project":
            return project_summary(await run_blocking(store.get_project, project_id))
        if action == "excerpt":
            request = Excerpt.model_validate(data)
            return project_summary(
                await run_blocking(excerpt, store, project_id, request.revision, request.ids, request.name)
            )
        if action == "command":
            edit = Command.model_validate(data)
            if edit.type not in (
                "cast_script",
                "set_pronunciation_rules",
                "apply_retakes",
                "match_take",
                "insert_asset",
                "set_production_cue",
            ):
                raise ValueError("Choose a production command.")
            return project_summary(await run_blocking(store.command, project_id, **edit.model_dump()))
        worker = job_worker(runtime.jobs)
        if action == "generate":
            jobs = await run_blocking(worker.submit, project_id, **Generate.model_validate(data).submission())
            return {"jobs": [{"id": j["id"], "status": j["status"]} for j in jobs]}
        return await run_blocking(worker.control_queue, project_id, action)
