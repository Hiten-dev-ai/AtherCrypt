# Google Sign-In Configuration

Implementation routing: [OAuth owners and callers](project-map/areas/vault.md#google-authorization), [reauthorization flow](project-map/flows.md#reauthorize-the-selected-vault), and [build/CI gates](project-map/areas/tooling.md#build-and-ci). This guide owns publisher configuration and distribution prerequisites.

## Current Status

Publisher OAuth support is implemented, but no AtherCrypt Google Cloud project/Desktop client has been supplied yet. Existing connections are not automatically changed. New default sign-in and release packaging fail clearly when publisher configuration is missing; they never silently fall back to rclone's shared project. Unit/browser fixtures do not prove live Google authorization or restored quota.

An explicitly requested **existing-account update** can be built with `rtk npm run dist:win:arm64:existing`. It validates all normal project invariants and any publisher file that is present, but permits the file to be absent. Its installer name ends in `-existing-accounts.exe` and embedded package metadata has `athercryptBuild: existing-accounts`. Existing connections work as before; first-time setup can use personal Desktop OAuth credentials through **Use my key**. Default new-account sign-in remains unavailable without publisher configuration. Standard packaging and CI release builds still require publisher configuration.

## Publisher Prerequisite

1. Create one AtherCrypt Google Cloud project and enable the Google Drive API.
2. Configure Google Auth Platform branding, audience, consent, support contact, privacy policy, and required Drive scope. Testing mode is for explicitly registered test users, not general distribution.
3. Create an OAuth client with application type **Desktop app**. Configure `resources/oauth/google-client.json` using that client's downloaded JSON (an `installed` object with `client_id` and `client_secret`). Web clients and service-account credentials are rejected. Do not put account access/refresh tokens or private keys in this resource.
4. Validate with `rtk npm run check:project -- --release`. Installer/unpacked packaging automatically runs this check, then bundles this file at `resources/oauth/google-client.json` beside the application resources. The local source file is Git-ignored. Source development can use `ATHERCRYPT_GOOGLE_CLIENT_FILE` as an override; packaged apps ignore the override.
5. Test native browser sign-in with an empty account and an existing vault, including cancellation, wrong account, timeout, reconnect, and USB/password unlock. Set up production consent/verification and adequate quota before a public release.

Google treats Desktop applications as public clients that cannot keep an embedded client secret confidential. The bundled native client identifies the publisher; it is not a vault key or a server secret. Google credentials are entered only in the system browser. [Native OAuth documentation](https://developers.google.com/identity/protocols/oauth2/native-app).

The app currently retains the full `https://www.googleapis.com/auth/drive` scope for existing-vault discovery and rclone filesystem operations. This is a restricted scope. Public consumer distribution generally requires Google's restricted-scope verification unless an exception applies; do not claim approval from successful test-user sign-in. Do not switch to `drive.file` without designing explicit file authorization and existing-vault migration. [Drive scope guidance](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification).

## User Workflow

- Normal setup: **Connect Google Drive**, authorize in the system browser, then finish vault setup. Users do not need their own Cloud project.
- Lock and finish sync, then open **Settings > Google Connection**. Enable **Use my key** to reveal **Client key** and **Secret**. Paste the client ID and secret from your Google **Desktop app** OAuth client, then choose **Sign in with Google**. No JSON import is needed. Both Local Copy and Cloud VFS use the same per-profile credentials.
- A saved personal key is indicated by **Using my key**. Blank fields reconnect with that saved key; enter both fields to replace it. The secret stays masked and fields clear after success, closing Settings or switching profiles. Status never returns saved values.
- Switch **Use my key** off to authorize with the publisher key, when available. The switch is a sign-in choice: the working connection changes only after successful authorization. Cancelled, failed or wrong-vault sign-in preserves it. This build requires your own key when publisher sign-in is unavailable.
- Google authorization permits ciphertext access. Unlock still requires the vault password or a registered USB key. Neither requires typing an OAuth client secret. Portable USB unlock on a new PC still requires first connecting the Google account and restoring that vault's metadata.
- To change accounts, add a separate Drive or disconnect/remove the existing entry in Drive Manager. Do not use reauthorization to silently replace one vault with another.

## Data And Quota Boundaries

`electron/google-oauth.cjs` validates Desktop client fields (and the publisher's bundled JSON) and stages authorization changes. Main verifies Drive access and matches the selected vault fingerprint before atomic config replacement. Failures keep old credentials; device metadata, crypt secrets, USB allow lists, caches, and cloud contents are not reset. Mounted/pending/dirty profiles refuse reauthorization. Renderer status exposes source labels and booleans only, not client IDs, secrets, tokens, or filesystem paths. User-provided credentials travel through trusted IPC into staging, never browser storage or diagnostic arguments.

A publisher-owned project separates AtherCrypt from rclone's shared quota, but all AtherCrypt users still share that project's limits. Monitor project/per-user usage, request quota adjustments where appropriate, and retain pacing/backoff. A public client ID is not an abuse-proof quota boundary; this change does not guarantee SSD-like Cloud VFS speed or protection from quota exhaustion. [Drive limits](https://developers.google.com/workspace/drive/api/guides/limits), [rclone client configuration](https://rclone.org/drive/#making-your-own-client-id).

CI packaging requires repository secret `ATHERCRYPT_GOOGLE_CLIENT_JSON` containing the Desktop client JSON. The workflow creates the ignored resource without printing its contents. Validation/unit tests/build remain runnable without publisher credentials. Never store account tokens in that secret.
