"""Exercise Drive without using an account or the author's private library."""
import json
import subprocess
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from studio import drive
from studio.api import create_app


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.delenv("TIROMA_DRIVE_REMOTE", raising=False)
    monkeypatch.setattr(drive, "rclone_path", lambda: "rclone")
    local = create_app(tmp_path / "data", sample=False, background=False)
    with TestClient(local) as client:
        key = client.post("/api/universes", json={"title": "Vale / Sea"}).json()["id"]
        yield client, local.state.library, key, "/api/universes/" + key


def test_connect_and_sync_current_universe_only(app, monkeypatch):
    client, library, key, base = app
    commands = []

    def run(args, **options):
        assert options["capture_output"] and options["check"]
        commands.append(args)
        if args[1] == "config":
            assert "drive.file" in args and "--no-output" in args
            Path(args[args.index("--config") + 1]).write_text("fake credential")
        if args[1] == "lsjson":
            return subprocess.CompletedProcess(args, 0, json.dumps({"IsDir": True, "ID": "folder-id"}))

    monkeypatch.setattr(drive.subprocess, "run", run)
    chapter = library.add(key, "Water", "chapter", None, "First", {})
    library.archive(key)
    assert client.post(base + "/drive").status_code == 409
    assert client.post(base + "/drive/connect", headers={"origin": "https://other.test"}).status_code == 403
    assert commands == []
    assert client.post(base + "/drive/connect").json()["target"] == drive.MANUAL_FOLDER
    assert not drive.config_path(library, key).is_relative_to(library.root)
    assert len(commands) == 1
    other = library.create("Not connected")
    assert not drive.drive_status(library, other["id"])["target"]
    drive.copy_backups(library, key)
    assert len(commands) == 1
    library.write(key, chapter["id"], "Newest", library.document(key, chapter["id"])["version"])
    result = client.post(base + "/drive").json()
    assert result["last_success"] and result["folder_id"] == "folder-id"
    assert len(commands) == 3
    copy = commands[1]
    assert copy[1] == "copyto" and "--immutable" in copy and "--checksum" in copy
    assert copy[-1].startswith("tiroma:Tiróma Studio Backups/Vale _ Sea - ")
    assert copy[-1].endswith(".tiroma")
    with zipfile.ZipFile(copy[-2]) as archive:
        assert archive.read("text/" + chapter["id"] + ".md") == b"Newest"
        assert all(b"fake credential" not in archive.read(path) for path in archive.namelist())
    info = client.get(base + "/backup").json()
    assert info["drive"] == result and len(info["archives"]) == 2
    assert Path(info["backup_folder"]) == library.backups / key
    assert not client.delete(base + "/drive").json()["target"]
    assert not drive.config_path(library, key).exists()
    assert client.post(base + "/drive").status_code == 409
    assert len(commands) == 3


def test_cancelled_connection_and_unavailable_upload_keep_local_data(app, monkeypatch):
    client, library, key, base = app
    def fail(command, **_):
        raise subprocess.TimeoutExpired(command, 180, stderr=b"private error")
    monkeypatch.setattr(drive.subprocess, "run", fail)
    assert client.post(base + "/drive/connect").status_code == 502
    config = drive.config_path(library, key)
    assert not config.exists()
    config.write_text("simulated account")
    response = client.post(base + "/drive")
    assert response.json()["last_error"] and not response.json()["last_success"]
    assert "private error" not in response.text
    assert len(library.backups_for(key)) == 1
    monkeypatch.setattr(drive, "rclone_path", lambda: None)
    assert "Install rclone" in client.post(base + "/drive").json()["last_error"]
    assert len(library.backups_for(key)) == 2
