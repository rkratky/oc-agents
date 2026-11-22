# oc-agents design

This document records the architecture and the contracts that are easy to break. The full product specification is `SPEC.md`; this is the maintainer summary.

## Module map

```
src/
  cli.tsx                 command line entrypoint and TTY dispatch
  app.tsx                 Ink application
  cli/list.ts             read-only table and JSON output
  discovery/
    locations.ts          global directory, project root, ancestors
    sources.ts            source discovery, configs, Markdown, merge
  sources/
    modelCompare.ts       catalog fetch, cache, rankings, metrics
    opencode.ts           /api/model, /api/agent, opencode models fallback
  model/ref.ts            model reference parsing and API/config normalization
  edit/
    types.ts              shared types
    markdown.ts           frontmatter reader
    markdown-edit.ts      frontmatter model edits
    jsonc.ts              JSONC reader and duplicate-key detection
    jsonc-edit.ts         model/default edits
    plan.ts               selection to per-file edits
    transaction.ts        atomic writes, journal, rollback
    undo.ts               character patches and inverse application
  security/containment.ts realpath/origin checks
  util/                    hashes, paths, lock
```

## Precedence

Definitions merge in this order, lowest to highest:

1. Global config (`OPENCODE_CONFIG_DIR`, `XDG_CONFIG_HOME/opencode`, or `~/.config/opencode`)
2. Global Markdown
3. `OPENCODE_CONFIG` (read-only)
4. Direct project configs, filesystem root to location
5. Per directory, root to location: `.opencode/opencode.json[c]`, then `.opencode/agents/**/*.md`
6. `OPENCODE_CONFIG_CONTENT` (read-only, fileless)
7. System config and system Markdown

A definition without `model` inherits the lower definition's model. `model: null` and `model: ""` count as absent. The plural JSON `agents` key takes precedence over the legacy `agent` key. Project-disable flags discover project rows for display but exclude them from the merge.

## Model identity

- A concrete OpenCode reference is `providerID + "/" + /api/model.id`.
- `modelID` is not always the selectable ID: `claude-fable-5-2@default-fast` has `id = ...@default-fast` and `modelID = ...@default`.
- `/api/model.variants` is an array of objects; use `variant.id`.
- JSON `agents.<id>` accepts a string with `#variant` or an expanded object. A sibling JSON `variant` is ignored.
- Markdown accepts a sibling `variant:` and a scalar `#variant`; a scalar suffix takes precedence.
- Model Compare aliases are `openrouter/model-compare/{balanced,price,quality}` and are written without a variant.

## Edit contract

`buildPlan` turns selected `RowRef`s into one `FileEdit` per file. Each edit carries the before and after text, hashes, mode, target directory, temp path, and created flag. The transaction:

1. Verifies the before hash and that created targets do not exist.
2. Writes the pending journal with patches, then creates `0600` temp files.
3. For existing targets, re-hashes immediately before rename; for created targets, uses `fs.link` so an existing target is never overwritten.
4. Renames, fsyncs, restores mode/ownership, and marks the journal applied.

Undo verifies `afterSha256`, applies character patches in descending offset order, and refuses when the file changed. Created files are unlinked. Pending records are never pruned.

## Security

- Never call `/api/config`; it returns resolved secrets.
- Whitelist `/api/agent` and `/api/model` fields and discard request/system/headers/settings.
- Redact detected credentials in diffs and errors; never print raw config.
- Read only regular files under a source origin; cap files at 1 MB and cap traversal depth/count.
- Catalog URLs must be HTTPS or localhost, including every redirect hop.
