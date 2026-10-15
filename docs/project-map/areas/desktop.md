# Desktop lifecycle, IPC, and diagnostics

[Project map](../../PROJECT_MAP.md) · [Inventory](../inventory.md#desktop-and-vault-code) · [Flows](../flows.md)

## Responsibility and file roles

| File | Owned boundary / symbols | Immediate relationships |
| --- | --- | --- |
| `electron/main.cjs` | Only Electron entry/composition root; `createWindow`, `createTray`, `registerTrustedHandler`, `notifyRenderer`, `diagnosticReport` | Started by `package.json.main`; imports all vault helpers; owns IPC handlers and Windows integration |
| `electron/preload.cjs` | `contextBridge.exposeInMainWorld` exposes `window.rapsheet`; fixed invoke/event catalog below | Loaded by `createWindow`; consumed through renderer `rapsheetApi`; no vault implementation |
| `electron/diagnostics.cjs` | `createDiagnostics`, `safeRecord`, `failureCode` | Main trusted-handler and command/mount wrappers; renderer sends fixed codes through preload |

Main also implements domain operations documented in [vault](vault.md). UI behavior belongs to [renderer](renderer.md), build/launch shortcuts to [tooling](tooling.md). See inventory for individual docs/test ownership.

## Initialization and lifecycle

Before Electron is ready, Windows main calls `app.disableHardwareAcceleration` to select software rendering for the small UI, including hidden login startup. Main chooses existing legacy app-data root before fresh AtherCrypt state, sets Electron user/session data paths, and requests a single-instance lock. Only the lock holder creates diagnostics and runs ready-time initialization. `isHiddenLaunch` recognizes `--hidden` / `--start-hidden` in initial and second-instance arguments. Hidden startup duplicates leave the window alone; manual second instances show it.

`app.whenReady` denies web permissions, loads/validates the catalog, selects its active profile, normalizes device layout, restores the global startup shortcut, creates the tray, registers trusted IPC, then creates the window and USB watcher. Catalog/config errors show a startup error and quit without replacing unreadable data. Renderer startup restores profiles/mount/setup state before reporting `renderer-ready`.

`createWindow` fixes content size at 560x320, initially hides the window, loads preload, and passes `--rapsheet-initial-setup=complete|incomplete`. Preload publishes `initialSetupComplete` for the initial UI choice. `mainWindowPainted` tracks ready-to-show; `mainRendererReady` tracks the trusted renderer-ready IPC sent after React commits ready state. `showMainWindow` records `mainWindowShowRequested` and displays only after both signals, then invalidates the frame to repaint without reloading UI. Manual opens during initialization queue; hidden startup does not request display. Hide cancels queued display. Close/minimize hide the window to tray; tray Quit uses `quitApp` and `lockAndSyncSession`. Backend timers/watchers continue while hidden. Windows `powerMonitor` screen lock attempts the same guarded lock; shutdown stops background sync.

Runtime options are declared at main startup: source hot reload by default; packaged apps or `--local-renderer` load built HTML. `RAPSHEET_TEST_MODE=1` / `--test-mode` set the test flag; these do not establish an isolated app-data fixture. `--hidden` / `--start-hidden` hide initial display.

`installStartupShortcut` refreshes the current target, `--hidden` arguments and minimized WindowStyle 7 even when the shortcut already exists. After creating it, packaged Windows builds retire current/legacy duplicate login Run entries; the startup folder shortcut becomes the only registration. Disabling removes both current/legacy shortcuts and Run entries. The global preference remains in legacy device state.

## Trust and result contracts

The window uses context isolation, sandboxing, disabled Node integration, restricted navigation, blocked child windows/webviews, and denied permissions. `registerTrustedHandler` accepts only the current window's webContents and its trusted renderer URL. Hot reload trusts the loopback Vite URL; local rendering requires the exact built file URL. `index.html` owns CSP.

Mutation responses commonly use `ok`, `message`, optional `diagnosticId`, and operation-specific state. Status APIs have their own shapes; do not assume every getter returns `ok`. Main catches mutation failures and adds safe references; selected quiet getters can reject. Preload event subscriptions return unsubscribe functions. Keep channel names and caller contracts aligned with renderer and workflow/browser fixtures.

## IPC catalog

All methods are under `window.rapsheet`. Every invoke below is registered in main through `registerTrustedHandler`. Setup/profile/OAuth mutation handlers use the relevant operation guards or `runProfileAction`; see [vault constraints](vault.md).

| Preload method | Exact channel | Main owner / contract |
| --- | --- | --- |
| `diagnostics.export` | `diagnostics:export` | diagnosticReport; save dialog |
| `diagnostics.reportRendererEvent` | `diagnostics:renderer-event` | Fixed renderer codes / renderer-ready |
| `profiles.list` | `profiles:list` | driveProfilesStatus |
| `profiles.create` | `profiles:create` | createDriveProfile |
| `profiles.select` | `profiles:select` | activateDriveProfile |
| `profiles.rename` | `profiles:rename` | renameDriveProfile |
| `profiles.disconnect` | `profiles:disconnect` | assertProfileCanChange; disconnectDriveProfile |
| `profiles.finishOnboarding` | `profiles:finish-onboarding` | completeDriveOnboarding |
| `googleOAuth.getStatus` | `google-oauth:get-status` | googleConnectionStatus |
| `googleOAuth.reconnect` | `google-oauth:reconnect` | Current custom client or publisher; authorizeGoogleDrive |
| `googleOAuth.usePublisher` | `google-oauth:use-publisher` | publisherGoogleClient; authorizeGoogleDrive |
| `googleOAuth.useCustom(clientKey, secret)` | `google-oauth:use-custom` | Trim/validate Desktop client fields; authorizeGoogleDrive; no file dialog |
| `setup.getStatus` | `setup:get-status` | setupStatus; optional localOnly |
| `setup.setRapsheetKey` | `setup:set-rapsheet-key` | setRapsheetKey |
| `setup.encryptStorage` | `setup:encrypt-storage` | encryptStorageWithRapsheetKey |
| `setup.connectGoogleDrive` | `setup:connect-google-drive` | assertProfileCanChange; connectGoogleDrive |
| `setup.cancelConnect` | `setup:cancel-connect` | googleDriveAuthCancelled; auth-child kill |
| `setup.prepareGoogleDrive` | `setup:prepare-google-drive` | prepareGoogleDriveSetup |
| `setup.ensureDriveFolder` | `setup:ensure-drive-folder` | ensureDriveFolder; delegates preparation |
| `setup.testMount` | `setup:test-mount` | testMount; real mount/lock |
| `setup.installUsbKey` | `setup:install-usb-key` | installUsbKey |
| `setup.installStartupShortcut` | `setup:install-startup-shortcut` | installStartupShortcut |
| `setup.setStartupEnabled` | `setup:set-startup-enabled` | setStartupEnabled |
| `setup.complete` | `setup:complete` | completeFirstRunSetup |
| `setup.openWinFspDownload` | `setup:open-winfsp-download` | openWinFspDownload; opens official releases page |
| `setup.resetAccount` | `setup:reset-account` | resetAccountForReconnect; different from catalog disconnect |
| `getSessionDuration` | `rapsheet:get-session-duration` | loadDeviceConfig; default 60 |
| `setSessionDuration` | `rapsheet:set-session-duration` | saveDeviceConfig; clamps 5-180 minutes |
| `getStorageMode` | `rapsheet:get-storage-mode` | storageMode |
| `setStorageMode` | `rapsheet:set-storage-mode` | assertProfileCanChange; saveDeviceConfig |
| `getDeviceStatus` | `rapsheet:get-device-status` | getDeviceStatus |
| `getMountStatus` | `rapsheet:get-mount-status` | mountedSessionStatus |
| `unlock` | `rapsheet:unlock` | Password/USB selection; mountGoogleDrive; timer |
| `lockSession` | `rapsheet:lock-session` | lockAndSyncSession; lockUnmountPromise |
| `openMountedDrive` | `rapsheet:open-mounted-drive` | Active/ready drive check; openMountedDrive |
| `checkTrustedUsb` | `rapsheet:check-trusted-usb` | hasTrustedUsbKey; safe readiness flags |
| `getUsbKeyStatus` | `rapsheet:get-usb-key-status` | usbKeyManagerStatus |
| `removeUsbKey` | `rapsheet:remove-usb-key` | removeUsbKeyFromAllowList |
| `minimizeWindow` | `rapsheet:minimize-window` | hideMainWindowToTray |
| `closeWindow` | `rapsheet:close-window` | hideMainWindowToTray |
| `resizeWindow` | `rapsheet:resize-window` | Fixed 560x320; supplied height is ignored |

### Main events

`notifyRenderer` is the sender; preload is the immediate relay and the renderer subscription effect is the consumer.

| Preload subscription | Exact event | Purpose / payload constraint |
| --- | --- | --- |
| `profiles.onChanged` | `rapsheet:profile-changed` | Catalog changes; renderer resets only if activeId changes |
| `onAutoMounted` | `rapsheet:auto-mounted` | USB auto-mount; profileId/drive/remotePath/duration |
| `onAutoMountState` | `rapsheet:auto-mount-state` | USB mount/lock/error and unexpected mount exit |
| `onAutoLocked` | `rapsheet:auto-locked` | USB removal or screen lock; possible pendingSync |
| `onSessionExpired` | `rapsheet:session-expired` | Backend expiry; possible pendingSync |
| `onDriveUnmounted` | `rapsheet:drive-unmounted` | profileId and local-copy syncing flag |
| `onSyncState` | `rapsheet:sync-state` | profileId; idle or sync-pending outcome |

## Diagnostics

`registerTrustedHandler`, `runRclone`, `runCommand`, and `setMountState` record operations/command timings and known failure categories. Renderer `reportRendererFailure` reports fixed error/rejection/CSP codes; main records browser load/crash events. `renderer-loaded` confirms document loading; `renderer-ready` follows React startup initialization.

`safeRecord` drops unknown events/operations/fields and accepts bounded scalar values. `createDiagnostics` rotates two approximately 512 KiB JSONL files under app-data `diagnostics/`; `report` includes at most 250 safe events. `diagnosticReport` adds safe state flags/profile count/storage mode and a backend fingerprint. Export uses a local save dialog; no automatic upload. Logging failure does not abort vault work.

Authoritative privacy and debugging details: [DIAGNOSTICS.md](../../DIAGNOSTICS.md). Never add keys, tokens, profile names, USB identities, paths, filenames, raw command output or arbitrary renderer messages to the report. The main fingerprint covers the declared backend files, not every repository asset.

## Verification and uncertainty

Use [verification commands](verification.md) for focused Node test files. Diagnostics tests prove filtering/rotation/categories. The VM main harness tests actual registered handlers with selected dependencies replaced. Neither proves a live Electron window, tray, Windows shortcut, screen-lock behavior, or physical USB. This pass inspected lifecycle/bridge relationships and ran `verify`; no live desktop session was launched.
