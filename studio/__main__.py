"""Launch or import a project from a terminal."""
import argparse
import http.client
import json
import os
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from .api import create_app
from .importing import import_project
from .storage import Library, StudioError, data_home


def open_library(host: str, port: int, root: Path) -> bool:
    connection = http.client.HTTPConnection(host, port, timeout=1)
    try:
        connection.request("GET", "/api/status")
        response = connection.getresponse()
        if response.status != 200:
            return False
        status = json.loads(response.read(4096))
        if status != {"application": "Tiróma Studio", "library": str(root)}:
            return False
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        connection.close()
    address = f"[{host}]" if ":" in host else host
    webbrowser.open(f"http://{address}:{port}/")
    return True


def main() -> None:
    parser = argparse.ArgumentParser(prog="tiroma")
    parser.add_argument("--home", type=Path, default=data_home())
    parser.add_argument("--mirror", type=Path, help="Copy completed backups to this folder")
    parser.add_argument("--drive", help="Copy backups to a configured rclone remote, for example gdrive:Tiroma")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Open the local workspace in your browser")
    parser.add_argument("--empty", action="store_true", help="Start without installing the sample universe")
    parser.add_argument("--import-project", type=Path, help="Import a project folder or archive and exit")
    parser.add_argument("--title", default="", help="Optional title for the imported universe")
    args = parser.parse_args()
    if args.mirror:
        os.environ["TIROMA_BACKUP_MIRROR"] = str(args.mirror.resolve())
    if args.drive:
        os.environ["TIROMA_DRIVE_REMOTE"] = args.drive
    if args.import_project:
        try:
            project, messages = import_project(Library(args.home), args.import_project.resolve(), args.title)
        except StudioError as error:
            parser.exit(1, f"{error}\n")
        print(f"Imported {project['title']} ({project['id']})")
        for message in messages:
            print(message)
        return
    root = args.home.resolve()
    if args.open:
        browser_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(args.host, args.host)
        if open_library(browser_host, args.port, root):
            return

        def open_when_ready() -> None:
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if open_library(browser_host, args.port, root):
                    return
                time.sleep(0.2)

        threading.Thread(target=open_when_ready, daemon=True).start()
    uvicorn.run(create_app(root, sample=not args.empty), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
