import io
import json
import shutil
import subprocess
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from studio.api import create_app
from studio.drive import copy_backups
from studio.storage import Library


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(tmp_path / "library", sample=False, background=False)) as http:
        yield http


def universe(client, title="Test universe"):
    return "/api/universes/" + client.post("/api/universes", json={"title": title}).json()["id"]


def node(client, base, title, kind="chapter", parent=None, text="", meta=None):
    response = client.post(base + "/nodes", json={
        "title": title, "kind": kind, "parent": parent, "text": text, "meta": meta or {},
    })
    assert response.status_code == 200, response.text
    return response.json()["id"]


def zip_bytes(files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for path, body in files.items():
            archive.writestr(path, body)
    return buffer.getvalue()


def test_markdown_is_authoritative_and_disk_conflict_is_recoverable(client):
    base = universe(client)
    key = node(client, base, "Crossing", text="First draft.")
    text_path = base + f"/nodes/{key}/text"
    original = client.get(text_path).json()
    storage = Path(client.get(base + "/backup").json()["root"])
    disk = storage / "universes" / base.rsplit("/", 1)[-1] / "text" / f"{key}.md"
    disk.write_text("Edited in another program.", encoding="utf-8")
    stale = client.put(text_path, json={**original, "text": "My edits."})
    assert stale.status_code == 409
    assert disk.read_text() == "Edited in another program."
    keep = client.put(text_path, json={"text": "My edits.", "version": stale.json()["version"], "preserve": True})
    assert keep.status_code == 200
    assert disk.read_text() == "My edits."
    history_path = base + f"/nodes/{key}/history"
    revision = client.get(history_path).json()[0]["id"]
    assert client.get(history_path + f"/{revision}").json()["text"] == "Edited in another program."
    assert client.post(history_path + f"/{revision}/restore", json=keep.json()).status_code == 200
    assert disk.read_text() == "Edited in another program."
    assert len(client.get(history_path).json()) == 2


def test_reorder_archive_and_clone_subtree(client):
    base = universe(client)
    book = node(client, base, "Book", "book")
    chapter = node(client, base, "Chapter", parent=book, text="First.")
    scene = node(client, base, "Scene", "scene", chapter, "Second.")
    another_book = node(client, base, "Other book", "book")
    endpoint = base + "/nodes/"
    assert client.patch(endpoint + book, json={"parent": scene}).status_code == 400
    assert client.patch(endpoint + chapter, json={"parent": another_book}).status_code == 200
    copy = client.post(endpoint + chapter + "/duplicate").json()
    state = client.get(base).json()
    child = state["order"][copy["id"]][0]
    assert child != scene
    assert client.get(endpoint + child + "/text").json()["text"] == "Second."
    assert client.patch(endpoint + chapter, json={"archived": True}).status_code == 200
    preview = client.get(base + "/preview").json()["text"]
    assert preview.count("Second.") == 1


def test_inkspine_migration_and_portable_backup_round_trip(client, monkeypatch, tmp_path):
    mirror = tmp_path / "mirror"
    monkeypatch.setenv("TIROMA_BACKUP_MIRROR", str(mirror))
    source = {
        "Tidemark/.inkspine/series.json": '{"title":"Tidemark"}',
        "Tidemark/.inkspine/books/01-drift/book.json": '{"title":"Drift","chapters":[{"file":"02-dawn.md","status":"revising"}]}',
        "Tidemark/books/01-drift/manuscript/02-dawn.md": "# Dawn\n\nMaré returns to the pier.\n",
        "Tidemark/books/01-drift/manuscript/10-dusk.md": "# Dusk\n\nThe tide goes out.",
        "Tidemark/books/01-drift/figures/harbor.png": b"original art",
        "Tidemark/.inkspine/characters/mare.json": '{"aliases":["Maré"],"name":"Mara Vey"}',
        "Tidemark/characters/mare.md": "# Mara Vey\n\nApprentice.",
    }
    upload = client.post("/api/import", files={"files": ("test.inkspine", zip_bytes(source))})
    assert upload.status_code == 200, upload.text
    project = upload.json()["project"]
    assert project["title"] == "Tidemark"
    base = "/api/universes/" + project["id"]
    assert client.get(base + "/preview").json()["text"].index("Dawn") < client.get(base + "/preview").json()["text"].index("Dusk")
    entry = next(n for n in project["nodes"].values() if n["kind"] == "entry")
    assert entry["meta"]["aliases"] == ["Maré"]
    assert client.get(base + "/backlinks/" + entry["id"]).json()[0]["title"] == "Dawn"
    backup = client.post(base + "/backup")
    assert backup.status_code == 200, backup.text
    name = backup.json()["name"]
    uploaded = mirror / project["id"] / name
    assert uploaded.is_file()
    with zipfile.ZipFile(uploaded) as archive:
        assert archive.read("imports/original/Tidemark/books/01-drift/figures/harbor.png") == b"original art"
        assert not any(key.endswith(".sqlite3") for key in archive.namelist())
    restored = client.post("/api/import", files={"files": (name, uploaded.read_bytes())})
    assert restored.status_code == 200, restored.text
    new = restored.json()["project"]
    assert new["id"] != project["id"] and entry["id"] in new["nodes"]
    assert client.get("/api/universes/" + new["id"] + "/backlinks/" + entry["id"]).json()[0]["title"] == "Dawn"


def test_rejects_archive_that_escapes_its_root(client):
    response = client.post("/api/import", files={"files": ("invalid.inkspine", zip_bytes({"../outside.md": "x"}))})
    assert response.status_code == 422
    assert client.get("/api/universes").json() == []


def test_markdown_split_ignores_fences_and_keeps_source_order(client):
    text = "Preamble\n\n# First\n\n~~~text\n# Text in code\n~~~\n\n# Second\n\nEnd\n"
    response = client.post("/api/import", files={"files": ("book.md", text.encode())})
    assert response.status_code == 200
    p = response.json()["project"]
    keys = [n for n in p["nodes"].values() if n["kind"] == "chapter"]
    assert [n["title"] for n in keys] == ["First", "Second"]
    assert "".join(client.get(f"/api/universes/{p['id']}/nodes/{n['id']}/text").json()["text"] for n in keys) == text


def test_ambiguous_names_stable_links_search_and_explicit_replacement(client):
    base = universe(client)
    a = node(client, base, "Mara", "entry", meta={"aliases": ["The Pilot"]})
    b = node(client, base, "Céleste", "entry", meta={"aliases": ["The Pilot"]})
    key = node(client, base, "Requiem", text=f"The Pilot waved. [[{a}]]\n\nÉlan.")
    reference = client.get(base + f"/backlinks/{a}").json()
    assert len(reference) == 1 and reference[0]["id"] == key
    assert client.get(base + f"/backlinks/{b}").json() == []
    assert client.patch(base + f"/nodes/{a}", json={"title": "Amara"}).status_code == 200
    assert client.get(base + f"/backlinks/{a}").json()[0]["id"] == key
    results = client.get(base + "/search", params={"q": "elan"}).json()
    assert results[0]["id"] == key
    plan = client.post(base + "/replacement", json={"find": "waved", "replacement": "smiled"}).json()[0]
    assert "waved" in client.get(base + f"/nodes/{key}/text").json()["text"]
    assert "smiled" in plan["after"]


@pytest.mark.skipif(not shutil.which("pandoc"), reason="Pandoc is optional")
@pytest.mark.parametrize("kind, signature", [("html", b"<!DOCTYPE html>"), ("docx", b"PK"), ("epub", b"PK")])
def test_export_with_pandoc(client, kind, signature):
    base = universe(client)
    node(client, base, "The Crossing", text="The ferry waited.")
    response = client.post(base + "/export", json={"format": kind, "title": "The Crossing"})
    assert response.status_code == 200, response.text
    assert response.content.startswith(signature)


def test_canon_source_and_cross_origin_write(client):
    base = universe(client)
    entry = node(client, base, "Market", "entry")
    assert client.patch(base + f"/nodes/{entry}", json={"meta": {"canon": "Established canon"}}).status_code == 400
    assert client.patch(base + f"/nodes/{entry}", json={"meta": {"canon": "Established canon", "source": "Chapter 1"}}).status_code == 200
    assert client.post("/api/universes", json={"title": "Cross origin"}, headers={"origin": "http://example.test"}).status_code == 403


def test_optional_cloud_backup_is_append_only(tmp_path, monkeypatch):
    library = Library(tmp_path / "library")
    project = library.create("Cloud copy")
    key = project["id"]
    library.archive(key)
    monkeypatch.setenv("TIROMA_DRIVE_REMOTE", "gdrive:Writing backups")
    monkeypatch.setattr("studio.drive.shutil.which", lambda _: "rclone")
    calls = []
    def capture(command, **_):
        calls.append(command)
    monkeypatch.setattr("studio.drive.subprocess.run", capture)
    assert copy_backups(library,key)["last_success"]
    assert copy_backups(library,key)["last_success"]
    assert len(calls) == 1
    assert calls[0][1:5] == ["copy","--immutable","--checksum","--include"]
    assert calls[0][-1] == f"gdrive:Writing backups/{key}"


@pytest.mark.skipif(not shutil.which("pandoc"), reason="Pandoc is optional")
def test_export_embeds_local_images_and_ignores_external_resources(client):
    import base64

    pixel = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=")
    base = universe(client)
    asset = client.post(base + "/assets", files={"file": ("lake.png", pixel)}).json()
    node(client, base, "Lake", text=f"![Lake](assets/{asset['path']})\n\n![External](https://example.test/remote.png)")
    html = client.post(base + "/export", json={"format": "html"}).text
    assert "data:image/png;base64," in html
    assert "https://example.test/remote.png" not in html
    markdown = client.post(base + "/export", json={"format": "md"}).text
    assert f"assets/{asset['path']}" in markdown


def test_inkspine_numbered_chapters_bind_cast_notes_relationships_and_arcs(client):
    source = {
        ".inkspine/series.json": '{"name":"Winter Reach"}',
        ".inkspine/books/01-reach/book.json": json.dumps({"chapters": [
            {"id": "renamed-chapter", "order": 2, "title": "Afterward", "status": "revising",
             "pov": "the-pilot", "cast_locations": ["docks"], "target_word_count": 700},
            {"id": "opening", "order": 1, "title": "First Crossing", "status": "final"},
        ]}),
        "books/01-reach/manuscript/02-ferry.md": "The pilot returned.",
        "books/01-reach/manuscript/01-opening.md": "The pilot departed.",
        "characters/the-pilot.md": "Keeper of the western ferry.",
        ".inkspine/characters/the-pilot.json": json.dumps({"name": "The Pilot", "slug": "the-pilot",
            "relationships": [{"kind": "Inhabits", "target_slug": "docks"}]}),
        "locations/docks.md": "A town on the northern shore.",
        ".inkspine/locations/docks.json": '{"name":"Docks","slug":"docks"}',
        "notes/research.md": "# Research ferry designs\n",
        ".inkspine/notes/research.json": '{"todo":true,"done":false}',
        ".inkspine/arcs/ferry.json": json.dumps({"title": "Ferry", "beats": [
            {"title": "Returns", "placement": {"book_id": "01-reach", "chapter_id": "renamed-chapter"}},
        ]}),
    }
    response = client.post("/api/import", files={"files": ("winter.inkspine", zip_bytes(source))})
    assert response.status_code == 200, response.text
    project = response.json()["project"]
    pilot = next(row for row in project["nodes"].values() if row["title"] == "The Pilot")
    docks = next(row for row in project["nodes"].values() if row["title"] == "Docks")
    chapter = next(row for row in project["nodes"].values() if row["title"] == "Afterward")
    arc = next(row for row in project["nodes"].values() if row["kind"] == "thread")
    assert chapter["meta"]["pov"] == pilot["id"]
    assert chapter["meta"]["location"] == docks["id"]
    assert chapter["meta"]["goal"] == 700
    assert chapter["meta"]["status"] == "Revising"
    assert chapter["meta"]["threads"] == [arc["id"]]
    assert project["relationships"][0]["to"] == docks["id"]
    assert next(row for row in project["nodes"].values() if row["kind"] == "task")["title"] == "Research ferry designs"


@pytest.mark.skipif(not shutil.which("pandoc"), reason="Pandoc is optional")
def test_export_pdf_without_tex(client):
    if b"typst" not in subprocess.check_output(["pandoc", "--list-output-formats"], timeout=8).splitlines():
        pytest.skip("Pandoc does not support Typst")
    base = universe(client)
    node(client, base, "The Crossing", text="Tiróma’s ferry and @pilot.[^1]\n\n***\n\n[^1]: A cartographer’s note.")
    response = client.post(base + "/export", json={"format": "pdf", "paper": "letter"})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-")


def test_export_resolves_unique_at_mentions_without_changing_markdown(client):
    base = universe(client)
    node(client, base, "The Pilot", "entry", meta={
        "aliases": ["Ferryman", "Guide"], "inkspine": {"slug": "canal-captain"},
    })
    node(client, base, "The Cartographer", "entry", meta={"aliases": ["Guide"]})
    source = (
        "They greeted @canal-captain, @The-Pilot, and @ferryman.\n\n"
        "The invitation said @guide or @unknown. Email @ferryman.example or hello@ferryman.com.\n\n"
        "Inline code: `@ferryman`.\n\n"
        "```text\n"
        "@ferryman\n"
        "```\n"
    )
    chapter = node(client, base, "Crossing", text=source)
    preview = client.get(base + "/preview").json()["text"]
    exported = client.post(base + "/export", json={"format": "md"}).text
    for result in (preview, exported):
        assert "They greeted The Pilot, The Pilot, and The Pilot." in result
        assert "@guide or @unknown" in result
        assert "@ferryman.example or hello@ferryman.com" in result
        assert "`@ferryman`" in result
        assert "```text\n@ferryman\n```" in result
    assert client.get(base + f"/nodes/{chapter}/text").json()["text"] == source
