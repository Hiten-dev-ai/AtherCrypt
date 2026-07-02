# Rapsheet Vault

Rapsheet Vault is an Electron + React desktop vault shell with a compact NFSMW-style dossier UI. It links to Google Drive through a private bundled `rclone` config, mounts the configured Drive folder as `Rapsheet Vault`, and locks by flushing/unmounting the drive.

## Current Flow

1. First launch opens setup if Google Drive has not been linked.
2. Setup asks for a vault key and stores only a salted PBKDF2 verifier.
3. Setup connects Google Drive using bundled `rclone`.
4. Setup creates/verifies the `rapsheet` Drive folder.
5. Setup checks WinFsp mount support and can launch the bundled WinFsp installer.
6. Optional setup writes `rapsheet.key` to a removable USB.
7. Unlock verifies the vault key, then mounts `rapsheet_drive:rapsheet` as `R:`.
8. A trusted USB key can auto-mount the vault while Rapsheet is running or hidden in the notification area.
9. Successful mounts open the mounted drive in Explorer.
10. Lock flushes/unmounts and returns to the unlock screen.
11. Minimize sends the app to the Windows notification area.

## Private App Data

Installed builds keep writable state out of the install directory:

- App config: `%APPDATA%\Rapsheet Vault\state\device.json`
- Private rclone config: `%APPDATA%\Rapsheet Vault\state\rclone.conf`
- Vault key storage: salted PBKDF2 verifier only, not the plaintext key
- Fixed rclone remote: `rapsheet_drive`
- Fixed Drive folder: `rapsheet`
- Default mount drive: `R:`

## Development

```powershell
cmd /c npm install
cmd /c npm run vendor:deps
cmd /c npm run dev:test
```

Useful scripts:

- `npm run dev` starts Vite + Electron.
- `npm run dev:test` allows running from non-removable storage.
- `npm run dev:hidden` starts hidden to tray.
- `npm run lint` checks Electron/script syntax.
- `npm run build` builds the renderer.
- `npm run dist` builds the Windows installer.

## Windows Installer

Build the installer:

```powershell
cmd /c npm run dist
```

Output:

```text
release\Rapsheet-Vault-Setup-0.1.0.exe
```

The installer bundles:

- `resources\bin\rclone.exe`
- `resources\installers\winfsp.msi`
- `resources\icons\rapsheet-icon.png`

The assisted installer includes a Startup option. When enabled, Rapsheet creates a Windows Startup shortcut that launches the app with `--hidden`, so it starts in the notification area.

Uninstall removes local Rapsheet app data, including the private rclone config and saved vault setup. It does not delete the Google Drive `rapsheet` folder, so the vault can be restored by reinstalling Rapsheet and linking Drive again.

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
