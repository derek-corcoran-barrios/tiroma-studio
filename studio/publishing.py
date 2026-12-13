"""Build ordered Markdown and convert it with locally installed tools."""
import base64
import json
import mimetypes
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from importlib.util import find_spec
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .indexing import LINKS, names
from .storage import Library, StudioError, manuscript_nodes

FORMATS = {
    "md": "text/markdown", "html": "text/html", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "epub": "application/epub+zip", "pdf": "application/pdf",
}
ASSET_IMAGE = re.compile(r"(!\[[^\]\n]*\]\()([^\s()]+)")
SUPPORTED_IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp"}

# Ignore Markdown code and existing wiki links while looking for legacy @ tags.
AT_REFERENCES = re.compile(
    r"^ {0,3}(?P<fence>(?P<fence_char>[`~])(?P=fence_char){2,})[^\r\n]*\r?\n"
    r"[\s\S]*?(?:^ {0,3}(?P=fence)(?P=fence_char)*[ \t]*(?=\r?$)|\Z)"
    r"|(?<!`)(?P<ticks>`+)(?!`)[\s\S]*?(?<!`)(?P=ticks)(?!`)"
    r"|\[\[[^\]\n]+\]\]"
    r"|(?<![\w./@\\:%+-])@(?P<handle>[\w-]+)(?![\w-]|\.\w)",
    re.MULTILINE,
)


def export_handles(project: dict) -> dict[str, str]:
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


def render_export_mentions(text: str, handles: dict[str, str]) -> str:
    if "@" not in text or not handles:
        return text

    def replace(match: re.Match) -> str:
        handle = match["handle"]
        title = handles.get(unicodedata.normalize("NFC", handle.casefold())) if handle else None
        return re.sub(r"([\\`*_\[\]<>])", r"\\\1", title) if title is not None else match[0]

    return AT_REFERENCES.sub(replace, text)


def export_image(node: dict, url: str) -> str:
    if url.startswith("/api/universes/"):
        match = re.fullmatch(r"/api/universes/[a-f0-9-]+/(assets|original)/(.+)", url)
        if match:
            return f"/{match[1]}/{match[2]}"
    if url.startswith("assets/"):
        return "/" + url
    source = node["meta"].get("import_path")
    if source and not re.match(r"^(?:/|[A-Za-z][A-Za-z0-9+.-]*:)", url):
        return f"/original/{str(Path(source).parent).replace(chr(92), '/')}/{url}"
    return url


def manuscript(library: Library, universe: str, selection: str | None, *, output: str = "preview") -> tuple[str, str]:
    project = library.load(universe)
    chosen = library.node(project, selection) if selection else None
    toc = manuscript_nodes(project, selection)
    if chosen:
        toc.insert(0, chosen)
    title = chosen["title"] if chosen else project["title"]
    chapters = []
    handles = export_handles(project)
    for node in toc:
        if node is not chosen and node["meta"].get("include_in_export") is False:
            continue
        text = library.document(universe, node["id"])["text"]
        text = render_export_mentions(text, handles)
        text = LINKS.sub(lambda m: m[0].split("|", 1)[-1][:-2] if "|" in m[0] else
                         project["nodes"].get(m[1], {}).get("title", m[1]), text)
        if text.strip():
            if not re.match(r"^\s*#{1,6}\s+", text):
                level = 2 if node["kind"] in {"scene", "section"} else 1
                text = "#" * level + " " + node["title"].replace("\n", " ") + "\n\n" + text
            if output not in {"md", "preview"}:
                text = ASSET_IMAGE.sub(lambda match: match[1] + export_image(node, match[2]), text)
            elif output == "preview":
                def preview_image(match: re.Match) -> str:
                    url = export_image(node, match[2])
                    if url.startswith(("/assets/", "/original/")):
                        url = f"/api/universes/{universe}" + url
                    return match[1] + url

                text = ASSET_IMAGE.sub(preview_image, text)
            chapters.append(text.rstrip())
    return title, "\n\n".join(chapters) + "\n" if chapters else ""


def stage_images(value, asset_root: Path, directory: Path, format: str) -> None:
    if isinstance(value, list):
        for child in value:
            stage_images(child, asset_root, directory, format)
    if not isinstance(value, dict):
        return
    if value.get("t") == "Image":
        _, alt, target = value["c"]
        url = target[0]
        path = unquote(urlsplit(url).path) if url.startswith(("/assets/", "/original/")) else ""
        candidates = {
            "/assets/": asset_root / "assets",
            "/original/": asset_root / "imports" / "original",
        }
        for prefix, root in candidates.items():
            if not url.startswith(prefix):
                continue
            source = (root / path[len(prefix):]).resolve()
            if source.is_relative_to(root.resolve()) and source.is_file() and source.suffix.lower() in SUPPORTED_IMAGES:
                if format == "html":
                    media = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
                    target[0] = f"data:{media};base64," + base64.b64encode(source.read_bytes()).decode()
                    return
                if format != "pdf" or source.suffix.lower() in {".png", ".jpg", ".jpeg"}:
                    destination = directory / f"image-{len(list(directory.glob('image-*')))}{source.suffix}"
                    shutil.copyfile(source, destination)
                    target[0] = destination.name
                    return
        value.update(t="Span", c=[["", [], []], alt])
    for child in value.values():
        stage_images(child, asset_root, directory, format)


def convert(text: str, format: str, title: str, author: str, toc: bool, paper: str, asset_root: Path) -> bytes:
    if format == "md":
        return text.encode()
    if not shutil.which("pandoc"):
        raise StudioError("Install Pandoc to generate this export format.", 503)
    if format == "pdf":
        if find_spec("typst") is None:
            raise StudioError("Install Tiróma Studio’s PDF dependency to generate PDF files.", 503)
        try:
            supported = subprocess.check_output(["pandoc", "--list-output-formats"], timeout=8).splitlines()
        except (OSError, subprocess.SubprocessError) as error:
            raise StudioError("Pandoc is unavailable for PDF export.", 503) from error
        if b"typst" not in supported:
            raise StudioError("PDF export requires Pandoc 3.1 or later. Print preview also offers a PDF from your browser.", 503)
    with tempfile.TemporaryDirectory(prefix="tiroma-export-") as directory_name:
        directory = Path(directory_name)
        output = directory / f"manuscript.{format}"
        rendered = directory / "manuscript.typ" if format == "pdf" else output
        target = "typst" if format == "pdf" else format
        args = ["pandoc", "--from", "json", "--to", target, "--standalone",
                "--metadata", "title=" + title, "--metadata", "author=" + author, "--output", str(rendered)]
        if format == "pdf":
            page_name = "us-letter" if paper == "letter" else "a4"
            args.extend(["--variable", f"papersize={page_name}", "--variable", "mainfont=Libertinus Serif"])
        if toc:
            args.append("--toc")
        try:
            # Package-manager builds of Pandoc need filesystem access to their
            # installed Word and EPUB stylesheets. Give the writer a sanitized AST
            # and only stage checked project-owned image paths in the working directory.
            parsed = subprocess.run(
                ["pandoc", "--sandbox", "--from", "markdown-raw_html-raw_tex-raw_attribute-yaml_metadata_block-citations",
                 "--to", "json"],
                cwd=directory, input=text.encode(), check=True, capture_output=True, timeout=30,
            )
            document = json.loads(parsed.stdout)
            document["meta"] = {}
            stage_images(document["blocks"], asset_root, directory, format)
            subprocess.run(args, cwd=directory, input=json.dumps(document).encode(), check=True,
                           capture_output=True, timeout=90)
            if format == "pdf":
                # Compile inside the temporary export directory with a bounded lifetime.
                subprocess.run([
                    sys.executable, "-c",
                    "import sys, typst; typst.compile(sys.argv[1], output=sys.argv[2], root=sys.argv[3], format='pdf')",
                    str(rendered), str(output), str(directory),
                ], cwd=directory, check=True, capture_output=True, timeout=90)
            return output.read_bytes()
        except (subprocess.SubprocessError, FileNotFoundError) as error:
            raise StudioError(f"Tiróma Studio could not create the {format.upper()} export.", 422) from error
