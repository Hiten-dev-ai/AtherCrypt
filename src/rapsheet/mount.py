from __future__ import annotations

import os
import platform
import subprocess
from pathlib import Path


class MountError(Exception):
    """Raised when mounting or unmounting fails."""


class MountSession:
    def __init__(self, source: Path, target: str):
        self.source = source
        self.target = target

    def mount(self) -> None:
        system = platform.system().lower()
        if system == "windows":
            self._mount_windows()
            return
        raise MountError(f"Mounting is not implemented for {platform.system()} yet.")

    def unmount(self) -> None:
        system = platform.system().lower()
        if system == "windows":
            self._unmount_windows()
            return
        raise MountError(f"Unmounting is not implemented for {platform.system()} yet.")

    def _mount_windows(self) -> None:
        drive = self.target.rstrip("\\/")
        self.source.mkdir(parents=True, exist_ok=True)

        existing = subprocess.run(
            ["cmd", "/c", "subst", drive],
            capture_output=True,
            text=True,
        )
        if existing.returncode == 0:
            raise MountError(f"{drive} is already in use.")

        result = subprocess.run(
            ["cmd", "/c", "subst", drive, str(self.source)],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise MountError(result.stderr.strip() or f"Could not mount {drive}.")

    def _unmount_windows(self) -> None:
        drive = self.target.rstrip("\\/")
        subprocess.run(["cmd", "/c", "subst", drive, "/d"], capture_output=True)


def open_mount(target: str) -> None:
    if platform.system().lower() == "windows":
        os.startfile(target)  # type: ignore[attr-defined]
