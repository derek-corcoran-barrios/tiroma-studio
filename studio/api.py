"""The local HTTP boundary for the writing workspace."""
from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import re
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, JsonValue
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .drive import connect_drive, copy_backups, disconnect_drive, drive_status, sync_now
from .importing import MAX_BYTES, MAX_FILES, import_project, safe_path
from .indexing import backlinks, mentions, reference_names, search
from .naming import MAX_RULE_BYTES, MAX_RULE_FILES, NameRequest, generate, import_banks, options, read_bank
from .publishing import FORMATS, convert, manuscript
from .sample import seed
from .storage import CANON, Library, StudioError, atomic_write, data_home, manuscript_nodes, uid, word_count

logger = logging.getLogger("tiroma")
WEB = Path(__file__).parent / "web"
Title = Annotated[str, Field(min_length=1, max_length=200)]
Markdown = Annotated[str, Field(max_length=8_000_000)]
Metadata = dict[str, JsonValue]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Universe(Input):
    title: Title


class NodeInput(Universe):
    kind: str
    parent: str | None = None
    text: Markdown = ""
    meta: Metadata = Field(default_factory=dict)


class Update(Input):
    title: Title | None = None
    parent: str | None = None
    before: str | None = None
    archived: bool | None = None
    kind: Literal["entry", "note", "task", "event", "chapter", "scene", "draft"] | None = None
    meta: Metadata | None = None


class Document(Input):
    text: Markdown
    version: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    preserve: bool = False


class Category(Universe):
    fields: Annotated[list[Title], Field(max_length=100)] = Field(default_factory=list)


class Relationship(Input):
    source: str
    target: str
    type: Title
    directed: bool = True
    start: float | None = None
    end: float | None = None
    book: str = ""
    culture: str = ""


class Replacement(Input):
    find: Annotated[str, Field(min_length=1, max_length=2000)]
    replacement: Annotated[str, Field(max_length=2000)] = ""
    case_sensitive: bool = False


class Export(Input):
    selection: str | None = None
    format: Literal["md", "html", "docx", "epub", "pdf"] = "md"
    title: str = ""
    author: str = ""
    toc: bool = True
    paper: Literal["a4", "letter"] = "a4"


def check_meta(meta: dict, previous: dict | None = None) -> None:
    if "canon" in meta and (not isinstance(meta["canon"], str) or meta["canon"] not in ["", *CANON]):
        raise StudioError("Choose a canon status from the list.")
    if meta.get("canon") == CANON[0] and not str(meta.get("source", (previous or {}).get("source", "")) or "").strip():
        raise StudioError("Add a source before marking an entry as established canon.")
    for key in ("aliases", "tags", "threads", "present", "participants"):
        if key in meta and (not isinstance(meta[key], list) or not all(isinstance(item, str) for item in meta[key])):
            raise StudioError(f"{key.capitalize()} must be a list of names or identifiers.")


def download(name: str) -> dict:
    return {"Content-Disposition": "attachment; filename*=UTF-8''" + quote(name.replace("/", "-").replace("\\", "-"), safe="")}


def create_app(root: Path | None = None, *, sample: bool = True, background: bool = True) -> FastAPI:
    library = Library(root or data_home())

    def back_up_library() -> None:
        library.automatic_backups()
        for project in library.list():
            try:
                copy_backups(library, project["id"])
            except (OSError, StudioError):
                logger.exception("Could not copy an archive to the configured remote")

    async def back_up() -> None:
        while True:
            try:
                await asyncio.to_thread(back_up_library)
            except Exception:
                logger.exception("An automatic backup failed")
            await asyncio.sleep(45)

    @asynccontextmanager
    async def lifetime(_: FastAPI):
        if sample:
            from filelock import FileLock
            with FileLock(library.cache / "setup.lock", timeout=10):
                if not library.list():
                    seed(library)
        process = asyncio.create_task(back_up()) if background else None
        try:
            yield
        finally:
            if process:
                process.cancel()
                await asyncio.gather(process, return_exceptions=True)

    app = FastAPI(title="Tiróma Studio", lifespan=lifetime, docs_url=None, redoc_url=None)
    hosts = ["127.0.0.1", "localhost", "[::1]", "testserver", *os.getenv("TIROMA_ALLOWED_HOSTS", "").split(",")]
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[host for host in hosts if host])
    app.state.library = library

    @app.middleware("http")
    async def local_requests(request: Request, call_next):
        origin = request.headers.get("origin")
        allowed = {f"{scheme}://{request.headers.get('host')}" for scheme in ("http", "https")}
        if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in allowed:
            return JSONResponse({"detail": "Open Tiróma Studio directly to make changes."}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; "
            "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(StudioError)
    def studio_error(_: Request, error: StudioError):
        return JSONResponse({"detail": str(error), **error.extra}, status_code=error.status)

    @app.get("/api/status")
    def status():
        return {"application": "Tiróma Studio", "library": str(library.root)}

    @app.get("/api/universes")
    def universes():
        return library.list()

    @app.post("/api/universes")
    def create(data: Universe):
        return library.create(data.title)

    @app.get("/api/universes/{key}")
    def universe(key: str):
        project = library.load(key)
        return {**project, "reference_names": reference_names(project)}

    @app.patch("/api/universes/{key}")
    def rename_universe(key: str, data: Universe):
        with library.lock(key):
            project = library.load(key)
            project["title"] = data.title.strip() or project["title"]
            library.save_manifest(project)
            return project

    @app.get("/api/universes/{key}/naming")
    def naming_options(key: str):
        return options(library.load(key))

    @app.post("/api/universes/{key}/naming/import")
    def import_naming_rules(key: str, files: list[UploadFile] = File(), replace: bool = Form(default=False)):
        if len(files) > MAX_RULE_FILES:
            raise StudioError(f"Choose at most {MAX_RULE_FILES} naming rules files at a time.", 413)
        banks = [read_bank(file.filename or "", file.file.read(MAX_RULE_BYTES + 1)) for file in files]
        names = import_banks(library, key, banks, replace=replace)
        return {"traditions": names}

    @app.post("/api/universes/{key}/naming/generate")
    def generate_names(key: str, data: NameRequest):
        return {"names": generate(library.load(key), data)}

    @app.post("/api/universes/{key}/nodes")
    def add(key: str, data: NodeInput):
        check_meta(data.meta)
        return library.add(key, data.title, data.kind, data.parent, data.text, data.meta)

    @app.patch("/api/universes/{key}/nodes/{node}")
    def update(key: str, node: str, data: Update):
        fields = data.model_dump(exclude_unset=True)
        for key_name in ("title", "kind", "meta", "archived"):
            if key_name in fields and fields[key_name] is None:
                raise StudioError("This field requires a value.")
        if data.meta is not None:
            current = library.node(library.load(key), node)["meta"]
            check_meta(data.meta, current)
            if (data.meta.get("canon", current.get("canon")) == CANON[0] and
                    not str(data.meta.get("source", current.get("source", "")) or "").strip()):
                raise StudioError("An established entry requires a source.")
        return library.update(key, node, fields, "parent" in fields or "before" in fields)

    @app.post("/api/universes/{key}/nodes/{node}/duplicate")
    def duplicate(key: str, node: str):
        return library.duplicate(key, node)

    @app.get("/api/universes/{key}/nodes/{node}/text")
    def document(key: str, node: str):
        return library.document(key, node)

    @app.put("/api/universes/{key}/nodes/{node}/text")
    def write(key: str, node: str, data: Document):
        return library.write(key, node, data.text, data.version, "Kept both versions after a disk change" if data.preserve else "")

    @app.get("/api/universes/{key}/nodes/{node}/history")
    def history(key: str, node: str):
        return library.versions(key, node)

    @app.post("/api/universes/{key}/nodes/{node}/history")
    def snapshot(key: str, node: str, data: Universe):
        with library.lock(key):
            doc = library.document(key, node)
            return library.snapshot(key, node, doc["text"], data.title, library.node(library.load(key), node)["meta"])

    @app.post("/api/universes/{key}/nodes/{node}/recovery")
    def recover_draft(key: str, node: str, data: Document):
        with library.lock(key):
            item = library.node(library.load(key), node)
            return library.snapshot(key, node, data.text, "Recovered browser draft", item["meta"])

    @app.get("/api/universes/{key}/nodes/{node}/history/{revision}")
    def version(key: str, node: str, revision: str):
        return library.version_text(key, node, revision)

    @app.post("/api/universes/{key}/nodes/{node}/history/{revision}/restore")
    def restore(key: str, node: str, revision: str, data: Document):
        content = library.version_text(key, node, revision)["text"]
        return library.write(key, node, content, data.version, "Before restoring a version")

    @app.post("/api/universes/{key}/categories")
    def category(key: str, data: Category):
        with library.lock(key):
            project = library.load(key)
            title = data.title.strip()
            if not title:
                raise StudioError("Give the category a name.")
            project["categories"][title] = list(dict.fromkeys(field.strip() for field in data.fields if field.strip()))
            library.save_manifest(project)
            return project

    @app.post("/api/universes/{key}/relationships")
    def add_relationship(key: str, data: Relationship):
        with library.lock(key):
            project = library.load(key)
            for endpoint in (data.source, data.target):
                if library.node(project, endpoint)["kind"] != "entry":
                    raise StudioError("Choose encyclopedia entries for both ends of a relationship.")
            if data.start is not None and data.end is not None and data.start > data.end:
                raise StudioError("The end must be after the start.")
            edge = data.model_dump(exclude={"source", "target"})
            edge.update({"id": uid(), "from": data.source, "to": data.target})
            project["relationships"].append(edge)
            library.save_manifest(project)
            return edge

    @app.delete("/api/universes/{key}/relationships/{edge}")
    def remove_relationship(key: str, edge: str):
        with library.lock(key):
            project = library.load(key)
            project["relationships"] = [row for row in project["relationships"] if row["id"] != edge]
            library.save_manifest(project)
        return {"ok": True}

    @app.get("/api/universes/{key}/search")
    def find(key: str, q: str = "", history: bool = False):
        return search(library, key, q[:500], history)

    @app.post("/api/universes/{key}/mentions")
    def recognize(key: str, data: Document):
        return mentions(library.load(key), data.text)

    @app.get("/api/universes/{key}/backlinks/{node}")
    def references(key: str, node: str):
        project = library.load(key)
        library.node(project, node)
        return backlinks(library, key, project, node)

    @app.post("/api/universes/{key}/replacement")
    def preview_replace(key: str, data: Replacement):
        pattern = re.compile(re.escape(data.find), 0 if data.case_sensitive else re.IGNORECASE)
        project = library.load(key)
        result = []
        for node in manuscript_nodes(project):
            doc = library.document(key, node["id"])
            text, count = pattern.subn(lambda _: data.replacement, doc["text"])
            if count:
                result.append({"id": node["id"], "title": node["title"], "count": count, "before": doc["text"],
                               "after": text, "version": doc["version"]})
        return result

    @app.get("/api/universes/{key}/summary")
    def summary(key: str):
        project = library.load(key)
        chapters = manuscript_nodes(project)
        total = 0
        recent = []
        for node in chapters:
            path = library.text_path(key, node["id"])
            total += word_count(library.document(key, node["id"])["text"])
            if path.exists():
                recent.append({"id": node["id"], "title": node["title"], "updated": path.stat().st_mtime})
        return {"words": total, "recent": sorted(recent, key=lambda x: x["updated"], reverse=True)[:8]}

    @app.get("/api/universes/{key}/backup")
    def backups(key: str):
        files = library.backups_for(key)
        return {"root": str(library.root), "backup_folder": str(library.backups / key), "mirror": os.getenv("TIROMA_BACKUP_MIRROR", ""),
                "drive": drive_status(library, key), "archives": files}

    @app.post("/api/universes/{key}/backup")
    def backup(key: str):
        file = library.archive(key)
        try:
            library.mirror(file)
        except OSError:
            logger.exception("Backup saved locally but its mirror failed")
            return {"name": file.name, "mirror_error": True}
        return {"name": file.name}

    @app.post("/api/universes/{key}/drive/connect")
    def sign_in(key: str):
        return connect_drive(library, key)

    @app.delete("/api/universes/{key}/drive")
    def sign_out(key: str):
        return disconnect_drive(library, key)

    @app.post("/api/universes/{key}/drive")
    def push_drive(key: str):
        return sync_now(library, key)

    @app.get("/api/universes/{key}/backup/{name}")
    def retrieve_backup(key: str, name: str):
        library.load(key)
        if not re.fullmatch(r"[0-9TZ-]+[0-9a-f-]{36}\.tiroma", name):
            raise StudioError("Backup not found.", 404)
        path = library.backups / key / name
        if not path.is_file():
            raise StudioError("Backup not found.", 404)
        return FileResponse(path, filename=name, media_type="application/zip")

    @app.post("/api/import")
    def import_files(files: list[UploadFile] = File(), paths: list[str] = Form(default=[]), title: str = Form(default="")):
        if len(files) > MAX_FILES or (paths and len(paths) != len(files)):
            raise StudioError("This import has too many files or invalid paths.", 413)
        with tempfile.TemporaryDirectory(prefix="tiroma-upload-") as temp:
            received = Path(temp)
            used = set()
            count = 0
            for index, file in enumerate(files):
                relative = safe_path(paths[index] if paths else (file.filename or "import.md"))
                if str(relative).casefold() in used:
                    raise StudioError("Two files have the same name.", 422)
                used.add(str(relative).casefold())
                path = received.joinpath(*relative.parts)
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as target:
                    while block := file.file.read(1024 * 1024):
                        count += len(block)
                        if count > MAX_BYTES:
                            raise StudioError("The import exceeds 256 MB.", 413)
                        target.write(block)
            source = path if len(files) == 1 and not paths else received
            project, messages = import_project(library, source, title)
        return {"project": {**project, "reference_names": reference_names(project)}, "messages": messages}

    @app.post("/api/universes/{key}/assets")
    def upload_asset(key: str, file: UploadFile = File()):
        library.load(key)
        name = safe_path(file.filename or "attachment").name
        content = file.file.read(32 * 1024 * 1024 + 1)
        if len(content) > 32 * 1024 * 1024:
            raise StudioError("Attachments are limited to 32 MB.", 413)
        path = f"{uid()}-{name}"
        with library.lock(key):
            atomic_write(library.folder(key) / "assets" / path, content)
        return {"path": path, "url": f"/api/universes/{key}/assets/{quote(path)}"}

    @app.get("/api/universes/{key}/{group}/{name:path}")
    def asset(key: str, group: Literal["assets", "original"], name: str):
        folder = library.folder(key) / ("assets" if group == "assets" else "imports/original")
        path = folder.joinpath(*safe_path(name).parts)
        if not path.is_file() or not path.resolve().is_relative_to(folder.resolve()):
            raise StudioError("File not found.", 404)
        media = mimetypes.guess_type(path.name)[0]
        if media in {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"}:
            return FileResponse(path, media_type=media)
        return FileResponse(path, filename=path.name, media_type="application/octet-stream")

    @app.post("/api/universes/{key}/export")
    def publish(key: str, data: Export):
        title, text = manuscript(library, key, data.selection, output=data.format)
        output = convert(text, data.format, data.title.strip() or title, data.author, data.toc, data.paper, library.folder(key))
        return Response(output, media_type=FORMATS[data.format], headers=download(f"{data.title.strip() or title}.{data.format}"))

    @app.get("/api/universes/{key}/preview")
    def preview(key: str, selection: str | None = None):
        title, text = manuscript(library, key, selection)
        return {"title": title, "text": text}

    @app.get("/api/universes/{key}/continuity")
    def continuity(key: str):
        project = library.load(key)
        results = []
        locations: dict[tuple[str, float], tuple[str, dict]] = {}
        for node in manuscript_nodes(project):
            meta = node["meta"]
            date, place = meta.get("story_order"), meta.get("location")
            if not isinstance(date, (float, int)) or not place:
                continue
            participants = {meta.get("pov") or "", *meta.get("present", [])} - {""}
            for person in participants:
                entry = project["nodes"].get(person)
                if not entry:
                    continue
                character = entry["meta"]
                for field, check, phrase in (
                    ("birth_order", lambda value: date < value, "before their birth"),
                    ("death_order", lambda value: date > value, "after their death"),
                ):
                    value = character.get(field)
                    if isinstance(value, (float, int)) and check(value):
                        results.append({"id": node["id"], "related": person, "text": f"{entry['title']} appears {phrase} in {node['title']}."})
                previous = locations.get((person, date))
                if previous and previous[0] != place:
                    results.append({"id": node["id"], "related": previous[1]["id"], "text": f"{entry['title']} has two locations at story date {date}."})
                locations[(person, date)] = (place, node)
        for node in project["nodes"].values():
            if node["kind"] == "thread" and not node["archived"] and node["meta"].get("status") != "Resolved":
                results.append({"id": node["id"], "text": f"The plot thread “{node['title']}” is open."})
        return results

    if (WEB / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="web-assets")

    @app.get("/THIRD_PARTY_NOTICES.txt")
    def licenses():
        path = WEB / "THIRD_PARTY_NOTICES.txt"
        if not path.exists():
            raise HTTPException(404)
        return FileResponse(path, media_type="text/plain")

    @app.get("/")
    def index():
        if not (WEB / "index.html").exists():
            raise HTTPException(503, "Build the writing interface with npm run build from the frontend folder.")
        return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})

    return app
