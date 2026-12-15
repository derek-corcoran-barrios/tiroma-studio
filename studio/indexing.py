"""SQLite is disposable. Markdown and the portable manifest are authoritative."""
import json
import re
import sqlite3
import unicodedata
from contextlib import closing
from pathlib import Path

from .storage import Library, digest

LINKS = re.compile(r"\[\[([a-f0-9-]{36})(?:\|[^\]\n]+)?\]\]")


def names(project: dict) -> dict[str, list[dict]]:
    terms: dict[str, list[dict]] = {}
    for entry in project["nodes"].values():
        if entry["kind"] != "entry" or entry["archived"]:
            continue
        for term in {label.strip().casefold() for label in [entry["title"], *entry["meta"].get("aliases", [])] if label.strip()}:
            terms.setdefault(term, []).append(entry)
    return terms


def reference_names(project: dict) -> dict[str, str]:
    candidates: dict[str, dict[str, str]] = {}
    for term, entries in names(project).items():
        for entry in entries:
            imported = entry["meta"].get("inkspine")
            slug = imported.get("slug") if isinstance(imported, dict) else None
            for label in (term, slug):
                if isinstance(label, str):
                    handle = re.sub(r"[^\w-]+", "-", unicodedata.normalize("NFC", label.casefold())).strip("-")
                    if handle:
                        candidates.setdefault(handle, {})[entry["id"]] = entry["title"]
    return {handle: next(iter(matches.values())) for handle, matches in candidates.items() if len(matches) == 1}


def mentions(project: dict, text: str, terms: dict | None = None) -> list[dict]:
    terms = names(project) if terms is None else terms
    results = []
    explicit = re.compile(r"\[\[([^\]\n]+)\]\]")
    spans = []
    for match in explicit.finditer(text):
        lookup = match[1].split("|", 1)[0]
        entry = project["nodes"].get(lookup)
        candidates = [entry] if entry and entry["kind"] == "entry" else terms.get(lookup.casefold(), [])
        if candidates:
            results.append({"term": match[0], "start": match.start(), "end": match.end(), "ids": [x["id"] for x in candidates]})
        spans.append(match.span())
    if terms:
        pattern = re.compile(r"(?<!\w)(?:" + "|".join(re.escape(term) for term in sorted(terms, key=len, reverse=True)) + r")(?!\w)", re.IGNORECASE)
        for match in pattern.finditer(text):
            if any(start <= match.start() < end for start, end in spans):
                continue
            candidates = terms.get(match[0].casefold(), [])
            if candidates:
                results.append({"term": match[0], "start": match.start(), "end": match.end(), "ids": [x["id"] for x in candidates]})
    return sorted(results, key=lambda match: match["start"])


def backlinks(library: Library, universe: str, project: dict, key: str) -> list[dict]:
    terms = names(project)
    result = []
    for node in project["nodes"].values():
        if node["id"] == key or node["archived"]:
            continue
        text = library.document(universe, node["id"])["text"]
        for mention in mentions(project, text, terms):
            if mention["ids"] == [key]:
                line = text.count("\n", 0, mention["start"]) + 1
                left, right = text.rfind("\n", 0, mention["start"]) + 1, text.find("\n", mention["end"])
                excerpt = text[left:right if right != -1 else len(text)]
                result.append({"id": node["id"], "title": node["title"], "line": line, "excerpt": excerpt[:220]})
    return result


def search(library: Library, universe: str, query: str, include_history: bool) -> list[dict]:
    project = library.load(universe)
    words = re.findall(r"[^\W_]+", query, re.UNICODE)[:24]
    if not words:
        return []
    with closing(sqlite3.connect(library.cache / "search.sqlite3", timeout=15)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version == 0:
            for statement in (Path(__file__).parent / "migrations" / "001.sql").read_text().split(";"):
                if statement.strip():
                    db.execute(statement)
        elif version != 1:
            raise RuntimeError("The search cache requires a different version of Tiróma Studio.")
        indexed = dict(db.execute("SELECT id, checksum FROM documents WHERE universe=?", (universe,)))
        current = set()
        for node in project["nodes"].values():
            key = node["id"]
            if node["archived"]:
                continue
            doc = library.document(universe, key)
            terms = json.dumps(node["meta"], ensure_ascii=False)
            checksum = digest((doc["version"] + node["title"] + terms).encode())
            current.add(key)
            if indexed.get(key) == checksum:
                continue
            db.execute("DELETE FROM documents_fts WHERE universe=? AND id=?", (universe, key))
            db.execute("INSERT OR REPLACE INTO documents VALUES (?,?,?,?,?)", (universe, key, node["kind"], node["title"], checksum))
            db.execute("INSERT INTO documents_fts VALUES (?,?,?,?,?)", (universe, key, node["title"], doc["text"], terms))
        for key in indexed.keys() - current:
            db.execute("DELETE FROM documents WHERE universe=? AND id=?", (universe, key))
            db.execute("DELETE FROM documents_fts WHERE universe=? AND id=?", (universe, key))
        match = " AND ".join(f'"{word}"*' for word in words)
        result = [{"id": key, "title": title, "excerpt": preview} for key, title, preview in db.execute(
            "SELECT id, title, snippet(documents_fts, -1, '', '', '…', 18) "
            "FROM documents_fts WHERE documents_fts MATCH ? AND universe=? ORDER BY bm25(documents_fts) LIMIT 70",
            (match, universe),
        )]
    if include_history:
        for node in project["nodes"].values():
            for revision in library.versions(universe, node["id"]):
                text = library.version_text(universe, node["id"], revision["id"])["text"]
                if all(word.casefold() in text.casefold() for word in words):
                    offset = max(0, text.casefold().find(words[0].casefold()) - 45)
                    result.append({"id": node["id"], "title": node["title"], "excerpt": text[offset:offset+150],
                                   "revision": revision["id"], "label": revision["label"]})
                    if len(result) >= 100:
                        return result
    return result
