import { Command } from "commander";
import { render } from "ink";
import React from "react";
import { App, type ChangeSummary } from "./app.js";
import { listCommand, toJson, toTable } from "./cli/list.js";
import { printSummary } from "./cli/summary.js";
import { resolveTheme, ThemeContext } from "./theme.js";

const program = new Command()
  .name("oc-agents")
  .description("Inspect and change OpenCode agent model assignments")
  .version("0.1.0", "-v, --version", "print the version")
  .option("-l, --list", "print a read-only table and exit")
  .option("-j, --json", "print the stable JSON schema; implies --list")
  .option("-p, --project <dir>", "location for discovery and API queries", process.cwd())
  .option("-g, --global-only", "ignore project/system definitions")
  .option("-o, --offline", "use only the cached Model Compare catalog")
  .option("-n, --no-api", "skip /api/* and use file-only values")
  .option("-r, --refresh", "force a Model Compare catalog refresh")
  .option("--catalog-url <url>", "override the Model Compare catalog URL")
  .option("--theme <mode>", "terminal theme: auto, dark, or light", "auto")
  .option("--no-color", "disable ANSI color")
  .option("--debug", "write diagnostics to the state directory")
  .action(async (options) => {
    const themeMode = String(options.theme ?? "auto");
    if (!["auto", "dark", "light"].includes(themeMode)) {
      program.error(`invalid theme: ${themeMode} (expected auto, dark, or light)`);
      return;
    }
    if (options.debug) process.env.OC_AGENTS_DEBUG = "1";
    const location = String(options.project ?? process.cwd());
    const wantsJson = Boolean(options.json);
    const wantsList = Boolean(options.list);
    const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    if (wantsJson || wantsList || !tty) {
      try {
        const result = await listCommand({
          location,
          env: process.env,
          noApi: options.api === false,
          json: wantsJson,
          globalOnly: Boolean(options.globalOnly),
        });
        process.stdout.write(wantsJson ? toJson(result) + "\n" : toTable(result));
        if (!wantsJson) {
          for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
        }
        process.exitCode = 0;
      } catch (error) {
        process.stderr.write(`oc-agents: ${(error as Error).message}\n`);
        process.exitCode = 1;
      }
      return;
    }
    if (options.refresh) {
      // The TUI refreshes the catalog on load when --refresh is set.
    }
    const theme = await resolveTheme({
      theme: themeMode,
      noColor: options.color === false,
      depth: process.stdout.getColorDepth(),
    });
    const history: ChangeSummary[] = [];
    let instance: ReturnType<typeof render> | undefined;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      instance?.unmount();
      printSummary(history, theme.palette, theme.depth);
      process.exit(0);
    };
    instance = render(
      React.createElement(
        ThemeContext.Provider,
        { value: theme },
        React.createElement(App, {
          location,
          offline: Boolean(options.offline),
          noApi: options.api === false,
          globalOnly: Boolean(options.globalOnly),
          refresh: Boolean(options.refresh),
          catalogUrl: options.catalogUrl,
          onHistoryChange: (next) => {
            history.splice(0, history.length, ...next);
          },
          onQuit: finish,
        }),
      ),
    );
    await instance.waitUntilExit();
    finish();
  });

program.parseAsync(process.argv).catch((error) => {
  process.stderr.write(`oc-agents: ${(error as Error).message}\n`);
  process.exitCode = 1;
});
