"""Portable project files and serialized local mutations."""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import tempfile
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from filelock import FileLock

SCHEMA = 1
KINDS = {
    "series", "book", "part", "volume", "chapter", "scene", "section", "draft",
    "entry", "note", "task", "event", "thread", "map",
}
MANUSCRIPT = {"series", "book", "part", "volume", "chapter", "scene", "section", "draft"}
CATEGORIES = [
    "Characters", "Places", "Nations", "Cultures", "Languages", "Religions",
    "Gods and supernatural entities", "Mythological creatures", "Historical events",
    "Factions and organizations", "Species", "Ecosystems", "Magic systems", "Artifacts and weapons",
    "Songs and poetry", "Legends and myths", "Customs and traditions", "Political systems", "Technologies",
]
CHARACTER_FIELDS = [
    "Titles", "Birth date", "Death date", "Appearance", "Personality", "Motivations", "Fears",
    "Strengths", "Weaknesses", "Internal conflict", "External conflict", "Family", "Friends",
    "Enemies", "Companions", "Culture", "Languages", "Abilities", "Limitations", "Personal history",
    "Development", "Speech patterns", "Knowledge", "Secrets", "Whereabouts",
]
CANON = [
    "Established canon", "Provisional canon", "Proposed idea", "In-world belief or legend",
    "Disputed history", "Contradictory information", "Abandoned concept",
]


class StudioError(Exception):
    def __init__(self, message: str, status: int = 400, **extra: Any):
        super().__init__(message)
        self.status, self.extra = status, extra


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")


def uid() -> str:
    return str(uuid.uuid4())


def valid_id(value: str) -> str:
    try:
        if str(uuid.UUID(value)) == value:
            return value
    except (ValueError, AttributeError):
        pass
    raise StudioError("Item not found.", 404)


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def fsync_directory(path: Path) -> None:
    if os.name == "posix":
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".tiroma-tmp-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
        fsync_directory(path.parent)
    finally:
        Path(temp).unlink(missing_ok=True)


def write_json(path: Path, data: dict) -> None:
    atomic_write(path, (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode())


def word_count(content: str) -> int:
    return len(re.findall(r"[^\W_]+(?:[’'-][^\W_]+)*", content, re.UNICODE))


def data_home() -> Path:
    if os.environ.get("TIROMA_HOME"):
        return Path(os.environ["TIROMA_HOME"]).expanduser()
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "TiromaStudio"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "TiromaStudio"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "tiroma-studio"


def fresh_manifest(title: str) -> dict:
    return {
        "schema": SCHEMA, "id": uid(), "title": title.strip() or "Untitled universe",
        "created": now(), "updated": now(), "nodes": {}, "order": {"root": []},
        "categories": {name: CHARACTER_FIELDS if name == "Characters" else [] for name in CATEGORIES},
        "relationships": [],
    }


def insert_node(project: dict, title: str, kind: str, parent: str | None, meta: dict | None = None) -> dict:
    if kind not in KINDS:
        raise StudioError("Unknown item type.")
    if parent and parent not in project["nodes"]:
        raise StudioError("Destination not found.", 404)
    node = {
        "id": uid(), "title": title.strip() or "Untitled", "kind": kind, "parent": parent,
        "archived": False, "created": now(), "updated": now(), "meta": meta or {},
    }
    project["nodes"][node["id"]] = node
    project["order"].setdefault(parent or "root", []).append(node["id"])
    return node


def descendants(project: dict, node: str | None) -> list[str]:
    result = []
    stack = list(reversed(project["order"].get(node or "root", [])))
    seen = set()
    while stack:
        item = stack.pop()
        if item in seen:
            raise StudioError("The project hierarchy contains a cycle or a duplicate.", 422)
        seen.add(item)
        result.append(item)
        stack.extend(reversed(project["order"].get(item, [])))
    return result


def manuscript_nodes(project: dict, parent: str | None = None) -> list[dict]:
    excluded = set()
    result = []
    for key in descendants(project, parent):
        node = project["nodes"][key]
        if node["archived"] or node["parent"] in excluded or node["kind"] not in MANUSCRIPT - {"draft"}:
            excluded.add(key)
        else:
            result.append(node)
    return result


def validate_manifest(project: dict) -> None:
    valid_id(project["id"])
    if project["schema"] != SCHEMA:
        raise StudioError("This project requires a different version of Tiróma Studio.", 422)
    nodes, order = project["nodes"], project["order"]
    if set(descendants(project, None)) != set(nodes) or set(order) - {"root", *nodes}:
        raise StudioError("The archive contains an invalid hierarchy.", 422)
    for parent, children in order.items():
        for key in children:
            valid_id(key)
            node = nodes[key]
            if node["id"] != key or node["parent"] != (None if parent == "root" else parent) or node["kind"] not in KINDS:
                raise StudioError("The archive contains invalid item metadata.", 422)


class Library:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.projects = self.root / "universes"
        self.backups = self.root / "backups"
        self.cache = self.root / "cache"
        for path in (self.projects, self.backups, self.cache):
            path.mkdir(parents=True, exist_ok=True)

    def lock(self, key: str) -> FileLock:
        return FileLock(self.cache / f"{valid_id(key)}.lock", timeout=10)

    def folder(self, key: str) -> Path:
        return self.projects / valid_id(key)

    def load(self, key: str) -> dict:
        path = self.folder(key) / "universe.json"
        if not path.is_file():
            raise StudioError("Universe not found.", 404)
        return read_json(path)

    def publish(self, building: Path, project: dict) -> None:
        validate_manifest(project)
        write_json(building / "universe.json", project)
        with self.lock(project["id"]):
            if self.folder(project["id"]).exists():
                raise StudioError("This universe already exists here. Restore it as a new copy.", 409)
            os.replace(building, self.folder(project["id"]))
            fsync_directory(self.projects)

    def create(self, title: str) -> dict:
        project = fresh_manifest(title)
        with tempfile.TemporaryDirectory(prefix=".tiroma-tmp-", dir=self.projects) as temp:
            building = Path(temp) / "universe"
            building.mkdir()
            self.publish(building, project)
        return project

    def list(self) -> list[dict]:
        projects = []
        for path in self.projects.glob("*/universe.json"):
            if path.parent.name.startswith("."):
                continue
            project = read_json(path)
            projects.append({key: project[key] for key in ("id", "title", "updated")})
        return sorted(projects, key=lambda project: project["updated"], reverse=True)

    def save_manifest(self, project: dict) -> None:
        project["updated"] = now()
        write_json(self.folder(project["id"]) / "universe.json", project)

    def node(self, project: dict, key: str) -> dict:
        if key not in project["nodes"]:
            raise StudioError("Item not found.", 404)
        return project["nodes"][key]

    def text_path(self, universe: str, key: str) -> Path:
        return self.folder(universe) / "text" / f"{valid_id(key)}.md"

    def document(self, universe: str, key: str) -> dict:
        self.node(self.load(universe), key)
        path = self.text_path(universe, key)
        data = path.read_bytes() if path.exists() else b""
        return {"text": data.decode("utf-8"), "version": digest(data)}

    def add(self, universe: str, title: str, kind: str, parent: str | None, text: str, meta: dict) -> dict:
        with self.lock(universe):
            project = self.load(universe)
            node = insert_node(project, title, kind, parent, meta)
            if text:
                atomic_write(self.text_path(universe, node["id"]), text.encode())
            self.save_manifest(project)
            return node

    def update(self, universe: str, key: str, fields: dict, reposition: bool) -> dict:
        with self.lock(universe):
            project = self.load(universe)
            node = self.node(project, key)
            if reposition:
                parent = fields.pop("parent", node["parent"])
                if parent is not None:
                    self.node(project, parent)
                if parent in {key, *descendants(project, key)}:
                    raise StudioError("An item cannot be moved inside itself.")
                before = fields.pop("before", None)
                target = project["order"].setdefault(parent or "root", [])
                if before == key and parent == node["parent"]:
                    return node
                if before and before not in target:
                    raise StudioError("The destination item moved. Refresh the outline and try again.", 409)
                project["order"][node["parent"] or "root"].remove(key)
                target.insert(target.index(before) if before else len(target), key)
                node["parent"] = parent
            if "meta" in fields:
                fields["meta"] = {**node["meta"], **fields["meta"]}
            node.update(fields, updated=now())
            self.save_manifest(project)
            return node

    def duplicate(self, universe: str, key: str) -> dict:
        with self.lock(universe):
            project = self.load(universe)
            item = self.node(project, key)
            copied: dict[str, str] = {}
            for source_id in [key, *descendants(project, key)]:
                source = project["nodes"][source_id]
                parent = copied.get(source["parent"], source["parent"])
                title = source["title"] + " (copy)" if source_id == key else source["title"]
                copy = insert_node(project, title, source["kind"], parent, dict(source["meta"]))
                copy["archived"] = source["archived"]
                copied[source_id] = copy["id"]
                original = self.text_path(universe, source_id)
                if original.exists():
                    atomic_write(self.text_path(universe, copy["id"]), original.read_bytes())
            self.save_manifest(project)
            return project["nodes"][copied[key]]

    def versions(self, universe: str, key: str) -> list[dict]:
        self.node(self.load(universe), key)
        path = self.folder(universe) / "history" / valid_id(key)
        return [read_json(item) for item in sorted(path.glob("*.json"), reverse=True)]

    def snapshot(self, universe: str, key: str, text: str, label: str, metadata: dict | None = None) -> dict:
        revision = {"id": stamp() + "-" + uid(), "date": now(), "label": label, "version": digest(text.encode())}
        path = self.folder(universe) / "history" / valid_id(key) / revision["id"]
        atomic_write(path.with_suffix(".md"), text.encode())
        if metadata is not None:
            revision["metadata"] = metadata
        write_json(path.with_suffix(".json"), revision)
        return revision

    def version_text(self, universe: str, key: str, revision: str) -> dict:
        if not re.fullmatch(r"[0-9TZ-]{22,26}[0-9a-f-]{36}", revision):
            raise StudioError("Version not found.", 404)
        path = self.folder(universe) / "history" / valid_id(key) / f"{revision}.md"
        if not path.is_file() or not path.with_suffix(".json").is_file():
            raise StudioError("Version not found.", 404)
        return {"text": path.read_bytes().decode(), **read_json(path.with_suffix(".json"))}

    def write(self, universe: str, key: str, text: str, version: str, label: str = "") -> dict:
        with self.lock(universe):
            current = self.document(universe, key)
            if current["version"] != version and current["text"] != text:
                raise StudioError("This document changed on disk.", 409, **current)
            if current["text"] == text:
                return current
            node = self.node(self.load(universe), key)
            history = self.versions(universe, key)
            last = datetime.fromisoformat(history[0]["date"]) if history else None
            if label or (current["text"] and (last is None or (datetime.now(timezone.utc) - last).total_seconds() >= 300)):
                self.snapshot(universe, key, current["text"], label or "Automatic snapshot", node["meta"])
            atomic_write(self.text_path(universe, key), text.encode())
            return {"text": text, "version": digest(text.encode())}

    def archive(self, universe: str, target: Path | None = None) -> Path:
        with self.lock(universe):
            project = self.load(universe)
            folder = self.folder(universe)
            missing = [key for key, node in project["nodes"].items() if node["meta"].get("import_path") and not self.text_path(universe, key).exists()]
            if missing:
                raise StudioError("Imported files are still missing from the project folder.", 409)
            target = target or self.backups / universe / f"{stamp()}-{universe}.tiroma"
            target.parent.mkdir(parents=True, exist_ok=True)
            fd, name = tempfile.mkstemp(prefix=".tiroma-tmp-", dir=target.parent)
            os.close(fd)
            draft = Path(name)
            try:
                with zipfile.ZipFile(draft, "w", zipfile.ZIP_DEFLATED) as archive:
                    for path in sorted(folder.rglob("*")):
                        relative = path.relative_to(folder)
                        if path.is_file() and not any(part.startswith(".tiroma-tmp-") for part in relative.parts):
                            if not path.is_symlink() and path.resolve().is_relative_to(folder):
                                archive.write(path, relative.as_posix())
                with draft.open("r+b") as output:
                    os.fsync(output.fileno())
                os.replace(draft, target)
                fsync_directory(target.parent)
            finally:
                draft.unlink(missing_ok=True)
            return target

    def mirror(self, archive: Path) -> Path | None:
        destination = os.environ.get("TIROMA_BACKUP_MIRROR")
        if not destination:
            return None
        target = Path(destination).expanduser().resolve() / archive.parent.name / archive.name
        if target != archive.resolve() and not target.exists():
            atomic_write(target, archive.read_bytes())
        return target

    def backups_for(self, universe: str) -> list[dict]:
        self.load(universe)
        return [
            {"name": file.name, "size": file.stat().st_size, "modified": file.stat().st_mtime}
            for file in sorted((self.backups / universe).glob("*.tiroma"), reverse=True)
        ]

    def automatic_backups(self, interval: float = 600) -> None:
        for summary in self.list():
            key = summary["id"]
            candidates = self.backups_for(key)
            latest = candidates[0] if candidates else None
            updated = max(
                (path.stat().st_mtime for path in self.folder(key).rglob("*") if path.is_file()),
                default=0,
            )
            if latest is None or (updated > latest["modified"] and datetime.now().timestamp() - latest["modified"] >= interval):
                self.archive(key)
            for path in (self.backups / key).glob("*.tiroma"):
                self.mirror(path)
