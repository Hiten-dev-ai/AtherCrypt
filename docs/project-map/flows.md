# Cross-area execution flows

[Project map](../PROJECT_MAP.md) · [Inventory](inventory.md) · [IPC catalog](areas/desktop.md#ipc-catalog)

Every chain names the current responsible path and symbol. Backend functions below are in `electron/main.cjs` unless another file is named. Renderer actions are in `src/renderer/main.jsx`; the immediate boundary is `electron/preload.cjs`. These source traces are navigation evidence, not live-test results.

## Startup and renderer initialization

1. `package.json.main` starts main; before readiness, Windows calls `app.disableHardwareAcceleration` for software rendering. Top-level initialization chooses legacy/fresh user data, applies runtime flags, requests the single-instance lock and creates diagnostics for the lock holder.
2. `app.whenReady` denies permissions, calls profiles `loadCatalog`, selects `activeProfileId`, calls `ensureDeviceLayout`, restores startup preference, creates tray, registers IPC, creates window and starts USB watcher. Invalid catalog/device state shows an error and quits.
3. `createWindow` starts hidden, supplies preload and initial-setup hint, loads Vite loopback or built `dist/renderer/index.html`, and enforces sandbox/navigation. `isHiddenLaunch` suppresses display requests from duplicate hidden launches. Startup registration refreshes the minimized shortcut and removes duplicate current/legacy Run entries.
4. HTML starts React `App`; startup effect calls `refreshProfiles`, `restoreMountedSession`, `refreshSetupStatus` and optional USB refresh, then sets ready. A ready effect reports renderer-ready after React commits. Main tracks both this signal and ready-to-show first paint before honoring manual display requests. Reopening invalidates the frame without navigation/state reset. Main-loaded, React-ready and first paint are distinct boundaries.

Owners: [desktop](areas/desktop.md), [renderer](areas/renderer.md). Checks: syntax/project/build, VM workflow, browser fixtures and `test:startup` for real compositor selection/paint. Warm fixtures do not prove post-reboot recovery.

## Connect and prepare a Drive

1. Renderer `connectAndPrepareGoogleDrive` invokes `setup.connectGoogleDrive` / `setup:connect-google-drive`. Main guards profile changes and serializes `connectGoogleDrive`.
2. Main reuses/probes existing Drive credentials or calls `authorizeGoogleDrive(publisherGoogleClient())`. Native browser sign-in returns staged credentials; failure/cancellation preserves the old connection.
3. Renderer calls `setup.prepareGoogleDrive` / `setup:prepare-google-drive`. Main `prepareGoogleDriveSetup` lists roots and calls `syncRemoteSetupMetadataToLocal`.
4. `readRemoteSetupMetadata` discovers declared canonical/legacy metadata; helper validation and duplicate-vault checks precede local application. Transport/auth failure stops preparation; unrecognized ciphertext without usable metadata remains untouched.
5. `ensureCanonicalDriveLayout` recognizes/copies legacy layouts or performs verified root rename. Prepared device state is saved; renderer refreshes status and chooses restored unlock or new-password setup.

New setup continues through `saveSetupKey` / `setRapsheetKey`, `encryptStorage` / `encryptStorageWithRapsheetKey`, and `completeSelectedDriveSetup` / `completeFirstRunSetup`. Original source is copied into encrypted storage and preserved. Completion publishes setup metadata; first-run Continue calls `profiles.finishOnboarding`.

Owners: [vault](areas/vault.md#metadata-and-drive-layout). Contracts/constraints: [data safety](../DATA_SAFETY.md), [publisher OAuth](../GOOGLE_OAUTH.md). Checks: metadata/layout/OAuth/workflow tests; controlled live setup required for service proof.

## Reauthorize the selected vault

1. Renderer `renderSettings` / `updateGoogleConnection` selects publisher sign-in with Use my key off, or personal credentials via `googleOAuth.useCustom(clientKey, secret)` with it on. A saved custom key can reconnect with blank fields; entering replacements requires both fields. Secret is masked, cleared on success/close/profile change, and never returned by status. No user JSON file is needed.
2. Main trusted handler calls `assertProfileCanChange` / `runProfileAction`; `authorizeGoogleDrive` checks both VFS metadata trees.
3. `electron/google-oauth.cjs:replaceAuthorization` copies working config into staging; main writes native client options and `authenticateGoogleDrive` runs rclone reconnect in the system browser.
4. `verifyGoogleDriveAuthorization` requires a returned token, accessible Drive and matching existing vault fingerprint before staged rename over working credentials. Cancellation/timeout/wrong-vault/network failure preserves the original config; normal cleanup removes staging.
5. Renderer refreshes safe status; unfinished setup may continue preparation. Encryption metadata, crypt material, USB list and caches are not reset.

Owners: [OAuth](areas/vault.md#google-authorization). Checks: OAuth/workflow/browser fixtures; live authorization remains separate.

## USB enrollment and automatic unlock

1. Renderer `addUsbKeyFromManager` invokes `setup.installUsbKey`; main `installUsbKey` forces removable-drive scan, validates volume identity, selected-vault ownership, crypt material and the three-key allowance.
2. Main creates portable encrypted unlock payload and stages `rapsheet.key.new`; updates local allow list and remote setup metadata, then activates `rapsheet.key`. Normal failures restore prior security state.
3. `startTrustedUsbWatcher` calls `autoMountFromTrustedUsb`; `insertedTrustedProfile`, `readUsbKey` and profiles `profileForUsbPayload` identify the configured vault. `registeredUsbKeys` validates removable classification, identity and allow-list hash.
4. Portable unlock restores crypt configuration if needed, then `mountGoogleDrive` mounts. Main emits `rapsheet:auto-mounted` through preload; renderer displays mounted state/manual lock.
5. Removing the active key from a USB-dependent session calls guarded lock/sync and emits auto-locked. Password sessions stay USB-independent. Key revocation uses `removeUsbKeyFromAllowList` and remote metadata.

Owners: [keys](areas/vault.md#password-and-usb-keys), [renderer](areas/renderer.md). Checks: profile/workflow/browser fixtures; physical volume identity/reinsertion is unverified here.

## Drive Manager removal

1. Renderer `disconnectAccount` follows explicit confirmation and calls `profiles.disconnect` / `profiles:disconnect`.
2. Main guards current operations, then `disconnectDriveProfile` checks target recovery marker and both caches via `assertVfsCacheClean`.
3. Target credentials are removed; profiles `removeProfile` writes the catalog, selects a remaining ready Drive or creates a fresh UUID after last removal. Catalog failure restores credentials. Metadata/ciphertext/cache directories remain.
4. Main ensures selected device layout and emits `rapsheet:profile-changed`. Renderer refreshes new setup/USB state and returns to remaining unlock or fresh setup. Removed entries no longer participate in USB routing.

Owners: [profiles](areas/vault.md#profiles-and-persistence). Checks: profile/workflow tests and second/last-Drive browser fixtures. This pass did not disconnect real accounts.

## Unlock, mount, lock, and recovery

1. Renderer `unlock` advances its mount epoch and invokes `rapsheet:unlock`. Main rejects conflicting operations, optionally selects a USB-matching profile, verifies password or portable USB and configures crypt.
2. `mountGoogleDrive` verifies encryption and user-installed WinFsp, releases previous mount, calls `recoverPendingLocalSession`, then canonical layout. Local-copy pulls ciphertext; cloud skips full pull.
3. Main writes `local-session.json`, sets crypt target and calls `startFixedDriveMount` with shared `vfsMountArgs` / separate mode cache. Authenticated loopback RC and drive readiness precede success.
4. Main starts backend password timer/background local-copy sync and schedules Explorer. Renderer installs mounted state/deadline before ending transition; stale status replies are rejected.
5. IPC Lock, timer, USB removal, Windows screen lock or tray Quit enters `lockAndSyncSession`. `unmountGoogleDrive` drains RC writes and clean-cache metadata, releases drive, then lock checks cache again and records flush.
6. Local-copy notifies dismount then completes ciphertext upload/history; cloud has finished pending writes before dismount and skips local push. Success clears marker; failure preserves marker/cache and exposes error or sync-pending.
7. On interrupted session, `recoverPendingLocalSession` validates marker ownership/original mode, verifies recorded process, replays original cache when needed and uploads local-copy before any remote pull/layout migration. Unknown/damaged records fail closed.

Owners: [mount constraints](areas/vault.md#mount-sync-and-recovery), [renderer](areas/renderer.md). Checks: workflow/cache/options, isolated real local mount; cloud quota/real mounts require separate live fixtures.

## Diagnostics export

1. Backend `registerTrustedHandler`, `runRclone`, `runCommand`, `setMountState` and renderer fixed-code reporting feed `electron/diagnostics.cjs:createDiagnostics`.
2. `safeRecord` validates allow-listed values before rotating app-data logs; failed mutation returns its diagnostic reference.
3. Renderer `exportDiagnostics` invokes `diagnostics:export`; main `diagnosticReport` assembles safe snapshot/events and native save dialog writes the local report. No automatic upload.

Owners: [desktop diagnostics](areas/desktop.md#diagnostics). Checks: privacy/rotation/category tests; [debug guide](../DIAGNOSTICS.md).

## Build and release

1. `package.json:verify` runs syntax, Node tests, `scripts/check-project.cjs` invariants and Vite build. Vite consumes HTML/JSX/CSS into `dist/renderer/`.
2. Standard `dist:win:prepare` validates publisher resource with `--release`, runs `vendor-deps.cjs`, builds UI and converts PNG through `make-icons.cjs`.
3. electron-builder consumes declared source/resource inputs and `scripts/installer.nsh`, preserving app ID/uninstall data. Architecture commands emit unsigned NSIS installers under `release/`.
4. Explicit `dist:win:arm64:existing` uses the limited validation gate/config, labels package/filename as existing-accounts and disables publishing.
5. CI validates each push/PR. Only manual/tag packaging paths populate publisher resource from repository secret and upload installer artifacts. Source push alone runs validation; no release-publish job is defined.

Owners: [tooling](areas/tooling.md#build-and-ci). Constraints: [OAuth/build guide](../GOOGLE_OAUTH.md). Historical installer/installation evidence: [v0.1.2](../releases/v0.1.2.md), [v0.1.3](../releases/v0.1.3.md). No installer or release was created during this refresh.
