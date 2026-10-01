# Data And Workflow Boundaries

## Persistence

Existing writable state stays under `%APPDATA%\Rapsheet\state`; fresh installs use `%APPDATA%\AtherCrypt\state`. The `legacy` profile uses that root. Other profiles are isolated under `state/profiles/<id>/`. `profiles.json` owns selection, names, and first-run completion. Each profile owns `device.json`, `rclone.conf`, `local-session.json`, `secure/`, `vfs-cache/` (local-copy) and `cloud-vfs-cache/` (cloud). Never merge the two caches. VFS cache contains plaintext; `secure/` contains ciphertext.

The Drive vault is `rapsheet_drive:AtherCrypt/`: `rapsheet/` preserves the original source, `rapsheet-encrypted/` holds ciphertext, `rapsheet-config/.rapsheet.json` holds metadata, and `rapsheet-history/` holds replaced ciphertext backups. A recognized `Rapsheet/` root is renamed only after metadata and folder-ID checks. Conflicting roots halt migration. Legacy top-level folders are copied, not deleted. Never migrate a root while a pending local-session marker exists.

## Mount And Recovery

Both modes mount `rapsheet_secure:` at fixed `R:` with `--vfs-cache-mode full`, without `--network-mode`. `electron/mount-options.cjs`, `startFixedDriveMount`, and project invariants own the shared flags. The per-device, per-profile `mount.storageMode` preference is not included in portable USB secrets or remote metadata. Old configurations without a mode keep local-copy; new profiles default to cloud-vfs. Switching requires a locked Drive, no in-flight operations, and no recovery marker.

Local-copy points crypt at `secure/`, pulls ciphertext before mount, and pushes ciphertext after dismount/background intervals. Cloud VFS points crypt directly at the encrypted Drive folder, skips full-vault pull/push, and lets rclone upload cached changes asynchronously. Cloud deletes follow ordinary rclone mount semantics, without local-copy history backups. Uncached cloud reads need the network; this is not SSD-equivalent performance.

`local-session.json` records the original mode and marks potentially unsynced writes. `electron/vfs-cache.cjs` checks rclone metadata `Dirty` flags in addition to RC upload counters, preventing an open writer from appearing flushed. Dirty/damaged metadata blocks clean lock; a second check after unmount keeps the marker if a late write remains. Local-copy returns the lock screen after dismount while ciphertext sync continues. Cloud waits for uploads before clean dismount and does not push a stale `secure/` tree.

Crash recovery replays the recorded mode/cache when `vfsFlushed` is false, even if the current preference differs. Recovery precedes any pull or Drive-layout migration. Failed flush/upload preserves files, cache, and marker. Unknown recovery modes fail closed. Locking an already-stopped mount must recover its pending record, not mark it flushed blindly. Never remove a marker merely to make setup proceed.

## Keys And Security

USB keys are optional, with three allow-list entries per profile. New keys bind to a vault fingerprint, not a local UUID. `profileForUsbPayload` routes only to the matching configured vault. A password session must not silently become USB-dependent. Enrollment requires removable-drive classification, verified volume identity, and the per-profile allow list. Portable USB unlock still requires Google account access and restored vault metadata on a new PC.

`rclone.conf` contains OAuth credentials and crypt secrets rclone only obscures. Do not print it or include it in diagnostics. The renderer has no Node access; trusted IPC, navigation restrictions, strict CSP, and random loopback mount-control credentials protect its boundary. Remote metadata is untrusted and must pass `remote-metadata.cjs` validation. USB keys are cloneable software credentials, not hardware security keys. See the README security limits.

Normal uninstall preserves app data. Reset refuses pending sessions. Explicit purge is separate and must not be inferred from a debugging request. Neither script deletes Google Drive data. Generated `node_modules/`, `dist/`, `build/`, `release/`, `.electron-dist/`, and vendor-temp directories are not edit targets. `.rapsheet/` may contain real legacy state, not disposable build output.

Account disconnect lives in Drive Manager with explicit confirmation. It resets only the selected profile's local setup/credentials while preserving ciphertext, VFS caches, other profiles, and Google Drive files. It refuses active operations or pending recovery. Start-with-Windows remains a global device option, offered in final setup and Settings.
