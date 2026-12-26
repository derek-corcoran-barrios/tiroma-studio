"""Test the offline Android transport with a desktop-created archive."""
import importlib.util
import json
from pathlib import Path

from studio.importing import import_project
from studio.storage import Library


def test_offline_android_archive_roundtrip(tmp_path):
    module = Path(__file__).parents[1] / "android/app/src/main/python/mobile.py"
    spec = importlib.util.spec_from_file_location("test_mobile", module)
    mobile = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mobile)
    mobile.start(str(tmp_path / "phone"))

    def request(method, path, body=None, content_type="application/json"):
        staged = tmp_path / "body"
        if body is not None:
            staged.write_bytes(body if isinstance(body, bytes) else json.dumps(body).encode())
        code, mime, _, content = mobile.request(method, path, content_type, str(staged) if body is not None else "")
        assert code == 200, content
        return json.loads(content) if mime == "application/json" else content

    desktop = Library(tmp_path / "desktop")
    key = desktop.create("The crossing")["id"]
    chapter = desktop.add(key, "The jetty", "chapter", None, "Waves.", {})["id"]
    payload = desktop.archive(key).read_bytes()
    form = (b'--testboundary\r\nContent-Disposition: form-data; name="files"; filename="incoming.tiroma"\r\n'
            b'Content-Type: application/zip\r\n\r\n' + payload + b'\r\n--testboundary--\r\n')
    restored = request("POST", "/api/import", form, "multipart/form-data; boundary=testboundary")["project"]
    base = "/api/universes/" + restored["id"]
    path = base + "/nodes/" + chapter + "/text"
    doc = request("GET", path)
    request("PUT", path, {**doc, "text": "Waves. A gull."})
    mobile.backup()
    name = request("POST", base + "/backup")["name"]
    returned = tmp_path / "returned.tiroma"
    returned.write_bytes(request("GET", base + "/backup/" + name))
    copy, _ = import_project(desktop, returned)
    assert desktop.document(copy["id"], chapter)["text"] == "Waves. A gull."
    assert desktop.document(key, chapter)["text"] == "Waves."
