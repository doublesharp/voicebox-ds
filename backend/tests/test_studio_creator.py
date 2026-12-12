"""Creator workflows using synthetic audio and temporary, self-contained EPUBs."""

import io
import json
import shutil
import subprocess
import zipfile

import numpy as np
import pytest
import soundfile as sf
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.studio.api import make_router
from backend.studio.archive import write_archive
from backend.studio.delivery import StudioDelivery
from backend.studio.ebook import _passages
from backend.studio.portability import import_archive
from backend.studio.storage import StudioStore, encode


def client_for(store):
    api = FastAPI()
    api.include_router(make_router(store, jobs=object()))
    return TestClient(api)


def epub():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as z:
        z.writestr("META-INF/container.xml", '<container><rootfile full-path="OPS/book.opf"/></container>')
        z.writestr(
            "OPS/book.opf",
            """<package><title>Harbor Lights</title><manifest>
        <item id="b" href="last.xhtml" media-type="application/xhtml+xml"/>
        <item id="a" href="first%20page.xhtml" media-type="application/xhtml+xml"/>
        <item id="toc" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
        </manifest><spine><itemref idref="toc"/><itemref idref="a"/><itemref idref="b"/></spine></package>""",
        )
        z.writestr(
            "OPS/first page.xhtml",
            """<html xmlns="http://www.w3.org/1999/xhtml"><body>
        <h1>Arrival</h1><p>Rain fell on the <em>harbor</em>.</p><aside>Footnote</aside>
        <script>ignore</script></body></html>""",
        )
        z.writestr("OPS/last.xhtml", "<html><body><h2>The visitor</h2><p>Someone knocked.</p></body></html>")
    return data.getvalue()


def test_group_dialogue_without_losing_paragraphs():
    paragraphs = ["Hello.", "Who's there?", "A" * 700, "Goodbye."]
    assert list(_passages(paragraphs)) == ["Hello.\nWho's there?", "A" * 700, "Goodbye."]


def test_epub_follows_spine_and_extracts_narration_only(tmp_path):
    client = client_for(StudioStore(tmp_path))
    url = "/studio/v1/imports/epub"
    result = client.post(url, files={"file": ("book.epub", epub())})
    assert result.json() == {
        "title": "Harbor Lights",
        "chapters": [
            {"title": "Arrival", "text": "Rain fell on the harbor."},
            {"title": "The visitor", "text": "Someone knocked."},
        ],
    }
    assert client.post(url, files={"file": ("bad.epub", b"no")}).status_code == 422


def test_cue_is_not_speech_and_survives_archive_rekeying(tmp_path):
    store = StudioStore(tmp_path / "one")
    client = client_for(store)
    create = client.post(
        "/studio/v1/projects",
        json={
            "name": "Harbor",
            "production": "video",
            "script": "Dawn",
            "chapters": ["Opening"],
        },
    )
    p = create.json()
    line = p["document"]["passages"][0]
    p = store.command(p["id"], "note", 0, "set_production_cue", {"passage_id": line["id"], "note": "Ferry"})
    assert p["document"]["passages"][0] == line
    path = tmp_path / "project.zip"
    write_archive(p, [], store.asset_path, path)
    second = StudioStore(tmp_path / "second")
    copied = import_archive(second, path)
    doc = copied["document"]
    pid = doc["passages"][0]["id"]
    assert pid != line["id"]
    assert doc["production"]["cues"] == {pid: "Ferry"}
    removed = second.command(copied["id"], "delete", copied["revision"], "delete_passage", {"passage_id": pid})
    assert removed["document"]["production"]["cues"] == {}
    with pytest.raises(ValueError, match="Invalid passage cues"):
        store.command(
            p["id"], "bad", p["revision"], "set_production_cue", {"passage_id": line["id"], "note": "a" * 601}
        )


def add_mix(store, kind):
    p = store.create_project("Harbor", script="Dawn\n\nNight", chapters=["Opening", "The #2 ferry"], production=kind)
    doc = p["document"]
    track = doc["tracks"][0]["id"]
    for i, line in enumerate(doc["passages"]):
        doc["clips"].append(dict(id=str(i), start_sample=i * 48000, passage_id=line["id"], track_id=track, gain=1))
    doc["production"]["cues"][doc["passages"][0]["id"]] = "Sunrise"
    delivery = StudioDelivery(store)
    wav = delivery.directory / kind
    # The last video frame straddles the end of this 4.18-second recording.
    sf.write(wav, np.sin(np.arange(200640) * 0.06) * 0.05, 48000, format="WAV")
    meta = {"format": "wav", "kind": "mix", "filename": "harbor.wav", "recipe": {"kind": "mix", "document": doc}}
    with store.connect() as db:
        db.execute("INSERT INTO deliverables VALUES (?,?,?,?)", (kind, p["id"], encode(meta), kind))
    store.command(
        p["id"], "revise", 0, "update_passage", {"passage_id": doc["passages"][0]["id"], "chapter": "New draft"}
    )
    return p["id"]


@pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="requires FFmpeg")
def test_creator_exports_use_original_render_and_clean_temporary_media(tmp_path):
    store = StudioStore(tmp_path / "projects")
    client = client_for(store)
    url = "/studio/v1/deliverables/"
    add_mix(store, "audiobook")
    add_mix(store, "video")
    scenes = client.get(url + "video/scenes").json()["items"]
    assert [s["start"] for s in scenes] == [0, 1]
    assert scenes[0]["cue"] == "Sunrise"
    assert scenes[0]["title"] == "Opening"
    assert client.get(url + "video/audiobook").status_code == 422

    def inspect(response, ext):
        assert response.status_code == 200, response.text[:150] if response.status_code != 200 else ""
        path = tmp_path / ("output." + ext)
        path.write_bytes(response.content)
        return json.loads(
            subprocess.check_output(
                ["ffprobe", "-v", "error", "-show_streams", "-show_chapters", "-of", "json", str(path)]
            )
        )

    book = inspect(client.get(url + "audiobook/audiobook"), "m4b")
    assert [c["tags"]["title"] for c in book["chapters"]] == ["Opening", "The #2 ferry"]
    assert float(book["chapters"][1]["start_time"]) == pytest.approx(1, abs=0.05)
    files = []
    for name, color in [("first.png", "red"), ("last.mp4", "blue")]:
        path = tmp_path / name
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"color={color}:s=160x90:d=0.25",
                "-frames:v",
                "1" if name.endswith("png") else "5",
                str(path),
            ],
            check=True,
        )
        files.append(("visuals", (name, path.read_bytes())))
    assert client.post(url + "video/video", files=files[:1]).status_code == 422
    movie = inspect(client.post(url + "video/video", files=files), "mp4")
    tracks = {s["codec_type"]: s for s in movie["streams"]}
    assert tracks["video"]["width"] == 1920
    assert tracks["video"]["height"] == 1080
    assert int(tracks["video"]["nb_frames"]) == 126
    assert float(tracks["video"]["duration"]) == pytest.approx(4.2, abs=0.005)
    assert float(tracks["audio"]["duration"]) == pytest.approx(4.18, abs=0.01)
    assert not list(store.root.glob(".creator-*"))
