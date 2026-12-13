"""Launch or import a project from a terminal."""
import argparse
import os
from pathlib import Path

import uvicorn

from .api import create_app
from .importing import import_project
from .storage import Library, StudioError, data_home


def main() -> None:
    parser = argparse.ArgumentParser(prog="tiroma")
    parser.add_argument("--home", type=Path, default=data_home())
    parser.add_argument("--mirror", type=Path, help="Copy completed backups to this folder")
    parser.add_argument("--drive", help="Copy backups to a configured rclone remote, for example gdrive:Tiroma")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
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
    uvicorn.run(create_app(args.home, sample=not args.empty), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
