# oc-agents

`oc-agents` is a terminal UI and read-only CLI for changing the model assigned to OpenCode agents. It reads the same Markdown and JSON/JSONC configuration files that OpenCode reads, shows the effective model for each agent, and applies changes with a diff preview, atomic writes, and undo.

It requires Node.js 22 or newer and OpenCode 2.x. The Model Compare section uses the published catalog at `model-compare.dev`; the OpenCode section uses the local OpenCode API, with `opencode models` as a fallback.

## Install

`oc-agents` is not published to npm. Install it from a clone:

```sh
git clone https://github.com/rkratky/oc-agents.git
cd oc-agents
npm install
npm run build
npm link
```

`npm link` puts `oc-agents` on your `PATH`. If you would rather not link, run the built CLI with `node dist/cli.js`, or install the clone globally with `npm install -g .`.

To update, pull the repository and run `npm install && npm run build` again.

## Quick start

Run `oc-agents` in a project, or anywhere for a global-only view:

```sh
oc-agents
```

The default screen groups definitions into Defaults, Built-ins, Global, and Project sections. Move with the arrow keys, press `space` to select rows, and press `enter` or `m` to choose a model. The preview shows the exact file changes; press `enter` or `y` to apply them.

To inspect without opening the TUI:

```sh
oc-agents --list
oc-agents --json | jq .
oc-agents --list --project ~/git/my-project
```

The CLI prints a table and exits. `--json` implies `--list`, and piping either stdin or stdout also selects the read-only list.

## Keys

| Key           | Action                                                             |
| ------------- | ------------------------------------------------------------------ |
| `up` / `down` | Move                                                               |
| `space`       | Select or deselect                                                 |
| `a` / `A`     | Select all in the current group / all listed rows                  |
| `d` / `D`     | Deselect the current group / all listed rows                       |
| `enter` / `m` | Choose a model for the selected rows                               |
| `c`           | Clear the model (revert to the next definition or session default) |
| `u`           | Undo the most recent apply                                         |
| `g` / `p`     | Send new entries to the Global / Project target                    |
| `h`           | Show or hide hidden agents                                         |
| `r`           | Reload files and the OpenCode API                                  |
| `?`           | Help                                                               |
| `q`           | Quit                                                               |

In a filter field, printable keys go to the filter. In the model picker, `tab` switches between the Balanced, Price, and Quality rankings. Rows whose model was changed during the current run keep a check mark: `[✓]` means changed, `[x]` means selected for the next change, and `[ ]` means untouched. The marks reset when you restart `oc-agents`. When you quit, `oc-agents` prints a summary of every change applied during the session.

## Options

| Flag                    | Description                                      |
| ----------------------- | ------------------------------------------------ |
| `-l`, `--list`          | Print a read-only table and exit                 |
| `-j`, `--json`          | Print the stable JSON document; implies `--list` |
| `-p`, `--project <dir>` | Location used for discovery and API queries      |
| `-g`, `--global-only`   | Ignore project and system definitions            |
| `-o`, `--offline`       | Use only the cached Model Compare catalog        |
| `-n`, `--no-api`        | Skip the OpenCode API and use file-only values   |
| `-r`, `--refresh`       | Refresh the Model Compare catalog                |
| `--catalog-url <url>`   | Override the catalog URL                         |
| `--theme <mode>`        | Terminal theme: `auto`, `dark`, or `light`       |
| `--no-color`            | Disable ANSI color                               |
| `--debug`               | Write diagnostics to the state directory         |
| `-v`, `--version`       | Print the version                                |
| `-h`, `--help`          | Print help                                       |

## Theming

`oc-agents` queries the terminal background with OSC 11 and picks a dark or
light palette. When the terminal does not answer, it uses `COLORFGBG`; when
that is absent too, it falls back to monochrome bold/italic text with reverse
video for the cursor row. Terminals with fewer than 256 colors always get the
monochrome fallback.

Set `--theme dark` or `--theme light` to skip detection, or export
`OC_THEME=dark|light` for both `oc-agents` and `oc-sessions`. `NO_COLOR` and
`--no-color` disable all styling. `FORCE_COLOR=0` also disables it; a non-zero
`FORCE_COLOR` keeps styling on.

## What it reads

The global configuration directory is `OPENCODE_CONFIG_DIR` when set, otherwise `$XDG_CONFIG_HOME/opencode`, otherwise `~/.config/opencode`. OpenCode's project files are discovered from the current directory up to the filesystem root, then the `.opencode` directories in the same order. `OPENCODE_CONFIG` and `OPENCODE_CONFIG_CONTENT` are included as read-only runtime sources.

Agent definitions come from:

- Markdown frontmatter in `agents/**/*.md`
- JSON/JSONC `agents` entries
- the legacy singular `agent` key and `agent/` directories, read-only

Model changes preserve comments, key order, indentation, line endings, a UTF-8 BOM, and the Markdown body. JSONC insertion and removal use parse-tree ranges, not a whole-file rewrite.

## Safety

- A diff preview is shown before any write.
- All files are written through an atomic transaction; created files use an exclusive link and are removed on undo.
- The undo journal is written before any file is touched, and undo refuses to restore a file that changed on disk.
- Project symlinks whose real path escapes the project are read-only. A symlinked global config file is treated as read-only; a symlinked global directory is allowed.
- The tool never calls `/api/config`, never logs secret values, and redacts detected credentials in diffs and error text.
- Existing OpenCode sessions keep the model they started with. New sessions and subagent launches pick up the changed configuration.

## Troubleshooting

**"No project detected"**: run `oc-agents` inside a Git worktree or a directory with `opencode.json`, `opencode.jsonc`, or `.opencode/`.

**"Project target unavailable"**: project configuration is disabled by `OPENCODE_CONFIG_PROJECT_DISABLE` or `OPENCODE_DISABLE_PROJECT_CONFIG`, or no project was detected. Use `g` to write to the global configuration.

**"OpenCode API error"**: the local OpenCode server did not respond. `--no-api` still lets you edit files and use the read-only list, but model variants and effective values are approximate.

**"undo conflict"**: a file changed after the apply. Run `oc-agents --list` to inspect the current state; undo is intentionally refused rather than overwriting the change.

## Development

```sh
npm install
npm test
npm run typecheck
npm run lint
npm run build
npm pack --dry-run
```

The full design is in `SPEC.md` and `DESIGN.md`.

## License

GPL-3.0-only.
