# AtherCrypt v0.1.1

## Changes

- Replaced the generated placeholder with the supplied circuit-shield icon in the app, tray, and Windows installers.
- Prevented stale mount-status replies and early Explorer launch from exposing the password view during a successful unlock.
- Reduced setup round trips, cached successful WinFsp detection, and shortened the dismount control wait without changing full VFS cache mode or pending-write checks.
- New vaults use `AtherCrypt/` in Google Drive. Recognized `Rapsheet/` vaults are renamed only after metadata, destination, server-side move support, and folder identity checks; conflicting folders stop the migration.

## Upgrade Note

Update every device before opening the same vault elsewhere. Older versions still look for `Rapsheet/` and may create a separate folder after this release renames it. Keep local recovery data intact until any pending encrypted changes finish syncing. The app does not delete original source files or legacy top-level Drive folders.

## Verification

`npm run verify` and `npm run test:mount:local` passed. Both installer builds completed; unpacked app and bundled rclone PE architectures were verified. A browser harness confirmed a delayed, stale mount-status reply does not replace the mounted screen. Live Google Drive migration and sync were not run against user data.

Installers are unsigned. SHA-256:

```text
74D44631A78AD9B37B177DB847B0180B85BC35A93AA31567A1F9B0B1ABA7BC8B  AtherCrypt-Setup-0.1.1-arm64.exe
4D17D64D9FC06CDE6C4C6AFD7B757748B78CC7E33C52727EB0A45EDA39B1DCE8  AtherCrypt-Setup-0.1.1-x64.exe
```
