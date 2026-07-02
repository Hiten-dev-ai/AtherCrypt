from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path


class DriveBackendError(Exception):
    """Raised when Google Drive backend work fails."""


@dataclass(frozen=True)
class RcloneDriveConfig:
    remote: str
    encrypted_folder: str


class RcloneDriveBackend:
    """Thin rclone adapter for Google Drive connectivity.

    The first implementation only validates that the configured remote exists.
    Sync/mount behavior belongs here so encryption and UI code stay independent.
    """

    def __init__(self, config: RcloneDriveConfig):
        self.config = config

    def validate(self) -> None:
        if not self.config.remote:
            raise DriveBackendError("Google Drive remote is not configured in device.json.")

        result = subprocess.run(
            ["rclone", "lsd", f"{self.config.remote}:"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if result.returncode != 0:
            raise DriveBackendError(result.stderr.strip() or "rclone could not access Google Drive.")

    def pull_encrypted_workspace(self, destination: Path) -> None:
        destination.mkdir(parents=True, exist_ok=True)
        remote_path = f"{self.config.remote}:{self.config.encrypted_folder}"
        result = subprocess.run(
            ["rclone", "copy", remote_path, str(destination)],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise DriveBackendError(result.stderr.strip() or "Could not pull encrypted workspace.")

    def push_encrypted_workspace(self, source: Path) -> None:
        remote_path = f"{self.config.remote}:{self.config.encrypted_folder}"
        result = subprocess.run(
            ["rclone", "copy", str(source), remote_path],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise DriveBackendError(result.stderr.strip() or "Could not push encrypted workspace.")
