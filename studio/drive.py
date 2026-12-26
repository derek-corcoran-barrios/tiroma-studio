"""On-demand Google Drive uploads and optional background rclone copies."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from filelock import FileLock, Timeout

from .storage import Library, StudioError, now, read_json, write_json

REMOTE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_ .-]*:[^\r\n]*")


def drive_target() -> str:
    return os.environ.get("TIROMA_DRIVE_REMOTE", "").strip()


def rclone_path() -> str | None:
    executable = "rclone.exe" if os.name == "nt" else "rclone"
    if not sys.executable:
        return None
    local = Path(sys.executable).with_name(executable)
    return shutil.which("rclone") or (str(local) if local.is_file() else None)


def config_path(library: Library, key: str) -> Path:
    """Keep private OAuth files outside projects, backups and the checkout."""
    library.folder(key)  # Validate the UUID before using it in a path.
    home = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    library_id = hashlib.sha256(os.fsencode(library.root)).hexdigest()[:20]
    return home / "tiroma-studio" / library_id / f"{key}.conf"


MANUAL_FOLDER = "Tiróma Studio Backups"


def drive_status(library: Library, key: str) -> dict:
    configured = drive_target()
    connected = not configured and config_path(library, key).is_file()
    target = MANUAL_FOLDER if connected else configured
    path = library.cache / f"{key}.drive.json"
    previous = read_json(path) if path.is_file() else {}
    target_hash = hashlib.sha256(target.encode()).hexdigest()
    if previous.get("target_hash") != target_hash:
        previous = {}
    return {"target": target, "automatic": bool(configured), "available": bool(rclone_path()),
            "last_success": previous.get("last_success"), "last_error": previous.get("last_error"),
            "filename": previous.get("filename"), "folder_id": previous.get("folder_id")}


def connect_drive(library: Library, key: str) -> dict:
    library.load(key)
    if drive_target():
        raise StudioError("A startup Drive destination is already configured.", 409)
    executable = rclone_path()
    if not executable:
        raise StudioError("Install rclone on the computer running Studio and try again.")
    path = config_path(library, key)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        with FileLock(path.parent / "connect.lock", timeout=0):
            if path.is_file():
                return drive_status(library, key)
            with tempfile.TemporaryDirectory(dir=path.parent) as temp:
                pending = Path(temp) / "drive.conf"
                subprocess.run([
                    executable, "config", "create", "tiroma", "drive", "scope", "drive.file",
                    "config_is_local", "true", "--config", str(pending), "--no-output",
                ], check=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=180)
                pending.chmod(0o600)
                os.replace(pending, path)
    except Timeout:
        raise StudioError("Finish the Google sign-in already open on this computer.", 409) from None
    except (OSError, subprocess.SubprocessError):
        raise StudioError("Google sign-in did not finish. Check the browser on the computer running Studio and try again.", 502) from None
    return drive_status(library, key)


def disconnect_drive(library: Library, key: str) -> dict:
    library.load(key)
    if drive_target():
        raise StudioError("Remove the startup Drive option to disconnect this destination.", 409)
    path = config_path(library, key)
    try:
        with FileLock(library.cache / f"{key}.drive.lock", timeout=0):
            path.unlink(missing_ok=True)
            (library.cache / f"{key}.drive.json").unlink(missing_ok=True)
    except Timeout:
        raise StudioError("Wait for the current upload to finish.", 409) from None
    return drive_status(library, key)


def uploaded_folder(executable: str, config: Path) -> str | None:
    # A missing folder shortcut must never turn a completed upload into a failure.
    try:
        result = subprocess.run([
            executable, "lsjson", "--config", str(config), "--stat", "--retries", "1",
            f"tiroma:{MANUAL_FOLDER}",
        ], check=True, timeout=12, capture_output=True, stdin=subprocess.DEVNULL)
        folder = json.loads(result.stdout)
        if isinstance(folder, dict) and folder.get("IsDir") and re.fullmatch(r"[\w-]+", str(folder.get("ID", ""))):
            return folder["ID"]
    except (ValueError, OSError, subprocess.SubprocessError):
        pass
    return None


def sync_now(library: Library, key: str) -> dict:
    """Take a fresh snapshot each time. Never send earlier drafts on first sign-in."""
    project = library.load(key)
    configured = drive_target()
    config = config_path(library, key)
    if not configured and not config.is_file():
        raise StudioError("Connect Google Drive first.", 409)
    archive = library.archive(key)
    if configured:
        return copy_backups(library, key, force=True)
    title = re.sub(r'[^\w .()-]', '_', project['title'])[:100].strip(' .') or 'Universe'
    filename = f"{title} - {archive.name.split('-')[0]}.tiroma"
    try:
        with FileLock(library.cache / f"{key}.drive.lock", timeout=0):
            if not config.is_file():
                raise StudioError("Reconnect Google Drive.", 409)
            previous = drive_status(library, key)
            status = {"target_hash": hashlib.sha256(MANUAL_FOLDER.encode()).hexdigest(),
                      "last_success": previous["last_success"], "filename": previous["filename"],
                      "folder_id": previous["folder_id"]}
            executable = rclone_path()
            if not executable:
                status["last_error"] = "The backup is saved locally. Install rclone to upload it."
            else:
                try:
                    subprocess.run([
                        executable, "copyto", "--config", str(config), "--immutable", "--checksum",
                        "--retries", "1", "--contimeout", "10s", "--timeout", "30s",
                        str(archive), f"tiroma:{MANUAL_FOLDER}/{filename}",
                    ], check=True, timeout=180, stdin=subprocess.DEVNULL, capture_output=True)
                    status.update(last_success=now(), filename=filename, folder_id=uploaded_folder(executable, config))
                except (OSError, subprocess.SubprocessError):
                    status["last_error"] = "Saved locally. Drive upload failed. Check your connection or reconnect Drive."
            write_json(library.cache / f"{key}.drive.json", status)
    except Timeout:
        raise StudioError("An upload is already in progress.", 409) from None
    return drive_status(library, key)


def copy_backups(library: Library, key: str, *, force: bool = False) -> dict:
    target = drive_target()
    if not target:
        return drive_status(library, key)
    if not REMOTE.fullmatch(target):
        raise StudioError("Set the Drive destination to an rclone remote such as gdrive:Tiroma Backups.")
    executable = rclone_path()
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
