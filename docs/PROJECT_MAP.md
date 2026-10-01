# AtherCrypt Project Map

Active checkout: `D:\Projects\AtherCrypt` (formerly `Rapsheet`). Windows Electron main process + React/Vite renderer + rclone/WinFsp. Start with a route below, then read the named owner and immediate callers. Source is authoritative; use a narrow search only when a route is stale and update it in the same change.

## Routing

| Task | Start Here | Verify |
| --- | --- | --- |
| Startup, tray, first-run, window | `electron/main.cjs`: `hasLocalSetupReady`, `createWindow`; renderer startup effect | Source wrapper, clean-state fixture |
| Profiles, multi-account, Drive manager/removal | `electron/profiles.cjs`: `removeProfile`; main `activateDriveProfile`, `disconnectDriveProfile`; renderer `disconnectAccount`, `renderDriveManager` | Profile/workflow tests; renderer last/second-Drive fixtures |
| Google sign-in, client selection, reauthorization | `electron/google-oauth.cjs`; main `publisherGoogleClient`, `authorizeGoogleDrive`, `verifyGoogleDriveAuthorization`; preload `googleOAuth`; renderer `updateGoogleConnection`, `renderSettings` | `tests/google-oauth.test.cjs`, workflow/renderer tests; [publisher configuration](GOOGLE_OAUTH.md); live OAuth |
| Google setup, restore | main `connectGoogleDrive`, `prepareGoogleDriveSetup`, `readRemoteSetupMetadata`; `electron/remote-metadata.cjs`; renderer `connectAndPrepareGoogleDrive` | Metadata/workflow tests; live OAuth |
| Drive-folder rename | `electron/drive-layout.cjs`; main `migrateLegacyRootFolder`, `ensureCanonicalDriveLayout` | `tests/drive-layout.test.cjs`; folder-ID check |
| Password, crypt, encryption | main `verifyRapsheetKey`, `ensureCryptRemote`, `encryptStorageWithRapsheetKey` | Workflow tests; isolated vault |
| USB enrollment/detection/routing | main `removableDriveRoots`, `usbDriveIdentity`, `installUsbKey`, `autoMountFromTrustedUsb`; profiles `profileForUsbPayload`; renderer `renderKeyManager` | Profile/workflow tests; physical USB |
| Unlock, mount, Explorer, lock/sync | main `rapsheet:unlock`, `mountGoogleDrive`, `startFixedDriveMount`, `scheduleExplorerOpen`, `lockAndSyncSession`, `recoverPendingLocalSession`; renderer `unlock`, `restoreMountedSession` | Workflow tests; `rtk npm run test:mount:local` |
| Cloud VFS/local-copy toggle, cache safety | `electron/mount-options.cjs`, `electron/vfs-cache.cjs`; main `ensureCryptRemoteTarget`, `rapsheet:set-storage-mode`; renderer `renderSettings` | Mount-option/cache/workflow tests; isolated mount |
| Timer and transition flashes | main `startSessionCountdown`, `mountedSessionStatus`; renderer `sessionEndsAt`, `mountStatusEpochRef` | Workflow tests; hide/show runtime |
| UI, styling, CSP, setup/settings/key manager | `src/renderer/main.jsx`, `src/renderer/styles.css`, `index.html`, `vite.config.js` | Verify; `rtk npm run test:renderer` (Playwright + Edge); actual window |
| IPC and diagnostics | `electron/preload.cjs`; main `registerTrustedHandler`; `electron/diagnostics.cjs` | `tests/diagnostics.test.cjs`; [feedback loop](DIAGNOSTICS.md) |
| Cloud latency, quota diagnosis | `electron/mount-options.cjs`; main `waitForVfsWrites`, `formatRapsheetError`; `scripts/benchmark-drive.cjs` | Read-only benchmark; opt-in `tests/cloud-mount.integration.cjs` (writes only a random test folder) |
| Build, icons, installers | `package.json`, `scripts/check-project.cjs` (`--release` requires publisher OAuth; `--existing-accounts` is an explicit limited-update exception), `scripts/electron-builder-existing.cjs`, `scripts/vendor-deps.cjs`, `scripts/make-icons.cjs`, `scripts/installer.nsh`, `.github/workflows/ci.yml` | Verify; architecture-specific packaging only when requested; [OAuth/build limits](GOOGLE_OAUTH.md) |
| Reset/uninstall/cleanup | `scripts/reset-state.cjs`, `scripts/remove-installed.cjs`, `scripts/clean.cjs` | Pending-session guards; no Drive deletion |

UI actions route `src/renderer/main.jsx -> electron/preload.cjs -> electron/main.cjs`; events reverse that route. The only Electron entry is `electron/main.cjs`, declared by `package.json`.

## Commands And Boundaries

Run from the active checkout: `rtk npm run dev:local` rebuilds the UI and opens the source backend against real app data without Vite. `rtk npm run dev` enables hot reload. `rtk npm run verify` runs syntax, tests, invariants, and renderer build. Mount integration uses only a temporary local fixture. Tests/builds are not live OAuth/USB proof.

Do not edit generated/dependency output. Preserve `secure/`, both VFS caches, recovery markers, and credential files. Keep fixed-drive VFS full mode. Read [data boundaries](DATA_SAFETY.md) before persistence changes and [diagnostic evidence](DIAGNOSTICS.md) for fixture prerequisites and live-test gaps. Packaging/publishing require an explicit request. `rtk npm run dist:win:arm64:existing` builds the explicitly limited existing-account installer without enabling default new-account sign-in. Update affected routes and focused guides with code changes. Build/install evidence lives under `docs/releases/`.
