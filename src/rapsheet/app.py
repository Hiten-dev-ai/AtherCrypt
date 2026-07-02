from __future__ import annotations

import tkinter as tk
from tkinter import messagebox, ttk

from .crypto import CryptoError, create_meta_blob, unlock_meta_blob
from .drive_backend import RcloneDriveBackend, RcloneDriveConfig
from .mount import MountError, MountSession, open_mount
from .paths import ensure_device_layout, is_probably_removable, load_manifest, resolve_device_paths


class RapsheetApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.paths = resolve_device_paths()
        ensure_device_layout(self.paths)
        self.manifest = load_manifest(self.paths)
        self.mount_session: MountSession | None = None

        self.root.title("Rapsheet")
        self.root.geometry("420x235")
        self.root.resizable(False, False)
        self.root.protocol("WM_DELETE_WINDOW", self.exit_app)

        self._build_ui()

    def _build_ui(self) -> None:
        frame = ttk.Frame(self.root, padding=22)
        frame.pack(fill="both", expand=True)

        ttk.Label(frame, text="RAPSHEET ACCESS", font=("Segoe UI", 14, "bold")).pack(anchor="w")
        ttk.Label(frame, text="Enter the key to unlock the Drive-backed workspace.").pack(anchor="w", pady=(4, 18))

        self.password = tk.StringVar()
        entry = ttk.Entry(frame, textvariable=self.password, show="*", width=36)
        entry.pack(fill="x")
        entry.bind("<Return>", lambda _event: self.unlock())
        entry.focus_set()

        self.status = tk.StringVar(value=self._device_status())
        ttk.Label(frame, textvariable=self.status, foreground="#666").pack(anchor="w", pady=(10, 0))

        buttons = ttk.Frame(frame)
        buttons.pack(fill="x", pady=(20, 0))

        ttk.Button(buttons, text="Unlock", command=self.unlock).pack(side="left")
        ttk.Button(buttons, text="Exit", command=self.exit_app).pack(side="right")

    def _device_status(self) -> str:
        if is_probably_removable(self.paths):
            return f"Device: {self.paths.root}"
        return "Warning: app does not appear to be running from a removable device."

    def unlock(self) -> None:
        password = self.password.get()
        if len(password) < 8:
            messagebox.showerror("Invalid key", "Enter a longer key.")
            return

        try:
            if not self.paths.meta.exists():
                if not messagebox.askyesno("Initialize Rapsheet", "No vault metadata found. Create it on this USB?"):
                    return
                self.paths.meta.write_bytes(create_meta_blob(password))

            unlock_meta_blob(password, self.paths.meta.read_bytes())
            self._validate_drive_if_configured()
            self._mount_workspace()
        except (CryptoError, MountError) as exc:
            messagebox.showerror("Unlock failed", str(exc))
        except Exception as exc:
            messagebox.showerror("Unexpected error", str(exc))

    def _validate_drive_if_configured(self) -> None:
        google = self.manifest.get("google_drive", {})
        remote = google.get("remote", "")
        if not remote:
            self.status.set("Google Drive remote not configured yet; mounting local workspace only.")
            return

        backend = RcloneDriveBackend(
            RcloneDriveConfig(
                remote=remote,
                encrypted_folder=google.get("encrypted_folder", "rapsheet"),
            )
        )
        backend.validate()

    def _mount_workspace(self) -> None:
        mount_config = self.manifest.get("mount", {})
        drive = mount_config.get("windows_drive", "R:")
        self.mount_session = MountSession(self.paths.workspace, drive)
        self.mount_session.mount()
        self.status.set(f"Mounted workspace at {drive}")
        open_mount(drive)

    def exit_app(self) -> None:
        if self.mount_session:
            self.mount_session.unmount()
        self.root.destroy()


def main() -> None:
    root = tk.Tk()
    app = RapsheetApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
