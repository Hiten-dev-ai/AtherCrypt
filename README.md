# AtherCrypt

AtherCrypt is a Windows Electron app that mounts an encrypted Google Drive-backed workspace as the fixed `R:` drive. Explorer reads and writes through rclone's `--vfs-cache-mode full` into local encrypted storage; Google Drive synchronization happens separately. The Google Drive vault folder is `AtherCrypt`.

## Workflows

1. Connect a Google account for the selected Drive. AtherCrypt restores existing setup metadata when present, or asks for a new AtherCrypt password and confirmation for an empty account.
2. A new setup copies source files into encrypted storage without deleting the original source files. Install WinFsp if required, then finish that Drive's setup. Recognized older `Rapsheet` vault folders are renamed to `AtherCrypt` during setup or the next unlock; file contents are not rewritten.
3. On first run, choose **Add another Drive** or **Continue**. Later, use **Drive Manager** to add, select, and rename Drives. Each Drive profile has its own Google OAuth configuration, encryption metadata, cache, and recovery marker. Only one profile mounts at `R:` at a time.
4. Unlock with the selected Drive's password, or with one of its registered USB keys. A USB key is optional; up to three keys can be registered for each Drive. A key for a different configured vault selects that vault before USB unlock. After connecting a vault on another PC, its registered USB key can unlock it there.
5. Lock drains pending local VFS writes and dismounts `R:`. The lock screen returns as soon as the drive releases; encrypted remote upload continues in the background. Profile switching remains disabled until it completes. If upload fails, the local ciphertext and `local-session.json` remain for recovery.
6. After an interrupted session, AtherCrypt replays any pending VFS cache, uploads the recovered ciphertext, and only then pulls Google Drive data for the next mount. Never delete the local cache or recovery marker while sync is pending.
7. A password session uses the selected auto-lock timer unless **Manual lock only** is enabled. A USB-unlocked session uses manual lock only and locks when its key is removed. The backend timer continues while the window is hidden to the tray. Windows screen lock also attempts to lock the drive.

Unlock checks Google Drive for remote ciphertext changes before mounting. Initial setup encryption and the first pull of a large vault can still take time; AtherCrypt will not skip these checks at the cost of losing remote changes. Automatic Explorer opening follows the mounted screen, while the manual **OPEN** button works immediately.

## Storage

For existing installations, writable data stays in `%APPDATA%\Rapsheet\state` after the app rename. A clean installation uses `%APPDATA%\AtherCrypt\state`. The first Drive uses the existing state root so upgrades do not move data; additional Drives live under `state\profiles\<id>`. `state\profiles.json` stores Drive names and selection.

Each profile has `device.json`, `rclone.conf`, `secure\`, `vfs-cache\`, and `local-session.json`. `secure\` contains encrypted ciphertext, not plaintext. The `R:` mount exposes plaintext to applications running as the current Windows user while unlocked. The current Google Drive layout is:

```text
AtherCrypt/
  rapsheet/             original source, preserved
  rapsheet-encrypted/   synced ciphertext
  rapsheet-config/      setup metadata
  rapsheet-history/     replaced ciphertext backups
```

Legacy top-level Drive folders are recognized and copied into this layout without deleting the originals. For a recognized `Rapsheet/` vault, AtherCrypt verifies its metadata and Google Drive folder ID, requires a server-side directory move, then renames that root folder. If both `Rapsheet/` and `AtherCrypt/` exist, it stops rather than merging or overwriting them. Pending local changes must be recovered before the rename. **Update every device to this release before opening the vault elsewhere:** older versions still look for `Rapsheet/` and may create a separate folder. The NSIS app ID remains `com.rapsheet.app` so existing installations can upgrade.

## Security Notes

- The renderer has sandboxing, context isolation, disabled Node integration, restricted navigation/IPC, and denied web permissions. rclone's control API binds only to loopback with a random password for each mount.
- The Google Drive setup metadata stores a salted password verifier and USB allow-list hashes, not the password. New passwords require at least 12 characters. Remote path and rclone remote names are validated before use.
- `rclone.conf` contains OAuth credentials and rclone-obscured crypt secrets. Obfuscation is **not** encryption at rest: anyone who can read the current Windows user's app data can potentially access the vault. Protect the Windows account, disk, and backups accordingly.
- A USB key stores an unlock secret. It is tied to its volume identity and vault, but it is a software credential that can be cloned along with the volume identity; it is not equivalent to a hardware security key. Removing a registered key from the allow list revokes future USB unlocks after Drive metadata sync.
- Google Drive access alone does not reveal encrypted file contents without the vault secret, but a Drive account holder can delete, replace, or roll back ciphertext and setup metadata. Keep independent backups. AtherCrypt does not claim protection from a compromised Windows account or device.
- Installer builds are currently unsigned. Verify the release source and installer hash before distribution.

## Development

```powershell
npm install
npm run vendor:deps
npm run verify
npm run test:mount:local
npm run dev
```

`test:mount:local` uses a temporary local source and a free drive letter; it does not access Google Drive. `npm run dev` opens Electron against the active user data, so do not use it for destructive setup testing. `npm run reset:state` refuses to clear profiles with pending sync. Normal uninstall preserves app data; only `npm run remove:installed:purge` explicitly removes local state. Neither command deletes Google Drive folders.

The source icon is `resources/icons/rapsheet-icon.png`; `npm run build:icons` converts it to the Windows ICO without regenerating the artwork. `npm run clean` removes only generated renderer/build output and preserves installers, credentials, and local state.

Build both Windows installers with `npm run dist:win:all`:

```text
release\AtherCrypt-Setup-0.1.1-arm64.exe
release\AtherCrypt-Setup-0.1.1-x64.exe
```

The installers bundle matching ARM64/x64 rclone binaries and WinFsp. `npm run verify` runs syntax checks, unit tests, project invariants, and the renderer build. See [the project map](docs/PROJECT_MAP.md) for change routing and data boundaries.
