# oc-agents — Specification

**Status:** agreed design, pre-implementation  
**Version:** 0.7 (2026-11-21)  
**Author:** rkratky  
**License:** GPL-3.0-only

**Revision history**

- 0.7 — closing clarifications: default provenance for JSON-template overrides,
  canonical "invalid" definition, and qualified timeout wording.
- 0.6 — final gate: JSON-template built-in override polling/resolution, expected-absent
  propagation, broad `approximate`/`effectiveSourceMixed` definitions, and
  project-disable target reconciliation.
- 0.5 — final readiness fixes: `OPENCODE_CONFIG_DIR` and relative `XDG_CONFIG_HOME`,
  `OPENCODE_CONFIG_CONTENT` above project sources, built-in-override polling,
  per-source read containment, fileless env source types, created-first recovery,
  temp-path journaling and atomic no-overwrite, home-wide at `$HOME`, and `-g`
  system/home-wide isolation.
- 0.4 — second audit: XDG/`OPENCODE_CONFIG`/project-disable discovery, read-time
  symlink containment, deletion-safe undo and durable journal, strict UTF-8, built-ins-
  only API polling, `-g` isolation, legacy/`...`/null-model handling, and related
  medium/low fixes.
- 0.3 — post-audit corrections: layered precedence rewrite, symlink containment,
  crash-safe undo with per-file hashes, `parseTree`-based JSONC edits, `@` model IDs,
  `id` vs `modelID`, object-shaped variants, worktree detection, schema v6 pin,
  and the related medium fixes.
- 0.2 — `enter` opens the model picker; short CLI flags; non-TTY invocations default
  to `--list`; secret-handling hardening (API field whitelisting, inverse-patch undo,
  diff redaction, literal-secret warnings).
- 0.1 — initial agreed design.

---

## 1. Summary

`oc-agents` is a standalone, keyboard-driven terminal UI for inspecting and changing the
model assignments of [OpenCode](https://opencode.ai) agents. It reads OpenCode's usual
configuration locations, shows every agent definition (global, project, built-in), and
applies one model to any number of selected agents in a single, reviewed transaction.

The model picker combines three sources:

1. **Model Compare aliases** — `openrouter/model-compare/{balanced,price,quality}`.
2. **Model Compare ranked picks** — concrete OpenRouter models with rank, quality,
   price, and context data, plus the catalog's recommended reasoning depth.
3. **OpenCode's model catalog** — every model available at the current location.

The tool edits Markdown frontmatter and JSON/JSONC `agents` entries **byte-preservingly**:
only the model value changes; comments, key order, indentation, quoting, line endings,
and the Markdown body stay untouched.

It is published as the npm package `oc-agents` under
`github.com/rkratky/oc-agents`, and runs on Node.js 22 or newer.

---

## 2. Goals

- Make the everyday task fast: select agents → pick a model → review a diff → apply.
- Cover global and project agent definitions in one view, with clear origin and
  shadowing information.
- Make Model Compare's value picks first-class choices, including its aliases.
- Never corrupt a config file: byte-preserving edits, atomic multi-file writes,
  a diff preview, and undo.
- Be honest about OpenCode's real merge semantics, including the non-obvious cases.
- Stay small and extensible: v1 edits models only; later versions can add other fields.

## 3. Non-goals for v1

- Editing prompts, descriptions, modes, permissions, colors, steps, or requests.
- Creating or deleting custom agents.
- Changing a running session's model.
- A model-first view ("show me everyone using model X").
- A project/workspace picker across multiple repositories.
- A plugin/extension API for `oc-agents` itself.
- Windows-first polish (best effort only).
- Remote org `.well-known/opencode` and macOS managed preferences (not scanned;
  read-only/out of scope).

---

## 4. Target environment

| Item                  | Value                                        |
| --------------------- | -------------------------------------------- |
| OpenCode              | v2.x; verified against 2.3.0                 |
| Node.js               | ≥ 22 (Ink 8 requires it)                     |
| React                 | ≥ 19.3 (Ink 8 peer)                          |
| OS                    | Linux and macOS primary; Windows best effort |
| Shell                 | Any; the TUI needs a TTY                     |
| OpenCode config       | `opencode.json` / `opencode.jsonc`           |
| Agent files           | `agents/**/*.md`                             |
| Model Compare catalog | `https://model-compare.dev/catalog.json`     |

Verified local facts (2026-11-21):

- `opencode models` lists 417 models, including the three Model Compare aliases.
- `opencode api GET /api/model` returns 417 entries with `name`, `cost`, `limit`,
  `capabilities`, and `variants` (objects with ids such as `low`/`high`/`max`).
- `opencode api GET /api/agent` returns 16 effective agents (built-ins, hidden
  maintenance agents, and the user's nine global agents).
- Both endpoints accept a `location[directory]` query parameter. A location that has
  not been loaded yet may return an empty `data` array on the first request; polling
  briefly resolves it.
- `opencode api GET /api/config` returns resolved secrets and **must never be used**.

---

## 5. User stories

### 5.1 Bulk switch to the current Model Compare price pick

> The `price` alias is already the cheapest sensible pick. I want every implementation
> subagent to use it, without editing nine Markdown files by hand.

1. Run `oc-agents` in the repository (or anywhere).
2. The Global group shows `builder`, `reviewer`, `challenger`, etc.
3. Press `a` to select all visible global agents, or `space` on a subset.
4. Press `enter` (or `m`); the picker opens with the three aliases pinned.
5. Choose `Model Compare: price`.
6. Review one diff per affected file.
7. Confirm. All selected agents now use `openrouter/model-compare/price`.

### 5.2 Give one agent a better model

> The reviewer should use the quality pick, while the builder stays on the price pick.

1. Move to `reviewer`.
2. Press `enter` or `m` (nothing selected → acts on the highlighted row).
3. Switch to the **Quality** tab, choose the top pick.
4. Accept the recommended reasoning depth.
5. Confirm the single-file diff.

### 5.3 Set a model on a built-in

> I want `plan` to use the balanced pick, even though `plan` has no file.

1. The Built-ins group shows `Plan` with "inherits default".
2. Press `enter` or `m`, choose the balanced alias.
3. The footer target says **Global** (or **Project**).
4. The preview shows a new `agents.plan.model` entry in the target config.
5. Confirm; clear it later with `c` to return to inheritance.

### 5.4 Understand a shadowed definition

> I edited my global `builder.md`, but the project's `builder.md` still wins.

The Global row carries a "shadowed by Project" badge; the detail pane shows the merge
chain and the effective model's source. Editing the global row is allowed and the
preview warns that the change may not take effect.

### 5.5 Offline inspection

> I'm on a plane and want to see what is configured.

`oc-agents` starts with the cached catalog (with its age), or with no Model Compare
rankings if there is no cache. The aliases and OpenCode models still work if the API or
`opencode models` is available. `--list --json` works from files; it may cross-check
`/api/agent` and reports `effectiveSource`/`approximate`. Use `-n` for strict
file-only values.

---

## 6. Terminology

| Term                | Meaning                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Definition**      | One place that sets agent fields: a Markdown file, a config `agents.<id>` entry, or a built-in's defaults. |
| **Effective value** | The value OpenCode actually uses after merging all definitions.                                            |
| **Row**             | A selectable item in the TUI: a definition, a default key, or a built-in.                                  |
| **Model reference** | `provider/model` with an optional `#variant`, or the expanded `{providerID, model, variant}` object.       |
| **Scope**           | `system`, `global`, `project`, or `builtin`/`runtime`.                                                     |
| **Target**          | Where _new_ entries are written: Global or Project.                                                        |
| **MC**              | Model Compare.                                                                                             |

---

## 7. Configuration discovery

### 7.1 Locations

The tool mirrors OpenCode's discovery. Given a location directory `L` (default: cwd;
overridable with `--project`):

**Global config directory resolution:** use `OPENCODE_CONFIG_DIR` when set. In OpenCode
2.3.0 this **replaces** the global root (the docs describe it as additional, but the
v2 core replacement is what the API verifies); XDG/`~/.config` is then ignored. Without
it, use a set, non-empty `XDG_CONFIG_HOME` resolved against the process cwd (a relative
`relconfig` becomes `$PWD/relconfig/opencode`), else `~/.config/opencode`. Use this
directory for global config, global agents, allowed roots, and `-g`.

**Config files, lowest to highest precedence:**

1. Global: `<global dir>/opencode.json`, then `opencode.jsonc`.
2. `OPENCODE_CONFIG` (if set): the named file, a global-level source above the global
   files.
3. Direct project configs: for each directory from the filesystem root down to `L`,
   `opencode.json`, then `opencode.jsonc`.
4. `.opencode` project configs: for each directory from the filesystem root down to
   `L`, `.opencode/opencode.json`, then `.opencode/opencode.jsonc`.
5. `OPENCODE_CONFIG_CONTENT` (if set): an in-memory **runtime override above project
   and `.opencode`, below system**; no file, read-only.
6. System: `/etc/opencode/opencode.json`, then `opencode.jsonc`
   (macOS: the platform system config directory).

Verified on OpenCode 2.3.0: within one directory, `.jsonc` overrides `.json`; direct
configs merge farthest→closest, then `.opencode` configs merge farthest→closest; every
`.opencode` config overrides every direct config. `OPENCODE_CONFIG` overrides the
global files and loses to project configs. `OPENCODE_CONFIG_CONTENT` overrides both
project and `.opencode` sources; system is highest. System Markdown is treated as
highest among Markdown files.

`OPENCODE_CONFIG` and `OPENCODE_CONFIG_CONTENT` are honored by OpenCode and can
override definitions; an edit to a lower file is then silently ineffective. They are
included in the merge chain. The content source has no file: it is read-only and must
be displayed as a runtime definition, never written.

If `OPENCODE_CONFIG_PROJECT_DISABLE` or `OPENCODE_DISABLE_PROJECT_CONFIG` is set,
OpenCode ignores project configuration and project agents. Project sources are still
discovered and shown, but marked **ignored/read-only**; exclude them from the
effective-value merge and API cross-check, and never write them.

**Agent Markdown files, lowest to highest precedence:**

1. Global: `<global dir>/agents/**/*.md`.
2. Project: `.opencode/agents/**/*.md` for every ancestor directory from the
   filesystem root down to `L`.
3. System: `/etc/opencode/agents/**/*.md`.

A nested path becomes part of the ID: `.opencode/agents/team/reviewer.md` → `team/reviewer`.

Legacy V1 `agent/` directories are discovered **read-only** and marked "legacy" in the
detail pane. They are never written. When both `agents/` and `agent/` define the same
ID, the plural `agents/` definition wins (verified). OpenCode 2.3.0 also accepts the
singular JSON `agent` key; discover it as **legacy/read-only**, with the plural
`agents` key winning per ID.

**Read-time containment (origin-scoped with explicit exceptions):**

- Global sources: realpath the global config directory (a symlinked global directory is
  allowed) and read its config and `agents/**/*.md`.
- A symlinked global **file**: read-only unless the user explicitly confirms it; if
  confirmed, add its realpath as an allowed root for that file.
- Project direct configs: a real file is allowed when it is on the ancestor discovery
  chain from the project root to `L`. A project symlink's realpath must stay under the
  project root; otherwise it is read-only.
- A real home-wide config above the project root: readable for display/preview; it is
  writable only under the home-wide confirmation.
- `OPENCODE_CONFIG`: read-only; its origin is the named file's realpath; never traverse
  from it.
- `OPENCODE_CONFIG_CONTENT`: no file; read-only.
- System sources: realpath the system directory.
- In every case require a regular file, at most 1 MB, and cap traversal depth/count.
  Do not traverse a symlinked directory outside its origin; show a read-only
  placeholder instead. This prevents a cloned repo from making the tool read private
  `*.md` files, FIFOs, or `/dev/zero`.

**Deduplication:** the same realpath can appear more than once, and a symlinked agent
directory can yield different IDs from the same file. Deduplicate by
`(realpath, agentID)`, keep the highest-precedence occurrence per ID, and prefer the
writable occurrence over a read-only project symlink. Assert that every `RowRef` is
unique before building an edit plan. Treat the global config directory as global even
if it contains a `.git` repository.

**Frontmatter terminator:** `---` is the normal closing delimiter. `...` is accepted
only when it is the last non-empty line of the file (the EOF case OpenCode discovers);
`...` followed by a body is read-only/unsupported. A file that starts with `---` and
has no closing `---` is unterminated: mark it read-only/unsupported and never treat it
as missing frontmatter.

### 7.2 Merge semantics

Agent definitions merge in this order (lowest to highest), verified against OpenCode
2.3.0 in fresh locations with the asynchronous location load completed:

1. Global config (`OPENCODE_CONFIG_DIR` or the resolved global directory).
2. Global Markdown (same global directory).
3. `OPENCODE_CONFIG` (if set): a global-level file source above the global files.
4. All direct project configs, from the filesystem root down to `L`.
5. For each directory from the filesystem root down to `L`:
   a. `<dir>/.opencode/opencode.json[c]`
   b. `<dir>/.opencode/agents/**/*.md`
6. `OPENCODE_CONFIG_CONTENT` (if set): an in-memory runtime override above project and
   `.opencode`, below system; read-only.
7. System config and system Markdown (order not verified on this machine because
   `/etc/opencode` is absent; treat system as highest for both).

Verified: `OPENCODE_CONFIG` overrides the global files, and a project config overrides
`OPENCODE_CONFIG`. Its order relative to global Markdown is unverified; placing it
after global Markdown is an assumption resolved by the `/api/agent` cross-check.
`OPENCODE_CONFIG_CONTENT` overrides both project and `.opencode` sources. If
`OPENCODE_CONFIG_PROJECT_DISABLE` or `OPENCODE_DISABLE_PROJECT_CONFIG` is set, still
discover project sources for display, mark their rows ignored/read-only, **exclude
them from the effective-value merge and API cross-check**, and never write them.

Later scalar values replace earlier values. Absent fields inherit earlier values.
`model: null` or `model: ""` is treated as absent for merging (it inherits the lower
model); the key is preserved until an explicit edit or clear. Permission rules append
(not relevant to v1, but do not reorder them when writing).

Consequences:

- **Project JSON `agents` entries beat global Markdown.** Markdown only beats config
  within the same layer (global vs global, or the same `.opencode` directory).
- **Project Markdown beats global Markdown** and global config.
- **Parent `.opencode/agents/**/*.md` beats a child direct `opencode.json(c)`**, because
  all direct configs are applied before any `.opencode` layer.
- **Child `.opencode/opencode.json(c)` beats a parent `.opencode/agents/**/*.md`**, and
  **child `.opencode` Markdown beats a parent `.opencode` config**, because `.opencode`
  layers are interleaved per directory.
- **Same-directory `.opencode/agents/**/*.md` beats `.opencode/opencode.json(c)`**.
- A higher-precedence definition **without** `model` inherits the lower definition's
  model; it does not clear it.
- `title`'s model comes from the root `small_model` unless an explicit
  `agents.title.model` override exists.
- `OPENCODE_CONFIG` can override global definitions; `OPENCODE_CONFIG_CONTENT` can
  override global **and project** definitions. Changes to a lower file alone are then
  ineffective. The content source is read-only.
- The singular JSON `agent` key is legacy/read-only; the plural `agents` key wins per
  ID when both define the same agent.
- A Markdown agent whose model is a `{env:...}`/`{file:...}` template may be absent
  from `/api/agent` entirely (OpenCode does not resolve it). Treat absence as expected,
  keep the row `templated-unsupported`, and do not raise a disagreement warning.

The tool computes this merge itself for display and editing, then cross-checks the
effective model against `/api/agent` for the target location. If they disagree, the API
value is shown and a warning explains the disagreement. A templated winning value is
exempt from the disagreement warning (see §10.5): the API resolves JSON templates, but
Markdown templates are not resolved by OpenCode 2.3.0. A file-defined built-in override is never replaced by a
non-matching API value (including `null`/default): keep the file value and
`approximate` until the API matches. Exception: a JSON template shows the resolved API
value with a `templated` badge.

### 7.3 Defaults

The root `model` and `small_model` keys merge across config files in precedence order;
the last definition wins. They have no Markdown counterpart.

The Defaults group shows one effective row per key that exists:

```
Defaults
  Default model      openrouter/z-ai/glm-5.3-flash      global opencode.json
  Small model        openrouter/xiaomi/mimo-v2.6-flash  global opencode.json
```

If a project overrides a default, the row shows the project value and a "project
override" badge. Editing the row writes the winning file. If the winning definition is
`OPENCODE_CONFIG` or `OPENCODE_CONFIG_CONTENT` (or another read-only/runtime source),
the row is read-only and shows the source and reason; never write it. (Creating a
missing default is out of scope for v1.)

### 7.4 Project detection

A directory is a **project location** if, at `L` or any ancestor up to the filesystem
root:

- a `.git` directory **or a `.git` file** exists (worktrees and submodules use a file),
- an `opencode.json` / `opencode.jsonc` exists (excluding global/system), or
- an `.opencode` directory exists (excluding global/system).

Prefer `git rev-parse --show-toplevel` when git is available; the filesystem markers
are the fallback. The global config directory is never a project root, even if it
contains a `.git` repository (a dotfiles checkout is common). It is always treated as
global.

If no project is detected, the **Project** target is disabled and the footer says
"No project detected; new entries go to Global". This prevents accidentally creating
`~/opencode.json`, which OpenCode would apply to every project under the home directory.

For the Project target, search in this order:

1. The ancestor chain from `L` up to the detected project root (inclusive). Use the
   nearest existing `opencode.json(c)` on that chain. Never choose a sibling or
   subdirectory config that is not on the chain: OpenCode does not load it.
2. If none exists, look above the project root. A candidate there is **home-wide**:
   label it, show its real path, and require explicit confirmation.
3. If no candidate exists, create `opencode.json` at the project root — except:
   - if the project root is `$HOME`, never auto-create `~/opencode.json`; force the
     Global target or require explicit home-wide confirmation;
   - if the project root is the global config directory, use the Global target.

**When the project root is `$HOME`,** every candidate at or under `$HOME` — including
`$HOME/opencode.json(c)` and `$HOME/.opencode/opencode.json(c)` / `.opencode/agents` —
is **home-wide**: label it, show its real path, and require explicit confirmation (or
force Global). The creation exception alone is not enough; an existing home-wide file
would otherwise be edited as an ordinary Project target. The same applies to any
candidate whose scope is broader than the detected repository.

A real (non-symlink) config discovered above the project root is writable only under
the home-wide confirmation. A project-discovered symlink whose realpath escapes the
project root is read-only. This keeps the containment rule and the home-wide path
consistent.

If a project is detected but no config exists, the Project target **is enabled** and the
file is created at the project root (subject to the HOME/global exceptions). In
project-disable mode, disable the Project target; the target is Global only if a
global config exists, otherwise there is no target. Never create or write a project
config, because OpenCode ignores it. If no project is
detected and no global config exists, there is no write target. This single rule
resolves the empty-state conflict in §15.

### 7.5 File choice when both formats exist

For a new entry in a directory that has both `opencode.json` and `opencode.jsonc`:

1. Prefer the file that already has an `agents` object.
2. Otherwise prefer `opencode.json`.
3. Otherwise use the only existing file.

Verified on OpenCode 2.3.0: `.jsonc` wins over `.json` in the same directory. The chosen
path is always visible before writing. If the rule is ambiguous, the detail pane names
the file so the user can cancel.

---

## 8. Model sources

### 8.1 Model Compare catalog

- URL: `https://model-compare.dev/catalog.json` (overridable with `--catalog-url`).
- Cache: `$XDG_CACHE_HOME/oc-agents/catalog.json` when `XDG_CACHE_HOME` is absolute,
  else `~/.cache/oc-agents/catalog.json`, with fetch timestamp, ETag/Last-Modified when
  available.
- TTL: 6 hours. A stale cache is used offline and its age is shown.
- Refresh: background on startup when stale; `R` forces a refresh.
- Validation: require `schema_version === 6`, `models`, and `rankings`; validate with
  Zod; reject files over 10 MB. Any other schema version is a schema mismatch: show a
  banner, ignore the file, and keep the previous cache. (v6 changed the `quality`
  semantics; presence-only validation would silently mis-parse v5/v7.)
- Transport: HTTPS only except `localhost`. Follow redirects manually and require every
  hop to be HTTPS or localhost; cap at 5 hops. Node's default redirect handling would
  follow an HTTPS→HTTP downgrade.
- Failure: keep the previous cache; show a dismissible banner; continue with aliases
  and the OpenCode list.

Data used:

| Field                             | Use                                                                |
| --------------------------------- | ------------------------------------------------------------------ |
| `rankings[priority]`              | Full ranked pool (all surviving models); the UI slices the top 10. |
| `models[].id`                     | `provider/model` on OpenRouter (without the `openrouter/` prefix). |
| `models[].name`                   | Display name.                                                      |
| `models[].quality`                | Quality index.                                                     |
| `models[].pricing.blended_per_1m` | Blended price for the price column.                                |
| `models[].context`                | Context window.                                                    |
| `models[].quality_effort`         | Recommended depth; **may be null** (no auto-variant).              |
| `models[].reasoning.depths`       | Optional per-depth detail in the model pane.                       |

Model Compare model IDs are OpenRouter IDs. The OpenCode reference is
`openrouter/<catalog id>`.

### 8.2 Model Compare aliases

The aliases are:

```
openrouter/model-compare/balanced
openrouter/model-compare/price
openrouter/model-compare/quality
```

They are discovered from `/api/model` (or `opencode models`), not assumed. An alias is
selectable only when all of the following hold:

- the entry exists,
- `enabled !== false` (the plugin may expose a disabled alias),
- the display name does not end in `(unavailable)`, and
- its target resolves to a non-empty model reference.

If the entry is missing, say the plugin is not installed. If it exists but is disabled
or unavailable, say "alias disabled (no ranking data)" and do not offer a broken
reference. Do not rely on `modelID` alone: the plugin leaves the previous `modelID` in
place when it disables an alias.

The alias's current concrete target comes from `/api/model`'s `modelID` (for example,
`model-compare/price` → `deepseek/deepseek-v4.1-flash-1017`). That target is shown as a
subtitle, and its catalog metrics are shown when available. Do not claim the target is
catalog rank #1: the plugin may have pinned a different pick.

Aliases are written **without a `#variant`**. The Model Compare plugin owns their
reasoning depth. If an existing definition sets a variant for an alias, the preview
warns that the variant will be removed.

On the `opencode models` fallback there is no `enabled` or `modelID` target. Show the
three aliases with an "unverified (API unavailable)" badge and allow selecting them
(the alias reference is still valid), but do not claim a concrete target or ranking.
If an alias is absent from the fallback list, treat it as not installed.

### 8.3 OpenCode model catalog

Primary source:

```sh
opencode api GET "/api/model?location%5Bdirectory%5D=<url-encoded-location>"
```

Fallback:

```sh
opencode models
```

Rules:

- Prefer the API: it provides `id`, `modelID`, `providerID`, `name`, `cost`, `limit`,
  `capabilities`, `variants`, `enabled`, and `status`, and it is location-scoped.
- **Polling condition:** a freshly loaded location can return `data: []`, a
  built-ins-only list (7 agents), or the full list. Do not key the guard on ID-set
  membership: a built-in override (`agents.plan.model`) has the same ID in the partial
  and full responses, and only its `model` changes. If the file scan found any
  expected-to-exist custom definition, including a built-in override, poll for up to
  ~3 s until:
  - every expected-to-exist non-built-in custom ID appears;
  - every **non-template** file-defined built-in override's normalized
    `model`/`variant` equals the file-computed effective value;
  - every file-defined **JSON-template** built-in override's ID is present **and** its
    API model is observed resolved: non-null **and different from the known built-in
    default**. The default is a pre-override built-ins-only snapshot. If none was
    observed, query `/api/agent` at a fresh empty temporary location outside `$HOME`
    and any config-bearing ancestor (the same rule as `-g`), or treat the default as
    unknown and use the timeout fallback. For `title`, use the root `small_model` when
    present; otherwise the fresh-location `title` value or unknown. Stability across two
    polls alone is not sufficient, because a non-null default is stable. If the observed
    model equals the default, or the default is unknown, keep polling to timeout.
    Equality to the raw template is waived.

  At timeout:
  - non-template built-in overrides: keep the file value and mark `approximate`; never
    replace it with a non-matching API value (including `null`/default).
  - JSON-template built-in overrides: if the API model was observed resolved, show it
    with a `templated` badge; otherwise show the raw file template with `templated` and
    `approximate`. Never show `null`/default as the resolution.

  The poll set excludes expected-absent rows: disabled (normalized: Markdown
  `disable`/`disabled`, JSON `disabled`; JSON `disable` is ignored), Markdown
  `templated-unsupported`, invalid (including unterminated frontmatter and
  `...`-with-body), project-disabled, and escaping/ignored. If the file scan found no
  expected-to-exist custom definitions, a built-ins-only response is final.

- **`id` is the writable model ID for a concrete model.** `modelID` may differ: for
  `google-vertex/claude-fable-5-2@default-fast`, `id` is
  `claude-fable-5-2@default-fast` while `modelID` is `claude-fable-5-2@default`. The
  concrete reference is `providerID + "/" + id`. Use `modelID` only for an alias's
  underlying target.
- `@` is part of the model ID, not a variant separator. On the `opencode models`
  fallback, split the provider at the first `/` and keep the rest (including `@`) as
  the model ID; write **no variant**. That command exposes no variant information.
- `opencode models` is **not location-scoped**: it uses the managed server's default
  location (usually the home location), not `--project`/cwd. Mark the fallback model
  list `approximate` and warn; use the API when available.
- `variants` is an array of objects (`{ id, settings }`), not strings. Normalize
  `variant.id`; never compare the raw array to a string.
- Models with `enabled === false` are filtered out of the general picker, or shown
  disabled with a reason. Never write a model OpenCode reports as disabled.
- If neither source is available, the picker still allows a custom model ID, and the
  tool warns that availability cannot be checked.
- Never call `/api/config`. It returns resolved secrets.

### 8.4 Priority tabs

The Model Compare section shows one priority at a time:

- **Balanced** (default), **Price**, **Quality**.
- Each tab shows the top 10 models sliced from the full `rankings[priority]` pool
  (currently 89 entries) with columns: rank, quality, blended `$/M`, context.
- `quality_effort` may be null (60 of 89 models in the current catalog). When it is
  null, show "no recommendation" and do not preselect an Auto variant.
- `tab` / `shift+tab` switch priorities.
- Typing in the filter searches **all** ranked models across all priorities; results
  show a per-priority rank badge.

### 8.5 Model metadata

The picker detail pane shows, when available:

- Display name, provider, raw reference.
- Context window and max output.
- Input/output/blended price.
- Variants.
- MC rank(s), quality, blended price, recommended depth.
- Alias target, if the row is an alias.
- Availability at the current location ("available", "not listed by OpenCode").

---

## 9. Model references and variants

### 9.1 Syntax

A model reference is:

```
<providerID>/<modelID>[#<variant>]
```

- `providerID` ends at the first `/`; it cannot contain `/` or `#`.
- `modelID` may contain additional `/` characters; it cannot contain `#`.
- `variant` follows `#`.
- Provider and model IDs are case-sensitive.
- Reject any reference containing double quotes, backslashes, control characters, ANSI
  escapes, or newlines; `#` is allowed only as the variant separator. Validate before
  writing, JSON-escape every hand-built key/value, and YAML-quote as needed. This
  prevents a custom model ID or catalog value from corrupting a config.
- Expanded form: `{ "providerID": "...", "model": "...", "variant": "..." }`.

### 9.2 Auto-variant policy

- **Model Compare concrete pick:** use the catalog's `quality_effort` when it is
  non-null and the model's `/api/model` entry exposes a variant with that `id`.
  Otherwise write no variant and show a note. `quality_effort` is null for most models,
  so "Auto" is not always available.
- **Other OpenCode model:** no variant by default.
- **Alias:** no variant; plugin-managed depth.
- **Manual:** the user can choose any variant the model exposes, or "model default".

### 9.3 Manual variant selection

After choosing a model, if the selected model exposes variants, show a small variant
step:

```
Variant for z-ai/glm-5.3-flash
  ● Auto — high (Model Compare)
  ○ Model default
  ○ low
  ○ high
  ○ max
```

- For MC picks, "Auto" is preselected only when `quality_effort` is non-null and the
  variant exists; otherwise the label is "No recommendation" and nothing is preselected.
- For other models, "Model default" is preselected.
- For aliases, the step is skipped and the pane says "Depth managed by model-compare".
- Variants come from `/api/model` as objects; list and match `variant.id`. Never write
  an unknown variant.
- **Format matters:**
  - Markdown scalar model: parse an existing `#variant` in the scalar and display it.
    When writing a sibling `variant:`, remove any `#...` from the scalar (or write the
    variant into the scalar and remove the sibling); a scalar `#high` overrides a
    sibling `variant: low`. Clearing removes both.
  - Markdown block-map model: update the map's `variant` key.
  - JSON `agents.<id>` has no sibling `variant` field (`additionalProperties:false`);
    OpenCode silently ignores one. Write the string `#variant` or the expanded object's
    `variant`. If a sibling `variant` exists, warn and remove it.
  - A JSON string model uses `#variant`; an expanded model object uses its `variant`
    key.
  - Row equality includes the variant: changing only the variant is a real change and
    must not be skipped as "already at the target".

### 9.4 Clearing a model

Clearing removes the `model` assignment from the selected definition:

- Remove `model` and any separate `variant` field.
- In JSON, remove the keys. If the agent object becomes empty and the tool created it
  solely for the override, remove the agent entry. If the parent `agents` object
  becomes empty and was created by the tool, remove it. Record created entries and
  directories for undo (§11.4).
- In Markdown, remove the `model` key and the `variant` key from the frontmatter; keep
  the file and its body.
- Preview the resulting effective model: a lower-precedence definition may become
  effective, or the agent may inherit the session default. Say which.

---

## 10. Editing rules

### 10.1 Markdown frontmatter

- Recognize a frontmatter block only at the very start of the file (optional UTF-8
  BOM). `---` is the normal closing delimiter. `...` closes only when it is the last
  non-empty line of the file (the EOF case OpenCode discovers); `...` followed by a
  body is read-only/unsupported. A file that starts with `---` and has no closing
  `---` is unterminated: mark it read-only/unsupported and never treat it as missing
  frontmatter.
- Read files as Buffer and validate strict UTF-8 (allow only a UTF-8 BOM). Reject
  UTF-16/32 BOMs and invalid byte sequences with a clear message; never decode lossily
  and write back U+FFFD.
- Parse it with a YAML parser that exposes node ranges. Use JSON schema / failsafe
  mode; do not execute tags. Never surface `error.message`; report a generic message
  plus computed line/column (YAML messages can embed the source line).
- If the frontmatter is empty or comment-only (`contents === null`), create a new
  mapping after any leading comments, using the file's indentation and EOL.
- Preserve a UTF-8 BOM. Offsets are UTF-16 code-unit indices into the exact decoded
  on-disk string, including the BOM; use the same decode path for apply and undo.
- **Scalar model:**
  - Replace only the scalar's source range. Preserve surrounding quotes if present;
    if unquoted and the new value needs quoting, quote it safely.
  - Parse a `#variant` suffix and display it. When writing a sibling `variant:`, remove
    any `#...` suffix from the scalar (a scalar suffix wins over the sibling); clearing
    removes both.
  - Preserve an inline comment after the value.
- **Block map model:**

  ```yaml
  model:
    providerID: openrouter
    model: z-ai/glm-5.3-flash
    variant: high
  ```

  - Update `providerID`, `model`, and `variant` values individually.
  - Add missing keys with the map's indentation.
  - Remove `variant` when no variant is chosen.
- **Missing model key:** insert `model:` at the end of the frontmatter mapping with
  the mapping's indentation and line ending.
- **Missing frontmatter:** insert a new frontmatter block at the top:

  ```
  ---
  model: <value>
  ---
  ```

  Followed by the original content, with a blank line inserted if needed.
- **Clear:** remove the `model` key (scalar or block) and a separate `variant:` key.
  Remove the key's line ending with it; do not touch surrounding blank lines.
- Preserve CRLF/LF, tabs/spaces, quoting style, comments, anchors (do not rewrite
  unrelated YAML), and the Markdown body byte-for-byte.
- Markdown `{env:...}`/`{file:...}` templates are **not resolved** by OpenCode 2.3.0.
  Treat such a model value as unsupported: show it raw, mark the row `templated-
unsupported`, and warn/refuse rather than pretending the API value is its resolution.

### 10.2 JSON / JSONC `agents` entries

Use a comment-aware JSONC parser that exposes a parse tree and source ranges
(`jsonc-parser` or equivalent).

- Read files as Buffer and validate strict UTF-8 (allow only a UTF-8 BOM). Reject
  UTF-16/32 BOMs and invalid byte sequences with a clear message; never lossy-decode.
- Parse with comments and `allowTrailingComma: true`; OpenCode accepts trailing commas
  even in `.json`.
- Empty, whitespace-only, or comment-only content is treated as an empty object for
  editing, preserving the existing comments/whitespace; do not refuse it as a parse
  error.
- **Do not use `modify()` for insertion or removal.** It is not byte-preserving for
  common compact styles: inserting into inline objects can rewrite the whole file, and
  removing a property can delete adjacent comments. Compute the exact property node
  range with `parseTree` and emit a hand-built edit. `parseTree` nodes exclude the
  separator comma/whitespace; extend the range to the following comma when present, or
  to the preceding comma for the last property. `modify()` may be used only for a
  simple existing scalar replacement after a byte-preservation test.
- **String model:** replace the string token; preserve quotes. Use `#variant` for a
  variant. JSON-escape every hand-built key/value; reject model IDs containing `"` or
  `\`.
- **Expanded object:** update `providerID`, `model`, and `variant`; add missing keys;
  remove `variant` when none. A sibling `variant` in a string-form agent is ignored by
  OpenCode; warn and remove it.
- **Missing model:** insert `"model": "<value>"` into the agent object; if the agent
  entry is missing, create it; if `agents` is missing, create it.
- **Clear:** remove `model` and `variant`; remove empty objects only when the tool
  created them solely for the override. Record created entries for undo.
- Preserve comments, trailing commas, key order, indentation, and line endings.
- **Duplicate keys:** `jsonc-parser.parse` reports no error and keeps the last value,
  while `modify` targets the first. Detect duplicate property names per object with
  `parseTree`, and refuse to edit with a line/column if any are found; OpenCode uses the
  last, so editing the first would silently change nothing.
- **BOM:** a BOM-prefixed `opencode.json` is accepted by OpenCode but
  `jsonc-parser.parse` reports `InvalidSymbol` at offset 0. Strip the BOM before
  parsing, preserve it on write, and translate offsets back to the BOM-inclusive
  string.
- If the file has a parse error, refuse to edit it and show a generic message with a
  line/column; never echo the offending line.

### 10.3 Defaults

- Root `model` / `small_model` live only in config files.
- Preserve the existing string vs expanded-object form.
- Insert a missing key? **No** for v1; only edit defaults that already exist.

### 10.4 New config files

If the target config does not exist, create it atomically:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "<id>": {
      "model": "<value>"
    }
  }
}
```

Use 2-space indentation, LF line endings, and a trailing newline. Create missing parent
directories and record them for undo (§11.4). Do not overwrite an existing file.

### 10.5 Templated values

If a model value contains `{env:...}` or `{file:...}`, treat it as dynamic:

- Show it raw.
- Mark the row "templated".
- JSON config templates are resolved by OpenCode; Markdown frontmatter templates are
  not (2.3.0 misparses them). For Markdown, mark the row "templated-unsupported" and
  warn/refuse rather than presenting the API's value as a resolution.
- Setting a new model or clearing it is allowed, but the preview warns that the
  template will be replaced/removed.
- When the winning definition is a JSON template, display the API's resolved value with
  a `templated` badge and suppress the §7.2 disagreement warning for that row.

---

## 11. Write safety

### 11.1 Preview

Before any write, show a unified diff for every affected file:

- Header: "Set 5 agents to openrouter/model-compare/price" or "Clear model for 2 agents".
- Per file: path, a summary of the definitions changed, and the diff hunks. Context is
  limited to 3 lines. For a file with fewer than ~10 lines (including minified
  single-line JSON), do not render line context: show only the exact edited
  property/value and a redacted excerpt of the surrounding object. The whole file is
  never dumped.
- Detected literal secret values are redacted (`[redacted]`) in the displayed diff;
  the underlying edit is unaffected. If the edited span itself contains a literal
  secret, warn that it cannot be fully redacted; acceptance 12 excludes that edited
  property/value span and covers unrelated fields.
- Warnings: shadowed definitions, unavailable models, variant not exposed, templated
  values, literal secrets, symlink containment, file changed on disk, read-only file.
- Scrollable; `enter`/`y` applies, `esc` cancels.
- If every selected row is already at the target value, show "No changes" and do not
  write.

### 11.2 Preflight

Before writing:

1. Acquire the lock atomically (§11.5).
2. Re-read every affected file and compare its SHA-256 with the hash captured at load.
   If any differ, abort and tell the user to reload.
3. Resolve realpaths and enforce containment **by source origin**:
   - Each source has an origin: the global config directory for global sources, the
     project root for project sources, the system directory for system sources.
   - A real (non-symlink) config discovered above the project root is writable only
     under the home-wide confirmation; a project-discovered symlink whose realpath
     escapes the project root is read-only.
   - A symlinked global config directory is allowed; a symlinked global config file is
     read-only unless explicitly confirmed, in which case its realpath becomes an
     allowed root.
   - `OPENCODE_CONFIG` is read-only; `OPENCODE_CONFIG_CONTENT` has no file and is
     read-only.
   - Re-check containment immediately before each rename; refuse system
     (`/etc/opencode`) and legacy `agent/` realpaths.
4. Check writability, create missing parent directories, and record them.
5. Compute the final text for each file; capture `beforeSha256`, the original mode, and
   ownership.
6. Generate a randomized `oc-agents-*` temporary name for each file and record
   `tempPath` and `targetDir` in the pending journal, together with
   `beforeSha256`, `afterSha256`, `applied: false`, mode/ownership, `createdDirs`,
   `createdEntries`, and patches. Write the journal atomically (temp+fsync+rename) and
   fsync the state directory **before creating any temp file**. Never prune pending
   records; block a new apply until a pending record is resolved.

### 11.3 Transaction

1. Create each temporary file at the recorded `tempPath` in the same directory as its
   target, with mode `0600` and the recognizable `oc-agents-` prefix.
2. fsync the temporary file.
3. Keep the temporary file at `0600`; do not chmod it to the target mode yet.
4. Immediately before writing each target:
   - Existing target: re-hash it. If it no longer matches the preflight hash, abort the
     transaction and roll back the files already written.
   - Created target: fsync the temp, then `fs.link(temp, target)` (atomic `EEXIST` if
     the target appeared); on `EEXIST`, abort/rollback and unlink the temp. Where
     hardlinks are unavailable, use `open(target, 'wx', 0o600)` + write/fsync. Do not
     rely on `RENAME_NOREPLACE`; Node 22/macOS do not expose it without a native addon.
5. For an existing target, rename the temp over it. For a created target, unlink the
   temp after the successful link. Track every written file and mark it `applied` in
   the journal.
6. After all writes succeed, chmod each target to its recorded mode (or `0644` for a
   new file) and restore ownership where possible. If this fails, report a warning and
   keep the journal record for repair.
7. If any write fails, roll back: unlink created targets and temps; restore already-
   written existing files from their in-memory before-texts; remove created
   directories if empty.
8. Mark the journal `applied`, fsync the target directories, and release the lock.
9. Show a toast: "Applied 3 files. Press u to undo."

Details:

- Follow symlinks only after the containment check; write the realpath.
- Preserve mode and ownership; record both in the journal so undo/recovery can restore
  them.
- On startup and after each transaction, unlink recorded `tempPath` files if present,
  and scan the `targetDir`s recorded in the journal for `oc-agents-*` temps with an
  age/transaction check. "Never leave temp files behind" applies to handled failures;
  SIGKILL/power loss can leave a `0600` temp, which the next run cleans up and the
  README documents.
- Never write an empty file as a stand-in for a created file; unlink it on rollback.
- Refuse to write to system (`/etc/opencode`) or legacy `agent/` paths, including via a
  symlink realpath.
- Refuse to write if the target is not writable; do not attempt `sudo`.

### 11.4 Undo

- Use `$XDG_STATE_HOME/oc-agents` when `XDG_STATE_HOME` is absolute, else
  `~/.local/state/oc-agents`, for the undo journal and lock. The catalog cache remains
  under the XDG cache directory.
- Keep the last 20 apply records; never prune a `pending` record. Require a pending
  record to be resolved before another apply.
- Each record contains: version, timestamp, summary, and per-file `path`, `realpath`,
  `beforeSha256` (`null` for a created file), `afterSha256`, a `created` flag, an
  `applied` flag, `mode`, `uid`, `gid`, `targetDir`, `tempPath`, `createdDirs`,
  `createdEntries`, and an ordered list of patches.
- A patch is `{ offset, before, after }`: `offset` is a UTF-16 code-unit index into the
  **after** text (the post-apply file, including a BOM if present). `after` is the text
  present at that offset after the apply; `before` is the text to restore. Apply inverse
  patches in **descending offset order**: verify the current text at `offset` equals
  `after`, then replace it with `before`.
- For a deletion, `after` is empty; the `afterSha256` gate is sufficient, and inserting
  `before` at the offset is correct. For an insertion, `before` is empty; verify the
  inserted `after` text at the offset. Do not require deleted text to still be present
  before restoring it.
- Created files have **no patches**; they are unlinked on undo. Exempt created files
  from the span guard. The guard applies to edits of existing files: a patch must cover
  only the edited property/value and its separator; refuse a span that covers the whole
  file or unrelated properties.
- Recovery, per file, **created check first**:
  - created file: absent → already undone; hash == `afterSha256` → unlink; anything
    else → refuse and name the file.
  - existing file: hash == `beforeSha256` → the write never happened; skip.
  - existing file: hash == `afterSha256` → apply the inverse patches.
  - existing file: neither → refuse and name the file; do not guess.
- A directory the tool created is removed on undo only if it is empty. `createdEntries`
  lets the summary name removed agent entries; it is not used to guess file state.
- `u` opens the reverse diff for the most recent applied record.
- On confirm, use the recovery rules above for every file; write with the same atomic
  transaction and restore mode/ownership.
- Mark the record `undone`; keep it for history.
- On startup, if a record is `pending`, show a recovery banner and offer to resume
  using the same per-file order: created files are unlinked when at `afterSha256`,
  existing files at `beforeSha256` are skipped, existing files at `afterSha256` are
  inverted, anything else is reported and left untouched.
- Write journal updates atomically (temp+fsync+rename) and fsync the state directory;
  never rewrite a pending record in place.

### 11.5 Locking

- Lock file: `$XDG_STATE_HOME/oc-agents/lock` when absolute, else
  `~/.local/state/oc-agents/lock`; mode `0600`.
- Create it with an exclusive-create primitive (`fs.open(path, 'wx', 0o600)` or
  `O_CREAT|O_EXCL`). `EEXIST` means the lock is held; do not check-then-create.
- Write PID, hostname, and timestamp only after the exclusive create succeeds.
- If the PID is alive, refuse to start a second instance. If it is dead, treat the lock
  as stale after confirmation.
- Release on normal exit and on SIGINT/SIGTERM.

---

## 12. TUI

### 12.1 Layout

```
┌ oc-agents 0.1.0 ─ /home/user/project ─ catalog 2h old ─ 12 agents, 3 files ┐
│                                                                          │
│  Defaults                             │ builder                           │
│    Default model   openrouter/...     │ mode: subagent                    │
│    Small model     openrouter/...     │ source: ~/.config/.../builder.md  │
│  Built-ins                            │                                   │
│    Build           inherits default   │ Model in this file:               │
│    Plan            openrouter/...     │   openrouter/model-compare/price   │
│  Global — <global config dir>         │ Effective model:                  │
│  ▸ [x] builder     model-compare/price│   openrouter/model-compare/price   │
│    [ ] reviewer    model-compare/price│ from: this file                   │
│    [ ] challenger  model-compare/price│                                   │
│  Project — /repo                      │ Description: ...                  │
│    [ ] team/review   ...              │                                   │
│                                                                          │
│ 3 selected · target: Global · space select · enter/m model · ? help        │
└──────────────────────────────────────────────────────────────────────────┘
```

- Two-pane master-detail. Left ≈ 60%, right ≈ 40%.
- Below 100 columns: collapse the detail pane (toggle with `d`, or show it below the
  list).
- Below 80×24: show "Terminal too small (minimum 80×24)".
- Header: version, location, catalog age, counts.
- Footer: selection count, write target, key hints.
- Errors/warnings: a dismissible banner above the footer.

### 12.2 Rows and groups

Group order:

1. **Defaults**: `Default model`, `Small model` (effective rows).
2. **Built-ins**: `build`, `plan`, `general`, `explore`; hidden maintenance agents
   only when `h` is on.
3. **Global — <global config dir>**: one row per global definition.
4. **Project — `<dir>`**: one subgroup per ancestor config/agent directory; nearest
   first (highest precedence first).

A row shows:

- Selection checkbox.
- Agent ID (or default key, or built-in name).
- Mode badge (`primary`, `subagent`, `all`).
- Effective model, truncated; "inherits default" when none.
- Badges: `MC` alias/concrete pick, `shadowed`, `override`, `hidden`, `disabled`,
  `templated`, `templated-unsupported`, `unavailable`, `legacy`, `home-wide`, `env`,
  `read-only`.
- `disabled` is true when Markdown has `disable: true` or `disabled: true`, or JSON has
  `disabled: true`. JSON `disable` is ignored. Never infer disabled from the agent's
  absence from `/api/agent`.

Within a group, sort alphabetically by ID. Hidden/disabled rows go last when revealed.

### 12.3 Detail pane

For the highlighted row:

- Full agent ID and name.
- Mode, hidden/disabled flags (from `disable`/`disabled`, not API absence).
- Source file and scope; `home-wide` when the target is above the project root, or at
  or under `$HOME` when the project root is `$HOME`.
- Description (wrapped).
- "Model in this definition" (or "not set").
- "Effective model" and its source file.
- Merge chain: each definition for this agent, in order, with which fields it sets.
- Warnings (shadowed, templated, templated-unsupported, unavailable, symlink) and the
  read-only reason (env/runtime source, escaping symlink, project-disabled, or an
  unconfirmed home-wide target).
- For Model Compare models: rank, quality, price, context, recommended depth.
- For aliases: current concrete target.

### 12.4 Model picker

Full-screen modal (or 80% × 80%):

```
┌ Choose a model for 3 agents ─────────────────────────────────────────────┐
│ / filter                                                                 │
│                                                                          │
│ ALIASES                                                                  │
│  ● Model Compare: balanced → google/gemini-4-carbon                      │
│  ○ Model Compare: price    → deepseek/deepseek-v4.1-flash-1017           │
│  ○ Model Compare: quality  → ...                                         │
│                                                                          │
│ MODEL COMPARE — [Balanced] Price  Quality                                │
│  #1  google/gemini-4-carbon      60.0  $2.00/M  1.00M  high              │
│  #2  ...                                                                 │
│                                                                          │
│ ALL OPENCODE MODELS (type to search)                                     │
│  ...                                                                     │
│                                                                          │
│ Custom model id…                                                         │
└──────────────────────────────────────────────────────────────────────────┘
```

- Filter box on top; `/` focuses it.
- Aliases always pinned. A disabled/unavailable alias is shown dimmed with
  "alias disabled (no ranking data)" or "plugin not installed"; it is not selectable.
- MC priority tabs; top 10 sliced from the full rankings pool; filter searches all
  ranked models. `quality_effort` may be absent; the Auto option is then unavailable.
- OpenCode section is search-first: show a short initial window and require a filter
  for the rest.
- Duplicates across sections are allowed and badged (`MC`, `alias`).
- `enter` in the result list chooses; in the filter input it commits the filter and
  moves focus to the list. `esc` cancels; `tab` cycles priority.
- Variants are objects; the detail pane lists their `id` values.
- The right/bottom detail pane shows metadata for the highlighted model.

### 12.5 Variant step

Small modal after model selection, only when variants exist and the model is not an
alias. Options: Auto (only when `quality_effort` is non-null and that `variant.id`
exists), Model default, then each `variant.id`. See §9.3.

### 12.6 Diff preview

Full-screen modal:

- Title/summary.
- Warnings block.
- Per-file sections with unified diffs, colored. For minified/short files, show only
  the edited property/value with redacted surroundings, not the whole line/file.
- `j/k`/`PgUp/PgDn` scroll; `enter` applies; `esc` cancels.
- If there are no changes, the apply key is disabled.

### 12.7 Keybindings

| Key                         | Action                                                                  |
| --------------------------- | ----------------------------------------------------------------------- |
| `↑`/`↓`, `k`/`j`            | Move                                                                    |
| `PgUp`/`PgDn`, `Home`/`End` | Navigate                                                                |
| `space`                     | Toggle selection                                                        |
| `a`                         | Select all visible                                                      |
| `A`                         | Clear selection                                                         |
| `/`                         | Filter agents                                                           |
| `esc`                       | Clear filter / close modal                                              |
| `enter`, `m`                | Model picker for selected rows, or the highlighted row if none selected |
| `c`                         | Clear model for selected rows, or the highlighted row                   |
| `v`                         | Variant picker for the selected/highlighted row                         |
| `u`                         | Undo the most recent apply                                              |
| `g`                         | New entries → Global                                                    |
| `p`                         | New entries → Project                                                   |
| `h`                         | Toggle hidden agents                                                    |
| `r`                         | Reload config files and the model/agent API                             |
| `R`                         | Force-refresh the Model Compare catalog                                 |
| `d`                         | Toggle the detail pane                                                  |
| `?`                         | Help                                                                    |
| `q`                         | Quit                                                                    |

In modals: arrows/`j`/`k`, `enter`, `esc`, `tab` (priority), `ctrl+u` (clear input).

**Input focus is explicit.** While a text input is focused, every printable character
(including `space`, `j`, `k`, `q`, and `a`) goes to the input. Only `esc`, `enter`,
`tab`, and `ctrl+*` remain commands. Global list bindings apply only when no text input
is focused. This is what makes `quality` typeable without quitting or selecting all.

In a filter input (agent filter or model filter), `enter` commits the filter and
returns focus to the list; it does not immediately choose a row. Press `enter` again
in the list to act. The custom model-id input is the exception: `enter` validates and
accepts the typed ID, then continues to the variant step.

In project-disable mode, `p` is disabled; the target is Global only if a global config
exists, otherwise there is no target. The footer/banner explains that OpenCode ignores
project config in this mode.

### 12.8 Selection and apply

- Selection is by row identity (file + definition + field), not by agent ID.
- `enter` or `m` acts on checked rows; if none are checked, on the highlighted row.
- One apply changes one model (with one variant) for all selected rows.
- The selection persists after apply so another model can be tried; `A` clears it.
- If a selected row already has the target model **and variant**, it is skipped in the
  preview. A variant-only change is a real change.

---

## 13. CLI

```
oc-agents [options]                 # open the TUI (when attached to a TTY)
oc-agents -l [--json]               # read-only inspection
oc-agents -v                        # version
oc-agents -h                        # help
```

| Flag                  | Meaning                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `-p, --project <dir>` | Location for discovery and API queries (default: cwd).                                                    |
| `-g, --global-only`   | Ignore project/system definitions; disable the Project target; API cross-check at a fresh empty location. |
| `-o, --offline`       | Never fetch the catalog; use the cache only.                                                              |
| `-n, --no-api`        | Skip `/api/*`; use `opencode models` and file-only effective values.                                      |
| `-r, --refresh`       | Force a catalog refresh. Ignored with `--list`.                                                           |
| `--catalog-url <url>` | Override the catalog URL (HTTPS or localhost).                                                            |
| `--no-color`          | Disable ANSI color.                                                                                       |
| `--debug`             | Write a debug log to the state dir; show its path in the UI.                                              |
| `-l, --list`          | Print a table and exit.                                                                                   |
| `-j, --json`          | Print the stable JSON schema; implies `--list`.                                                           |
| `-h, --help`          | Print help and exit.                                                                                      |
| `-v, --version`       | Print the version and exit.                                                                               |

`-v` is **version**, not verbose. Use `--debug` for diagnostics.

Behavior:

- The TUI runs only when **both stdin and stdout are TTYs** and no explicit action
  flag (`-l`, `-j`, `-v`, `-h`) is given.
- If stdin **or** stdout is not a TTY, and no explicit action flag is given, behave as
  `--list`. This makes `oc-agents | less` and `oc-agents < /dev/null` work without a
  separate flag.
- `--json` implies `--list`, so `oc-agents --json | jq` works.
- `-l`/`--json` never open the TUI and never fetch the Model Compare catalog.
- `--list` may call `/api/agent` to cross-check effective values. The document carries
  top-level `effectiveSource: "file" | "api"`, `effectiveSourceMixed` (true when at
  least one effective value is file-sourced **and** at least one is API-sourced,
  excluding builtin/session-default/null), and `approximate` (true iff any agent/default
  value is approximate);
  each agent carries `effectiveModelSource` and `approximate`. `approximate` is true
  when the value was not confirmed by `/api/agent` because: (a) `-n`/`--no-api` skips
  the API, (b) the API is unavailable, (c) the winning source is system and its API
  value is ignored under `-g`, (d) polling timed out, or (e) a built-in override
  mismatched. Under `-g`, only system-winning IDs are file-only; global-winning IDs are
  cross-checked at the fresh location. `-n`/`--no-api` forces strict file-only
  values.
- With `-g`, query `/api/agent` with `location[directory]` set to a fresh empty
  temporary directory **outside `$HOME` and outside any ancestor containing configs**
  (always pass the parameter); never use `$HOME` or omit the location.
- Also scan system sources read-only to identify system-winning IDs. For `-g`, ignore
  API effective values for those IDs and mark them file-only/`approximate`; filter by
  winning source, not ID alone. If OpenCode cannot disable system config for a
  location, document that `-g` cannot exclude system overrides and adjust acceptance
  20 accordingly.
- `--list` writes the table to stdout and warnings/diagnostics to stderr. With
  `--json`, warnings are included in the document and stderr is used only for fatal
  diagnostics; stdout is a single JSON document with no banner text.
- Color precedence is `--no-color` > `NO_COLOR` > `FORCE_COLOR` > TTY detection. There
  is no pager. `--json` never emits ANSI color, even when `FORCE_COLOR=1`.
- `--catalog-url` is subject to the same HTTPS/redirect rules as the default catalog
  URL (§8.1).
- Exit codes: `0` success, `1` runtime error, `2` usage error, `130` interrupted.

### 13.1 `--list` table

```
ID            MODE      MODEL                          SOURCE                    EFFECTIVE
builder       subagent  openrouter/model-compare/price  ~/.config/.../builder.md  yes
reviewer      subagent  openrouter/model-compare/price  ~/.config/.../reviewer.md yes
...
```

Default model rows are prefixed `default:` / `small_model:`.

### 13.2 `--list --json` schema

```json
{
  "version": 1,
  "generatedAt": "2026-11-21T20:00:00.000Z",
  "location": "/home/user/project",
  "projectDetected": true,
  "effectiveSource": "api",
  "effectiveSourceMixed": false,
  "approximate": false,
  "sources": [
    {
      "path": "...",
      "realpath": "...",
      "scope": "global",
      "kind": "config",
      "precedence": 0,
      "readOnly": false
    }
  ],
  "defaults": [
    {
      "key": "model",
      "value": "openrouter/z-ai/glm-5.3-flash",
      "file": "...",
      "readOnly": false,
      "effective": true,
      "form": "string"
    }
  ],
  "agents": [
    {
      "id": "builder",
      "name": "builder",
      "mode": "subagent",
      "hidden": false,
      "disabled": false,
      "description": "...",
      "definitions": [
        {
          "file": "...",
          "kind": "markdown",
          "scope": "global",
          "readOnly": false,
          "setsModel": true,
          "model": "openrouter/model-compare/price",
          "form": "string",
          "effective": true
        }
      ],
      "effectiveModel": "openrouter/model-compare/price",
      "effectiveModelSource": "...",
      "approximate": false,
      "warnings": []
    }
  ],
  "warnings": [
    {
      "code": "literal-secret",
      "severity": "warning",
      "file": "/home/user/.config/opencode/opencode.json",
      "realpath": "/home/user/dotfiles/opencode/opencode.json",
      "keyPath": "mcp.servers.gitlab.environment.GITLAB_PERSONAL_ACCESS_TOKEN",
      "message": "Literal credential; consider {env:...} or {file:...}"
    }
  ]
}
```

The schema is versioned; additive changes do not bump the version. `kind` may be
`config`, `markdown`, or `env-content`; `path`/`realpath`/`file` may be `null` for a
fileless `OPENCODE_CONFIG_CONTENT` source, which is always `readOnly: true`. Per-agent
`approximate` is true when the value was not confirmed by `/api/agent` (for the reasons
listed in §13); top-level `approximate` is true iff any agent/default is approximate.
`effectiveSourceMixed` is true iff at least one effective value is file-sourced and at
least one is API-sourced (builtin/session-default/null excluded). `--json` writes a
single document to stdout and nothing else; diagnostics go to stderr. Warning objects
never contain secret values, only key paths and messages.

---

## 14. Architecture

```
src/
  cli.tsx                    # argument parsing, TTY checks, dispatch
  app.tsx                    # Ink root; layout and global state
  discovery/
    locations.ts             # home, global, system, git root, project detection
    configs.ts               # discover opencode.json(c) in precedence order
    agents.ts                # discover Markdown + config agents entries
    precedence.ts            # layered merge, effective values, dedupe by (realpath, ID)
    shadow.ts                # shadow/effective badges and warnings
  sources/
    modelCompare.ts          # fetch/cache/validate catalog; rankings and metrics
    opencode.ts              # /api/model, /api/agent, opencode models fallback
    api.ts                   # location-aware API calls, polling, error handling
  model/
    ref.ts                   # parse/format model references; API/config normalization
    variants.ts              # auto-variant policy, variant.id objects, availability
  edit/
    types.ts                 # EditPlan, FileEdit, RowRef
    markdown.ts              # frontmatter range edits; --- and ...-at-EOF; BOM-aware
    jsonc.ts                 # parseTree + hand-built edits; dup keys; BOM
    defaults.ts              # root model/small_model edits
    plan.ts                  # selection → per-file edits
    transaction.ts           # preflight, containment, temp files, rename, rollback
    undo.ts                  # journal, per-file hashes, crash recovery
    diff.ts                  # unified diff generation; minified-file handling
  ui/
    Header.tsx
    AgentList.tsx
    DetailPane.tsx
    ModelPicker.tsx
    VariantPicker.tsx
    DiffPreview.tsx
    Help.tsx
    StatusBar.tsx
    Banner.tsx
  util/
    paths.ts
    hash.ts
    logger.ts
    errors.ts
    lock.ts
    tty.ts
  security/
    containment.ts           # realpath/symlink allowed-root checks
    secrets.ts               # literal-secret detection (paths only)
    redact.ts                # redact values in diff/context/logs
tests/
  unit/
  integration/
  tui/
  fixtures/
```

### 14.1 Data flow

```
cwd / --project
      │
      ├─ discovery ──► config sources + Markdown sources
      │                     │
      │                     ▼
      │               precedence merge ──► definitions + effective values
      │                     ▲
      └─ OpenCode API ──────┘ (authoritative cross-check, aliases, models)
                              │
                              ▼
                       TUI state (rows, sources, models)
                              │
                     selection + model choice
                              ▼
                       EditPlan (per file)
                              ▼
                  diff ─► confirm ─► transaction ─► undo journal
```

### 14.2 Core types

```ts
type Scope = "system" | "global" | "env" | "project" | "builtin" | "runtime";

type ApiModel = { id: string; providerID: string; variant?: string };
type ApiVariant = { id: string; settings: unknown };
type ConfigModel = { providerID: string; model: string; variant?: string };

type ModelRef =
  | {
      form: "string";
      providerID: string;
      modelID: string; // config `model` field
      variant?: string;
      raw: string;
    }
  | { form: "object"; providerID: string; modelID: string; variant?: string }
  | { form: "templated"; raw: string } // JSON config template
  | { form: "templated-unsupported"; raw: string } // Markdown template
  | { form: "unknown"; raw: string };

type AgentFields = {
  description?: string;
  mode?: "primary" | "subagent" | "all";
  hidden?: boolean;
  disable?: boolean; // Markdown
  disabled?: boolean; // JSON
  model?: ModelRef;
  variant?: string; // Markdown sibling only
};

type Definition = {
  agentID: string;
  kind: "markdown" | "config" | "env-content";
  scope: Scope;
  file: string | null; // deduped realpath; null for OPENCODE_CONFIG_CONTENT
  precedence: number; // total order
  fields: AgentFields; // whitelisted; other fields stay raw and are never serialized
  model?: ModelRef;
  variantField?: string; // Markdown sibling `variant:`
  legacy?: boolean; // singular `agent` key or legacy agent/ directory
  ignored?: boolean; // project disabled by an env flag, or escaping symlink
};

type RowRef =
  | { type: "definition"; file: string | null; agentID: string }
  | { type: "default"; file: string | null; key: "model" | "small_model" }
  | { type: "builtin"; agentID: string };
```

### 14.3 Precedence algorithm

1. Build the ordered layers:
   - global config, then global Markdown;
   - `OPENCODE_CONFIG` (read-only file source), when set;
   - all direct project configs, root→`L`;
   - for each directory root→`L`: `.opencode` config, then `.opencode` Markdown;
   - `OPENCODE_CONFIG_CONTENT` (read-only, fileless), when set;
   - system config, then system Markdown.
     If a project-disable flag is set, still discover the two project layers for
     display, mark their rows ignored/read-only, and exclude them from the merge and
     API cross-check.
2. Deduplicate file-backed sources by `(realpath, agentID)`, keeping the
   highest-precedence occurrence and preferring a writable occurrence. Fileless
   `OPENCODE_CONFIG_CONTENT` sources are never deduped by realpath.
3. Build agent IDs from built-ins, config `agents` keys, legacy `agent` keys, and
   Markdown paths.
4. For each agent ID:
   - Start with built-in defaults (if any).
   - Apply definitions in layer order; for each field present, record the value and
     source. `model: null`/empty is absent.
   - `effectiveModel` = the last definition that set `model`; if none, the built-in
     default (or `small_model` for `title`, or "session default").
5. For defaults, merge `model`/`small_model` across config sources in order.
6. Cross-check `effectiveModel` with `/api/agent`. If different, prefer the API and
   add a warning naming both sources, except: a JSON template shows the API value with
   a `templated` badge and suppresses the warning; a Markdown template is marked
   `templated-unsupported` and API absence is expected; a file-defined built-in
   override is never replaced by a non-matching API value; keep the file
   value/`approximate` until it matches (JSON-template exception: show the resolved API
   value as `templated`).

### 14.4 Edit plan

```ts
type FileEdit = {
  path: string;
  realpath: string;
  before: string;
  after: string;
  beforeSha256: string | null; // null for a created file
  afterSha256: string;
  mode: number;
  uid?: number;
  gid?: number;
  targetDir: string;
  tempPath: string;
  created: boolean;
  applied: boolean;
  createdDirs: string[];
  createdEntries: string[];
  changes: Array<{ row: RowRef; kind: "set" | "clear"; agentID?: string }>;
};

type EditPlan = {
  summary: string;
  model: ModelRef;
  files: FileEdit[];
  warnings: string[];
  skipped: RowRef[];
};
```

`plan.ts` groups rows by file, calls the appropriate editor, and returns one `FileEdit`
per file. The transaction consumes the plan. Env/runtime sources
(`OPENCODE_CONFIG_CONTENT`, `OPENCODE_CONFIG` overrides) are never `FileEdit` targets;
their rows are read-only.

---

## 15. Error handling and empty states

| Situation                        | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No OpenCode config or agents     | Show where it looked. If a project is detected and project config is enabled, the Project target creates `opencode.json` at the project root unless the root is `$HOME`/global; if project config is disabled or no project/global exists, the target is Global only if a global config exists, otherwise there is no target. Never create a project config in project-disable mode.                                                                                                                                                                                                                          |
| No project detected              | Project target disabled; Global works **if a global config exists**; otherwise no write target.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Catalog fetch fails              | Banner; use cache; if no cache, hide MC ranked section, keep aliases.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Catalog schema mismatch          | Banner; ignore the file; keep the previous cache. Only `schema_version === 6` is accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| API unavailable                  | Banner; fall back to `opencode models`; mark effective values approximate (`effectiveSource: "file"`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| API returns empty for a location | Poll briefly; then fall back and warn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| API returns built-ins only       | Not final when expected-to-exist custom definitions exist. Poll until non-built-in IDs appear and non-template built-in override models match; JSON-template overrides wait for a resolved API model that differs from the known built-in default (stability alone is insufficient; equality to the template is waived). Expected absent: disabled/Markdown `templated-unsupported`/invalid/project-disabled/escaping. Timeout: keep file values for non-template overrides; JSON-template built-in overrides show the resolved model or the raw template with `templated`+`approximate`, never null/default. |
| `OPENCODE_CONFIG`                | Global-level read-only file source; changes to global files may be ineffective.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `OPENCODE_CONFIG_CONTENT`        | Fileless runtime read-only source above project/`.opencode`, below system; changes to lower files may be ineffective.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Project config disabled          | `OPENCODE_CONFIG_PROJECT_DISABLE`/`OPENCODE_DISABLE_PROJECT_CONFIG`: project rows are discovered but ignored/read-only, excluded from the merge; Project target disabled; Global only if a global config exists; banner.                                                                                                                                                                                                                                                                                                                                                                                      |
| Read-time symlink/special file   | Realpath outside origin, non-regular file, or >1 MB: read-only placeholder; never read it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Invalid UTF-8 / UTF-16 BOM       | Refuse to edit; generic message; never lossy-decode or write back U+FFFD.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Empty/comment-only JSON          | Treat as an empty object for editing; preserve the existing comments/whitespace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Legacy singular `agent` key      | Discover read-only; the plural `agents` key wins per ID.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `...` at EOF                     | Valid terminator; edit normally. `...` with a body is read-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Unterminated frontmatter         | Read-only/unsupported; never treat as missing frontmatter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Pending undo record              | Block a new apply; offer recovery before proceeding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Stale temp files                 | Remove `oc-agents-*` temps recorded in the journal on startup/after a transaction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `opencode` not installed         | File-only mode; manual model IDs; warn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Invalid YAML/JSON                | Skip that file; show path + line/column and a generic parser message; never echo the raw line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Duplicate JSON keys / BOM        | Duplicate keys: refuse to edit with a line/column. BOM: strip for parsing, preserve on write, translate offsets.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Symlink escapes allowed root     | Mark the row read-only; show the realpath; refuse to write. A project symlink may not overwrite a file outside the project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Home-wide target only            | Label the target "home-wide", show its real path, and require explicit confirmation; otherwise create at the project root.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Literal secret detected          | Non-blocking warning naming the key path only; value never shown; diff context redacted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Read-only file                   | Mark the row; preflight fails with a clear message.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| File changed on disk             | Abort apply; ask to reload. Re-hash immediately before each rename.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Lock held                        | Refuse; show the PID/host.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Undo conflict                    | Created files first (absent → done, `after` → unlink); existing files: `before` → skip, `after` → invert, anything else → refuse and name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Non-TTY                          | Implicit `--list`; `--json` implies JSON output. No TUI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Terminal too small               | Minimum-size screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `...` frontmatter with a body    | Read-only/unsupported; OpenCode does not discover it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

All errors are non-fatal where possible. The TUI stays open and the user can retry.

---

## 16. Security

### 16.1 Secrets in OpenCode config files

`opencode.json(c)` can contain literal credentials (MCP environment variables,
provider API keys, `Authorization` headers). `oc-agents` must read these files to find
`agents` and defaults, so parsing them is unavoidable. That read is not a new exposure
by itself: the tool runs as the user and can only read files the user can already read.
The risks are accidental copies and displays. Therefore:

- **Never** call `GET /api/config`; it returns resolved secrets, including
  environment-variable substitutions.
- Never print, log, or serialize a raw config object. Only the fields needed for the
  UI are retained. Unknown agent fields (for example `request`, `permissions`,
  `system`, `prompt`) stay as raw text for byte-preserving edits and are never stored
  in the parsed `AgentFields` object or serialized.
- Whitelist fields immediately after parsing API responses:
  - `/api/agent`: keep `id`, `name`, `model`, `description`, `mode`, `hidden`.
    Discard `system`, `request`, `permissions`, and everything else. The API does not
    return `disable`/`disabled`; derive those from the file. Normalize `model.id` to
    the config `model` field.
  - `/api/model`: keep `id`, `modelID`, `providerID`, `name`, `cost`, `limit`,
    `variants` (objects with `id`/`settings`), `status`, `enabled`, and the input/output
    capability lists. Discard `headers`, `settings`, `package`, and everything else.
- Parse errors report the path, line, column, and a generic parser message. Never
  echo the offending line or value. This includes YAML errors, whose default
  `error.message` embeds the source line.
- Diff previews show only the changed hunks (3 lines of context); minified or very
  short files show only the edited property/value with redacted surroundings. Detected
  literal secret values are replaced with `[redacted]` in the **display**; the
  underlying edit is unaffected. If an edited span itself contains a literal secret,
  the preview warns that it cannot fully redact it; acceptance 12 excludes that edited
  span.
- The undo journal stores **inverse edit patches** plus per-file `beforeSha256`,
  `afterSha256`, `applied`, `created`, `createdDirs`, and `createdEntries`, not
  whole-file copies. A created file is unlinked on undo. This keeps unrelated secrets
  out of the state directory. If an edited span itself contains a literal secret, that
  span is necessarily stored for undo; the preview warns.
- Atomic-write temp files are created with mode `0600`, randomized names, in the
  target directory, kept at `0600` through the rename, and chmod'ed to the target mode
  afterwards; they are unlinked on failure. They necessarily contain the full new file
  for the duration of the write.
- State files `0600`; state directories `0700`; cache files `0644`; lock `0600`.
- Never expand `{env:...}` or `{file:...}` references. Show them raw and mark the row
  `templated` (JSON) or `templated-unsupported` (Markdown). Do not read the referenced
  files. Markdown templates are not resolved by OpenCode 2.3.0; warn/refuse.
- No telemetry, analytics, or remote logging. Config contents never leave the machine.
- `--list --json` emits only the parsed agent/default/source fields, never the raw
  config.
- Debug logs contain paths, field names, model IDs, and status codes only — never
  values of non-model fields.
- Resolve symlinks only after a containment check: a project-discovered symlink (file
  or directory) whose realpath escapes the project root is read-only; a symlinked
  global config file needs explicit confirmation and the realpath shown; a symlinked
  global config directory is allowed, with its realpath shown and used. Re-check the
  realpath immediately before rename. Refuse system (`/etc/opencode`) and legacy
  `agent/` realpaths.
- Follow catalog redirects manually; require every hop to be HTTPS or localhost; cap
  at 5 hops. Node's default redirect handling would follow an HTTPS→HTTP downgrade.

### 16.2 Literal-secret detection

On load, scan parsed config objects (and Markdown frontmatter) for likely literal
credentials:

- Key names matching `token`, `secret`, `password`, `passwd`, `api_key`, `apikey`,
  `credential`, `authorization`, `private_key`, or `access_key` (case-insensitive,
  allowing `-`/`_` separators).
- String values that are non-empty, at least 8 characters, do not contain `{env:`,
  `{file:`, or `${`, and are not one of `<...>`, `changeme`, `example`, or `redacted`.
- Ignore numeric fields such as `max_tokens`.

For each match, emit a non-blocking warning naming the **file and key path** only:

```
literal-secret: /home/user/.config/opencode/opencode.json
  key: mcp.servers.gitlab.environment.GITLAB_PERSONAL_ACCESS_TOKEN
  Consider {env:GITLAB_PERSONAL_ACCESS_TOKEN} or {file:~/.secrets/gitlab-pat}.
```

The warning object includes `file`, `realpath`, and `keyPath`; never the value.

The value is never included. The warning appears in the TUI banner and in
`--list --json` warnings as `{ "code": "literal-secret", "file": "...", "keyPath":
"..." }`. It never blocks editing.

If the containing file is group- or world-readable, add a second non-blocking
warning that names the path and mode (never the value):

```
secret-file-permissions: /home/user/.config/opencode/opencode.json (mode 0664)
  Consider chmod 600 and chmod 700 on the enclosing directory.
```

This is a heuristic, not a guarantee. It does not replace keeping config file
permissions tight or using OpenCode's `{env:...}`/`{file:...}` substitution.

### 16.3 General

- Catalog URL must be HTTPS (except `localhost` for tests), including every redirect
  hop (see §8.1).
- Cap catalog size (10 MB) and request time (10 s).
- Resolve the global config directory from `OPENCODE_CONFIG_DIR` when set, else a set
  `XDG_CONFIG_HOME` (relative resolved against cwd), else `~/.config/opencode`; use it
  for discovery, allowed roots, and `-g`.
- Read-time containment: realpath every candidate before reading; require it to live
  under its source origin, be a regular file, and be at most 1 MB. Do not traverse a
  symlinked directory outside its origin; cap depth/count. Show a read-only placeholder
  for an escaping or special file.
- Write only to discovered non-system/non-legacy sources whose realpath is under its
  origin. A real config above the project root is writable only under the home-wide
  confirmation; a project-discovered symlink escaping the project root is read-only.
- A symlinked global config directory (`~/.config/opencode -> ~/dotfiles/opencode`) is
  allowed; a symlinked global config file is read-only unless explicitly confirmed,
  and its realpath becomes an allowed root. Realpath the allowed roots before
  comparing.
- Treat `OPENCODE_CONFIG` and `OPENCODE_CONFIG_CONTENT` as read-only runtime sources;
  when a project-disable flag is set, mark project sources read-only.
- Refuse to write system (`/etc/opencode`) or legacy `agent/` paths, including via a
  symlink realpath.
- Do not follow a config's `{file:...}` or `{env:...}` references for editing.
- Recommend `0600` for config files that contain literal secrets and `0700` for their
  enclosing directories. Warn (by path and mode only) when a detected literal secret
  sits in a group- or world-readable file.
- Sanitize every string rendered in the TUI, `--list`, or the debug log when it comes
  from a config file, the API, the catalog, **or a filesystem path/filename/agent ID**:
  strip ANSI escape sequences and control characters (allow normal spaces and printable
  Unicode). This prevents terminal escape injection from a malicious catalog, config,
  or repository filename.
- Validate model references against the documented pattern before writing; reject
  double quotes, backslashes, control characters, newlines, and stray `#` characters.

---

## 17. Performance

- Cold start with cached data: < 1 s.
- API model/agent calls run concurrently; poll at most ~3 s for a new location.
- Catalog parse: < 100 ms for ~1 MB.
- TUI stays responsive with 417 models and ~50 agents; render a window of rows, not all 417.
- Filtering is incremental; no debounce longer than 50 ms.

---

## 18. Accessibility and terminal behavior

- Keyboard-only; mouse is not required.
- Respect `NO_COLOR` and `FORCE_COLOR` with explicit precedence:
  `--no-color` > `NO_COLOR` > `FORCE_COLOR` > TTY detection. `FORCE_COLOR=0` means no
  color.
- Do not rely on color alone: badges use text (`shadowed`, `MC`, `unavailable`).
- Use the terminal's default background; avoid hard-coded dark/light assumptions.
- Restore the terminal on exit and on SIGINT/SIGTERM.
- Minimum 80×24; degrade gracefully below 100 columns.

---

## 19. Testing

### 19.1 Unit

- Location and config discovery order (global, direct, `.opencode`, system), including
  dedupe by `(realpath, agentID)` and the `.jsonc` > `.json` and `agents/` > `agent/`
  rules.
- Project detection with a `.git` **file** (worktrees/submodules) and `git rev-parse`
  fallback.
- Merge/precedence with the corrected layers:
  - global config → global Markdown → all direct project configs → per-directory
    `.opencode` config then Markdown → system.
  - Project JSON beats global Markdown.
  - Parent `.opencode` Markdown beats child direct config.
  - Child `.opencode` config beats parent `.opencode` Markdown; child `.opencode`
    Markdown beats parent `.opencode` config.
  - Same-directory `.opencode` Markdown beats `.opencode` config.
  - Missing model inherits.
- Model reference parse/format: `@` is part of the model ID, `#variant` is a variant,
  expanded objects, templates, invalid strings.
- `/api/model` normalization: use `id`, not `modelID`, for concrete references
  (`@default-fast` vs `@default`); variants are objects and normalize to `variant.id`.
- Auto-variant policy: `quality_effort` present/absent/null; only offer exposed variants.
- Variant format: Markdown sibling `variant:`; JSON `#variant` or expanded `variant`;
  JSON sibling `variant` is ignored and removed/warned.
- Model Compare catalog: schema v6 pin, rankings pool vs top 10, null `quality_effort`,
  redirect hop validation.
- Alias selectability: `enabled !== false`, not `(unavailable)`, resolvable target;
  distinguish not-installed vs disabled.
- API response validation, field whitelisting, and `ApiModel`/`ConfigModel`
  normalization.
- JSONC duplicate-key detection, BOM handling, and inline/comment-adjacent properties.
- Markdown empty/comment-only frontmatter, `...` with a body, and BOM/offset handling.
- `disable` (Markdown) and `disabled` (JSON) normalization; badge from file flags.
- Edit plan generation for every row type, created entries/dirs, and unique `RowRef`s.
- Diff generation, including minified/short-file rendering.
- Symlink containment: allowed roots, escaping project links, global dotfile
  confirmation, system/legacy realpath refusal.
- Lock: exclusive create (`wx`), `EEXIST` handling, stale PID.
- Undo recovery: before/after/other hashes, applied flags, created files, empty-after
  patches.
- CLI parsing: short flags, `-v` as version, `-j` implying `--list`, TTY detection,
  `effectiveSource`/`approximate`.
- Literal-secret detection: key/value heuristics, templated values excluded, warnings
  contain paths but never values.
- Permission warning when a detected literal secret is in a group/world-readable file.
- Agent field whitelisting: unknown fields (`request`, `permissions`, `system`,
  `prompt`) are not retained in parsed objects or serialized to `--list --json`.
- Diff/log redaction of detected secret values; minified-file handling.
- Display sanitization: ANSI escapes and control characters from config, API, and
  catalog strings are stripped; malicious model IDs are rejected before writing.
- Color precedence: `--no-color` > `NO_COLOR` > `FORCE_COLOR` > TTY.
- `XDG_CONFIG_HOME` global discovery; `OPENCODE_CONFIG`/`OPENCODE_CONFIG_CONTENT` and
  the project-disable flags.
- `OPENCODE_CONFIG_DIR` global-root replacement; relative `XDG_CONFIG_HOME` resolution;
  `OPENCODE_CONFIG_CONTENT` above project/`.opencode`.
- Built-in-override polling (same ID set, different model).
- Per-source containment exceptions (global file/dir symlinks, home-wide, env config);
  fileless env source types.
- `projectRoot == HOME` including `$HOME/.opencode`; `-g` system-winning IDs and temp
  location; created-first recovery; `fs.link` no-overwrite; tempPath journaling.
- Read-time containment and dedupe by `(realpath, agentID)`; regular-file/size caps.
- Markdown `disable`/`disabled`, legacy singular `agent`, `...`-at-EOF and unterminated
  frontmatter, strict UTF-8/UTF-16 rejection, empty/comment-only JSON.
- Undo patch direction (insertion, deletion, multi-patch offsets), created-file
  exemption, journal durability/pending pruning, mode/ownership, temp cleanup.
- Sanitization of filesystem paths, filenames, and filename-derived agent IDs.

### 19.2 Byte-preservation golden tests

For each case, assert the exact output bytes (not just semantics):

| Case                                   | Variants                                               |
| -------------------------------------- | ------------------------------------------------------ |
| Markdown scalar model                  | unquoted, single-quoted, double-quoted, inline comment |
| Markdown block map                     | existing keys, missing variant, extra indentation      |
| Markdown no model                      | insert key at end                                      |
| Markdown no frontmatter                | insert block                                           |
| Markdown empty/comment-only            | `---\n---`, leading comments                           |
| Markdown CRLF / BOM / emoji            | all of the above; offsets remain correct               |
| Markdown `...` with a body             | read-only/unsupported (no edit)                        |
| JSON string model                      | normal, escaped, `@` in the model ID                   |
| JSON expanded object                   | update/remove variant; sibling `variant` removal       |
| JSON missing model/agents              | insert                                                 |
| JSONC inline sibling                   | insert/remove without reformatting the sibling         |
| JSONC comments                         | leading/trailing comments preserved                    |
| JSONC minified                         | only the edited property/value; no whole-file rewrite  |
| JSON duplicate keys                    | refuse with line/column                                |
| JSON BOM                               | preserved; offsets correct                             |
| JSONC trailing commas / tabs / 4-space | preserved                                              |
| Clear model                            | remove key/line; keep other fields                     |
| Defaults                               | string and object forms                                |

### 19.3 Integration

- Fixture tree with global, ancestor, `.opencode`, and system-like configs; precedence
  fixtures for every layer boundary, including a `.opencode` directory inside the
  location.
- Worktree fixture: `.git` is a file; Project target is enabled.
- Symlink escape fixture: `.opencode/agents/x.md -> /tmp/victim`; the row is read-only
  and the victim is untouched.
- Fake API responses for `/api/model` and `/api/agent`, including:
  - `@default-fast` vs `@default` `id`/`modelID`;
  - variants as objects;
  - an alias with `enabled:false`;
  - fields that must be whitelisted (`system`, `request`, `headers`, `settings`).
- `--list --json` snapshots, including `effectiveSource` and `approximate` with the
  API unavailable.
- Piped/non-TTY invocation: `oc-agents` with a piped stdout behaves as `--list`;
  `-j` produces parseable JSON with diagnostics only on stderr.
- Apply and undo on a temporary copy; verify bytes, inverse patches, per-file hashes,
  and the journal.
- Undo of a created config file deletes it; undo of an edited file applies the inverse
  patches in reverse order.
- Crash injection: journal pending with files at before, at after, and neither; each
  is skipped, inverted, or refused correctly.
- Transaction rollback: mock a rename failure; created files are unlinked, existing
  files restored, created dirs removed if empty.
- Duplicate-source fixture: location inside `.opencode`; one source, one row, one edit.
- A config containing a fake literal secret in an unrelated field: the value must not
  appear in `--list`, `--list --json`, stderr, the diff, the debug log, or the undo
  journal's unrelated spans. A secret in the edited property/value span is outside this
  check (the span is shown to the user).
- A minified config with a secret in an unrelated sibling field: the diff and journal
  do not expose it.
- A Markdown `{file:...}` template: marked `templated-unsupported`, warned/refused.
- A `...`-terminated agent with a body: read-only.
- Empty/comment-only frontmatter: insert works.
- JSON duplicate keys and BOM fixtures.
- External-change refusal and pre-rename rehash.
- Lock contention and stale lock (two processes, `wx`).
- Symlinked global file: confirmation required; symlinked global directory: allowed; symlinked project file: read-only.
- `-g` with a project override: API queried at a fresh empty temp directory; no
  spurious disagreement, including a home-wide `$HOME/opencode.json` and a system
  config.
- XDG fixture with an absolute `XDG_CONFIG_HOME` and a decoy `~/.config/opencode`.
- `OPENCODE_CONFIG_DIR` fixture with a decoy XDG global; relative `XDG_CONFIG_HOME`.
- `OPENCODE_CONFIG`/`CONTENT` override and env-only agent; CONTENT above direct project
  config and `.opencode` Markdown; project-disable flags.
- Built-in-only override (`agents.plan.model`) first-poll fixture.
- Read-time symlinked directory to `/`, a FIFO, `/dev/zero`, and a >1 MB file.
- Per-source containment exceptions: global file symlink, home-wide real file,
  `OPENCODE_CONFIG` outside the global dir.
- Fileless `OPENCODE_CONFIG_CONTENT` row in `--list --json` and the TUI; read-only
  default edit attempt is refused.
- `projectRoot == HOME` with `$HOME/opencode.json` and `$HOME/.opencode`.
- `-g` temp directory outside `$HOME`; system-winning ID ignored in the API cross-check.
- Created-file recovery ordering (`afterSha256` → unlink), `fs.link` target-appeared
  race, tempPath journal record, crash after temp creation.
- Symlinked agents directory yielding two IDs; both rows survive.
- Clear-model then undo (deletion), multi-patch undo with different lengths, created
  file apply/undo.
- Crash during journal write, pending-record pruning, mode/ownership restore, stale
  temp cleanup, created target appearing before rename.
- Invalid UTF-8 and UTF-16 BOM fixtures; empty/comment-only JSON.
- A literal-secret warning names the file/realpath, not the value; a filename with
  ANSI/control characters is sanitized in the table/TUI.
- Markdown-template agent absent from `/api/agent` is not reported as missing.
- Global config directory containing `.git` is still global.
- A built-ins-only first API response is not accepted as final when expected-to-exist
  custom definitions exist; a disabled/Markdown `templated-unsupported`/invalid/project-disabled/escaping-only
  location accepts it as final.
- A JSON-template built-in override waits for a resolved API model that differs from the
  known built-in default; at timeout it shows the raw template with
  `templated`+`approximate`, never null/default.

### 19.4 TUI

Use `ink-testing-library`:

- Render with fixture data.
- Navigate, select, filter, toggle hidden, switch target.
- `enter` and `m` both open the model picker; `enter` in a text input commits the
  filter instead.
- Input focus: type `q`, `a`, `j`, and a space into both filters; no quit/select/move.
- Open the model picker, switch priority tabs, filter, choose a model.
- Variant step: Auto present/absent when `quality_effort` is null; variant objects.
- Alias disabled/unavailable is not selectable.
- Diff preview: secret redaction, minified-file rendering, and apply (mock editor).
- Symlink/containment warning.
- Home-wide target confirmation.
- Undo and crash-recovery banners.
- Empty/error banners.

### 19.5 Contract tests

- Parse a sanitized, recorded `/api/model` and `/api/agent` response.
- Parse the current MC catalog schema; require `schema_version === 6`; tolerate unknown
  fields; fail clearly on a missing required field.
- Verify the tool never calls `/api/config` (mock the runner and assert).
- Verify API field whitelisting: fake `/api/agent` entries with `system`, `request`,
  and `permissions` secrets and `/api/model` entries with provider `headers` must not
  retain those fields in the parsed objects, logs, or JSON output.
- Verify `id` vs `modelID` and variant-object normalization for `@default-fast`.
- Verify redirect downgrade is rejected (mock HTTPS→HTTP).
- Verify alias `enabled:false` is not selectable.
- Verify a built-ins-only `/api/agent` response is not accepted as final when
  expected-to-exist definitions exist, but is final when only disabled/Markdown
  `templated-unsupported`/invalid/project-disabled/escaping rows exist. Add invalid-only
  and escaping-only fixtures, and a JSON-template built-in override that waits for a
  resolved model differing from the known built-in default. The non-template built-in
  override bullet below uses the file-computed value; template equality is waived.
- Verify `enabled:false` models are not offered as writable.
- Verify `XDG_CONFIG_HOME` and `OPENCODE_CONFIG` selection with isolated env fixtures.
- Verify `OPENCODE_CONFIG_DIR` replacement and relative `XDG_CONFIG_HOME` resolution.
- Verify `OPENCODE_CONFIG_CONTENT` beats direct project and `.opencode` sources.
- Verify a built-ins-only response with a built-in override is not accepted until the
  override model matches.

### 19.6 CI

GitHub Actions on Ubuntu and macOS, Node 22:

```
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

Optional e2e job (skipped if `opencode` is absent): query a temporary location and
compare the effective agents with `--list --json`.

---

## 20. Packaging and release

- `package.json`:
  - `"name": "oc-agents"`
  - `"version": "0.1.0"`
  - `"type": "module"`
  - `"bin": { "oc-agents": "dist/cli.js" }`
  - `"files": ["dist", "README.md", "LICENSE"]`
  - `"engines": { "node": ">=22" }`
  - `"license": "GPL-3.0-only"`
  - repository/bugs/homepage for `rkratky/oc-agents`.
- Build with tsup; bundle to `dist/cli.js` with a `#!/usr/bin/env node` banner.
- Dev dependencies: TypeScript, Vitest, Biome, `ink-testing-library`, `@types/*`,
  `@types/react` >=19.3.
- Runtime dependencies: `ink` (requires Node >=22 and React >=19.3), `react` >=19.3,
  `@inkjs/ui`, `jsonc-parser`, `yaml`, `diff`, `zod`, `commander`, `picocolors`.
- README: what/why, install, quick start, keybindings, precedence table, safety,
  offline behavior, troubleshooting, development.
- DESIGN.md: architecture, precedence rules, data contracts, and the verified API
  quirks.
- Release: GitHub Actions on `v*` tags runs CI. Split jobs: the publish job needs
  `permissions: { contents: read, id-token: write }` for OIDC provenance; the release
  job needs `permissions: { contents: write }` to create the GitHub release. Manual
  approval for the publish step.

---

## 21. Future work

- Edit other agent fields with a generic field editor (description, mode, permissions,
  steps, prompt/system, color).
- Create/delete custom agents.
- Model-first view: "everyone using X" with one-click reassignment.
- Presets: "cheap mode", "quality mode", per-project profiles.
- Session-aware switching via the OpenCode API.
- Multiple project roots / workspace mode.
- Import/export and diff against a saved profile.
- Provider filter and favorites.
- Read-only plugin-provided agents with a source label.

---

## 22. Risks and open questions

| Risk                                                                     | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/model` and `/api/agent` are experimental and may change.           | Isolate in `sources/api.ts`; validate with Zod; fall back to `opencode models` and file-only values.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| System-scope merge order relative to Markdown is unverified.             | Treat system as highest for both; verify when `/etc/opencode` exists; `/api/agent` cross-check.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| MC catalog schema changes.                                               | Pin `schema_version === 6`; mismatch → banner, keep prior cache; tolerate unknown fields.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Ink 8 requires Node 22 and React 19.3.                                   | Document `engines` and `react >=19.3`; clean-lockfile CI job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| OpenCode may change the agent merge semantics.                           | Layered precedence fixtures + API cross-check; document the verified 2.3.0 behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Patched configs while OpenCode is running.                               | OpenCode reloads config files; the tool never talks to a session. Document that existing sessions keep their model.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Literal secrets in config files.                                         | Parse only what is needed; whitelist API fields; never print raw config; warn by key path; recommend `{env:...}`/`{file:...}`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Secret leakage through logs, diffs, or undo state.                       | Redact detected secrets in diffs/logs; store bounded inverse patches with per-file hashes, not whole files; `0600` temp/state; tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Symlink escape turns the tool into an arbitrary-file-write primitive.    | Realpath containment at load and preflight; project-discovered escaping links are read-only; symlinked global files need confirmation, global directories are allowed; recheck before rename.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Undo/crash recovery can corrupt or refuse to restore.                    | Store `beforeSha256` (null for created), `afterSha256`, `applied`, and `tempPath`; created-first recovery; existing before→skip, after→invert; no pre-image check for deletion; crash-injection tests.                                                                                                                                                                                                                                                                                                                                                                                        |
| `jsonc-parser.modify()` is not byte-preserving for insert/remove.        | Use `parseTree` + hand-built property-range edits; keep `modify` only for verified scalar replacement; golden tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/api/model` `id` vs `modelID` and object-shaped variants.               | Use `id` for concrete references, `modelID` only for alias targets; normalize `variant.id`; contract tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Markdown `{env:...}`/`{file:...}` templates are not resolved.            | Mark `templated-unsupported`; warn/refuse; do not present the API misparse as a resolution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Worktrees/submodules use a `.git` file.                                  | Detect `.git` file as a repo marker; `git rev-parse --show-toplevel` fallback; fixture.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Home-wide `~/opencode.json` candidate.                                   | When root is `$HOME`, treat `$HOME/opencode.json` and `$HOME/.opencode` as home-wide; label, show realpath, confirm or force Global.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| XDG/`OPENCODE_CONFIG_DIR`/`OPENCODE_CONFIG`/project-disable discovery.   | Resolve `OPENCODE_CONFIG_DIR` then `XDG_CONFIG_HOME` (relative included) then `~/.config`; CONTENT above project/.opencode; project-disable flags discover but exclude from merge; fixtures.                                                                                                                                                                                                                                                                                                                                                                                                  |
| Read-time symlinked directories/special files.                           | Per-source origin exceptions (global dir/file, project chain, home-wide, env config); realpath, regular file, 1 MB cap/depth; read-only placeholder.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Journal durability and pending-record pruning.                           | Temp+fsync+rename journal with tempPath; fsync state/target dirs; never prune pending; created-first recovery; block apply until resolved.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Invalid UTF-8 / UTF-16 config files.                                     | Strict UTF-8 decode; reject other BOMs/invalid sequences; never lossy-write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| API returns built-ins only                                               | Not final when expected-to-exist custom definitions exist. Poll until non-built-in IDs appear and non-template built-in override models match; JSON-template overrides wait for a resolved API model that differs from the known built-in default (stability alone is insufficient; equality is waived). Expected absent: disabled/Markdown `templated-unsupported`/invalid/project-disabled/escaping. Timeout: keep file values for non-template overrides; JSON-template built-in overrides show the resolved model or the raw template with `templated`+`approximate`, never null/default. |
| `-g` scope includes home-wide/system config.                             | Fresh temp location outside `$HOME`/config ancestors; ignore API values for system-winning IDs; file-only/`approximate`; filter by winning source.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `...`-at-EOF, unterminated frontmatter, legacy `agent` key, null model.  | Parse `...` at EOF; read-only for body/unterminated; legacy `agent` read-only; null/empty inherits.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Global config directory contains `.git`.                                 | Always treat it as global; exclude from project detection/dedupe labels.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Terminal escape injection from config/API/catalog strings.               | Strip ANSI/control characters before rendering; validate model references before writing; tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Remote org `.well-known/opencode` and macOS managed preferences omitted. | Not scanned/edited; document as out-of-scope/read-only; org/MDM overrides can cause effective-value discrepancies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Secrets in `/api/config`.                                                | Never call it; explicitly test that the tool does not.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

---

## 23. Acceptance criteria

1. Running `oc-agents` in a project lists Defaults, Built-ins, Global, and Project
   definitions, grouped, with effective models and sources.
2. Selecting three agents and choosing `openrouter/model-compare/price` previews diffs
   for exactly the defining files; applying changes only the model values and preserves
   every other byte (including comments, inline siblings, CRLF, and BOM); `u` restores
   the exact previous bytes.
3. All supported forms work: Markdown scalar, Markdown block map, JSON string, JSON
   expanded object, JSONC with comments/trailing commas, and minified files.
4. A built-in with no override gets a new `agents.<id>.model` entry when a writable
   target exists (Global when project config is disabled or no project is detected);
   clearing removes it and previews the next effective value. Created files and
   directories are removed on undo.
5. Effective values match
   `opencode api GET "/api/agent?location%5Bdirectory%5D=<url-encoded>"` when the API
   has loaded; non-approximate effective values match, approximate values are marked
   and may differ. Follow the layered precedence in §7.2. A shadowed definition is
   flagged.
6. The picker shows pinned aliases, top-10 MC picks per priority with metrics,
   searchable OpenCode models, custom ID entry, and a variant step that only offers
   variants OpenCode exposes. Disabled aliases are not selectable; null
   `quality_effort` does not offer Auto.
7. Offline with cache: MC data is available with its age. Without cache: aliases and
   OpenCode models still work where available. `--list --json` reports
   `effectiveSource`, `effectiveSourceMixed`, top-level `approximate`, and per-agent
   `approximate`.
8. `--list --json` is stable, versioned, and contains sources, definitions, and
   effective values.
9. Pressing `enter` on the agent list opens the same model picker as `m`; `enter` in a
   text input commits the filter and returns focus to the list.
10. Short flags `-l`, `-j`, `-p`, `-g`, `-o`, `-n`, `-r`, `-h`, and `-v` work; `-v`
    prints the version; `--json` implies `--list`.
11. Piping stdin or stdout without an explicit action flag behaves as `--list`; JSON
    output is a single parseable document with diagnostics only on stderr.
12. No value detected by the documented literal-secret heuristic appears in any TUI
    view, diff, log, error, `--list` output, or undo-journal span unrelated to the
    edited property/value. The edited property/value span is shown to the user;
    detected secrets in unrelated fields are redacted, and minified files are rendered
    without whole-line context.
13. A project symlink (file or directory) whose realpath escapes the project is
    read-only at read and write time; a symlinked global config file requires explicit
    confirmation; a symlinked global config directory is allowed with its realpath
    shown. Home-wide sources are readable under the origin exceptions and writable
    only under confirmation; `OPENCODE_CONFIG` is read-only; `OPENCODE_CONFIG_CONTENT`
    is fileless and read-only.
14. Worktrees and submodules with a `.git` file are detected as projects.
15. A crash between preflight and rename can be recovered: created files at
    `afterSha256` are unlinked, existing files at `before` are skipped, existing files
    at `after` are inverted, anything else is refused and named.
16. Tests cover byte preservation, the layered precedence, transaction rollback,
    crash recovery, symlink containment, secret redaction/whitelisting, CLI/TTY
    behavior, `id`/`modelID` and variant normalization, and the API fallback.
17. An absolute or relative `XDG_CONFIG_HOME` and `OPENCODE_CONFIG_DIR` select the
    global root; a decoy `~/.config/opencode` is ignored. `OPENCODE_CONFIG`/`CONTENT`
    overrides are visible; CONTENT beats project/`.opencode`; project-disable flags
    discover but exclude project rows from the merge and mark them read-only.
18. A project agents directory symlinked outside the project is read-only at **read**
    time: no private files are read, and a FIFO, `/dev/zero`, or huge file cannot hang
    or exhaust the tool.
19. Clearing a model and undoing it restores the exact bytes; multi-patch undo uses
    after-text offsets; invalid UTF-8/UTF-16 files are refused, not rewritten.
20. A built-ins-only `/api/agent` first response is not accepted as final when the
    file scan found expected-to-exist custom definitions, including built-in overrides;
    disabled, Markdown `templated-unsupported`, invalid, project-disabled, and escaping/ignored rows are
    expected absent. A JSON-template built-in override is satisfied by a resolved API model that differs
    from the known built-in default (stability alone is insufficient), not by equality
    to the template. `-g` uses a fresh empty location outside
    `$HOME` and ignores home-wide/system overrides.
21. A `.git`-bearing global config directory is still global; `...`-at-EOF is editable
    while `...`-with-body and unterminated frontmatter are read-only; the singular
    `agent` key is read-only.

---

## Appendix A — Verified OpenCode behavior (2.3.0)

These experiments informed §7 and must be covered by tests. All precedence tests used
fresh locations and waited for the asynchronous `/api/agent` load.

### A.1 Merge order

Lowest to highest:

1. global config (`OPENCODE_CONFIG_DIR` when set; else a set `XDG_CONFIG_HOME`
   resolved against cwd; else `~/.config/opencode`)
2. global Markdown (same directory)
3. `OPENCODE_CONFIG` (if set)
4. all direct project configs, filesystem root → `L`
5. for each directory filesystem root → `L`:
   a. `<dir>/.opencode/opencode.json[c]`
   b. `<dir>/.opencode/agents/**/*.md`
6. `OPENCODE_CONFIG_CONTENT` (if set; read-only, above project/.opencode)
7. system config, then system Markdown (unverified; `/etc/opencode` is absent here)

Evidence:

- Project JSON `agents.builder.model` beats global `builder.md`: effective is the
  project JSON model.
- Global Markdown beats global JSON (same scope).
- Project Markdown beats global Markdown.
- Parent `.opencode/agents/x.md` beats child `sub/opencode.json`.
- Child `.opencode/opencode.json` beats parent `.opencode/agents/x.md`.
- Child `.opencode/agents/n.md` beats parent `.opencode/opencode.json`.
- Same-directory `.opencode/agents/o.md` beats `.opencode/opencode.json`.
- `OPENCODE_CONFIG` overrides the global files; a project config overrides
  `OPENCODE_CONFIG`. `OPENCODE_CONFIG_CONTENT` overrides direct project and `.opencode`
  sources.
- `OPENCODE_CONFIG_DIR` replaces the global root; a relative `XDG_CONFIG_HOME` is
  resolved against the process cwd; `~/.config/opencode` is ignored when either is set.
- `OPENCODE_CONFIG_PROJECT_DISABLE` and `OPENCODE_DISABLE_PROJECT_CONFIG` make OpenCode
  ignore project files and agents.

### A.2 Missing model inherits

- Config `agents.x.model` + Markdown `x.md` without `model` → config model; the
  Markdown description wins.
- Project `builder.md` without `model` keeps the lower definition's model.

### A.3 `.json` vs `.jsonc`, `agents/` vs `agent/`

- `.jsonc` beats `.json` in the same directory.
- `agents/` beats legacy `agent/` for the same ID; legacy alone is discovered.

### A.4 Model IDs and variants

- `@` is part of the model ID: `google-vertex/claude-haiku-4-5@20251001` is an `id`.
- `/api/model` `id` vs `modelID`: `claude-fable-5-2@default-fast` has
  `id = ...@default-fast` and `modelID = ...@default`; use `id` for concrete
  references.
- `/api/model.variants` is an array of `{ id, settings }` objects.
- JSON sibling `variant` is ignored; expanded `variant` and Markdown sibling `variant:`
  work.
- A Markdown scalar `#variant` is honored and wins over a sibling `variant:`; row
  equality must include the variant.

### A.5 Frontmatter

- `---` is the normal terminator. `...` at EOF is discovered; `...` followed by a body
  is not. An unterminated `---` block is not discovered.
- Empty/comment-only frontmatter is discovered and editable.

### A.6 Disabled and legacy agents

- Markdown `disable: true` removes the agent; Markdown `disabled: true` also removes it
  (2.3.0 accepts both).
- JSON `agents.x.disabled: true` removes it; JSON `disable: true` is ignored.
- `/api/agent` does not return a `disabled` field for visible agents.
- OpenCode still accepts the singular JSON `agent` key; the plural `agents` key wins
  per ID regardless of key order.

### A.7 API location and polling

- The first `/api/agent?location[directory]=<new-dir>` may return `data: []`, a
  built-ins-only list, or the full list. If the file scan found expected-to-exist custom definitions (including built-in
  overrides), poll until non-built-in IDs appear and non-template built-in override
  models match. JSON-template overrides wait for a resolved API model that differs from the known
  built-in default (stability alone is insufficient; equality to the raw template is
  waived). Expected absent: disabled/Markdown `templated-unsupported`/invalid/
  project-disabled/escaping. At timeout, non-template overrides keep the file value and
  mark `approximate`; JSON-template built-in overrides show the resolved model or the raw template
  with `templated`+`approximate`, never `null`/default.
- `opencode api` without a location uses the background server's home location,
  regardless of cwd. Always pass `location[directory]`.
- For `-g`, pass a fresh empty temporary location outside `$HOME` and outside any
  config-bearing ancestor; `$HOME` can include home-wide overrides. Ignore API values
  for system-winning IDs (scan system read-only) and mark them file-only/`approximate`.
- `/api/config` returns resolved secrets; never call it.

### A.8 Templates

- JSON config `{file:...}`/`{env:...}` resolve in `/api/agent`.
- Markdown frontmatter templates do not resolve; OpenCode misparses them and may omit
  the agent from `/api/agent` entirely.

### A.9 Read-time symlinks

- OpenCode follows symlinked agent directories and files. A project
  `.opencode/agents/leak -> /outside` exposes outside agents; a file symlink exposes
  outside content. The tool must realpath at read time, with the per-source exceptions
  in §7.1: global dir/file symlinks, the project discovery chain, home-wide configs,
  and `OPENCODE_CONFIG`.

### A.10 Encoding

- OpenCode discovers agent files with invalid UTF-8 and misparses UTF-16 files. The tool
  must reject non-UTF-8/UTF-16 before editing; lossy decoding would rewrite unrelated
  bytes.

### A.11 Null/empty model

- `model: null` and `model: ""` are treated as absent and inherit the lower model.

### A.12 Empty JSON

- OpenCode tolerates empty, whitespace-only, and comment-only `opencode.json`; the tool
  must treat it as an empty object, not a parse error.

### A.13 Global directory with `.git` / `OPENCODE_CONFIG_DIR`

- A global config directory can itself be a git checkout; it is still global and must
  not become a project root.
- `OPENCODE_CONFIG_DIR` replaces the global root on 2.3.0; the XDG/`~/.config` global
  directory is then inactive.

## Appendix B — Example configs

### B.1 Markdown agent

```md
---

description: Implementation agent executing tasks using TDD.
mode: subagent
model: openrouter/model-compare/price
---

You are the Lead Implementation Engineer...
```

### B.2 JSON config with agents

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "reviewer": {
      "description": "Reviews changes for correctness",
      "mode": "subagent",
      "model": "openrouter/model-compare/quality"
    }
  }
}
```

### B.3 Expanded model object

```jsonc
{
  "agents": {
    "reviewer": {
      "model": {
        "providerID": "openrouter",
        "model": "z-ai/glm-5.3-flash",
        "variant": "high"
      }
    }
  }
}
```

JSON `agents.<id>` has no sibling `variant` key; use the expanded `variant` above or a
string `#variant`. Markdown frontmatter may use a sibling `variant:`.

### B.4 Root defaults

```jsonc
{
  "model": "openrouter/z-ai/glm-5.3-flash",
  "small_model": "openrouter/xiaomi/mimo-v2.6-flash"
}
```

## Appendix C — Glossary of OpenCode endpoints

| Endpoint                                 | Use                                                                                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/model?location[directory]=...` | Model catalog. `id` is the writable concrete reference; `modelID` is the underlying/alias target; `variants` are objects with `id`. |
| `GET /api/agent?location[directory]=...` | Effective agents (built-ins + custom). `model` is `{id, providerID, variant?}`; normalize `id` to the config `model` field.         |
| `GET /api/config`                        | **Forbidden.** Contains resolved secrets.                                                                                           |
| `opencode models`                        | Fallback model IDs only. `@...` is part of the model ID; no variant info.                                                           |
| `opencode debug agents`                  | Optional diagnostics; not used by the tool.                                                                                         |
