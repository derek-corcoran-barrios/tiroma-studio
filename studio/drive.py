"""Optional copy of completed archives through a user-configured rclone remote."""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess

from filelock import FileLock

from .storage import Library, StudioError, now, read_json, write_json

REMOTE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_ .-]*:[^\r\n]*")


def drive_target() -> str:
    return os.environ.get("TIROMA_DRIVE_REMOTE", "").strip()


def drive_status(library: Library, key: str) -> dict:
    target = drive_target()
    path = library.cache / f"{key}.drive.json"
    previous = read_json(path) if path.is_file() else {}
    target_hash = hashlib.sha256(target.encode()).hexdigest()
    if previous.get("target_hash") != target_hash:
        previous = {}
    return {"target": target, "last_success": previous.get("last_success"), "last_error": previous.get("last_error")}


def copy_backups(library: Library, key: str, *, force: bool = False) -> dict:
    target = drive_target()
    if not target:
        return drive_status(library, key)
    if not REMOTE.fullmatch(target):
        raise StudioError("Set the Drive destination to an rclone remote such as gdrive:Tiroma Backups.")
    executable = shutil.which("rclone")
    path = library.cache / f"{key}.drive.json"
    key_hash = hashlib.sha256(target.encode()).hexdigest()
    with FileLock(library.cache / f"{key}.drive.lock", timeout=150):
        previous = read_json(path) if path.is_file() else {}
        if previous.get("target_hash") != key_hash:
            previous = {}
        files = library.backups_for(key)
        latest = files[0]["name"] if files else ""
        if not latest or (not force and latest == previous.get("latest_archived") and not previous.get("last_error")):
            return drive_status(library, key)
        remote, folder = target.split(":", 1)
        destination = remote + ":" + "/".join(part for part in (folder.rstrip("/"), key) if part)
        details = {"target_hash": key_hash, "last_success": previous.get("last_success"), "last_error": ""}
        if executable is None:
            details["last_error"] = "rclone is unavailable. Local backups are still being saved."
        else:
            try:
                subprocess.run([
                    executable, "copy", "--immutable", "--checksum", "--include", "*.tiroma",
                    "--retries", "1", "--contimeout", "10s", "--timeout", "30s",
                    str(library.backups / key), destination,
                ], check=True, timeout=120, stdin=subprocess.DEVNULL, capture_output=True)
                details["last_success"] = now()
                details["latest_archived"] = latest
            except (OSError, subprocess.SubprocessError):
                details["last_error"] = "Drive backup copy failed. Check the rclone connection and try again."
        write_json(path, details)
    return drive_status(library, key)
