# Roadmap

Follow-up work after the initial implementation. The core discovery, editing, TUI, CLI, transaction, and undo paths are working; these items close the remaining specification gaps and hardening work.

## Before a public release

- **Full ranked picker search.** The Model Compare picker starts from the top 10 per priority. Index all ranked models across Balanced, Price, and Quality, show per-priority rank badges, and make typing search the full ranked pool.
- **Picker Enter behavior.** In the filter, Enter should commit the filter and move focus to the results; a second Enter should choose. Today Enter chooses the highlighted result immediately.
- **Undo preview.** `u` should open a reverse diff and require confirmation instead of restoring immediately.
- **Scrollable diff preview.** The preview currently caps at 40 lines. Add scrolling and a clear truncation indicator; disable apply when the plan has no changes.
- **Symlink confirmation flow.** A symlinked global config file is treated as read-only. Add the explicit confirmation flow from §16.1 so a user can opt in to writing through the link.
- **Ownership and created-directory metadata.** Record `uid`/`gid`, `createdDirs`, `createdEntries`, and per-file `applied` state; restore ownership on undo and remove empty tool-created agent/agents objects and directories.
- **Expected-absent polling.** Complete the §8.3 expected-absent set in both the CLI and TUI, including disabled, Markdown templated-unsupported, invalid/unterminated, project-disabled, and escaping rows. Add fixtures for each category.
- **`-g` system isolation.** Query a fresh location and ignore API values whose winning source is system; add a system-config fixture.
- **Remote and managed configuration.** Document and, where possible, detect remote org `.well-known/opencode` and macOS managed preferences. They remain out of scope for editing.

## Hardening

- Add a release workflow for `v*` tags with OIDC `npm publish --provenance` and a separate GitHub release job.
- Add crash-injection tests for pending-journal recovery, stale temp cleanup, and mode/ownership restore.
- Add TUI tests for shadowed definitions, project-disable defaults, built-in overrides, and no-op plans.
- Add contract snapshots for the `--list --json` schema, including per-agent `approximate`, `effectiveSourceMixed`, and literal-secret warning objects.
- Add tests for a FIFO or oversized target, a symlinked global config file, and a home-wide `$HOME/.opencode` candidate.
- Sanitize every remaining TUI display boundary (descriptions, picker notes, details) and add a malicious filename/catalog fixture.
- Cap the Model Compare cache read and add a slow-server/oversized-response test.

## Later

- Edit other agent fields (description, mode, permissions, prompt/system, color) through the same plan/transaction pipeline.
- Create and delete custom agents.
- Model-first view: "everyone using model X".
- Presets and named model profiles.
- Session-aware switching through the OpenCode API.
- Multiple project roots and a workspace picker.
