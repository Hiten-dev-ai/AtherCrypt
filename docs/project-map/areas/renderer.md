# Renderer, UI state, and build entry

[Project map](../../PROJECT_MAP.md) · [Inventory](../inventory.md#desktop-and-vault-code) · [IPC catalog](desktop.md#ipc-catalog)

## File roles and relationships

| Path | Responsibility / identifiers | Immediate caller or consumer |
| --- | --- | --- |
| `src/renderer/main.jsx` | `createRoot`, `App`, `rapsheetApi`; workflow state/actions and rendered panels | HTML module entry; preload `window.rapsheet`; backend events/status |
| `src/renderer/styles.css` | Fixed layout, dialogs, focus, progress and reduced-motion styles | External link in `index.html`; class names in JSX |
| `index.html` | `root`, CSP, external CSS and JSX module entry | Vite; main `createWindow` loads dev URL or built HTML |
| `vite.config.js` | `defineConfig`, React plugin, relative base, loopback port 5288, `dist/renderer` output | npm dev/build/preview; packaged/local-renderer loading |

The renderer has no Node/filesystem authority. `rapsheetApi` consumes the preload contract; its browser fallback returns unavailable/mocked-style responses and does not provide the desktop backend. Real persistence, password/USB verification, mounts and timers belong to [vault](vault.md). Window lifecycle/IPC/diagnostics belong to [desktop](desktop.md).

## Behavior owners

| UI behavior | Exact action/state/render identifiers | Backend boundary / consumer |
| --- | --- | --- |
| Startup/restore | Initial setup hint; startup effect; `refreshProfiles`, `restoreMountedSession`, `refreshSetupStatus`, `refreshUsbKeyStatus`, `ready` | Profile/mount/setup getters; effect reports renderer-ready after React commits initialized UI; main first-paint gate |
| Drive Manager | `openDriveManager`, `selectDrive`, `createDrive`, `saveDriveName`, `disconnectAccount`, `renderDriveManager` | Preload `profiles`; onChanged refresh; explicit disconnect confirmation |
| Setup/key/encryption | `connectAndPrepareGoogleDrive`, `saveSetupKey`, `encryptStorage`, `completeSelectedDriveSetup`, `continueSetup`, `addAnotherDriveFromSetup` | Preload setup operations; profiles.finishOnboarding |
| Startup option | `toggleStartup`, `startupPending` | setup.setStartupEnabled; global preference |
| Unlock/mount transition | `unlock`, `mountTransition`, `unlockInFlightRef`, `mountStatusEpochRef`, `sessionActiveRef` | unlock response/events/status; prevents stale password-view restoration |
| Lock/Open | `lockSession`, `applyLockedState`, `openMountedDrive`, `syncing`, `flushing` | lock-session and active-drive Open; dismount/sync events |
| Timer | `sessionEndsAt`, `sessionTotal`, `secondsLeft`, `manualLockOnly`, `timePercent` | Backend deadline; display-only interval and focus/visibility refresh |
| Settings/Use my key | `openSettings`, `renderSettings`, `updateGoogleConnection`, `useMyKey`, `googleClientKey`, `googleClientSecret`, `saveTimeLimit`, `changeStorageMode` | googleOAuth.useCustom/reconnect/usePublisher; duration/storage-mode setters; protected while mounted/syncing |
| USB keys | `openKeyManager`, `renderKeyManager`, `addUsbKeyFromManager`, `removeUsbKeyFromManager` | setup.installUsbKey; key status/revoke APIs |
| Error/reference/report | `errorMessage`, `reportRendererFailure`, `exportDiagnostics` | Safe diagnostic codes/export; mutation diagnosticId |

## State and constraints

The subscription effect consumes all seven [main events](desktop.md#main-events), unregistering on cleanup. Profile payloads update catalog display; a view reset occurs only when active profile ID changes, so renaming keeps Drive Manager open. Profile-tagged USB/mount/sync status is checked against active selection.

`restoreMountedSession` captures the request epoch/profile, refuses stale responses or replies during unlock, and restores the backend deadline. Successful unlock advances the epoch and mounted state before ending transition UI. Display countdown does not enforce locking; main owns expiry while hidden.

JSX panels and `.rapsheet` target 560x320 content. Relevant CSS owners include `.settings-panel`, `.google-panel`, `.key-manager-panel`, `.session-panel`, `.setup-panel`, `.time-track`, and `.progress-line`. Keep keyboard focus and reduced-motion rules. Native progress values avoid inline styles blocked by `style-src 'self'`; the external stylesheet is required during hot reload too. `scripts/check-project.cjs` checks these invariants.

Google settings use the Use my key switch and two text/password fields. Draft fields clear when Settings closes, the active profile changes, or sign-in succeeds. A saved custom connection reconnects with blank fields; partial replacement disables sign-in. Turning the switch off chooses publisher sign-in but does not change persisted credentials until authorization succeeds. Busy sign-in replaces the sign-in button with Cancel in the same row so every control fits the fixed window.

## Verification and uncertainty

`rtk npm run build` compiles the renderer; `verify` includes it and static project checks. `rtk npm run test:renderer` serves built output, injects a mocked bridge and checks bounds/clipping, stylesheet load, workflow transitions, timer, and CSP/error signals with Playwright/Edge. It does not exercise Electron IPC trust, real credentials, hardware or filesystem mounts. This mapping pass inspected UI state/action boundaries and relevant CSS implementations; `verify` passed. Browser/live-window checks were not rerun. See [verification](verification.md).
