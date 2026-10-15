# Build, tooling, operations, assets, and documentation

[Project map](../../PROJECT_MAP.md) · [Inventory](../inventory.md) · [Build flow](../flows.md#build-and-release)

## Ownership

Individual file roles are in [root/configuration](../inventory.md#root-configuration-and-automation), [scripts/resources](../inventory.md#scripts-and-resource-inputs), and [documentation](../inventory.md#documentation-and-navigation). This area owns command definitions, automation, packaging inputs, external resources, root launchers, license metadata and guide maintenance. Runtime vault logic belongs to [vault](vault.md); HTML/Vite behavior to [renderer](renderer.md); fixtures to [verification](verification.md).

## Build and CI

`package.json` defines a private version-0.1.6 application, `electron/main.cjs` as the only main entry, renderer/build dependencies, and Windows NSIS packaging. `package-lock.json` owns locked resolution for `npm ci`. There is no configured TypeScript checker or ESLint; `lint` is Node syntax checking for the listed backend/scripts. JSX compilation occurs in Vite.

`scripts/check-project.cjs` checks entry point, product name, preserved app ID `com.rapsheet.app`, matching package/lockfile versions, required resources/files, full-cache/fixed-drive flags, removable classification, external CSS/native progress, and uninstall data preservation. `--release` requires valid publisher Desktop OAuth; `--existing-accounts` permits absent publisher input but validates any present file. Normal verify does not require credentials.

`dist:win:prepare` runs release validation, downloads missing rclone binaries, builds renderer and ICO. Standard packaging includes `dist/renderer/**/*`, `electron/**/*`, `package.json`, and extra resources for OAuth/rclone/icons. WinFsp is user-installed and is not downloaded or bundled. `scripts/electron-builder-existing.cjs` inherits normal build settings, sets `athercryptBuild: existing-accounts`, and changes the artifact filename. Its npm path uses `--publish never`.

CI `.github/workflows/ci.yml` validates on push, pull_request, and workflow_dispatch with Windows/Node 22, `npm ci`, and `npm run verify`. Packaging follows successful validation only on manual dispatch or a `v*` tag ref. It writes the ignored publisher resource from secret `ATHERCRYPT_GOOGLE_CLIENT_JSON`, builds both architectures and uploads 14-day artifacts. It does not define a GitHub release-publication step.

### Configured command catalog

Run from repository root; prefix npm commands with `rtk` under host instructions. This catalog documents available operations and is not authorization to run destructive/live/package commands.

| npm script(s) | Owner / behavior | Prerequisite or side effect |
| --- | --- | --- |
| `dev`, `dev:hidden`, `dev:test` | concurrently starts Vite and Electron, optionally hidden/test flag | Installed dependencies; real app data; test flag is not isolation |
| `dev:local` | Renderer build, then `electron . --local-renderer` | Current source with real app data |
| `build`, `preview` | Vite build / preview | Produces or serves `dist/renderer` |
| `lint`, `test`, `check:project`, `verify` | Syntax, Node tests, invariants; verify chains those plus build | No browser or mount integration in verify |
| `test:mount:local`, `test:renderer`, `test:startup` | Integration harnesses | See [fixture prerequisites](verification.md#integration-boundaries) |
| `vendor:deps` | `scripts/vendor-deps.cjs` | Downloads missing/unusable rclone binaries; writes ignored `resources/bin/` files |
| `build:icons` | `scripts/make-icons.cjs` | Supplied PNG/dependencies; writes `build/icon.ico` |
| `dist:win:prepare` | Release gate, vendoring, renderer, ICO | Publisher client required |
| `dist`, `dist:win:all` | Prepare then ARM64 and x64 NSIS builds | Windows packaging; unsigned; `release/` output |
| `dist:win:arm64`, `dist:win:x64` | Prepare then requested architecture | Standard publisher gate |
| `dist:win:arm64:existing` | Existing-account gate/config; ARM64 build; no publish | Explicit limited upgrade, default new sign-in unavailable without publisher |
| `pack` | Prepare then electron-builder directory package | Same publisher gate; unpacked output |
| `clean` | `scripts/clean.cjs` | Deletes bounded generated output, retains release/data |
| `reset:state` | `scripts/reset-state.cjs` | Destructive local reset; refuses any profile pending marker |
| `remove:installed`, `remove:installed:purge` | `scripts/remove-installed.cjs` with optional `--purge-data` | Stops installed processes/removes paths/registry; normal preserves data, purge deletes it |

`rtk proxy node scripts/benchmark-drive.cjs` is a configured standalone read-only probe; `--transport` adds IPv4/HTTP2 probes. It loads the selected real profile/credentials and prints timings/counts/fixed categories. `rtk proxy node tests/cloud-mount.integration.cjs` is a standalone live writing fixture, not an npm/CI validation gate.

## Assets and vendored resources

`resources/icons/rapsheet-icon.png` is the single supplied 1024x1024 PNG source, consumed by main `appIconPath` / tray and copied as an extra resource. Header dimensions were checked during inventory. `make-icons.cjs` converts it to `build/icon.ico`, used by electron-builder. It does not regenerate artwork.

`vendor-deps.cjs` downloads missing/unusable ARM64/x64 rclone from upstream architecture archives and copies each archive's `COPYING` notice. `resources/bin/` is ignored by Git; electron-builder includes it in packaged apps. Temporary downloads/extractions use `resources/.vendor-tmp/`. Main consumes rclone through `bundledRclonePath`. WinFsp remains a runtime prerequisite; main checks its installation and setup opens the official releases page. A user installs it separately. Removing the MSI stops this project from redistributing that installer; it does not establish license compatibility for an AtherCrypt release that depends on WinFsp. Review upstream terms before shipping. Upstream binary internals and download integrity were not re-audited here. Historical package evidence belongs to release docs.

Publisher `resources/oauth/google-client.json` is ignored and absent in the baseline. Its schema/client validation belongs to OAuth helper; configuration prerequisites belong to [GOOGLE_OAUTH.md](../../GOOGLE_OAUTH.md). Never commit account tokens or map credential values.

## Operations and launchers

`start_rapsheet.bat` changes to its own directory and runs dev or dev:hidden; `launch_rapsheet.vbs` invokes it invisibly with an optional argument. Retain legacy names because callers/shortcuts may reference them. Current debugging entry is dev:local; [DIAGNOSTICS.md](../../DIAGNOSTICS.md) records an earlier launcher hang.

`reset_state.bat` invokes reset then clean and stops on failure. Reset selects legacy/fresh Windows app data and refuses pending markers at root and UUID profiles before removing state. `clean.cjs` bounds deletions to project output `dist`, `.electron-dist` and `build/icon.ico`; release/data remain. Neither operation deletes Google Drive data.

`remove-installed.cjs` owns installed-process termination, exact install/startup/shortcut path allow lists, realpath/root checks and Windows registry cleanup. Normal removal preserves app data; explicit purge includes app-data paths and is destructive. `scripts/installer.nsh` removes startup shortcuts while package NSIS settings preserve app data. Do not execute reset, purge, cleanup, vendoring or installation as a mapping check.

## Documentation ownership

| Authoritative document | Owned information / update trigger |
| --- | --- |
| [AGENTS.md](../../../AGENTS.md), [README.md](../../../README.md) | Contributor routing; product workflows, storage/security limits and development entry |
| [DATA_SAFETY.md](../../DATA_SAFETY.md) | Persistence/recovery/cache/key/account-removal boundaries; update with vault semantics |
| [DIAGNOSTICS.md](../../DIAGNOSTICS.md) | Debug loop, privacy, fixture prerequisites and dated validation evidence |
| [GOOGLE_OAUTH.md](../../GOOGLE_OAUTH.md) | Publisher setup, native auth, release/CI gates and external guidance |
| [v0.1.1 notes](../../RELEASE_NOTES_0.1.1.md), [v0.1.2](../../releases/v0.1.2.md), [v0.1.3](../../releases/v0.1.3.md), [v0.1.4](../../releases/v0.1.4.md), [v0.1.5](../../releases/v0.1.5.md), [v0.1.6](../../releases/v0.1.6.md) | Dated build/install evidence; statements are not automatically current test outcomes |
| [Project map](../../PROJECT_MAP.md), [inventory](../inventory.md), [flows](../flows.md), linked area maps | Current navigation, individual file ownership, caller/contracts, checks and coverage |

Ignored local `release/release-notes-0.1.2.md` is a publication copy inspected during inventory; authoritative tracked notes remain under docs. Generated outputs/dependencies/runtime stores are [classified explicitly](../inventory.md#classified-families-and-boundaries). Keep existing focused guides and external links instead of copying their full contents into maps.

## Verification and uncertainty

The full mapping baseline on 2026-10-03 inspected build/CI/script definitions without building or installing a package, downloading vendor files, resetting or uninstalling. The 2026-10-05 0.1.6 follow-up passed `verify`, the real-Electron startup fixture, ARM64 existing-account packaging, source/package parity and local installation/software-compositor/display checks; see [0.1.6 evidence](../../releases/v0.1.6.md). A post-install cold reboot remains unchecked. No release/tag was created. Standard packaging still requires absent publisher configuration; existing-account mode has its documented capability limit. [Verification](verification.md) separates current outcomes from historical/live evidence.
