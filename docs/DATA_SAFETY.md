# Data And Workflow Boundaries

For implementation ownership and immediate consumers, use the [vault area map](project-map/areas/vault.md) and [mount/recovery flow](project-map/flows.md#unlock-mount-lock-and-recovery). This guide remains the authority for data-preservation boundaries.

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

Account disconnect lives in Drive Manager with explicit confirmation. It removes the selected catalog entry and its `rclone.conf`, not its vault metadata, ciphertext, or VFS caches. It refuses active operations, pending recovery, and dirty/damaged cache metadata. Prefer the previous/current remaining ready Drive; if none remain, create a new UUID/profile for setup instead of reusing the old cache directory. A catalog can now contain only UUID profiles after removing `legacy`; old metadata directories are retained but do not participate in USB routing. Start-with-Windows remains a global device option stored at the legacy root, even after that profile is removed from the catalog.

Google reauthorization is not account disconnect/reset. It stages a separate config, performs native browser sign-in, checks Drive access, and requires the existing vault fingerprint to match before replacing credentials. Authentication failure, cancellation, missing metadata, wrong vault, and network errors keep the original config. No crypt key derivation, device metadata change, cloud migration/write, cache removal, or USB allow-list change occurs during reauthorization. It requires a locked, synced profile and the usual IPC trust boundary. Temporary credential files are cleaned on normal completion; an OS crash can leave a staged credential file in protected app data. Treat it as sensitive, like `rclone.conf`.

**Use my key** takes Client key/Secret fields in Settings for either storage mode; there is no user JSON picker. Values are validated before authentication, the secret is masked and drafts clear on success/close/profile change. Saved credentials are never returned to the renderer by status or written to browser storage/diagnostics. Turning the switch off does not replace the working connection until publisher sign-in succeeds.
