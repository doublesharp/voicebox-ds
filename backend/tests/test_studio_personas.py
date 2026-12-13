"""Actor recordings stay private to the library until explicitly cast."""

import io
import json

import numpy as np
import pytest
import soundfile as sf
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.studio.api import make_router
from backend.studio.archive import write_archive
from backend.studio.jobs import StudioJobs
from backend.studio.portability import import_archive
from backend.studio.pronunciation import passage_pronunciation
from backend.studio.storage import StudioStore

URL = "/studio/v1/personas"


def audio(freq=220, seconds=3):
    output = io.BytesIO()
    sf.write(output, np.sin(np.arange(16000 * seconds) * freq * 2 * np.pi / 16000) * 0.1, 16000, format="WAV")
    return output.getvalue()


def draft():
    return {
        "revision": 0,
        "name": "Mara",
        "description": "A world-weary traveler.",
        "words": [{"source": "Mira", "replacement": "Myra"}],
        "readings": [
            {"label": "Calm", "transcript": "We are nearly home.", "speed": 0.9},
            {"label": "Urgent", "transcript": "We have to go, now.", "speed": 1.1},
        ],
    }


@pytest.fixture
def library(tmp_path):
    store = StudioStore(tmp_path / "author")
    app = FastAPI()
    app.include_router(make_router(store, jobs=object()))
    return store, TestClient(app)


def save(client, data, files=()):
    form = {**data, "readings": [{k: v for k, v in item.items() if k != "duration"} for item in data["readings"]]}
    return client.post(URL, data={"manifest": json.dumps(form)}, files=[("files", ("take.wav", f)) for f in files])


def assign(store, project, character, index=0, key="cast"):
    return store.command(
        project["id"],
        key,
        project["revision"],
        "assign_persona",
        {
            "passage_ids": [p["id"] for p in project["document"]["passages"]],
            "profile_id": character["id"],
            "revision": character["revision"],
            "reading_id": character["readings"][index]["id"],
            "model_size": "1.7B",
        },
    )


def test_persona_pins_only_chosen_performance_and_copies_defaults(library, tmp_path):
    store, client = library
    persona = save(client, draft(), [audio(), audio(400)]).json()
    assert client.get(URL).json()["items"] == [persona]
    assert persona["revision"] == 1
    uri = f"{URL}/{persona['id']}"
    clip = client.get(f"{uri}/readings/{persona['readings'][1]['id']}").content
    first_project = store.create_project("Book", script="Mira spoke.\n\nTime to go.")
    first = assign(store, first_project, persona, 1)
    assert len(first["assets"]) == 1
    passage = first["document"]["passages"][0]
    assert passage["direction"]["speed"] == 1.1
    sample = passage["voice_snapshot"]["samples"][0]
    assert sample["reference_text"] == "We have to go, now."
    assert store.asset_path(sample["asset_id"]).read_bytes() == clip
    assert passage_pronunciation(passage, [])[0] == "Myra spoke."
    override = {"id": "custom", "source": "Mira", "replacement": "Meera"}
    edited = store.command(first["id"], "words", first["revision"], "set_pronunciation_rules", {"rules": [override]})
    assert edited["document"]["passages"][0]["input_revision"] == passage["input_revision"] + 1
    assert edited["document"]["passages"][1] == first["document"]["passages"][1]
    assert passage_pronunciation(passage, [override])[0] == "Meera spoke."

    update = {**persona, "name": "Mara II", "words": [], "readings": persona["readings"][:1]}
    newer = save(client, update).json()
    assert newer["revision"] == 2
    assert save(client, update).status_code == 409
    assert client.delete(uri + "?revision=1").status_code == 409
    second = assign(store, store.create_project("Video", script="Mira spoke."), newer)
    second_passage = second["document"]["passages"][0]
    assert second_passage["direction"]["speed"] == 0.9
    assert passage_pronunciation(second_passage, [])[0] == "Mira spoke."
    assert client.delete(uri + "?revision=2").is_success
    assert client.get(URL).json()["items"] == []
    assert client.get(f"{uri}/readings/{persona['readings'][0]['id']}").status_code == 404
    assert assign(store, first_project, persona, 1)["revision"] == first["revision"]
    assert store.asset_path(sample["asset_id"]).read_bytes() == clip
    store = StudioStore(store.root)
    pinned = store.get_project(first["id"])
    assert pinned["document"]["passages"][0]["voice_snapshot"] == passage["voice_snapshot"]
    archive = tmp_path / "book.zip"
    write_archive(pinned, pinned["assets"], store.asset_path, archive)
    restored = import_archive(StudioStore(tmp_path / "restored"), archive)
    assert restored["document"]["passages"][0]["voice_snapshot"]["persona"]["label"] == "Urgent"


def test_stale_library_selection_does_not_conflict_with_project_or_publish_audio(library):
    store, client = library
    first = save(client, draft(), [audio(), audio(400)]).json()
    project = store.create_project("Draft", script="Mira spoke.")
    second = save(client, {**first, "name": "Revised"}).json()
    with pytest.raises(ValueError, match="persona changed"):
        assign(store, project, first)
    assert client.delete(f"{URL}/{first['id']}?revision=2").is_success
    with pytest.raises(ValueError, match="no longer available"):
        assign(store, project, second)
    unchanged = store.get_project(project["id"])
    assert unchanged["assets"] == []
    assert unchanged["revision"] == project["revision"]
    replacement = save(client, draft(), [audio(), audio(400)]).json()
    assert assign(store, project, replacement)["revision"] == project["revision"] + 1


def test_actor_defaults_reach_generation_without_changing_script(library):
    store, client = library
    persona = save(client, draft(), [audio(), audio(400)]).json()
    project = assign(store, store.create_project("Book", script="Mira spoke."), persona)
    passage = project["document"]["passages"][0]
    jobs = StudioJobs(store, enqueue=lambda _, task: task.close())
    job = jobs.submit(project["id"], "take", [passage["id"]], 1, True)[0]
    with store.connect() as db:
        request = json.loads(db.execute("SELECT request FROM jobs WHERE id=?", (job["id"],)).fetchone()[0])
    assert request["spoken_text"] == "Myra spoke."
    assert request["passage"]["text"] == "Mira spoke."
    assert request["effective_direction"]["speed"] == 0.9
    undo = store.command(project["id"], "undo", project["revision"], "undo", {})
    assert undo["document"]["passages"][0]["voice_snapshot"] is None


def test_bad_recordings_and_cross_persona_edits_are_atomic(library):
    _, client = library
    for invalid in (b"garbage", audio(seconds=1), audio(0)):
        assert save(client, draft(), [audio(), invalid]).status_code == 422
    assert client.get(URL).json()["items"] == []
    first = save(client, draft(), [audio(), audio(400)]).json()
    assert save(client, {**first, "id": None, "revision": 0, "name": "Other"}).status_code == 422
    assert save(client, {**first, "readings": first["readings"] * 2}).status_code == 422
    assert save(client, {**first, "words": first["words"] * 2}).status_code == 422
    assert client.get(URL).json()["items"] == [first]


def test_recorded_words_survive_revision_portability_and_reference_exclusion(library, tmp_path):
    store, client = library
    data = draft()
    data["words"] = [{"source": "Mira", "replacement": "", "guide_id": "upload"}]
    form = {"manifest": json.dumps(data)}
    files = [("files", ("reading.wav", audio(freq))) for freq in (220, 350)]
    assert client.post(URL, data=form, files=files).status_code == 422
    assert client.post(URL, data=form, files=[*files, ("guides", ("long.wav", audio(330, 9)))]).status_code == 422
    clip = audio(330, 1)
    actor = client.post(URL, data=form, files=[*files, ("guides", ("word.wav", clip))]).json()
    key = actor["words"][0]["guide_id"]
    assert key != "upload"
    assert client.get(f"{URL}/{actor['id']}/readings/{key}").content == clip
    assert (
        save(client, {**actor, "words": [{**actor["words"][0], "guide_id": actor["readings"][0]["id"]}]}).status_code
        == 422
    )
    actor = save(client, actor).json()
    project = assign(store, store.create_project("Book", script="Mira met Mira.\n\nAway."), actor)
    line, other = project["document"]["passages"]
    spoken, guides = passage_pronunciation(line, [])
    assert spoken == line["text"]
    assert len(guides) == 1
    assert passage_pronunciation(other, [])[1] == []
    assert passage_pronunciation(line, [{"id": "mine", "source": "Mira", "replacement": "Meera"}]) == (
        "Meera met Meera.",
        [],
    )
    assert save(client, {**actor, "words": []}).status_code == 200
    assert client.get(f"{URL}/{actor['id']}/readings/{key}").status_code == 404
    assert store.asset_path(guides[0]["asset_id"]).read_bytes() == clip
    for include in (True, False):
        path = tmp_path / f"{include}.zip"
        write_archive(project, project["assets"], store.asset_path, path, include_regeneration_references=include)
        copy = StudioStore(tmp_path / f"import-{include}")
        loaded = import_archive(copy, path)
        passage = loaded["document"]["passages"][0]
        guide = passage_pronunciation(passage, [])[1][0]["asset_id"]
        assert guide != guides[0]["asset_id"]
        if include:
            assert copy.asset_path(guide).read_bytes() == clip
        else:
            assert guide in passage["voice_snapshot"]["unavailable_references"]
            assert not loaded["assets"]


def test_audition_uses_common_script_and_disposes_references(library, monkeypatch):
    from backend.studio import persona_audition

    store, client = library
    actor = save(client, draft(), [audio(), audio(400)]).json()
    paths = []

    async def synth(request, refs):
        assert request["spoken_text"] == "Myra spoke."
        assert request["effective_direction"]["speed"] == 0.9
        paths.append(refs.asset_path(actor["readings"][0]["id"]))
        assert paths[-1].is_file()
        return np.ones(24000) * 0.1, 24000

    async def compare(*_):
        return persona_audition.cosine([1, 0], [1, 1])

    monkeypatch.setattr(persona_audition, "synthesize", synth)
    monkeypatch.setattr(persona_audition, "_similarity", compare)
    url = f"{URL}/{actor['id']}/audition"
    body = dict(revision=1, text="Mira spoke.", reading_id=actor["readings"][0]["id"])
    result = client.post(url, json=body).json()
    assert result["similarity"] == 0.707
    assert result["duration"] == 1
    assert not paths[0].exists()
    assert not store.list_projects()
    assert client.post(url, json={**body, "text": "x" * 301}).status_code == 422
    assert client.post(url, json={**body, "revision": 2}).status_code == 409


def test_preference_and_directed_speed_are_pinned_to_that_cast(library):
    store, client = library
    persona = save(client, draft(), [audio(), audio(400)]).json()
    project = store.create_project("Book", script="My line.")
    passage = project["document"]["passages"][0]
    payload = dict(
        profile_id=persona["id"], reading_id=persona["readings"][0]["id"], revision=1, passage_ids=[passage["id"]]
    )
    for speed in (0.49, 2.01, True, None):
        with pytest.raises(ValueError, match="speed"):
            store.command(project["id"], "cast", project["revision"], "assign_persona", {**payload, "speed": speed})
    result = store.command(project["id"], "cast", project["revision"], "assign_persona", {**payload, "speed": 1.2})
    assert result["document"]["passages"][0]["direction"]["speed"] == 1.2
    assert client.get(URL).json()["items"][0]["readings"][0]["speed"] == 0.9
    restored = store.command(project["id"], "undo", result["revision"], "undo", {})
    assert restored["document"]["passages"][0]["voice_snapshot"] is None


def test_direction_uses_character_and_project_without_updating_them(library):
    _, client = library
    character = {"cadence": "Measured", "personality": "Gentle", "style": "Quiet", "range": "Warm"}
    actor = save(client, {**draft(), "character": character}, [audio(), audio(410)]).json()
    url = f"{URL}/{actor['id']}/direction"
    body = dict(revision=1, script="Mira arrived.", use_model=False)
    first = client.post(url, json=body).json()
    assert first["speed"] == 0.81
    assert first["label"] == "Calm"
    second = client.post(url, json={**body, "instruction": "Urgent, faster!"}).json()
    assert second["label"] == "Urgent"
    assert second["speed"] == 1.21
    assert client.post(url, json={**body, "production": "Brisk"}).json()["speed"] == 0.99
    assert client.post(url, json={**body, "revision": 2}).status_code == 409
    assert client.post(url, json={**body, "instruction": "a" * 601}).status_code == 422
    assert client.get(URL).json()["items"] == [actor]


@pytest.mark.parametrize("reply", ["Urgent", "Go outside", "can't decide", "Urge", None, TimeoutError()])
def test_director_uses_only_local_model_and_registered_labels(library, monkeypatch, reply):
    from backend import backends

    _, client = library
    actor = save(client, draft(), [audio(), audio(410)]).json()
    calls = []

    class Model:
        model_size = "0.6B"

        def is_loaded(self):
            return True

        async def generate(self, **kwargs):
            calls.append(kwargs)
            if isinstance(reply, Exception):
                raise reply
            return reply

    def local(engine):
        assert engine == "qwen_llm"
        return Model()

    monkeypatch.setattr(backends, "get_llm_backend_for_engine", local)
    body = {"revision": 1, "instruction": "The sky turned black."}
    result = client.post(f"{URL}/{actor['id']}/direction", json=body).json()
    assert len(calls) == 1
    assert calls[0]["max_tokens"] == 32
    assert result["model"] == ("local" if reply == "Urgent" else "fallback")
    assert result["label"] == ("Urgent" if reply == "Urgent" else "Calm")


@pytest.mark.asyncio
async def test_uncached_and_cancelled_directions_never_start_downloads(library, monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from backend import backends
    from backend.studio import character_direction as direction

    store, client = library
    actor = save(client, draft(), [audio(), audio(410)]).json()
    model = SimpleNamespace(is_loaded=lambda: False, model_size="0.6B", _is_model_cached=lambda _: False)
    monkeypatch.setattr(backends, "get_llm_backend_for_engine", lambda _: model)
    brief = direction.Brief(revision=1, instruction="Hurry")
    assert (await direction.direct(store, actor["id"], brief))["model"] == "uncached"

    async def cancel(*_):
        raise asyncio.CancelledError

    monkeypatch.setattr(direction, "model_choice", cancel)
    with pytest.raises(asyncio.CancelledError):
        await direction.direct(store, actor["id"], brief)


@pytest.mark.asyncio
async def test_local_persona_mcp_omits_recordings_and_private_notes(library):
    from fastmcp import FastMCP

    from backend.mcp_server.context import current_remote_addr
    from backend.studio.persona_tools import register_persona_tools

    store, client = library
    actor = save(client, draft(), [audio(), audio(410)]).json()
    mcp = FastMCP("cast")
    register_persona_tools(mcp, lambda: store)
    with pytest.raises(Exception, match="only on this device"):
        await mcp.call_tool("voicebox_personas", {"action": "list"})
    token = current_remote_addr.set("127.0.0.1")
    try:
        result = await mcp.call_tool("voicebox_personas", {"action": "list"})
        summary = result.structured_content["items"][0]
        assert set(summary) == {"id", "revision", "name", "readings"}
        assert set(summary["readings"][0]) == {"id", "label", "speed"}
        decision = await mcp.call_tool(
            "voicebox_personas",
            {
                "action": "direction",
                "persona_id": actor["id"],
                "revision": 1,
                "use_model": False,
                "instruction": "Hurry",
            },
        )
        assert decision.structured_content["label"] == "Urgent"
    finally:
        current_remote_addr.reset(token)
