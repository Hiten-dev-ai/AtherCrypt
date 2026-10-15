# AtherCrypt

AtherCrypt is a Windows Electron app that mounts an encrypted Google Drive-backed workspace as the fixed `R:` drive. Both Cloud VFS and local-copy modes use rclone's `--vfs-cache-mode full`. The Google Drive vault folder is `AtherCrypt`.

## Workflows

1. Connect a Google account for the selected Drive using the publisher's bundled Desktop OAuth client. Normal users only sign in with Google; they do not create their own OAuth projects. AtherCrypt restores existing setup metadata when present, or asks for a new AtherCrypt password and confirmation for an empty account.
2. A new setup copies source files into encrypted storage without deleting the originals. Final setup offers **Start with Windows**; install WinFsp if required, then finish that Drive's setup. Recognized older `Rapsheet` vault folders are renamed to `AtherCrypt` during setup or the next unlock; file contents are not rewritten.
3. On first run, choose **Add another Drive** or **Continue**. Later, use **Drive Manager** to add, select, rename, and disconnect accounts. Disconnect requires confirmation and a locked, fully synced Drive; it removes the entry and credentials but preserves Google Drive files, local metadata, and caches. It returns to a remaining ready Drive, or to isolated first-time setup after removing the last Drive. Each profile has isolated credentials, encryption metadata, caches, and recovery marker. Only one profile mounts at `R:` at a time.
4. Unlock with the selected Drive's password, or with one of its registered USB keys. A USB key is optional; up to three keys can be registered for each Drive. A key for a different configured vault selects that vault before USB unlock. After connecting a vault on another PC, its registered USB key can unlock it there.
5. Lock drains pending VFS writes and dismounts `R:`. Local-copy uploads ciphertext in the background after dismount; Cloud VFS finishes uploads before clean dismount. Open dirty files block clean locking. Profile/mode switching remains disabled until recovery and sync finish. Failed uploads preserve cache and the recovery marker.
6. After an interrupted session, AtherCrypt replays the original mode's pending cache before proceeding. Local-copy then uploads recovered ciphertext before pulling remote changes; Cloud VFS never pushes a stale local ciphertext tree. Never delete the cache or recovery marker while sync is pending.
7. A password session uses the selected auto-lock timer unless **Manual lock only** is enabled. A USB-unlocked session uses manual lock only and locks when its key is removed. The backend timer continues while the window is hidden to the tray. Windows screen lock also attempts to lock the drive.

In **Settings**, turn **Cloud VFS** on for on-demand encrypted Drive access, or off for a full local ciphertext copy. This per-profile preference can change only while locked with no pending sync. New profiles default to Cloud VFS; existing profiles retain local-copy until changed. Cloud mount skips downloading the entire vault, but uncached reads and pending uploads still depend on the network. Local-copy pulls remote changes before mount. Initial setup encryption can still take time. Automatic Explorer opening follows the mounted screen; manual **OPEN** works immediately.

Cloud VFS coalesces closed-file saves for two seconds, caps API request bursts, and limits connection/inactivity retries. Lock makes queued closed files eligible for upload immediately, then verifies the cache is clean before dismounting. Directory creation, uncached reads, and remote renames still require Google responses; this is not an offline local disk. Google API quota failures are reported separately from encryption/password failures. To use your own Google Desktop app credentials, open **Settings > Google Connection**, enable **Use my key**, enter **Client key** and **Secret**, then **Sign in with Google**. No JSON file is needed; this works in both Local Copy and Cloud VFS. Leave the switch off to use the app's publisher key when configured. Existing connections are preserved until successful same-vault authorization. Unlock still uses your vault password or registered USB key. See [Google configuration](docs/GOOGLE_OAUTH.md) and [measured diagnostics](docs/DIAGNOSTICS.md). Throttling and changing client IDs cannot bypass an exhausted project quota.

**Start with Windows** launches minimized to the tray. Hidden duplicate startup launches keep it there; opening the app manually brings up its window after React and the first frame are ready. Reopening requests a repaint while preserving UI state.

## Storage

For existing installations, writable data stays in `%APPDATA%\Rapsheet\state` after the app rename. A clean installation uses `%APPDATA%\AtherCrypt\state`. The initial legacy Drive uses the existing state root so upgrades do not move data; additional Drives and fresh replacements after disconnect live under `state\profiles\<id>`. `state\profiles.json` stores Drive names and selection.

Each profile has `device.json`, `rclone.conf`, `secure\`, separate `vfs-cache\`/`cloud-vfs-cache\` directories, and `local-session.json`. `secure\` contains ciphertext, but VFS caches contain plaintext: protect local app data and disk. The `R:` mount exposes plaintext to current-user applications while unlocked. Cloud VFS uses ordinary remote deletion semantics, without the local-copy history-backup step. The Google Drive layout is:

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

Start project changes at the [project map](docs/PROJECT_MAP.md). Its [file inventory](docs/project-map/inventory.md), [area maps](docs/PROJECT_MAP.md#architecture-and-area-index), and [execution flows](docs/project-map/flows.md) identify responsible code, immediate consumers, data boundaries, and verification. Follow [AGENTS.md](AGENTS.md); update affected navigation and focused guides in the same change.

### Diagnostics

Use **Settings -> Export diagnostics** after a failure. The JSON report contains operation timings, failure codes, mount state, and the running source/installed build fingerprint. Error references match the recorded operation. Reports exclude passwords, tokens, file names, file contents, and raw command output. Local logs rotate under the app-data `diagnostics` folder, separate from vault data. See [diagnostic checks and current test gaps](docs/DIAGNOSTICS.md).

```powershell
npm install
npm run vendor:deps
npm run verify
npm run test:mount:local
npm run dev:local
npm run dev
```

`test:mount:local` uses a temporary local source and a free drive letter; it does not access Google Drive. `dev:local` builds only the renderer and runs current Electron source without Vite or installer packaging. Both development launch modes use active user data, so do not use them for destructive setup testing. `npm run reset:state` refuses to clear profiles with pending sync. Normal uninstall preserves app data; only `npm run remove:installed:purge` explicitly removes local state. Neither command deletes Google Drive folders.

`npm run test:renderer` runs isolated first-run/settings/key-manager fixtures against the built renderer using Playwright and installed Edge. See [diagnostics](docs/DIAGNOSTICS.md) for runtime prerequisites and live-test gaps.

The source icon is `resources/icons/rapsheet-icon.png`; `npm run build:icons` converts it to the Windows ICO without regenerating the artwork. `npm run clean` removes only generated renderer/build output and preserves installers, credentials, and local state.

Publisher client configuration is required before packaging; see [Google OAuth](docs/GOOGLE_OAUTH.md). Then build both Windows installers with `npm run dist:win:all`:

```text
release\AtherCrypt-Setup-0.1.6-arm64.exe
release\AtherCrypt-Setup-0.1.6-x64.exe
```

Until publisher OAuth is configured, an explicitly limited ARM64 update is available via `npm run dist:win:arm64:existing`. It produces `release\AtherCrypt-Setup-0.1.6-arm64-existing-accounts.exe`. This update preserves existing connections. New accounts can use **Use my key** with their own Desktop OAuth client; default sign-in requires publisher configuration. Standard installers remain blocked without a valid publisher client. See the [0.1.6 upgrade record](docs/releases/v0.1.6.md).

Packaging downloads matching ARM64/x64 rclone binaries and their `COPYING` notice from the official rclone site when they are missing; these files stay out of Git. WinFsp is a separate user-installed prerequisite, not bundled with AtherCrypt. The setup button opens the [official WinFsp releases](https://github.com/winfsp/winfsp/releases/latest); install it, then click **GET / CHECK WINFSP** again. `npm run verify` runs syntax checks, unit tests, project invariants, and the renderer build. See [the project map](docs/PROJECT_MAP.md) for change routing and data boundaries.

## License

AtherCrypt's original material is proprietary and all rights are reserved; see [LICENSE](LICENSE). Third-party components keep their own licenses and notices.
