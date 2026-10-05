# Vaults, accounts, encryption, and mount state

[Project map](../../PROJECT_MAP.md) · [Inventory](../inventory.md#desktop-and-vault-code) · [Flows](../flows.md)

## Responsibility and file roles

Main is the orchestration owner for profile state, Google access, remote setup, password/USB credentials, sync and fixed-drive lifecycle. It is entered through the [desktop IPC catalog](desktop.md#ipc-catalog), USB watcher, timer, tray, and Windows screen-lock events. Renderer supplies requests and consumes status; it does not own persistence.

| Path | Shared behavior / exact identifiers | Immediate main consumers |
| --- | --- | --- |
| `electron/profiles.cjs` | Catalog validation/persistence and isolation: `loadCatalog`, `profileDirectory`, `addProfile`, `selectProfile`, `removeProfile`, `renameProfile`, `finishOnboarding`, `profileForUsbPayload` | Ready initialization; `activateDriveProfile`, `createDriveProfile`, `disconnectDriveProfile`, `readUsbKey` |
| `electron/google-oauth.cjs` | Native client validation/status and staged replacement: `desktopClient`, `readDesktopClient`, `connectionStatus`, `replaceAuthorization` | `publisherGoogleClient`, `googleConnectionStatus`, `authorizeGoogleDrive`; release check also consumes client validation |
| `electron/remote-metadata.cjs` | `safeMetadataFolder`, `safeCryptRemoteName`, `isMissingDrivePathResult` | `applyRemoteSetupMetadata`, `ensureCanonicalDriveLayout`, `cryptRemoteName`, `readRemoteSetupMetadata` |
| `electron/drive-layout.cjs` | `ROOT_FOLDER`, `LEGACY_ROOT_FOLDER`, `planRootRename`, `rebaseLegacyFolder` | Main root constants and `migrateLegacyRootFolder`; project invariants |
| `electron/mount-options.cjs` | `LOCAL_COPY`, `CLOUD_VFS`, `storageMode`, `sessionStorageMode`, `vfsMountArgs` | Config normalization, mount target/flags, lock, recovery, background sync; mount fixtures |
| `electron/vfs-cache.cjs` | `assertVfsCacheClean` reads bounded rclone `vfsMeta` entries and their `Dirty` flags | `waitForVfsWrites`, disconnect, OAuth, post-unmount and recovery; fixtures |

Individual source/test/doc entries are in the inventory. The data-boundary authority is [DATA_SAFETY.md](../../DATA_SAFETY.md); this map explains where to edit.

## Profiles and persistence

Main `stateDir`, `profileStateDir`, `loadDeviceConfig`, and `saveDeviceConfig` own runtime paths/normalized device state. `profileDirectory` maps `legacy` to the state root and validated UUIDs to `state/profiles/<id>/`. The version-1 `profiles.json` catalog owns names, `activeId`, prior selection and onboarding. Catalog/device writes use temporary files and rename. Invalid catalog/config data is rejected rather than overwritten.

Each profile owns `device.json`, `rclone.conf`, `secure/`, `vfs-cache/`, `cloud-vfs-cache/`, `local-session.json`, and mount logs. Device sections are `googleDrive`, `mount`, `session`, `security`, and setup fields. Main normalizes older key/config spellings. Global startup preference remains in the legacy device configuration even if legacy is removed from the catalog. Legacy checkout `.rapsheet/device.json` is a fallback input.

`assertProfileCanChange` refuses mounts/in-flight operations and current recovery markers. `disconnectDriveProfile` also checks the target profile's marker and both cache metadata trees before removing its credentials/catalog entry. It preserves metadata, ciphertext and caches; catalog failure restores removed credentials. `removeProfile` selects a preferred remaining profile or creates a fresh UUID/setup directory after last removal. Removed profile directories stay on disk and leave USB routing. Renderer `disconnectAccount` refreshes the new selection/setup state.

## Google authorization

Source precedence: `ATHERCRYPT_GOOGLE_CLIENT_FILE` override, otherwise `resources/oauth/google-client.json`. Packaged apps only read their bundled resource and ignore that override. `desktopClient` accepts native `installed` client JSON, rejects web/service-account or retired shared-client input, and validates field syntax; `readDesktopClient` bounds file size. Connection status exposes source labels/booleans, never credential values.

`connectGoogleDrive` reuses a valid existing remote or calls publisher authorization. `authorizeGoogleDrive` checks both caches, then `replaceAuthorization` stages a separate config. Main writes client/scope options into staging, starts native rclone browser reconnect, verifies a returned token and Drive access, and checks the existing vault fingerprint. Only successful verification replaces working credentials. Cancellation/timeout/wrong vault/network failure preserves the old config. Normal cleanup removes staging; crash remnants remain sensitive.

Reconnection uses an existing explicit custom client, otherwise publisher. `google-oauth:use-custom` accepts trimmed Client key/Secret fields and validates them through `desktopClient` before authentication; `google-oauth:use-publisher` explicitly chooses publisher credentials. Both storage modes use the same per-profile staged flow. Missing publisher configuration blocks default new sign-in, not existing credential use or personal-key sign-in. Publisher input remains absent; no live OAuth/quota test was run. [GOOGLE_OAUTH.md](../../GOOGLE_OAUTH.md) owns setup/distribution requirements and external links.

## Metadata and Drive layout

Canonical remote: `rapsheet_drive:AtherCrypt/`. Its `rapsheet/` source is preserved, `rapsheet-encrypted/` contains ciphertext, `rapsheet-config/.rapsheet.json` contains setup metadata, and local-copy `rapsheet-history/` stores replaced ciphertext backups. Remote metadata type is `rapsheet-setup`; serializer `remoteSetupMetadataFromConfig` publishes verifier/salts, USB allow-list hashes and setup/layout fields, not plaintext passwords or per-device mount preference.

`readRemoteSetupMetadata` tries declared canonical/legacy locations. Only confirmed missing-path results count as absence; transport/auth/timeouts stop setup. `applyRemoteSetupMetadata` validates path/name/key material before saving; `syncRemoteSetupMetadataToLocal` rejects duplicate connected vault fingerprints.

`prepareGoogleDriveSetup` restores recognized metadata or prepares new state; unrecognized encrypted data is left untouched. `migrateLegacyRootFolder` requires matching metadata, no recovery marker, conflict-free roots, server-side directory move support, and unchanged folder ID after rename. `ensureCanonicalDriveLayout` copies recognized legacy top-level layouts without deleting their originals. Setup and mount are immediate consumers. Preserve the multi-device upgrade warning in README/data/release guides.

## Password and USB keys

`setRapsheetKey` creates a salted PBKDF2 verifier for a new password of at least 12 characters, refuses replacing an existing key, and writes portable metadata. `verifyRapsheetKey` supports existing shorter keys and timing-safe comparison. `ensureCryptRemote` derives distinct password/salt material and asks rclone to obscure both. `encryptStorageWithRapsheetKey` / `migratePlainStorageToEncrypted` copy source into local encrypted storage then upload ciphertext. The setup migration clears its local staging tree; it is not a routine unlock/recovery operation. Original remote source is preserved.

`installUsbKey` requires a classified removable drive, verified volume identity, configured crypt material and fewer than three allow-list entries, except replacing an already trusted key. It stages `rapsheet.key.new`, syncs metadata and then activates `rapsheet.key`, rolling back normal failures. Payload type `rapsheet-usb-key`, version 2, contains the unlock secret, identity binding, vault fingerprint, and an AES-256-GCM/scrypt encrypted `rapsheet-crypt-unlock` bundle. Maps must never contain payload values.

`registeredUsbKeys` checks removal classification, allow-list hash, volume identity and selected vault. `profileForUsbPayload` / `insertedTrustedProfile` route to a matching catalog profile. `portableUsbUnlock` restores crypt material after Google setup on another PC. `autoMountFromTrustedUsb` selects/unlocks the profile and locks a USB-dependent session when its key disappears. Password sessions remain USB-independent. USB is a cloneable software credential; physical identity/reinsertion needs real hardware checks.

## Mount, sync, and recovery

`freshDeviceConfig` defaults to cloud-vfs; missing old mode stays local-copy through `storageMode`. The per-profile preference can change only while locked without operations/recovery. Both modes use `rapsheet_secure:` at fixed `R:`, full VFS caching and no network-drive flag. `ensureCryptRemoteTarget` chooses local `secure/` or remote ciphertext; cache directories stay separate.

`mountGoogleDrive` serializes mount, verifies encryption/WinFsp, releases previous mount, recovers pending session, normalizes Drive layout, pulls ciphertext only for local-copy, writes a recovery marker, configures the target and starts mount. `startFixedDriveMount` owns child process/flags, random authenticated loopback RC and readiness checks. `mountedSessionStatus` owns renderer-facing mount/state/deadline fields. `scheduleExplorerOpen` follows successful mount; manual Open checks active/ready drive.

`local-session.json` binds profile, local secure path, remote target, original mode, flush state and recorded mount process. `recoverPendingLocalSession` validates ownership/mode, verifies any recorded process before stopping it, replays the original cache when unflushed, checks metadata, uploads local-copy ciphertext, then clears the marker. Recovery precedes pulls/migration. Unknown/damaged records or failures preserve the marker/data. Cloud recovery never pushes a stale local ciphertext tree.

`lockAndSyncSession` shares an in-flight lock and separately reports dismount completion. `waitForVfsWrites` accelerates closed queued uploads, checks RC errors/counters and `assertVfsCacheClean`; lock checks cache again after dismount. Local-copy notifies dismount then finishes ciphertext sync, with history backups. Cloud waits for writes before dismount and skips local push. Failed upload records sync-pending. Background local-copy sync is serialized with lock; cloud uses rclone uploads.

`startSessionCountdown` owns backend password-session expiry, including tray-hidden time. USB/manual sessions have zero deadline. Main expiry, screen lock, USB removal, tray Quit and IPC Lock all consume guarded lock/sync; renderer countdown is display state.

## Verification and uncertainty

Profile/OAuth/metadata/layout/mount-option/cache tests cover helpers; `tests/main-workflow.test.cjs` covers registered handlers and selected orchestration with mocks. `test:mount:local` verifies real encryption/WinFsp/RC with temporary local data, including cloud options on a local backend. Live Google auth/migration/quota, hardware USB, installed app and Explorer checks are separate. See [verification](verification.md) and [flows](../flows.md); source mapping alone proves none of those live behaviors.
