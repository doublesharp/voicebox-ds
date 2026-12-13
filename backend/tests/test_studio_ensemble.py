import pytest

from backend.studio.pronunciation import passage_pronunciation
from backend.studio.storage import StudioStore, uid


def apply(store, p, cmd, **args):
    return store.command(p["id"], uid(), p["revision"], cmd, args)


def test_contextual_names(tmp_path):
    store = StudioStore(tmp_path)
    p = store.create_project("News", script="🎙 Mira visits Mira.\n\nMira")
    first, _second = p["document"]["passages"]
    rules = [
        dict(id="usual", source="Mira", replacement="Mihra"),
        dict(id="guest", source="Mira", replacement="Myra", context="Guest"),
        dict(id="town", source="Mira", replacement="Meera", context="Portugal"),
    ]
    tags = [dict(start=2, rule_id="guest"), dict(start=14, rule_id="town")]
    p = apply(store, p, "set_pronunciation_rules", rules=rules, assignments={first["id"]: tags})
    a, b = p["document"]["passages"]
    assert passage_pronunciation(a, rules)[0] == "🎙 Myra visits Meera."
    assert a["text"] == first["text"]
    assert passage_pronunciation(b, rules)[0] == "Mihra"
    p = apply(store, p, "update_passage", passage_id=a["id"], text="Live " + a["text"])
    assert passage_pronunciation(p["document"]["passages"][0], rules)[0] == "Live 🎙 Myra visits Meera."
    with pytest.raises(ValueError, match="tagged word"):
        apply(store, p, "set_pronunciation_rules", rules=rules, assignments={a["id"]: tags})
    p = apply(store, p, "set_lock", passage_id=a["id"], locked=True)
    with pytest.raises(ValueError, match="locked"):
        apply(store, p, "set_pronunciation_rules", rules=rules[:-1])
    p = apply(store, p, "undo")
    p = apply(store, p, "set_pronunciation_rules", rules=rules[:-1])
    assert passage_pronunciation(p["document"]["passages"][0], rules)[0] == "Live 🎙 Myra visits Mihra."
    assert p["document"]["passages"][1]["input_revision"] == 1


@pytest.mark.asyncio
async def test_cast_schedule_pause_recover_retake_and_excerpt(tmp_path):
    import io
    import json
    import time
    from types import SimpleNamespace

    import numpy as np

    from backend.studio.jobs import StudioJobs
    from backend.studio.personas import save_persona
    from backend.studio.retakes import excerpt
    from backend.tests.test_studio_personas import audio, draft

    store = StudioStore(tmp_path)
    actor = save_persona(store, json.dumps(draft()), [SimpleNamespace(file=io.BytesIO(audio(f))) for f in (220, 410)])
    project = store.create_project(
        "Daily", production="newscast", script="Anchor: Mira reports.\nReporter: Live from Mira."
    )
    pid = project["id"]
    key = project["document"]["passages"][0]["id"]
    rows = [
        dict(
            role=name,
            raw=text,
            strip_label=True,
            profile_id=actor["id"],
            revision=1,
            reading_id=actor["readings"][i]["id"],
        )
        for i, (name, text) in enumerate(
            [("Anchor", "Anchor: Mira reports.\n"), ("Reporter", "Reporter: Live from Mira.")]
        )
    ]
    updated = apply(store, project, "cast_script", passages={key: rows}, model_size="1.7B")
    a, b = updated["document"]["passages"]
    assert a["text"] == "Mira reports."
    assert b["role"] == "Reporter"
    assert len(updated["assets"]) == 2
    assert b["direction"]["speed"] == 1.1
    pending = []
    captured = []

    async def synth(req):
        captured.append(req["spoken_text"])
        return np.zeros(24000 if len(captured) < 3 else 48000, dtype=np.float32), 24000

    def restart():
        return StudioJobs(
            store,
            synth=synth,
            enqueue=lambda ident, coro: pending.append(coro),
            capability_resolver=lambda v: v["capabilities"],
        )

    jobs = restart()
    ids = [a["id"], b["id"]]
    queued = jobs.submit(pid, "start", ids, 1, True, start_at=int(time.time() + 3600))
    assert not pending
    assert queued[0]["status"] == "scheduled"
    assert jobs.control_queue(pid, "pause") == {"changed": 2}
    jobs = restart()
    jobs.recover_on_startup()
    assert not pending
    assert jobs.control_queue(pid, "resume") == {"changed": 2}
    for task in pending:
        await task
    assert captured == ["Myra reports.", "Live from Myra."]
    current = store.get_project(pid)
    current = apply(store, current, "insert_passages", passage_ids=ids)
    current = apply(
        store,
        current,
        "insert_asset",
        asset_id=current["takes"][0]["asset_id"],
        kind="sfx",
        anchor=dict(passage_id=ids[0], phrase="reports", offset=0),
    )
    assert current["document"]["clips"][-1]["start_sample"] == round(48000 * 5 / 13)
    current = apply(store, current, "estimate_captions")
    current = apply(
        store,
        current,
        "set_pronunciation_rules",
        rules=[dict(source="Mira", replacement="Meera", id="place", context="Town")],
        assignments={ids[0]: [dict(start=0, rule_id="place")]},
    )
    jobs.submit(pid, "retake", [ids[0]], 1, False)
    await pending[-1]
    current = store.get_project(pid)
    assert captured[-1] == "Meera reports."
    take = current["takes"][-1]
    project = apply(store, current, "apply_retakes", takes={ids[0]: take["id"]})
    doc = project["document"]
    assert doc["clips"][1]["start_sample"] == 96000
    assert doc["clips"][-1]["start_sample"] == round(96000 * 5 / 13)
    assert doc["captions"]["cues"][0]["text"] == "Mira reports."
    result = excerpt(store, pid, project["revision"], ids[:1], "News teaser")
    assert result["id"] != pid
    assert result["document"]["production"]["kind"] == "video"
    assert len(result["takes"]) == len(result["document"]["clips"]) == 1
    assert result["document"]["passages"][0]["pronunciation_tags"] == [dict(start=0, rule_id="place")]
    assert store.get_project(pid)["document"] == doc


def test_private_history_pack_and_import(tmp_path):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from backend.studio.api import make_router
    from backend.tests.test_studio_personas import URL, audio, draft, save

    store = StudioStore(tmp_path)
    api = FastAPI()
    api.include_router(make_router(store))
    client = TestClient(api)
    actor = save(client, draft(), [audio(), audio(412)]).json()
    base = URL + "/" + actor["id"]
    first = actor["readings"][0]["id"]
    edited = save(client, {**actor, "readings": actor["readings"][1:]}).json()
    assert edited["revision"] == 2
    assert client.get(base + "/readings/" + first).status_code == 404
    assert client.get(base + "/versions/audio/" + first).status_code == 200
    assert client.post(base + "/versions/1?revision=1").status_code == 409
    restored = client.post(base + "/versions/1?revision=2").json()
    assert restored["revision"] == 3
    assert len(restored["readings"]) == 2
    payload = client.get(base + "/pack?revision=3&speed=1.1&reading=" + first)
    assert payload.status_code == 200
    imported = client.post(URL + "/import", files={"file": ("test.vbpersona", payload.content)}).json()
    new = imported["persona"]
    assert new["id"] != actor["id"]
    assert new["name"] != actor["name"]
    assert new["readings"][0]["id"] == imported["preference"]["reading"] != first
    assert len(client.get(URL + "/" + new["id"] + "/versions").json()["items"]) == 2
    assert client.post(URL + "/import", files={"file": ("test", b"broken")}).status_code == 422
    assert client.delete(base + "?revision=3").is_success
    assert client.get(base + "/versions/audio/" + first).status_code == 404
    assert len(client.get(URL).json()["items"]) == 1


def test_product_review_shot_follows_phrase(tmp_path):
    import numpy as np
    import soundfile as sf

    from backend.studio.creator_export import timeline

    wav = tmp_path / "review.wav"
    sf.write(wav, np.zeros((96000, 2)), 48000)
    doc = {
        "production": {"kind": "review", "anchors": {"p": "camera"}, "cues": {"p": "Show lens"}},
        "clips": [dict(id="c", track_id="v", gain=1, start_sample=0, passage_id="p")],
        "tracks": [dict(id="v", gain=1, mute=False, solo=False)],
        "passages": [{"id": "p", "text": "Try the camera."}],
        "sample_rate": 48000,
    }
    meta = {"recipe": {"document": doc, "kind": "mix"}, "format": "wav"}
    lead, cut = timeline(wav, meta, "video")
    assert lead["end"] == cut["start"] == pytest.approx(2 * 8 / 15)
    assert cut["cue"] == "Show lens"
    doc["passages"][0]["text"] = "The lens."
    with pytest.raises(ValueError, match="phrase"):
        timeline(wav, meta, "video")


@pytest.mark.asyncio
async def test_production_mcp_context_roles_and_waiting_queue(tmp_path):
    from types import SimpleNamespace

    from fastmcp import FastMCP

    from backend.mcp_server.context import current_remote_addr
    from backend.studio.jobs import StudioJobs
    from backend.studio.production_tools import register_production_tools

    store = StudioStore(tmp_path)
    runtime = SimpleNamespace(store=store, jobs=StudioJobs(store))
    mcp = FastMCP("production")
    register_production_tools(mcp, lambda: runtime)

    async def call(action, **data):
        result = await mcp.call_tool("voicebox_production", {"action": action, **data})
        return result.structured_content

    with pytest.raises(Exception, match="only on this device"):
        await call("list")
    token = current_remote_addr.set("127.0.0.1")
    try:
        p = await call("create", body=dict(name="Review", script="Mira", production="review"))
        pid = p["id"]
        assert (await call("list"))["items"][0]["id"] == pid
        key = p["passages"][0]["id"]
        edited = await call(
            "command",
            project_id=pid,
            body=dict(
                operation_id=uid(),
                expected_revision=p["revision"],
                type="set_pronunciation_rules",
                payload=dict(
                    rules=[dict(id="one", source="Mira", context="Reviewer", replacement="Myra")],
                    assignments={key: [dict(start=0, rule_id="one")]},
                ),
            ),
        )
        assert edited["passages"][0]["pronunciation_tags"] == [dict(start=0, rule_id="one")]
        assert "voice_snapshot" not in edited["passages"][0]
        assert (await call("pause", project_id=pid)) == {"changed": 0}
        assert await call("project", project_id=pid) == edited
    finally:
        current_remote_addr.reset(token)


def test_tag_before_cast_survives_label_removal_and_split(tmp_path):
    store = StudioStore(tmp_path)
    p = store.create_project("Dispatch", script="Host: Mira.\nGuest: Mira.", production="podcast")
    line = p["document"]["passages"][0]
    key = line["id"]
    rules = [
        dict(id="one", source="Mira", context="Host", replacement="Myra"),
        dict(id="two", source="Mira", context="Place", replacement="Meera"),
    ]
    p = apply(
        store,
        p,
        "set_pronunciation_rules",
        rules=rules,
        assignments={key: [dict(start=6, rule_id="one"), dict(start=19, rule_id="two")]},
    )
    rows = [
        dict(role=name, raw=raw, strip_label=True)
        for name, raw in zip(["Host", "Guest"], line["text"].splitlines(keepends=True), strict=True)
    ]
    p = apply(store, p, "cast_script", passages={key: rows})
    assert [passage_pronunciation(x, rules)[0] for x in p["document"]["passages"]] == ["Myra.", "Meera."]


@pytest.mark.asyncio
async def test_scheduled_work_is_rearmed_once_after_restart(tmp_path):
    import asyncio
    import io
    import json
    import time
    from types import SimpleNamespace

    from backend.studio.jobs import StudioJobs, job_worker
    from backend.studio.personas import save_persona
    from backend.tests.test_studio_personas import audio, draft

    store = StudioStore(tmp_path)
    actor = save_persona(store, json.dumps(draft()), [SimpleNamespace(file=io.BytesIO(audio(f))) for f in (220, 410)])
    p = store.create_project("Headlines", script="Mira reports.", production="newscast")
    key = p["document"]["passages"][0]["id"]
    p = apply(
        store,
        p,
        "assign_persona",
        passage_ids=[key],
        profile_id=actor["id"],
        revision=1,
        reading_id=actor["readings"][0]["id"],
        model_size="1.7B",
    )
    pending = []
    arrived = asyncio.Event()

    def enqueue(ident, coroutine):
        coroutine.close()
        pending.append(ident)
        arrived.set()

    jobs = StudioJobs(store, enqueue=enqueue, capability_resolver=lambda v: v["capabilities"])
    time_slot = int(time.time()) + 2
    worker = job_worker(jobs)
    results = await asyncio.to_thread(worker.submit, p["id"], "due", [key], 1, False, start_at=time_slot)
    assert results[0]["status"] == "scheduled"
    jobs.recover_on_startup()
    await asyncio.wait_for(arrived.wait(), timeout=5)
    assert jobs.control_queue(p["id"], "due") == {"changed": 0}
    assert len(pending) == 1
    assert jobs.get(results[0]["id"])["status"] == "queued"
