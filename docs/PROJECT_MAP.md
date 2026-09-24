# AtherCrypt Project Map

Start here when deciding which files to inspect for a change. Use the route table, then open the named functions or CSS selectors in those files and their immediate callers. The source is authoritative; if this map is stale, make a narrow search and update the map in the same change. Do not search the entire repository for a mapped task.

## Change Routing

| Change or symptom | First files to open | Start at |
| --- | --- | --- |
| App startup, first-run detection, tray, window size | `electron/main.cjs`, `src/renderer/main.jsx` | `hasLocalSetupReady`, `createWindow`, `createTray`, renderer startup effects and `modeClass` |
| Drive profiles, account selection, first-run add/continue | `electron/profiles.cjs`, `electron/main.cjs`, `src/renderer/main.jsx` | `loadCatalog`, `activateDriveProfile`, `driveProfilesStatus`, `renderDriveManager`, `completeSelectedDriveSetup` |
| First-time setup screens or transitions | `src/renderer/main.jsx`, `electron/main.cjs` | `connectAndPrepareGoogleDrive`, `saveSetupKey`, `completeSelectedDriveSetup`, `activeSetupStep`; `setupStatus`, `prepareGoogleDriveSetup`, `completeFirstRunSetup` |
| Google sign-in, account reconnect, Drive folder layout | `electron/main.cjs`, `electron/drive-layout.cjs`, `electron/remote-metadata.cjs`, `electron/preload.cjs` | `connectGoogleDrive`, `prepareGoogleDriveSetup`, `readRemoteSetupMetadata`, `migrateLegacyRootFolder`, `ensureCanonicalDriveLayout`, `planRootRename`, `safeMetadataFolder`, `setup:*` API |
| Key verification, encryption, migration | `electron/main.cjs` | `setRapsheetKey`, `verifyRapsheetKey`, `ensureCryptRemote`, `encryptStorageWithRapsheetKey`, `migratePlainStorageToEncrypted` |
| USB discovery, enrollment, removal, portable unlock | `electron/main.cjs`, `electron/profiles.cjs`, `src/renderer/main.jsx` | `removableDriveRoots`, `usbDriveIdentity`, `vaultFingerprint`, `profileForUsbPayload`, `installUsbKey`, `registeredUsbKeys`, `renderKeyManager` |
| USB insertion/removal auto-mount or auto-lock | `electron/main.cjs`, `src/renderer/main.jsx` | `autoMountFromTrustedUsb`, `startTrustedUsbWatcher`, renderer `onAutoMounted`/`onAutoLocked` effects |
| Unlock, mount speed, `R:` appearance, Explorer open | `electron/main.cjs`, `src/renderer/main.jsx` | `startFixedDriveMount`, `mountGoogleDrive`, `isWinFspInstalled`, `scheduleExplorerOpen`, `rapsheet:unlock` handler, renderer `unlock`/`restoreMountedSession` and `mountStatusEpochRef` |
| Lock, sync, recovery, unsynced local changes | `electron/main.cjs`, `src/renderer/main.jsx` | `lockAndSyncSession`, `unmountGoogleDrive`, `markLocalSessionVfsFlushed`, `recoverPendingLocalSession`, `rapsheet:lock-session`, renderer `lockSession` |
| Session timer, manual-lock-only, Windows lock | `electron/main.cjs`, `src/renderer/main.jsx` | `startSessionCountdown`, `expireSession`, `mountedSessionStatus`, `powerMonitor.on("lock-screen")`, renderer timer effects |
| Renderer-to-Electron API, event security | `electron/preload.cjs`, `electron/main.cjs` | `contextBridge.exposeInMainWorld`, `registerTrustedHandler`, `isTrustedRendererEvent`, `registerTrustedHandler(...)` registrations |
| Password, mounted, setup, Drive/USB manager, settings UI | `src/renderer/main.jsx`, `src/renderer/styles.css` | `renderDriveManager`, `renderSettings`, `renderKeyManager`, screen JSX, and matching panel selectors |
| Styling, spacing, animation | `src/renderer/styles.css`, `src/renderer/main.jsx` | `.shell`, `.access-panel`, `.compact-access-panel`, `.setup-panel`, `.session-panel`, `.key-manager-panel`, `.process-panel`, `.settings-panel` |
| Bundled rclone or WinFsp, installer contents, architecture | `scripts/vendor-deps.cjs`, `package.json`, `electron/main.cjs`, `scripts/installer.nsh` | `bundledRclonePath`, `bundledWinFspInstallerPath`, `build.extraResources`, NSIS config |
| App artwork and installer icon | `resources/icons/rapsheet-icon.png`, `scripts/make-icons.cjs`, `package.json`, `electron/main.cjs` | `build:icons`, `build.win.icon`, `appIconPath` and tray icon |
| Build, CI, invariant checks | `package.json`, `vite.config.js`, `scripts/check-project.cjs`, `.github/workflows/ci.yml` | `scripts`, `build`, Vite `outDir`, CI jobs |
| Local reset, uninstall, cleanup | `scripts/reset-state.cjs`, `scripts/remove-installed.cjs`, `scripts/clean.cjs`, `reset_state.bat` | Pending-session guard, `purgeData`, allowed removal targets |

For a UI action that invokes the backend, follow **`src/renderer/main.jsx` -> `electron/preload.cjs` -> the matching IPC registration in `electron/main.cjs` -> its helper functions**. For a backend event, trace that path in reverse. `main.cjs` at the repository root is a deleted legacy entry point; the active entry is `electron/main.cjs` as declared in `package.json`.

## Source Tree

```text
Rapsheet/                 Repository directory; product name is AtherCrypt
  AGENTS.md                 Map-first navigation instruction
  docs/PROJECT_MAP.md       This file
  README.md                 Product behavior, storage locations, security limitations, developer commands
  package.json              Electron entry, npm scripts, electron-builder/NSIS config
  package-lock.json         Dependency lockfile
  vite.config.js            React/Vite dev server and dist/renderer output
  index.html                Renderer HTML entry
  electron/
    main.cjs                Main process: setup, Drive, crypto, USB, mount, sync, tray, IPC
    profiles.cjs            Profile catalog, legacy layout preservation, selection, USB vault routing
    drive-layout.cjs        Pure Drive-root rename guard and legacy path rebasing
    remote-metadata.cjs     Validation of remote folder and rclone section names
    preload.cjs             Limited window.rapsheet API and main-process events
  src/renderer/
    main.jsx                React state, workflows, all screens and controls
    styles.css              Window, screens, controls, responsive/reduced-motion rules
  scripts/
    vendor-deps.cjs         Downloads/checks ARM64 and x64 rclone and WinFsp
    check-project.cjs       Project invariants (entry, VFS, data preservation, assets)
    clean.cjs               Removes generated build output, preserves release installers
    installer.nsh           NSIS custom install/uninstall hooks
    remove-installed.cjs    Removes installed app; data purge is explicit
    reset-state.cjs         Clears local setup only when no session is pending
    make-icons.cjs          Converts checked-in PNG to Windows ICO
  tests/
    profiles.test.cjs       Legacy profile and USB routing tests
    drive-layout.test.cjs   Root rename conflict and recovery-path decisions
    remote-metadata.test.cjs  Remote metadata validation tests
    local-mount.integration.cjs  Isolated local WinFsp mount/write/unmount test
  resources/
    bin/win-arm64/rclone.exe
    bin/win-x64/rclone.exe
    installers/winfsp.msi
    installers/README.txt
    icons/rapsheet-icon.png
  .github/workflows/ci.yml  Windows verification and installer artifacts
  start_rapsheet.bat         Dev launch wrapper
  launch_rapsheet.vbs        Hidden dev launch wrapper
  reset_state.bat           Local state reset + build clean wrapper
```

`node_modules/`, `dist/`, `build/`, `release/`, `.electron-dist/`, `resources/.vendor-tmp/`, and `.rapsheet/` are generated, downloaded, or local state. They are not the source of truth for edits. `release/` contains built installers, not app source.

## Large-File Landmarks

`electron/main.cjs` owns most behavior. Use these named anchors within that file before widening a search:

| Area | Functions / constants |
| --- | --- |
| Paths and process execution | `stateDir`, `profileStateDir`, `privateRcloneConfigPath`, `bundledRclonePath`, `runRclone`, `runCommand` |
| Persisted device state | `freshDeviceConfig`, `ensureDeviceLayout`, `loadDeviceConfig`, `saveDeviceConfig` |
| Drive discovery and metadata | `probeGoogleDriveRemote`, `listRemoteRootEntries`, `findRemoteFolder`, `ensureRemoteFolder`, `readRemoteSetupMetadata`, `writeRemoteSetupMetadata`, `migrateLegacyRootFolder`, `ensureCanonicalDriveLayout` |
| USB identity and trust | `usbDriveIdentity`, `removableDriveRoots`, `readUsbKey`, `registeredUsbKeys`, `portableUsbUnlock`, `installUsbKey`, `usbKeyManagerStatus` |
| Rapsheet key and crypt | `hasRapsheetKey`, `hasEncryptedStorage`, `ensureCryptRemote`, `setRapsheetKey`, `encryptStorageWithRapsheetKey`, `verifyRapsheetKey` |
| Setup and prerequisites | `setupStatus`, `connectGoogleDrive`, `prepareGoogleDriveSetup`, `completeFirstRunSetup`, `isWinFspInstalled`, `installWinFsp` |
| Local/remote ciphertext | `pullCiphertextFromDrive`, `pushCiphertextToDrive`, `startBackgroundSync`, `lockAndSyncSession`, `recoverPendingLocalSession` |
| Mounted session | `autoMountFromTrustedUsb`, `startTrustedUsbWatcher`, `startFixedDriveMount`, `mountGoogleDrive`, `unmountGoogleDrive`, `mountedSessionStatus` |
| Window and IPC | `showMainWindow`, `openMountedDrive`, `createWindow`, `registerTrustedHandler`, `app.whenReady` |

`src/renderer/main.jsx` has the browser-preview API fallback and status defaults near the top, `App` state/effects next, action handlers (`unlock`, `lockSession`, `connectAndPrepareGoogleDrive`, USB handlers), then `renderSettings`, `renderKeyManager`, and the screen JSX. `src/renderer/styles.css` follows the same order: shell/window, lock and key input, key manager, setup/processing/session, switches, responsive/reduced-motion, settings.

## Data And Safety Boundaries

- Installed writable state lives under Electron `app.getPath("userData")/state`: an existing `%APPDATA%\Rapsheet\state` stays in place, while clean installs use `%APPDATA%\AtherCrypt\state`. The `legacy` profile uses that root. Other profiles are isolated under `state/profiles/<id>/`. `profiles.json` stores names, selected profile, and first-run completion; each profile owns `device.json`, `rclone.conf`, `local-session.json`, `secure/`, and `vfs-cache/`.
- Google Drive data is under `rapsheet_drive:AtherCrypt/`: `rapsheet/` is the original source, `rapsheet-encrypted/` is ciphertext, `rapsheet-config/.rapsheet.json` is setup metadata, and `rapsheet-history/` holds push backups. A recognized `Rapsheet/` root is renamed only after vault metadata and the folder ID are checked; conflicting roots halt the change. Legacy top-level folders are still copied, not deleted. Never migrate a root while `local-session.json` exists.
- The live mount is local `rapsheet_secure:` at fixed `R:` with `--vfs-cache-mode full` and no `--network-mode`. Check `startFixedDriveMount` and `scripts/check-project.cjs` before changing these invariants.
- `local-session.json` marks possible unsynced local ciphertext. A clean dismount sets `vfsFlushed` before remote upload; crash recovery replays the VFS cache when that flag is false. Recovery must happen before any pull or Drive-layout migration. A failed push must preserve local data, cache, and marker.
- USB keys are optional; `MAX_USB_KEYS` is 3 per profile. New keys bind to a vault fingerprint derived from encrypted metadata, not a device-local UUID. A password session must not silently become USB-dependent. Verify removable-drive classification, volume identity, and the per-profile allow list when changing key UI or detection.
- `rclone.conf` contains OAuth credentials and crypt secrets that rclone only obscures. The renderer has no Node access; IPC and navigation are restricted. Remote metadata is untrusted input and must pass `remote-metadata.cjs` validation before use. A USB key is a cloneable software credential, not a hardware security key.
- Normal uninstall preserves app data; only an explicit purge removes it. `npm run reset:state` refuses to clear state when a pending-session marker exists. Neither script deletes Google Drive data.

## Verification And Map Maintenance

- For source changes, `npm run verify` runs syntax checks, unit tests, project invariants, and a renderer build. `npm run test:mount:local` checks local WinFsp mount/write/unmount without Google Drive. `tests/drive-layout.test.cjs` checks safe rename decisions. Use focused runtime checks as needed for Explorer, USB, Google sign-in, or setup; a build alone cannot prove those integrations.
- Installer builds are `npm run dist:win:arm64`, `npm run dist:win:x64`, and `npm run dist:win:all`; packaging is configured in `package.json` and uses the vendored architecture-specific rclone binaries.
- When adding, moving, or renaming a workflow owner, update the route table, tree, and relevant landmark in this file. Keep entries as named symbols/selectors rather than fragile line numbers.
