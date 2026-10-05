# Diagnostics And Debugging

Find report/IPC owners in the [desktop area map](project-map/areas/desktop.md#diagnostics), and choose checks from the [verification map](project-map/areas/verification.md). The dated evidence below retains its original scope; current map-review outcomes are recorded separately.

## Feedback Loop

1. Start the active source checkout with `rtk npm run dev:local`. This builds the UI and runs the current Electron source with `--local-renderer`, without Vite or installer packaging. `rtk npm run dev` remains available for hot reload; the old VBScript launcher hung before starting Electron during this pass. Close the installed app first; the single-instance lock otherwise brings the already-running app forward. Do not run destructive setup resets against real data.
2. Reproduce one action: setup, unlock, USB unlock, lock, or reopen. Note its error reference if present.
3. In Settings, select **Export diagnostics** and save the JSON report. Match the reference against `operation-finish`; inspect preceding `command-finish`, `mount-state`, and renderer events.
4. Patch the mapped owner, add a focused regression, run `rtk npm run verify`, then repeat the real action. Do not treat a build or mocked workflow as live OAuth/USB verification.

`electron/diagnostics.cjs` owns the allow-listed report schema, failure classification, bounded logs, and export sanitization. `registerTrustedHandler`, `runRclone`, and `setMountState` in `electron/main.cjs` record backend activity. `electron/preload.cjs` exposes only export and fixed renderer-failure codes. `src/renderer/main.jsx` reports renderer errors and CSP violations without forwarding messages or form values.

`renderer-ready` follows React committing initialized startup UI; `renderer-loaded` alone confirms only the browser document loaded. The desktop waits for both `renderer-ready` and Electron `ready-to-show` before honoring a queued manual open. Slow or failed Windows helper commands record a known command name and timing, never command arguments or output.

## Privacy And Storage

Logs live at `%APPDATA%\Rapsheet\diagnostics` for existing installations, or `%APPDATA%\AtherCrypt\diagnostics` for fresh installations. Two JSONL files are limited to approximately 512 KiB each; exports include at most 250 recent events.

The schema records known operation names, durations, exit status, fixed failure codes, safe state booleans, selected storage mode, app version, architecture, runtime mode, and a backend source fingerprint. It rejects arbitrary fields and messages. No OAuth/crypt config, key, USB identity, profile name, path, raw rclone log, or file contents are exported. The report is saved locally; nothing is uploaded automatically. Logging failure does not abort vault operations.

Failure codes include `timeout`, `rate-limit`, `authorization`, `network`, `winfsp`, `busy`, `invalid-key`, and coding failures such as `invalid-scope`. Renderer codes distinguish script/style/connect CSP violations, load failure, crash, and unhandled errors. These are diagnostic categories, not proof of a specific root cause.

## Local Debug Pass: 2026-09-30

- Reproduced through the actual registered unlock handler with isolated dependencies: the drive mounted, then unlock read block-scoped `sessionEndsAt` outside its scope and returned failure. Fixed the scope. Password, manual-lock, portable USB, lock/re-unlock, rejected password, failed mount, and untrusted-renderer cases are covered in `tests/main-workflow.test.cjs`.
- The source wrapper used a JavaScript-injected stylesheet with `style-src 'self'`. Switched to an external HTML stylesheet. Replaced inline-width timer/operation bars with native progress elements, preserving the strict CSP.
- Earlier read-only Drive probes on 2026-09-24 took about 36 seconds for initial root listing and 39 seconds for metadata; the old 12-second deadlines were insufficient. Metadata requests now allow 90 seconds. Only confirmed missing-path results count as absent metadata; transport/auth failures halt setup without resetting a vault.
- `rtk npm run verify` checks syntax, unit/workflow tests, project invariants, and renderer compilation. `rtk npm run test:mount:local` passed using an isolated local WinFsp mount/write/dismount, without Google Drive access.
- Added Cloud VFS/local-copy isolation and stopped-mount recovery regressions. Both modes passed encrypted read/write/rename/delete tests and open-writer metadata checks on temporary `Z:`. Local fixture mount took 330-422 ms and dismount 1531-1609 ms in the latest run; these are not Google Drive timings.
- Browser fixtures in `tests/renderer.integration.cjs` passed at the shipped 560x320 size: clean first run, connection/key/final setup, Startup option, Drive disconnect confirmation, storage toggle, unlock transition without password flash, shrinking timer bar, key removal, and mounted-mode protection. No renderer errors or CSP failures occurred. Fixtures do not connect accounts or emulate physical USB identity.

`rtk npm run test:renderer` requires Playwright and Edge. It uses built renderer output and mocked preload APIs. A bundled Playwright installation can be selected with `ATHERCRYPT_PLAYWRIGHT_ROOT` pointing to its `node_modules` directory. `ATHERCRYPT_TEST_BROWSER` selects another installed Playwright browser channel. Screenshots stay in a temporary proof directory, not the repository.

Live desktop testing remains unverified: the Computer Use skill was present, but this session exposed no `node_repl` control runtime. No claim of live sign-in, actual-password unlock, physical USB reinsertion, or Explorer verification is made. No installer was built and nothing was pushed or published in this pass.

## Cloud Latency Pass: 2026-10-01

- Drive Manager rename emitted the same profile-change event as an actual profile switch. The renderer now resets its view only when the active profile ID changes. A rename fixture proves the manager remains open. Disconnect uses an X icon with its existing confirmation; pointer focus no longer adds an outer password-field outline, while keyboard focus remains visible.
- Read-only probes of the active vault measured plain ciphertext listings at about 2.3-2.8 seconds and crypt listings at about 2.6-2.8 seconds. Neither IPv4 binding nor enabling HTTP/2 removed the latency. These small root listings do not measure large-file encryption throughput, but do not support encryption CPU cost as the cause of minute-long stalls.
- A random-folder cloud fixture failed before mounting: Google returned HTTP 403, `rateLimitExceeded` / `RATE_LIMIT_EXCEEDED`, metric `drive.googleapis.com/default`, limit `defaultPerMinutePerProject`, limit value `840000`. Only a temporary fixture directory was requested; no existing vault files were modified. Inspection of the selected remote through `rclone config dump` confirmed no explicit client ID and no client environment override, so it uses rclone's shared OAuth client. This is an external project-quota blocker, not proof that Cloud VFS write performance is fixed.
- Cloud VFS now uses a two-second closed-file write-back delay, four-request/second pacing with a four-request burst, five-second connection timeout, fifteen-second network inactivity timeout, and two low-level attempts. Full caching and fixed-drive mode remain unchanged. Lock accelerates queued closed-file expiry, but still waits for uploads and checks dirty-cache metadata before clearing a recovery marker. Local-copy options are unchanged.
- Quota failures receive a safe `rate-limit` diagnostic code and actionable inline feedback. Exported reports still contain no raw Google error, client ID, project ID, tokens, or file paths.
- Release checks passed: 41 unit/workflow tests, project invariants, renderer build, and browser fixtures. The temporary local backend passed both encrypted modes: local-copy mount 782 ms/dismount 1574 ms; cloud-option mount 516 ms/dismount 1614 ms. These are not live Google timings. The ARM64 0.1.2 installer and rclone have PE machine `0xAA64`; extracted package sources/assets match the checked build. In-place installation exited successfully, all 146 app-state file hashes remained unchanged before first launch, and the installed renderer reported loaded/ready with no failure events.

Run `rtk proxy node scripts/benchmark-drive.cjs` for a read-only comparison. `--transport` adds optional IPv4/HTTP2 probes; it does not alter stored configuration. Output includes timings, entry counts, and fixed error categories, never filenames. The opt-in `rtk proxy node tests/cloud-mount.integration.cjs` uses real credentials and creates a randomly named encrypted test folder, not existing user files. On success it removes only that fixture; on failure it preserves its temporary VFS cache and removes its temporary credential copy. It is not an offline release gate. Do not run it repeatedly against an exhausted quota.

Quota recovery requires checking the OAuth project's Drive API quota/usage or configuring a dedicated client and reauthorizing the affected remote. Follow [publisher configuration](GOOGLE_OAUTH.md). Do not change crypt passwords or delete cache/recovery files to fix a quota error. Local-copy keeps file operations local after mounting, but its initial pull and subsequent sync also require a working Google API.

## Drive Removal And OAuth Support: 2026-10-01

- Disconnect previously reset a profile but retained its catalog entry, leaving an unwanted SETUP row. It now removes the entry/credentials, returns to another ready Drive when available, and creates isolated first-run state after last-Drive removal. Metadata, encrypted files, both caches, and other profiles are preserved. Pending recovery and dirty-cache metadata block removal.
- Added publisher-owned Desktop OAuth resource loading, native browser reconnect, optional custom client JSON import in Settings Advanced, and same-vault checks before staged credential replacement. Cancellation, authentication failure, wrong vault, and network failure preserve the old config. Status and diagnostic operation records do not expose credentials. Installer packaging requires a valid publisher resource; there is no new-sign-in shared-client fallback.
- Verification: 60 unit/workflow tests, syntax/project checks, renderer build, and Edge browser fixtures passed. Tests include native auth-child cancellation, missing-token rejection, dirty-cache removal guards, and same-vault checks. Browser fixtures cover active second-Drive removal, last-Drive removal to setup, Google connection/Advanced layout, cancelled sign-in, and missing publisher status. Existing unlock transition, timer, settings, key-manager, and first-run checks still pass.
- The isolated local mount fixture also passed encrypted read/write/rename/delete/dismount for both modes on temporary `Z:`: local-copy mount 393 ms/dismount 1597 ms, cloud-option local backend 356 ms/1554 ms. These do not measure Google Drive speed. The release configuration check correctly rejected the missing publisher client without building an installer.
- Publisher configuration has not been supplied, so real Google sign-in and live cloud quota/performance with the new client remain unverified. No real accounts were disconnected, no user vault data was touched, and no new installer/install/push/release was performed in this support pass. The installed 0.1.2 app is unchanged.

## Existing-Account ARM64 Upgrade: 2026-10-01

The user subsequently requested installation and a source push, explicitly choosing an existing-account update while publisher OAuth is unavailable. Version 0.1.3 uses `dist:win:arm64:existing` and `scripts/electron-builder-existing.cjs`; the normal release gate still rejects missing publisher configuration. This exception does not enable default new-account sign-in or fix shared-project quota.

Verify and Edge fixtures passed. Package/source comparisons matched all 12 Electron/renderer files, with ARM64 PE identities for the app and rclone. The initial CLI filename template was consumed by shell environment expansion; the dedicated config now owns it. ASAR validation must use native Windows path separators; nested renderer files were present, not missing.

Installation exited 0, executable version is 0.1.3.0, and the installed archive matches the checked package. All 145 state files remained byte-identical before first launch. Renderer loaded/ready diagnostics contain no failures. See [the upgrade record](releases/v0.1.3.md) for checksum, installer path, and limitations. Source publication does not publish an installer or create a GitHub release.

## 2026-10-05 Startup and personal-key update

Version 0.1.4 replaces user JSON import with **Use my key**, **Client key** and masked **Secret**, using the same staged reauthorization in both storage modes. `google-oauth:use-custom` is a fixed diagnostic operation; credential arguments are never logged. Hidden second-instance launches no longer foreground the app; startup refreshes minimized shortcuts and retires duplicate current/legacy Run entries.

65 unit/workflow tests, syntax/project checks, build and rendered Edge fixtures passed. Fixtures include both-mode personal-key submission/reconnect, partial fields, masking/clearing, interactive Cancel, 560x320 bounds and overlap checks without renderer/CSP failures. ARM64 package and installation checks preserved all 145 state files. Full evidence and remaining live-service limits are in [0.1.4 upgrade record](releases/v0.1.4.md). No GitHub release/tag is part of this update.

## 2026-10-05 First-open display fix

The reported black window occurred most often on first opening after Windows startup. A delayed local document reproduced a dark window before controls rendered; existing diagnostics showed loaded/ready without renderer failure events. No corrupt vault state or persistent GPU failure was established. Version 0.1.5 waits for committed React UI and Electron first paint, queues manual opens during initialization, and requests a full repaint on tray reopen without reloading or clearing state.

70 unit/workflow tests, syntax/invariants/build, Edge renderer fixtures and the real-Electron isolated startup fixture passed. The fixture checked delayed manual/hidden startup and 16 reopen frames while retaining an unsaved settings draft. ARM64 packaging, in-place installation and actual installed manual/hidden launch checks passed, including 16 further painted reopens. All 168 state files and the existing flushed pending-sync record remained unchanged. See [0.1.5 verification evidence](releases/v0.1.5.md) for checksums, scope and untested reboot/live-service boundaries. No GitHub release/tag is part of this update.

## 2026-10-05 Persistent post-reboot rendering follow-up

The user clarified that the first window stays black after reboot until fully quitting/relaunching; there is no startup lag. The earlier delayed-load reproduction does not explain this. Actual post-reboot diagnostics reached renderer-ready within 735 ms with no renderer failure events. Loaded/ready confirms initialization, not successful Windows screen composition.

Version 0.1.6 selects software rendering on Windows before Electron readiness. Hardware compositing was enabled in the baseline; the real-Electron fixture now confirms acceleration off and `disabled_software` compositing. This mitigates a suspected graphics fault without clearing vault/cache/state. See [0.1.6 evidence](releases/v0.1.6.md). A post-install physical reboot remains necessary to establish whether the reported symptom is resolved; warm-launch tests do not prove that.
