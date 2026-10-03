# AtherCrypt repository navigation

- Before editing project code, read `docs/PROJECT_MAP.md` and start with its change-routing table.
- Open the mapped files and named functions/selectors, then verify the current implementation and immediate callers. Do not rely on the map as a substitute for reading code.
- Follow the linked area maps and `docs/project-map/flows.md` for contracts, shared consumers, and verification scope. Use `docs/project-map/inventory.md` for individual file ownership and generated/vendor/runtime boundaries.
- Search the whole repository only when the map is missing, stale, or the change crosses an unmapped boundary. Update the map when file ownership or a workflow changes.
- Update affected map routes and workflow/build/security docs alongside implementation changes. Keep verified commands and current limitations accurate; do not repeat broad discovery when the map already identifies the owner.
- Add, move, or remove inventory entries with their files; reconcile links, symbols, IPC/events, and callers. Record the scope actually checked. A bounded change does not require a full rescan or a new full-baseline date.
- Keep existing user data and unrelated working-tree changes intact. Follow any host-level command instructions supplied for the workspace.
