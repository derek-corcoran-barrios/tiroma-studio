"""Non-destructive imports with an inspectable copy of original project files."""
from __future__ import annotations

import csv
import io
import json
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

from .storage import Library, StudioError, atomic_write, fresh_manifest, insert_node, read_json, uid, validate_manifest

MAX_BYTES = 256 * 1024 * 1024
MAX_FILES = 12000
MARKDOWN = {".md", ".markdown", ".txt"}
PANDOC_INPUTS = {".docx": "docx", ".epub": "epub", ".html": "html", ".htm": "html"}
INK_CATEGORIES = {
    "characters": "Characters", "locations": "Places", "lore": "Lore",
    "factions": "Factions and organizations",
}
CACHE_DIRS = {".git", ".writing-app", "__MACOSX"}
DRAFT_STATUS = {"planned": "Outline", "draft": "Draft", "revising": "Revising", "final": "Final", "cut": "Cut"}


def safe_path(name: str) -> PurePosixPath:
    parts = name.rstrip("/").split("/")
    if not name or "\\" in name or any(
        part in {"", ".", ".."} or any(ord(char) < 32 or char in ':*?"<>|' for char in part)
        or part.endswith((".", " "))
        or part.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
        for part in parts
    ):
        raise StudioError("The import contains an unsupported file path.", 422)
    return PurePosixPath(*parts)


def unpack(file: Path, destination: Path) -> None:
    try:
        with zipfile.ZipFile(file) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_FILES or sum(x.file_size for x in entries) > MAX_BYTES:
                raise StudioError("The expanded project exceeds the import limit of 256 MB.", 413)
            seen = set()
            for item in entries:
                rel = safe_path(item.filename)
                if set(rel.parts) & CACHE_DIRS:
                    continue
                if stat.S_ISLNK(item.external_attr >> 16) or str(rel).casefold() in seen:
                    raise StudioError("The archive contains a duplicate path or symbolic link.", 422)
                seen.add(str(rel).casefold())
                if not item.is_dir():
                    path = destination.joinpath(*rel.parts)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(item) as source, path.open("xb") as target:
                        shutil.copyfileobj(source, target)
    except (zipfile.BadZipFile, RuntimeError, FileExistsError, NotADirectoryError) as error:
        raise StudioError("This project archive could not be opened.", 422) from error


def maybe_json(path: Path) -> dict:
    try:
        source = read_json(path)
        return source if isinstance(source, dict) else {}
    except (ValueError, OSError):
        return {}


def human_title(path: Path) -> str:
    return re.sub(r"^\d+[ _.-]+", "", path.stem).replace("-", " ").replace("_", " ").strip().capitalize() or path.stem


def text_title(path: Path, text: str) -> str:
    match = re.match(r"\s*#{1,2}\s+(.+?)\s*#*\s*(?:\n|$)", text)
    return match[1] if match else human_title(path)


def sort_path(path: Path) -> list:
    return [int(piece) if piece.isdigit() else piece.casefold() for piece in re.split(r"(\d+)", path.as_posix())]


def headings(text: str) -> list[tuple[int, str]]:
    result = []
    offset = 0
    fence = None
    for line in text.splitlines(keepends=True):
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if marker:
            chars = marker[1]
            if fence is None:
                fence = chars
            elif chars[0] == fence[0] and len(chars) >= len(fence) and not line[marker.end():].strip():
                fence = None
        elif fence is None:
            match = re.match(r"^ {0,3}#\s+(.+?)\s*#*\s*$", line)
            if match:
                result.append((offset, match[1]))
        offset += len(line)
    return result


def named(data: dict, *keys: str) -> str | None:
    return next((data[key] for key in keys if isinstance(data.get(key), str) and data[key].strip()), None)


def strings(values) -> list[str]:
    return [value for value in values if isinstance(value, str)] if isinstance(values, list) else []


def objects(values) -> list[dict]:
    return [value for value in values if isinstance(value, dict)] if isinstance(values, list) else []


def chapter_metadata(path: Path, chapters: list[dict]) -> dict:
    filename = {path.name.casefold(), path.stem.casefold()}
    for entry in chapters:
        for field in ("file", "filename", "path", "slug", "id"):
            value = named(entry, field)
            if value and PurePosixPath(value).name.casefold() in filename:
                return entry
    prefix = re.match(r"^(\d+)[ _.-]+", path.stem)
    if prefix:
        same_order = [chapter for chapter in chapters if str(chapter.get("order")) == str(int(prefix[1]))]
        if len(same_order) == 1:
            return same_order[0]
    return {}


def import_project(library: Library, source: Path, title: str = "", *, new_copy: bool = True) -> tuple[dict, list[str]]:
    with tempfile.TemporaryDirectory(prefix=".tiroma-tmp-", dir=library.projects) as work:
        building = Path(work) / "universe"
        original = building / "imports" / "original"
        original.mkdir(parents=True)
        suffix = source.suffix.lower()
        single_name = None
        if source.is_dir():
            total = count = 0
            for path in source.rglob("*"):
                rel = path.relative_to(source)
                if set(rel.parts) & CACHE_DIRS or path.is_symlink() or not path.is_file():
                    continue
                safe_path(rel.as_posix())
                total += path.stat().st_size
                count += 1
                if count > MAX_FILES or total > MAX_BYTES:
                    raise StudioError("The project folder exceeds the import limit.", 413)
                dest = original / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
        elif suffix in {".zip", ".inkspine", ".tiroma"}:
            unpack(source, original)
        elif suffix in MARKDOWN | PANDOC_INPUTS.keys() | {".csv", ".json"}:
            single_name = safe_path(source.name)
            shutil.copyfile(source, original / single_name)
        else:
            raise StudioError("Choose an InkSpine or Tiróma archive, project folder, or supported document.")
        root = original
        while not (root / "universe.json").is_file() and not (root / ".inkspine").is_dir():
            children = list(root.iterdir())
            if len(children) != 1 or not children[0].is_dir():
                break
            root = children[0]
        if (root / "universe.json").is_file():
            try:
                project = read_json(root / "universe.json")
                validate_manifest(project)
            except (KeyError, ValueError, TypeError) as error:
                raise StudioError("The Tiróma archive has invalid metadata.", 422) from error
            if new_copy:
                project["id"] = uid()
                project["title"] = title.strip() or project["title"] + " (restored)"
            elif title:
                project["title"] = title
            library.publish(root, project)
            return project, ["Restored as a local universe."]
        series_json = maybe_json(root / ".inkspine" / "series.json")
        project = fresh_manifest(title or named(series_json, "title", "name") or human_title(root if source.is_dir() else source))
        recognized: set[Path] = set()
        messages = []

        def item(path: Path, kind: str, parent: str | None, meta: dict | None = None, label: str | None = None) -> dict:
            try:
                data = path.read_bytes()
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError as error:
                raise StudioError(f"{path.name} is not valid UTF-8.", 422) from error
            data = text.encode("utf-8")
            recognized.add(path)
            fields = {**(meta or {}), "import_path": path.relative_to(original).as_posix()}
            node = insert_node(project, label or text_title(path, text), kind, parent, fields)
            atomic_write(building / "text" / f"{node['id']}.md", data)
            return node

        series = None
        if (root / "books").is_dir() or (root / "manuscript").is_dir():
            source_metadata = root / ".inkspine"
            entries = {}
            outgoing = []
            for folder, category in INK_CATEGORIES.items():
                for path in sorted((root / folder).rglob("*.md"), key=sort_path):
                    info = maybe_json(source_metadata / folder / path.relative_to(root / folder).with_suffix(".json"))
                    aliases = info.get("aliases", info.get("alternativeNames", []))
                    project["categories"].setdefault(category, [])
                    entry = item(path, "entry", None, {
                        "category": category, "inkspine": info,
                        "aliases": strings(aliases), "tags": strings(info.get("tags")),
                        "summary": named(info, "description"),
                    }, named(info, "name", "title"))
                    for name in {path.stem, entry["title"], named(info, "slug"), *entry["meta"]["aliases"]} - {None}:
                        entries.setdefault((folder, name.casefold()), set()).add(entry["id"])
                    outgoing.append((folder, entry, info))

            def resolve(name: str | None, folder: str | None = None) -> str | None:
                if not name:
                    return None
                if folder:
                    matches = entries.get((folder, name.casefold()), set())
                else:
                    matches = set().union(*(ids for (_, label), ids in entries.items() if label == name.casefold()))
                return next(iter(matches)) if len(matches) == 1 else None

            seen_edges = set()

            def relate(source_id: str | None, target_id: str | None, kind: str) -> None:
                identity = (source_id, target_id, kind.casefold())
                if source_id and target_id and source_id != target_id and identity not in seen_edges:
                    seen_edges.add(identity)
                    project["relationships"].append({"id": uid(), "from": source_id, "to": target_id, "type": kind,
                                                     "directed": True, "start": None, "end": None, "book": "", "culture": ""})

            for folder, entry, info in outgoing:
                for edge in objects(info.get("relationships")):
                    target = resolve(named(edge, "target_slug", "target_name"))
                    relate(entry["id"], target, named(edge, "kind", "type") or "Related to")
                if folder == "factions":
                    for member in objects(info.get("members")):
                        relate(resolve(named(member, "slug")), entry["id"], "Member of")

            series = insert_node(project, project["title"], "series", None, {"inkspine": series_json})
            manuscript_roots = sorted((root / "books").iterdir(), key=sort_path) if (root / "books").is_dir() else [root]
            source_chapters = {}
            for book_dir in manuscript_roots:
                if not book_dir.is_dir():
                    continue
                metadata = maybe_json(source_metadata / "books" / book_dir.name / "book.json")
                book = insert_node(project, named(metadata, "title", "name") or human_title(book_dir), "book", series["id"],
                                   {"inkspine": metadata, "goal": metadata.get("target_word_count")})
                for name in ("front-matter", "manuscript", "back-matter"):
                    division = book
                    folder = book_dir / name
                    paths = sorted((p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in MARKDOWN), key=sort_path)
                    if paths and name != "manuscript":
                        division = insert_node(project, name.replace("-", " ").title(), "part", book["id"])
                    chapter_meta = metadata.get("chapters" if name == "manuscript" else name.replace("-", "_"), [])
                    if isinstance(chapter_meta, dict):
                        chapter_meta = [{"file": key, **value} for key, value in chapter_meta.items() if isinstance(value, dict)]
                    chapter_meta = objects(chapter_meta)
                    for path in paths:
                        info = chapter_metadata(path, chapter_meta)
                        pov = named(info, "pov")
                        locations = [place for row in strings(info.get("cast_locations")) if (place := resolve(row, "locations"))]
                        people = [person for row in strings(info.get("cast_characters")) if (person := resolve(row, "characters"))]
                        fields = {"inkspine": info, "synopsis": named(info, "summary", "synopsis"),
                                  "notes": named(info, "notes"), "purpose": named(info, "goal"),
                                  "status": DRAFT_STATUS.get(named(info, "status"), named(info, "status")),
                                  "pov": resolve(pov, "characters") or pov, "present": people,
                                  "goal": info.get("target_word_count"), "location": locations[0] if locations else None,
                                  "date": " · ".join(str(info[key]) for key in ("story_time_day", "story_time_time") if info.get(key) is not None),
                                  "include_in_export": info.get("include_in_export", True)}
                        node = item(path, "chapter" if name == "manuscript" else "section", division["id"], fields, named(info, "title"))
                        if info.get("status") == "cut":
                            node["archived"] = True
                        if info.get("id"):
                            source_chapters.setdefault((book_dir.name, str(info["id"])), []).append(node["id"])

            for path in sorted((source_metadata / "arcs").glob("*.json"), key=sort_path):
                info = maybe_json(path)
                label = named(info, "title", "name") or human_title(path)
                beats = objects(info.get("beats"))
                thread = insert_node(project, label, "thread", None, {
                    "status": "Resolved" if info.get("status") in {"resolved", "complete", "completed"} else "Open",
                    "inkspine": info,
                })
                details = [named(beat, "title", "name") for beat in beats]
                if any(details):
                    atomic_write(building / "text" / f"{thread['id']}.md", "\n".join(f"- {line}" for line in details if line).encode())
                for beat in beats:
                    place = beat.get("placement")
                    if not isinstance(place, dict):
                        continue
                    chapter_key = named(place, "chapter_id")
                    candidates = source_chapters.get((named(place, "book_id"), chapter_key), [])
                    if not candidates and chapter_key:
                        candidates = [chapter for (_, stored), ids in source_chapters.items() if stored == chapter_key for chapter in ids]
                    if len(candidates) == 1:
                        scene_fields = project["nodes"][candidates[0]]["meta"]
                        linked = scene_fields.setdefault("threads", [])
                        if thread["id"] not in linked:
                            linked.append(thread["id"])

            for folder in ("ideas", "notes"):
                for path in sorted((root / folder).rglob("*.md"), key=sort_path):
                    info = maybe_json(source_metadata / folder / path.relative_to(root / folder).with_suffix(".json"))
                    item(path, "task" if info.get("todo") else "note", None,
                         {"inbox": True, "done": bool(info.get("done")), "inkspine": info}, named(info, "title"))
            messages.append("InkSpine chapters and worldbuilding are ready to edit. Source files, images, and sidecars are preserved in imports/original.")
        text_files = sorted((p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in MARKDOWN
                             and p not in recognized and not any(part.startswith(".") for part in p.relative_to(root).parts)), key=sort_path)
        if text_files and series:
            for path in text_files:
                item(path, "note", None, {"inbox": True})
        elif text_files:
            book = insert_node(project, project["title"], "book", None)
            for path in text_files:
                if len(text_files) == 1:
                    try:
                        parts = headings(path.read_bytes().decode("utf-8-sig"))
                    except UnicodeDecodeError as error:
                        raise StudioError("Markdown imports must use UTF-8.", 422) from error
                    if len(parts) >= 2:
                        text = path.read_bytes().decode("utf-8-sig")
                        offsets = [offset for offset, _ in parts] + [len(text)]
                        for i, (_, label) in enumerate(parts):
                            node = insert_node(project, label, "chapter", book["id"], {"import_path": path.relative_to(original).as_posix()})
                            start = offsets[i] if i else 0
                            atomic_write(building / "text" / f"{node['id']}.md", text[start:offsets[i+1]].encode())
                        continue
                item(path, "chapter", book["id"])
        elif not series and single_name and suffix in PANDOC_INPUTS:
            try:
                converted = subprocess.run(
                    ["pandoc", "--sandbox", "--from", PANDOC_INPUTS[suffix], "--to", "markdown", source.name],
                    cwd=source.parent, check=True, capture_output=True, timeout=60,
                ).stdout.decode()
            except FileNotFoundError as error:
                raise StudioError("Install Pandoc to import this document format.") from error
            except (subprocess.SubprocessError, UnicodeError) as error:
                raise StudioError("Pandoc could not convert this document.", 422) from error
            book = insert_node(project, project["title"], "book", None)
            parts = headings(converted) or [(0, project["title"])]
            for index, (_, label) in enumerate(parts):
                start, end = parts[index][0] if index else 0, parts[index+1][0] if index+1 < len(parts) else len(converted)
                node = insert_node(project, label, "chapter", book["id"])
                atomic_write(building / "text" / f"{node['id']}.md", converted[start:end].encode())
        elif not series and single_name and suffix in {".csv", ".json"}:
            try:
                raw = source.read_text(encoding="utf-8-sig")
                rows = list(csv.DictReader(io.StringIO(raw))) if suffix == ".csv" else json.loads(raw)
                if isinstance(rows, dict):
                    rows = rows.get("entries", [rows])
                if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
                    raise ValueError()
                for row in rows:
                    name = str(row.get("title", row.get("name", "Imported entry")))
                    category = str(row.get("category") or "Imported entries")
                    project["categories"].setdefault(category, [])
                    node = insert_node(project, name, "entry", None, {"category": category, "source_fields": row})
                    atomic_write(building / "text" / f"{node['id']}.md", str(row.get("description", row.get("text", ""))).encode())
            except (ValueError, UnicodeError, csv.Error) as error:
                raise StudioError("Use CSV records or a JSON array of entry objects.", 422) from error
        if not project["nodes"]:
            raise StudioError("No compatible manuscript or worldbuilding files were found.", 422)
        library.publish(building, project)
        return project, messages
