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
