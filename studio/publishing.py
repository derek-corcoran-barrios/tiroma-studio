"""Build ordered Markdown and convert it with locally installed tools."""
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .indexing import LINKS
from .storage import Library, StudioError, manuscript_nodes

FORMATS = {
    "md": "text/markdown", "html": "text/html", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "epub": "application/epub+zip", "pdf": "application/pdf",
}


def manuscript(library: Library, universe: str, selection: str | None) -> tuple[str, str]:
    project = library.load(universe)
    chosen = library.node(project, selection) if selection else None
    toc = manuscript_nodes(project, selection)
    if chosen:
        toc.insert(0, chosen)
    title = chosen["title"] if chosen else project["title"]
    chapters = []
    for node in toc:
        text = library.document(universe, node["id"])["text"]
        text = LINKS.sub(lambda m: m[0].split("|", 1)[-1][:-2] if "|" in m[0] else
                         project["nodes"].get(m[1], {}).get("title", m[1]), text)
        if text.strip():
            if not re.match(r"^\s*#{1,6}\s+", text):
                level = 2 if node["kind"] in {"scene", "section"} else 1
                text = "#" * level + " " + node["title"].replace("\n", " ") + "\n\n" + text
            chapters.append(text.rstrip())
    return title, "\n\n".join(chapters) + "\n" if chapters else ""


def convert(text: str, format: str, title: str, author: str, toc: bool, paper: str) -> bytes:
    if format == "md":
        return text.encode()
    if not shutil.which("pandoc"):
        raise StudioError("Install Pandoc to generate this export format.", 503)
    if format == "pdf" and not shutil.which("pdflatex"):
        raise StudioError("PDF export needs Pandoc and pdflatex. The export preview can also be printed to PDF in your browser.", 503)
    with tempfile.TemporaryDirectory(prefix="tiroma-export-") as directory:
        output = Path(directory) / f"manuscript.{format}"
        target = "latex" if format == "pdf" else format
        args = ["pandoc", "--from", "markdown-raw_html-raw_tex", "--to", target, "--standalone",
                "--metadata", "title=" + title, "--metadata", "author=" + author, "--output", str(output)]
        if format != "pdf":
            args.append("--sandbox")
        else:
            # LaTeX accepts neither raw TeX nor user-chosen image files from this local export.
            text = re.sub(r"!\[[^\]\n]*\]\([^\n]*?\)", "", text)
            args.extend(["--pdf-engine=pdflatex", "--variable", f"papersize={paper}"])
        if toc:
            args.append("--toc")
        try:
            subprocess.run(args, cwd=directory, input=text.encode(), check=True, capture_output=True, timeout=90)
            return output.read_bytes()
        except (subprocess.SubprocessError, FileNotFoundError) as error:
            raise StudioError(f"Pandoc could not create the {format.upper()} export.", 422) from error
