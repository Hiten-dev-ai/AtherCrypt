# Verification ownership and scope

[Project map](../../PROJECT_MAP.md) · [Test inventory](../inventory.md#tests) · [Diagnostics guide](../../DIAGNOSTICS.md)

## Test owners and meaningful checks

| Test path | Responsible code / contracts | Scope |
| --- | --- | --- |
| `tests/diagnostics.test.cjs` | `electron/diagnostics.cjs`: `createDiagnostics`, `failureCode` | Privacy, categories, rotation, bounded reports, unwritable storage |
| `tests/drive-layout.test.cjs` | `electron/drive-layout.cjs`: `planRootRename`, `rebaseLegacyFolder` | Recognized rename, missing/case/conflict refusal |
| `tests/google-oauth.test.cjs` | `electron/google-oauth.cjs` exports | Desktop JSON/file bounds, safe status, staged commit/rollback |
| `tests/profiles.test.cjs` | `electron/profiles.cjs` exports | Catalog isolation, preserved legacy state, removal/selection, USB routing |
| `tests/remote-metadata.test.cjs` | `electron/remote-metadata.cjs` exports | Safe folders/names, exact missing-path classification |
| `tests/mount-options.test.cjs` | `electron/mount-options.cjs` exports | Default/original modes, unknown-mode refusal, full-cache/fixed-drive flags |
| `tests/vfs-cache.test.cjs` | `electron/vfs-cache.cjs`: `assertVfsCacheClean` | Clean/missing permits; dirty/damaged/unknown blocks and preserves metadata |
| `tests/main-workflow.test.cjs` | Actual main registration/orchestration, `harness` | Windows software rendering before readiness; both first-paint/readiness orders for manual/hidden launch, queued-open cancellation/repaint, hidden duplicate/manual launch, existing shortcut refresh and Run migration; personal credential validation/staging/reconnect in both modes; password/manual/USB unlock, trust/guards, same-vault auth, removal, cache/recovery ordering |

Unit fixtures use temporary directories and clean their own data. `harness` evaluates actual main source with Node VM, captures registered handlers, and replaces selected Electron/native/mount dependencies. It can restore selected real functions for orchestration tests; it does not run a real Electron renderer or connect to Drive.

Configured commands:
- `rtk npm run test`: all eight `*.test.cjs` files via Node test runner.
- Focused example: `rtk proxy node --test tests/profiles.test.cjs`. Substitute the mapped test file rather than searching the whole project.
- `rtk npm run lint`: Node syntax checks for declared backend/scripts.
- `rtk npm run check:project`: source/resource/version/build invariants.
- `rtk npm run build`: Vite renderer compilation.
- `rtk npm run verify`: lint, unit/workflow tests, project check, build, in that order.

## Integration boundaries

| Path / command | Prerequisites and implementation | What it proves / limits |
| --- | --- | --- |
| `tests/renderer.integration.cjs`; `rtk npm run test:renderer` | Built renderer; Playwright; Edge by default. `ATHERCRYPT_PLAYWRIGHT_ROOT` selects a node_modules root and `ATHERCRYPT_TEST_BROWSER` a browser channel. Serves built assets on ephemeral loopback HTTP, injects `fixture` bridge, `capture` checks bounds/Google control overlap and screenshots to temp | Setup/settings/Use my key in both modes, required fields, masked/cleared secret, saved-key reconnect, cancellation, missing publisher, Drive rename/removal, unlock transition, timer, keys, mounted protection and CSP/error signals at 560x320. No live IPC/OAuth/hardware |
| `tests/electron-startup.integration.cjs`; `rtk npm run test:startup` | Built renderer/project Electron/Playwright; temporary entry sets appData/userData inside fixture before requiring real main; 750 ms load delay; test cleans fixture | Real preload/IPC/React initialization, software compositor status on Windows and first-paint visibility for manual/hidden startup; eight reopen bitmap checks per launch; unsaved settings value survives. No real credentials, mount/cloud/USB or physical reboot |
| `tests/local-mount.integration.cjs`; `rtk npm run test:mount:local` | Windows/WinFsp/bundled rclone; chooses a free S-Z fixture letter; temp crypt source/config/cache and authenticated RC | Real encrypted read/write/rename/delete/dismount and open-writer metadata with both mode options, using a local backend. No Google quota/network result; preserves failed fixture |
| `tests/cloud-mount.integration.cjs`; `rtk proxy node tests/cloud-mount.integration.cjs` | Opt-in selected real profile with cloud crypt target, credentials, network, WinFsp/free letter. Copies credential config to temp, uses random remote fixture | Live cloud timings and encrypted write/read proof. Writes only its random folder; success cleans it, failure retains recovery cache and removes credential copy. Outside offline/CI gate; do not retry exhausted quota repeatedly |
| `scripts/benchmark-drive.cjs`; `rtk proxy node scripts/benchmark-drive.cjs` | Selected configured profile/bundled rclone/network; optional `--transport` | Read-only root timing/count/category probes; neither sustained throughput nor real write proof |

Live Google OAuth/cancellation/wrong-account restoration, remote folder-ID migration, physical removable-volume identity/reinsertion, Explorer and installed tray/screen-lock behavior require separate controlled checks. Running dev modes uses active app data; do not treat `dev:test` as a safe destructive fixture.

## Review record

Full mapping review: **2026-10-03**, source base `e320dd0fe686dfd677e5e1e496ab521153ce5f88`. All test files/harnesses and configured checks were inspected. `rtk npm run verify` **passed**: 60 tests, 0 failures, syntax checks, project invariants and renderer build.

Map validation **passed**: all 61 tracked/non-ignored paths plus the optional local publication document have individual entries; 207 local Markdown links/anchors resolve; 144 named owning symbols exist; all 41 preload invokes have registered handlers and catalog entries; all 7 preload events and 25 npm scripts are mapped. The PNG header confirms 1024x1024 dimensions. Inventory validation checks both missing and obsolete paths.

Browser, local/cloud mount, live OAuth/USB/Explorer and installer checks were not rerun. Historical successes/limits in focused guides and releases remain dated evidence, not results from this pass.

Incremental review **2026-10-05**: startup/second-instance/shortcut registration, personal-key trusted IPC and staged authorization, settings/layout/privacy and immediate tests/guides checked. `verify` passed **65 tests** plus syntax/invariants/build; rendered Edge fixtures passed both modes, partial-field gating, masking/clearing, saved-key reconnect, Cancel and control overlap at 560x320. Current inventory has 62 non-ignored files plus the optional publication document (63 entries); 215 local links and all 41 invokes/7 events resolve. No full source rescan or symbol-count refresh was performed. ARM64 package/source parity and local installation/data preservation passed; see [0.1.4 evidence](../../releases/v0.1.4.md). Live Google OAuth/quota, physical USB, Explorer and filesystem mount checks were not rerun for this change.

Incremental first-open review **2026-10-05**: desktop first-paint/show/tray lifecycle, trusted readiness IPC, React initialization effect and immediate tests/docs checked. `verify` passed **70 tests** plus syntax/invariants/build; Edge fixtures and `test:startup` passed. The latter ran real Electron/preload/React with isolated delayed startup and 16 painted reopens, preserving an unsaved draft. ARM64 package/source parity, installed manual/hidden launch and 16 installed reopens passed; all 168 state files and the pending-sync marker remained unchanged. See [0.1.5 evidence](../../releases/v0.1.5.md). Physical reboot, live Google/USB and mounts were not rerun. Inventory checks passed for 64 non-ignored files and the optional publication document (65 entries), 222 local links/anchors, all 41 invokes and 26 npm commands. Display-gate owners were reconciled; no full source rescan or baseline symbol-count refresh was performed.

0.1.6 follow-up on the same date checked pre-ready Windows software rendering, startup fixtures and affected docs/build. `verify` passed **71 tests** plus syntax/invariants/build. Real Electron and the installed ARM64 app both reported acceleration off and `disabled_software` compositing for manual/hidden launches; 16 reopen frames passed in each fixture (32 total). All 168 state files and the pending marker were unchanged. See [0.1.6 evidence](../../releases/v0.1.6.md). Inventory/link/IPC/command checks passed for 65 non-ignored files, 66 inventory entries including the optional publication document, 228 local links, all 41 invokes and 26 commands. The user clarified a persistent post-reboot symptom; these warm checks verify the graphics mitigation, not cold-boot resolution. Renderer-only/browser, live-service/USB/mount checks were not repeated because those code paths are unchanged. No full baseline refresh.

2026-10-15 dependency/setup review: checked rclone download/notice handling, WinFsp external setup IPC/UI, packaging inputs, diagnostics allow-list, affected tests fixture and mapped docs. `rtk git diff --check` passed; no tests or build were run. Git index has no tracked files under `resources/bin/` or `resources/installers/`; runtime packaging remains unverified.
