# Rapsheet

Rapsheet is an Electron + React desktop security shell with a compact NFSMW-style dossier UI. It links to Google Drive through a private bundled `rclone` config, stores vault data through an `rclone crypt` remote, keeps a local copy of the encrypted ciphertext in `%APPDATA%`, mounts that local encrypted workspace as `RAPSHEET (R:)` for native-disk speed, syncs ciphertext back to Drive in the background and on lock, and locks by unmounting and pushing the encrypted data.

## Current Flow

1. First launch asks the user to connect Google Drive using bundled `rclone`.
2. Rapsheet creates/verifies the `Rapsheet` Drive folder.
3. Rapsheet reads `.rapsheet.json` from Drive and restores an existing setup when present.
4. If no Drive metadata exists yet, setup asks for a Rapsheet key and saves only a salted PBKDF2 verifier to Drive.
5. Setup asks the user to copy existing Drive data into encrypted storage.
6. Migration writes encrypted copies into `rapsheet_drive:Rapsheet/rapsheet-encrypted` and leaves the original source folder unchanged.
7. Setup offers a Start with Windows switch; when enabled, Rapsheet starts hidden in the notification area.
8. Setup checks WinFsp VFS mount support and can launch the bundled WinFsp installer.
9. First-time setup finishes without USB key enrollment.
10. The compact lock/mounted window key manager can add, re-key, or remove up to three allowed removable USB keys.
11. `Rapsheet Key Detected` is shown only while a trusted removable key is present.
12. Unlock verifies the Rapsheet key, pulls the encrypted ciphertext from Drive into local secure storage, ensures the local `rapsheet_secure` crypt remote points at it, then mounts it through rclone VFS as `RAPSHEET (R:)` with local-disk speed.
13. While unlocked, file operations run against local encrypted storage; a background sync pushes changed ciphertext to Drive every 5 minutes.
14. A trusted USB key can auto-mount Rapsheet on first insertion while the app is running or hidden in the notification area after encrypted storage has been configured locally. If the window is visible it is restored and Explorer opens; folded to the tray, the mount proceeds silently.
15. Removing a required trusted USB key while mounted, or locking the Windows screen, automatically locks Rapsheet and syncs encrypted data back to Drive. On system shutdown Rapsheet makes a best-effort sync; any pending changes are pushed on the next launch.
16. Successful mounts show `RAPSHEET MOUNTED`; Explorer opens after a short non-blocking delay or when the user clicks Open.
17. Lock unmounts the drive, pushes the encrypted ciphertext to Drive, and returns to the unlock screen without auto-remounting until the trusted USB is removed and inserted again. Local ciphertext is kept for fast re-unlock.
18. Minimize or close sends the app to the Windows notification area; Quit from the tray exits the app.

## Private App Data

Installed builds keep writable state out of the install directory:

- App config: `%APPDATA%\Rapsheet\state\device.json`
- Private rclone config: `%APPDATA%\Rapsheet\state\rclone.conf`
- Local encrypted ciphertext: `%APPDATA%\Rapsheet\state\secure` (kept after lock for fast re-unlock; always encrypted)
- Local VFS cache: `%APPDATA%\Rapsheet\state\vfs-cache`
- Rapsheet key storage: salted PBKDF2 verifier only, not the plaintext key
- Remote setup metadata: `rapsheet_drive:Rapsheet/rapsheet-config/.rapsheet.json`
- Fixed rclone remote: `rapsheet_drive`
- Plaintext/source folder: `Rapsheet/rapsheet`
- Metadata folder: `Rapsheet/rapsheet-config`
- Encrypted data folder: `Rapsheet/rapsheet-encrypted`
- Push history backups: `Rapsheet/rapsheet-history`
- Legacy fallback folders: `rapsheet`, `rapsheet-config`, `rapsheet-encrypted`
- Local crypt remote: `rapsheet_secure`
- Default mount drive: `RAPSHEET (R:)`

## Development

```powershell
cmd /c npm install
cmd /c npm run vendor:deps
cmd /c npm run dev:test
```

Useful scripts:

- `npm run remove:installed` removes installed Rapsheet binaries and Startup shortcuts without deleting app data.
- `npm run dev` starts Vite + Electron.
- `npm run dev:test` allows running from non-removable storage.
- `npm run dev:hidden` starts hidden to tray.
- `npm run lint` checks Electron/script syntax.
- `npm run build` builds the renderer.
- `npm run dist:win:arm64` builds the ARM64 Windows installer.
- `npm run dist:win:x64` builds the x64 Windows installer.
- `npm run dist:win:all` builds both Windows installers.

## Windows Installer

Build both installers:

```powershell
cmd /c npm run dist:win:all
```

Output:

```text
release\Rapsheet-Setup-0.1.0-arm64.exe
release\Rapsheet-Setup-0.1.0-x64.exe
```

The installer bundles:

- `resources\bin\win-arm64\rclone.exe`
- `resources\bin\win-x64\rclone.exe`
- `resources\installers\winfsp.msi`
- `resources\icons\rapsheet-icon.png`

The assisted installer includes a Startup option. When enabled, Rapsheet creates a Windows Startup shortcut that launches the app with `--hidden`, so it starts in the notification area.

Uninstall removes local Rapsheet app data, including the private rclone config and saved setup. It does not delete the Google Drive `rapsheet` folder, so Rapsheet can be restored by reinstalling and linking Drive again.

## GitHub

Do not paste GitHub tokens into chat or commit them. Use GitHub CLI authentication instead:

```powershell
gh auth login
gh repo create Rapsheet --private --source . --remote origin --push
```

If `gh` is not installed, create an empty GitHub repo in the browser, then run:

```powershell
git remote add origin https://github.com/<your-user-or-org>/Rapsheet.git
git branch -M main
git push -u origin main
```
