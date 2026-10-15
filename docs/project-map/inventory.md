# Project file inventory

[Project map](../PROJECT_MAP.md) · [Flows](flows.md)

Paths are repository-relative. Reviewed 2026-10-03 against Git tracked/non-ignored untracked inventory and bounded filesystem enumeration. Every first-party path has an individual entry and reachable behavioral owner, not a claimed human maintainer. Main-process domain behavior also belongs to the [vault area](areas/vault.md).

## Root, configuration, and automation

| Path | Classification | Role | Owning area | Identifier / consumer |
| --- | --- | --- | --- | --- |
| `.gitignore` | First-party configuration | Dependency/output, legacy runtime, vendor-temp, downloaded rclone and OAuth exclusions | [tooling](areas/tooling.md) | Ignored families below |
| `AGENTS.md` | First-party instructions | Map-first routing and documentation maintenance | [tooling](areas/tooling.md#documentation-ownership) | Contributors and agents |
| `LICENSE` | First-party license | Proprietary license for original material owned by Hiten-dev-ai; third-party terms excluded | [tooling](areas/tooling.md#documentation-ownership) | Copyright and permission boundary |
| `README.md` | First-party documentation | Product workflows, storage/security limits and development entry | [tooling](areas/tooling.md#documentation-ownership) | Focused guides and project map |
| `package.json` | First-party configuration | Electron entry, npm scripts, NSIS/resource packaging and versions | [tooling](areas/tooling.md#build-and-ci) | main; scripts; build |
| `package-lock.json` | First-party generated configuration | Lockfile v3; exact dependency graph and root version | [tooling](areas/tooling.md#build-and-ci) | npm ci; check-project.cjs |
| `.github/workflows/ci.yml` | First-party automation | Windows validation and conditional packaging/artifact upload | [tooling](areas/tooling.md#build-and-ci) | validate; package |
| `index.html` | First-party renderer entry | Root element, CSP, external stylesheet and module entry | [renderer](areas/renderer.md) | root; src/renderer/main.jsx |
| `vite.config.js` | First-party build configuration | React transform, loopback server, relative assets and renderer output | [renderer](areas/renderer.md) | defineConfig; dist/renderer |
| `start_rapsheet.bat` | First-party launcher | Runs development or hidden development from its directory | [tooling](areas/tooling.md#operations-and-launchers) | dev; dev:hidden |
| `launch_rapsheet.vbs` | First-party launcher | Starts batch launcher hidden and forwards optional mode | [tooling](areas/tooling.md#operations-and-launchers) | WshShell.Run; start_rapsheet.bat |
| `reset_state.bat` | First-party operation | Runs reset then clean, stops on errors, retains installers | [tooling](areas/tooling.md#operations-and-launchers) | reset:state; clean |

## Desktop and vault code

| Path | Classification | Role | Owning area | Identifier / consumer |
| --- | --- | --- | --- | --- |
| `electron/main.cjs` | First-party source | Composition/lifecycle/IPC plus account, USB, encryption, mount and recovery orchestration | [desktop](areas/desktop.md) | createWindow; registerTrustedHandler; vault.md also owns domain behavior |
| `electron/preload.cjs` | First-party source | Renderer method/event bridge without Node exposure | [desktop](areas/desktop.md#ipc-catalog) | contextBridge.exposeInMainWorld; window.rapsheet |
| `electron/diagnostics.cjs` | First-party source | Allow-listed reports, failure codes and bounded log rotation | [desktop](areas/desktop.md#diagnostics) | createDiagnostics; failureCode; safeRecord |
| `electron/profiles.cjs` | First-party source | Validated catalog persistence, profile selection/removal and USB routing | [vault](areas/vault.md#profiles-and-persistence) | loadCatalog; profileDirectory; removeProfile; profileForUsbPayload |
| `electron/google-oauth.cjs` | First-party source | Desktop client validation, safe labels and staged authorization replacement | [vault](areas/vault.md#google-authorization) | desktopClient; readDesktopClient; connectionStatus; replaceAuthorization |
| `electron/remote-metadata.cjs` | First-party source | Safe remote folders/names and exact missing-path classification | [vault](areas/vault.md#metadata-and-drive-layout) | safeMetadataFolder; safeCryptRemoteName; isMissingDrivePathResult |
| `electron/drive-layout.cjs` | First-party source | Canonical/legacy roots, conflict-safe rename plan and rebasing | [vault](areas/vault.md#metadata-and-drive-layout) | ROOT_FOLDER; LEGACY_ROOT_FOLDER; planRootRename; rebaseLegacyFolder |
| `electron/mount-options.cjs` | First-party source | Mode/default/recovery selection and shared fixed full-cache flags | [vault](areas/vault.md#mount-sync-and-recovery) | storageMode; sessionStorageMode; vfsMountArgs |
| `electron/vfs-cache.cjs` | First-party source | Dirty/damaged metadata guard without file-payload reads | [vault](areas/vault.md#mount-sync-and-recovery) | assertVfsCacheClean; lock/recovery/OAuth/disconnect |
| `src/renderer/main.jsx` | First-party source | React state/actions/panels, stale-reply protection and diagnostic hooks | [renderer](areas/renderer.md) | App; rapsheetApi; restoreMountedSession; renderSettings; renderDriveManager; renderKeyManager |
| `src/renderer/styles.css` | First-party source | Window/dialog layout, keyboard focus, native progress and reduced motion | [renderer](areas/renderer.md) | .rapsheet; .time-track; .progress-line; .settings-panel; .key-manager-panel |

## Scripts and resource inputs

| Path | Classification | Role | Owning area | Identifier / consumer |
| --- | --- | --- | --- | --- |
| `scripts/check-project.cjs` | First-party tooling | Entry/version/resource/security/mount invariants and release OAuth gate | [tooling](areas/tooling.md#build-and-ci) | --release; --existing-accounts |
| `scripts/vendor-deps.cjs` | First-party tooling | Downloads missing rclone binaries while retaining usable binaries | [tooling](areas/tooling.md#assets-and-vendored-resources) | downloadRcloneBuild |
| `scripts/make-icons.cjs` | First-party tooling | Converts supplied PNG to generated Windows ICO | [tooling](areas/tooling.md#assets-and-vendored-resources) | pngToIco; build:icons |
| `scripts/electron-builder-existing.cjs` | First-party configuration | Existing-account package metadata and installer-name override | [tooling](areas/tooling.md#build-and-ci) | athercryptBuild; artifactName |
| `scripts/installer.nsh` | First-party installer input | Removes current/legacy startup shortcuts on uninstall | [tooling](areas/tooling.md#operations-and-launchers) | customInstall; customUnInstall |
| `scripts/clean.cjs` | First-party tooling | Removes bounded generated renderer/ICO output | [tooling](areas/tooling.md#operations-and-launchers) | targets; clean |
| `scripts/reset-state.cjs` | First-party operation | Windows state reset with pending-session refusal for every profile | [tooling](areas/tooling.md#operations-and-launchers) | profilePendingSessions; reset:state |
| `scripts/remove-installed.cjs` | First-party operation | Bounded install/path/registry/shortcut removal and optional data purge | [tooling](areas/tooling.md#operations-and-launchers) | removePath; removeRegistryEntries; --purge-data |
| `scripts/benchmark-drive.cjs` | First-party tooling | Read-only plain/crypt root timings and optional transport probes | [tooling](areas/tooling.md#operations-and-launchers) | probe; --transport |
| `resources/icons/rapsheet-icon.png` | First-party source asset | One supplied PNG for app/tray/installer; path/file metadata inspected | [tooling](areas/tooling.md#assets-and-vendored-resources) | appIconPath; make-icons.cjs; package resources |

## Tests

| Path | Classification | Role | Owning area | Identifier / consumer |
| --- | --- | --- | --- | --- |
| `tests/diagnostics.test.cjs` | First-party test | Report privacy/categories/rotation and unwritable logging | [verification](areas/verification.md) | logger; diagnostics helpers |
| `tests/drive-layout.test.cjs` | First-party test | Recognized rename, case/conflict refusal and rebasing | [verification](areas/verification.md) | planRootRename; rebaseLegacyFolder |
| `tests/google-oauth.test.cjs` | First-party test | Native client validation and staged success/failure preservation | [verification](areas/verification.md) | fixture; replaceAuthorization |
| `tests/main-workflow.test.cjs` | First-party test | Registered IPC in VM; unlock guards, OAuth/removal and recovery ordering | [verification](areas/verification.md) | harness; actual main source with selected dependencies replaced |
| `tests/mount-options.test.cjs` | First-party test | Legacy modes, unknown recovery refusal and fixed/full-cache flags | [verification](areas/verification.md) | vfsMountArgs; sessionStorageMode |
| `tests/profiles.test.cjs` | First-party test | Catalog isolation/selection/removal and USB routing | [verification](areas/verification.md) | withState; profile exports |
| `tests/remote-metadata.test.cjs` | First-party test | Folder/remote injection refusal and missing-path classification | [verification](areas/verification.md) | Metadata helper exports |
| `tests/vfs-cache.test.cjs` | First-party test | Clean/missing and dirty/damaged/unknown cache metadata | [verification](areas/verification.md) | assertVfsCacheClean |
| `tests/local-mount.integration.cjs` | First-party integration fixture | Temporary encrypted local mount, RC auth, open writer and file operations | [verification](areas/verification.md#integration-boundaries) | main; both option sets with local backend |
| `tests/cloud-mount.integration.cjs` | First-party live integration fixture | Random cloud folder, timings/write proof and preserved failure cache | [verification](areas/verification.md#integration-boundaries) | measure; opt-in selected real profile |
| `tests/renderer.integration.cjs` | First-party browser fixture | Mocked bridge, 560x320 bounds, setup/removal/timer/transition/CSP | [verification](areas/verification.md#integration-boundaries) | fixture; capture; main; Playwright/Edge |
| `tests/electron-startup.integration.cjs` | First-party Electron fixture | Isolated app data, Windows software-compositor status, delayed load visibility, 16 reopen frame checks and UI preservation | [verification](areas/verification.md#integration-boundaries) | run; real main/preload/renderer via Playwright Electron |

## Documentation and navigation

| Path | Classification | Role | Owning area | Identifier / consumer |
| --- | --- | --- | --- | --- |
| `docs/PROJECT_MAP.md` | First-party documentation | Stable routing, area index, runtime and coverage entry | [tooling](areas/tooling.md#documentation-ownership) | Every project change starts here |
| `docs/DATA_SAFETY.md` | First-party documentation | Persistence/cache/recovery, keys, disconnect and credentials | [vault](areas/vault.md) | Persistence/security edits |
| `docs/DIAGNOSTICS.md` | First-party documentation | Feedback loop, privacy, fixture prerequisites and dated evidence | [desktop](areas/desktop.md#diagnostics) | Also consumed by verification area |
| `docs/GOOGLE_OAUTH.md` | First-party documentation | Publisher prerequisite, sign-in workflows and packaging limits | [vault](areas/vault.md#google-authorization) | Also consumed by build tooling |
| `docs/RELEASE_NOTES_0.1.1.md` | First-party historical documentation | v0.1.1 behavior, upgrade note, verification and installer hashes | [tooling](areas/tooling.md#documentation-ownership) | Historical evidence |
| `docs/releases/v0.1.2.md` | First-party historical documentation | v0.1.2 behavior, quota and installer/installation record | [tooling](areas/tooling.md#documentation-ownership) | Historical evidence |
| `docs/releases/v0.1.3.md` | First-party historical documentation | Limited existing-account ARM64 build/installation and limits | [tooling](areas/tooling.md#documentation-ownership) | Historical evidence |
| `docs/releases/v0.1.4.md` | First-party upgrade documentation | Hidden startup/personal-key changes, ARM64 build/install evidence and limits | [tooling](areas/tooling.md#documentation-ownership) | Dated verification |
| `docs/releases/v0.1.5.md` | First-party upgrade documentation | Blank startup frame fix, real Electron proof and ARM64 reinstall evidence | [tooling](areas/tooling.md#documentation-ownership) | Dated verification |
| `docs/releases/v0.1.6.md` | First-party upgrade documentation | Persistent post-reboot report, software rendering mitigation and ARM64 reinstall evidence | [tooling](areas/tooling.md#documentation-ownership) | Dated verification and unresolved reboot check |
| `docs/project-map/inventory.md` | First-party documentation | Individual paths and classified families | [tooling](areas/tooling.md#documentation-ownership) | Map coverage reconciliation |
| `docs/project-map/flows.md` | First-party documentation | Cross-area startup/user/recovery/build chains | [tooling](areas/tooling.md#documentation-ownership) | Behavior tracing |
| `docs/project-map/areas/desktop.md` | First-party documentation | Lifecycle, IPC/event catalog and diagnostic ownership | [tooling](areas/tooling.md#documentation-ownership) | Desktop editing boundary |
| `docs/project-map/areas/vault.md` | First-party documentation | Accounts/OAuth/metadata/encryption/USB/mount constraints | [tooling](areas/tooling.md#documentation-ownership) | Vault editing boundary |
| `docs/project-map/areas/renderer.md` | First-party documentation | UI owners/state relationships and CSS/CSP constraints | [tooling](areas/tooling.md#documentation-ownership) | Renderer editing boundary |
| `docs/project-map/areas/tooling.md` | First-party documentation | Build/CI/assets/operations/commands and docs ownership | [tooling](areas/tooling.md#documentation-ownership) | Tooling editing boundary |
| `docs/project-map/areas/verification.md` | First-party documentation | Test ownership, prerequisites, scope and review record | [tooling](areas/tooling.md#documentation-ownership) | Verification selection |
| `release/release-notes-0.1.2.md` | First-party ignored local documentation | Optional publication copy of v0.1.2 notes with release-specific external links | [tooling](areas/tooling.md#documentation-ownership) | Absent in normal checkout; authoritative docs/releases/v0.1.2.md |

## Classified families and boundaries

These bounded families are not substitutes for first-party file entries. New source inside an excluded family needs its own row. The ignored publication document above is a known exception.

| Bounded root / pattern | Classification / purpose | Owner / generator or consumer | Inspected scope |
| --- | --- | --- | --- |
| `.git/` | Repository metadata | Git | No application-source review |
| `node_modules/` | Installed upstream dependencies/tooling | [Tooling](areas/tooling.md); lockfile / `npm ci` | Present; dependency internals not traversed; no tracked customization |
| `dist/renderer/` | Generated renderer HTML/JS/CSS/assets | [Renderer](areas/renderer.md); Vite / source entries | Present; edit source and rebuild |
| `build/icon.ico` | Generated Windows icon | [Tooling](areas/tooling.md); `make-icons.cjs` / supplied PNG | Present; only observed file under `build/` |
| `release/*-Setup-*.exe`, `release/win-*-unpacked/`, `release/builder-debug.yml`, `release/latest.yml`, `release/SHA256SUMS-*.txt` | Installer/unpacked/update/checksum output | [Tooling](areas/tooling.md); electron-builder/release process | Present; metadata checked, package binaries not revalidated; local notes exception above |
| `release/qa-*.png` | Generated local UI verification images | [Verification](areas/verification.md); renderer fixture screenshots | 0.1.4 Use my key layout visually inspected; not source/publication input |
| `.electron-dist/` | Historical alternate generated Electron output | [Tooling](areas/tooling.md); `clean.cjs` retains boundary | Absent at baseline |
| `resources/.vendor-tmp/` | Temporary upstream download/extraction | [Tooling](areas/tooling.md); `vendor-deps.cjs` | Absent at baseline |
| `resources/bin/` | Ignored build-downloaded third-party binaries/notices | [Tooling](areas/tooling.md); `vendor-deps.cjs` / `bundledRclonePath` | rclone ARM64/x64 and COPYING notices fetched during packaging; Git checkout contains no binaries |
| WinFsp installation | External runtime prerequisite | [Tooling](areas/tooling.md); setup opens official release page | User installs separately; installer is not downloaded or bundled |
| `resources/oauth/google-client.json` | Ignored publisher native-client configuration | [Vault](areas/vault.md#google-authorization), [tooling](areas/tooling.md); publisher/CI input | Resource/directory absent at baseline; record role/keys only |
| `.rapsheet/` | Ignored legacy local runtime state | [Vault](areas/vault.md#profiles-and-persistence); `legacyDeviceConfigPath` | Present; contents/count not inspected; not disposable output |
| `.venv/`, `__pycache__/`, `*.py[cod]`, `*.egg-info/` | Historical Python dependency/bytecode ignore families | [Tooling](areas/tooling.md); `.gitignore` | No corresponding first-party Python source or these root directories found |
| `%APPDATA%/Rapsheet/{state,diagnostics}/`, `%APPDATA%/AtherCrypt/{state,diagnostics}/` | External app data, credentials, plaintext cache, ciphertext and logs | [Vault](areas/vault.md), [desktop](areas/desktop.md#diagnostics) | Outside checkout; no contents inspected |
| USB volume `rapsheet.key` and `rapsheet.key.new` | External portable credential / staging | [Vault](areas/vault.md#password-and-usb-keys); main `USB_KEY_FILE`, `installUsbKey` | Source declaration inspected; physical volumes not inspected |
| Google Drive `AtherCrypt/` and recognized legacy roots | External source/ciphertext/metadata/history | [Vault](areas/vault.md#metadata-and-drive-layout) | Source layout mapped; no remote file/account contents inspected |

## Coverage accounting

Baseline: **54 tracked paths**, **51 first-party files** including the supplied PNG/lockfile, and **3 vendored binaries**. This refresh adds **7 map documents**, yielding **61 tracked/non-ignored paths**, of which **58 are first-party**. The ignored local publication document adds one accessible first-party path: **59 first-party paths and 62 individual entries** in this workspace.

Root dotfiles, source, tests, scripts, docs, automation and resource paths were enumerated. Baseline non-ignored untracked files: none. Ignored output metadata was checked for first-party exceptions; dependencies/runtime stores were not traversed. No submodule, nested first-party Git checkout, or linked source directory was found in inspected scope. Vendor internals, runtime/credential contents, physical USB, remote Drive data and installed packages are outside source-review coverage. See [review outcomes](areas/verification.md#review-record).

2026-10-05 incremental update adds `docs/releases/v0.1.4.md`: **62 tracked/non-ignored paths**, **59 first-party files** and **3 vendor binaries**; with the optional publication document, **63 inventory entries**. Startup, OAuth/IPC, settings, tests and affected guides were reviewed. Generated ARM64 packages and installed state checks are described in the upgrade record; unrelated source retains baseline coverage.

0.1.5 adds the Electron startup fixture and upgrade record: **64 tracked/non-ignored files**, **61 first-party files** and **3 vendor binaries**; **65 inventory entries** including the optional publication document. Review scope is display/readiness, immediate tests/build and related guides; source ownership did not move.

0.1.6 adds the follow-up upgrade record: **65 tracked/non-ignored files**, **62 first-party files** and **3 vendor binaries**; **66 inventory entries** including the optional publication document. Scope is Windows software rendering, startup tests and affected build/guides; no source ownership moved or full baseline was refreshed.

2026-10-15 dependency/license update removes four tracked paths: three upstream binaries and the obsolete installer note, and adds a proprietary LICENSE file. Current checkout has **62 tracked paths**, **62 first-party files**, and no tracked vendor binaries. rclone binaries/notices may exist under ignored `resources/bin/` after packaging; WinFsp is installed separately. Reviewed dependency acquisition, setup IPC/UI, packaging resource lists, license metadata and affected docs; no tests/build were run.
