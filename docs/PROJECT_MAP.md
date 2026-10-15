# AtherCrypt Project Map

AtherCrypt is one Windows desktop app: Electron main process, sandboxed React/Vite renderer, rclone downloaded during packaging, and user-installed WinFsp. It mounts an encrypted Google Drive vault at fixed `R:`. Each Drive profile owns credentials, metadata, caches, and recovery state; one profile mounts at a time. There is no separate server, database, workspace package, or nested first-party project.

Read [AGENTS.md](../AGENTS.md), use the routing table, then read the named implementation and immediate callers. Paths below are repository-relative; the root is the directory containing `package.json`. Read the applicable [data boundaries](DATA_SAFETY.md), [diagnostics](DIAGNOSTICS.md), and [publisher OAuth guide](GOOGLE_OAUTH.md) before edits.

## Change routing

| Behavior / search terms | Owning path and symbol | Immediate caller / consumer | Detail / verification |
| --- | --- | --- | --- |
| Startup, persistent black window after reboot, graphics, first paint, tray, Start with Windows | `electron/main.cjs`: `app.disableHardwareAcceleration`, `isHiddenLaunch`, `showMainWindow`, `createWindow`, `mainWindowPainted`, `mainRendererReady`, `mainWindowShowRequested`, `createTray`, `installStartupShortcut` | `package.json.main`; pre-ready Windows rendering policy; second-instance args; renderer ready effect and `toggleStartup` | [Desktop](project-map/areas/desktop.md); workflow tests; `test:startup` checks actual compositor; installed hidden launch; cold reboot remains unverified |
| Drive Manager, multi-account, select, rename, disconnect | `electron/profiles.cjs`: `removeProfile`; main `activateDriveProfile`, `disconnectDriveProfile` | Preload `profiles`; renderer `selectDrive`, `saveDriveName`, `disconnectAccount` | [Profiles](project-map/areas/vault.md#profiles-and-persistence); profile/workflow tests; second/last-Drive browser fixtures |
| Google sign-in, Use my key, Client key / Secret | `electron/google-oauth.cjs`: `desktopClient`, `replaceAuthorization`; main `publisherGoogleClient`, `authorizeGoogleDrive`, `verifyGoogleDriveAuthorization` | Preload `googleOAuth.useCustom`; renderer `updateGoogleConnection`, `renderSettings` | [OAuth](project-map/areas/vault.md#google-authorization); both-mode workflow/browser tests; live sign-in |
| Google setup, restore, missing metadata | Main `connectGoogleDrive`, `prepareGoogleDriveSetup`, `readRemoteSetupMetadata`; `electron/remote-metadata.cjs` | Renderer `connectAndPrepareGoogleDrive`; main `syncRemoteSetupMetadataToLocal` | [Setup flow](project-map/flows.md#connect-and-prepare-a-drive); metadata/workflow tests |
| Drive-folder rename, Rapsheet compatibility | `electron/drive-layout.cjs`: `planRootRename`; main `migrateLegacyRootFolder`, `ensureCanonicalDriveLayout` | Setup preparation and `mountGoogleDrive` after recovery | [Layout](project-map/areas/vault.md#metadata-and-drive-layout); layout/workflow tests; live folder-ID check |
| Password, crypt remote, encryption | Main `setRapsheetKey`, `verifyRapsheetKey`, `ensureCryptRemote`, `encryptStorageWithRapsheetKey` | Renderer `saveSetupKey`, `encryptStorage`, `unlock`; preload `setup` | [Keys](project-map/areas/vault.md#password-and-usb-keys); workflow tests; isolated vault |
| USB enrollment, detection, routing, portable unlock, revocation | Main `removableDriveRoots`, `usbDriveIdentity`, `installUsbKey`, `autoMountFromTrustedUsb`; profiles `profileForUsbPayload` | USB watcher; renderer `renderKeyManager`, `addUsbKeyFromManager`, `removeUsbKeyFromManager` | [USB flow](project-map/flows.md#usb-enrollment-and-automatic-unlock); profile/workflow tests; physical USB |
| Unlock, mount, Explorer, lock, sync, crash recovery | Main `rapsheet:unlock`, `mountGoogleDrive`, `startFixedDriveMount`, `scheduleExplorerOpen`, `lockAndSyncSession`, `recoverPendingLocalSession` | Preload `unlock`, `lockSession`; renderer `unlock`, `restoreMountedSession`; timer/USB/system lock | [Mount flow](project-map/flows.md#unlock-mount-lock-and-recovery); workflow tests; `rtk npm run test:mount:local` |
| Cloud VFS/local-copy toggle, dirty cache, queued uploads, quota | `electron/mount-options.cjs`: `vfsMountArgs`, `sessionStorageMode`; `electron/vfs-cache.cjs`: `assertVfsCacheClean`; main `waitForVfsWrites`, `formatRapsheetError` | Mount/recovery, OAuth and disconnect guards; renderer `changeStorageMode` | [Mount constraints](project-map/areas/vault.md#mount-sync-and-recovery); option/cache/workflow tests; opt-in cloud fixture |
| Timer, hide/show, transition flashes | Main `startSessionCountdown`, `mountedSessionStatus`; renderer `sessionEndsAt`, `mountStatusEpochRef`, `unlockInFlightRef` | Backend timer; renderer events and visibility effect | [Renderer](project-map/areas/renderer.md); workflow/browser fixtures; actual window |
| UI, styling, setup/settings/key manager, CSP | `src/renderer/main.jsx`: `App`, `renderSettings`, `renderDriveManager`, `renderKeyManager`; `src/renderer/styles.css`, `index.html` | `createWindow`; preload; `vite.config.js` | [Renderer](project-map/areas/renderer.md); build; `rtk npm run test:renderer` with Playwright/Edge |
| IPC, trust boundary, diagnostics export | `electron/preload.cjs`; main `registerTrustedHandler`, `diagnosticReport`; `electron/diagnostics.cjs` | Renderer `rapsheetApi`, `reportRendererFailure`, `exportDiagnostics`; command wrappers | [Complete IPC catalog](project-map/areas/desktop.md#ipc-catalog); diagnostics/workflow tests |
| Read-only cloud latency probes | `scripts/benchmark-drive.cjs`: `probe` | Active profile configuration and bundled rclone | [Tooling](project-map/areas/tooling.md); live credentials/network required |
| Build, assets, installers, CI, existing-account update | `package.json`; `scripts/check-project.cjs`, `vendor-deps.cjs`, `make-icons.cjs`, `electron-builder-existing.cjs`, `installer.nsh`; `.github/workflows/ci.yml` | npm scripts; electron-builder; CI `validate` / `package` | [Build flow](project-map/flows.md#build-and-release); verify; packaging only when requested |
| Reset, uninstall, purge, clean, legacy launchers | `scripts/reset-state.cjs`, `remove-installed.cjs`, `clean.cjs`; root batch/VBScript launchers | npm operations and Windows shortcuts | [Operations](project-map/areas/tooling.md#operations-and-launchers); pending-session/path guards; no Drive deletion |
| Test selection and fixture prerequisites | `tests/` | `package.json.scripts`; CI validation | [Verification](project-map/areas/verification.md); distinguish unit/mock/local/live scope |
| Navigation, guides, release evidence, project license | `AGENTS.md`, `README.md`, `LICENSE`, `docs/` | Contributors and agents | [Inventory](project-map/inventory.md); maintain routes, ownership, links, constraints, and checks |

## Architecture and area index

`package.json.main` starts `electron/main.cjs`. `createWindow` loads Vite's `index.html` for hot reload or `dist/renderer/index.html` for local/packaged rendering. React calls `window.rapsheet` through preload; trusted main-process handlers own filesystem, OAuth, rclone, WinFsp, and Windows operations. Backend events return through preload subscriptions to React. Backend helpers are CommonJS; renderer/build configuration use ES modules.

```text
./                         package.json, lockfile, HTML/Vite config, instructions, launchers
  .github/workflows/       Windows CI validation and conditional packaging
  electron/                main entry, preload, backend helpers
  src/renderer/            React interface and stylesheet
  scripts/                 build/resource tools and explicit Windows operations
  resources/               icon source, ignored build-downloaded ARM64/x64 rclone, OAuth input
  tests/                   helper/workflow tests and separate integration fixtures
  docs/                    authoritative workflow, security and debugging guides
    PROJECT_MAP.md         stable routing entry
    project-map/           complete inventory and cross-area flows
      areas/               desktop, vault, renderer, tooling, verification maps
    releases/              historical build/install evidence
  dist/, build/, release/  generated output; local publication exception in inventory
  .rapsheet/               preserved legacy runtime state, not build output
```

| Area | Purpose / roots | Main relationships | Detail |
| --- | --- | --- | --- |
| Desktop | Main composition/lifecycle, preload, diagnostics in `electron/` | Renderer bridge; vault orchestration; Windows lifecycle and privacy-filtered reports | [Desktop](project-map/areas/desktop.md) |
| Vault | Main vault functions and profiles/OAuth/layout/metadata/mount/cache helpers | Profile state, USB, Google Drive, rclone, WinFsp; desktop IPC registration | [Vault](project-map/areas/vault.md) |
| Renderer | `src/renderer/`, `index.html`, `vite.config.js` | Preload methods/events; build output consumed by main | [Renderer](project-map/areas/renderer.md) |
| Tooling and docs | Root manifests/launchers, `scripts/`, `resources/`, `.github/`, `docs/` | npm/CI; backend resources; authoritative workflow/security/release guides | [Tooling](project-map/areas/tooling.md) |
| Verification | `tests/` | Helpers; VM main harness; mocked browser bridge; local or opt-in live mount | [Verification](project-map/areas/verification.md) |

The [complete inventory](project-map/inventory.md) lists files and classified families. [Flows](project-map/flows.md) trace the execution boundaries. Supporting maps describe editing ownership; the skill requires no runtime directory moves.

## Runtime and commands

All commands run from the project root. Definitions and prerequisites are in [tooling](project-map/areas/tooling.md) and [verification](project-map/areas/verification.md).

- `rtk npm run dev:local` builds the renderer and starts source Electron with `--local-renderer`; `rtk npm run dev` starts hot reload at loopback port 5288. Both use real app data. Close the installed instance first.
- `rtk npm run verify` runs syntax checks, unit/workflow tests, project invariants, and renderer build. Browser/local mount/cloud fixtures are separate.
- `rtk npm run test:renderer` needs built output, Playwright, and Edge or another configured channel. `rtk npm run test:mount:local` needs Windows, WinFsp, bundled rclone, and a free fixture drive letter.
- `rtk npm run test:startup` needs built renderer, Playwright and the installed project Electron binary. It isolates app data and tests actual startup/frame readiness and reopen paint without cloud or vault operations.
- Runtime switches: `RAPSHEET_TEST_MODE`, `--test-mode`, `--local-renderer`, `--hidden` / `--start-hidden`. Source-only OAuth override: `ATHERCRYPT_GOOGLE_CLIENT_FILE`. Fixture overrides: `ATHERCRYPT_PLAYWRIGHT_ROOT`, `ATHERCRYPT_TEST_BROWSER`. CI secret: `ATHERCRYPT_GOOGLE_CLIENT_JSON`. Area maps explain scope/precedence; never record values.
- Writable data uses existing `%APPDATA%/Rapsheet`, otherwise `%APPDATA%/AtherCrypt`. `state/profiles.json` owns selection; legacy state stays at the state root, UUID profiles use `state/profiles/<id>/`. Preserve ciphertext, both plaintext VFS caches, credentials, and recovery markers. See [data safety](DATA_SAFETY.md).
- Packaging requires [publisher OAuth](GOOGLE_OAUTH.md). `dist:win:arm64:existing` is an explicitly limited existing-account update. Source pushes do not publish installers or create GitHub releases. Historical evidence stays under `docs/releases/`.

## Coverage and verification record

Full mapping baseline: **2026-10-03**, source commit `e320dd0fe686dfd677e5e1e496ab521153ce5f88` on `main`; map changes use `codex/project-map-coverage`. Starting tree was clean and matched `origin/main`. New map files and the identified ignored local publication document are included in the inventory.

Coverage is complete for accessible first-party inventory. Manifests, registration, implementation boundaries and immediate consumers, test harnesses, scripts, configuration, authoritative docs, and asset consumers were inspected. Ignored roots were checked by metadata/generator; dependency/vendor internals and runtime/credential contents were not inspected. No nested repository or linked first-party source directory was found in inspected scope. See [counts and exclusions](project-map/inventory.md#coverage-accounting).

`rtk npm run verify` passed on 2026-10-03: 60 tests, syntax/project checks, renderer build. [Verification](project-map/areas/verification.md#review-record) records map checks and unexecuted integration scope. Live Google OAuth/quota, physical USB identity, Explorer, and installed-package behavior remain outside this pass. Update affected entries with each change; an incremental review must not advance the full-baseline date.

Incremental scope on **2026-10-05**: hidden startup/second-instance handling, startup registration, personal-key IPC/validation, settings fields/privacy, immediate tests, version/build and affected guides. See [0.1.4 upgrade evidence](releases/v0.1.4.md) and [focused verification](project-map/areas/verification.md#review-record). The full-map baseline above remains historical.

0.1.5 incremental scope on the same date: first-paint/React-ready display gate, queued manual opening, repaint on reopen, real Electron startup fixture and immediate callers/build/docs. See [0.1.5 evidence](releases/v0.1.5.md). Existing state and pending recovery remain intact; no full rescan.

0.1.6 follow-up: user clarified a persistent post-reboot black window requiring full quit/relaunch. The delayed-load reproduction does not establish its cause. Windows now selects software rendering before Electron readiness; tests check the actual backend. See [0.1.6 evidence and reboot limitation](releases/v0.1.6.md). Review covers graphics startup policy and immediate tests/build/docs.

Incremental scope on **2026-10-15**: dependency cleanup, rclone build-time downloads, external WinFsp setup, proprietary license metadata, packaging checks and affected maps/guides. Tracked rclone/WinFsp binaries and obsolete installer instructions are removed. No runtime tests were run.
