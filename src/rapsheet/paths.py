from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path


APP_DIR = ".rapsheet"
MANIFEST_NAME = "device.json"
META_NAME = "vault.meta"
WORKSPACE_DIR = "workspace"


@dataclass(frozen=True)
class DevicePaths:
    root: Path
    app_dir: Path
    manifest: Path
    meta: Path
    workspace: Path


def current_device_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path.cwd().resolve()


def resolve_device_paths(root: Path | None = None) -> DevicePaths:
    base = (root or current_device_root()).resolve()
    app_dir = base / APP_DIR
    return DevicePaths(
        root=base,
        app_dir=app_dir,
        manifest=app_dir / MANIFEST_NAME,
        meta=app_dir / META_NAME,
        workspace=app_dir / WORKSPACE_DIR,
    )


def ensure_device_layout(paths: DevicePaths) -> None:
    paths.app_dir.mkdir(parents=True, exist_ok=True)
    paths.workspace.mkdir(parents=True, exist_ok=True)

    if not paths.manifest.exists():
        manifest = {
            "name": "Rapsheet USB",
            "version": 1,
            "google_drive": {
                "mode": "rclone",
                "remote": "",
                "encrypted_folder": "rapsheet",
            },
            "mount": {
                "windows_drive": "R:",
                "auto_eject_on_exit": False,
            },
        }
        paths.manifest.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def load_manifest(paths: DevicePaths) -> dict:
    if not paths.manifest.exists():
        return {}
    return json.loads(paths.manifest.read_text(encoding="utf-8"))


def is_probably_removable(paths: DevicePaths) -> bool:
    if os.name != "nt":
        return True

    drive = paths.root.drive.rstrip("\\/")
    if not drive:
        return False

    try:
        import ctypes

        DRIVE_REMOVABLE = 2
        return ctypes.windll.kernel32.GetDriveTypeW(f"{drive}\\") == DRIVE_REMOVABLE
    except Exception:
        return False
