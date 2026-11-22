import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { render } from "ink-testing-library";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, type ChangeSummary } from "../../src/app.js";

const dirs: string[] = [];
async function fixture(): Promise<{ root: string; project: string; global: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "oc-agents-apply-"));
  dirs.push(root);
  const global = path.join(root, "global");
  const project = path.join(root, "project");
  await mkdir(path.join(project, ".git"), { recursive: true });
  await mkdir(global, { recursive: true });
  await writeFile(
    path.join(global, "opencode.json"),
    JSON.stringify({ model: "openrouter/old/model" }, null, 2) + "\n",
  );
  await writeFile(
    path.join(project, "opencode.json"),
    JSON.stringify({ agents: {} }, null, 2) + "\n",
  );
  return { root, project, global };
}
const strip = (value: string | undefined): string =>
  (value ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("TUI apply flow", () => {
  it("applies a model to the default row and undoes it", async () => {
    const { root, project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const history: ChangeSummary[] = [];
    const app = render(
      React.createElement(App, {
        location: project,
        noApi: true,
        offline: true,
        onHistoryChange: (next) => history.splice(0, history.length, ...next),
      }),
    );
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Default model"), {
      timeout: 5000,
    });
    app.stdin.write(" ");
    app.stdin.write("m");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Choose a model"), {
      timeout: 3000,
    });
    app.stdin.write("Custom");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Custom model id"), {
      timeout: 2000,
    });
    app.stdin.write("\r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("provider/model"), {
      timeout: 2000,
    });
    app.stdin.write("openrouter/model-compare/balanced");
    await vi.waitFor(() =>
      expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
    );
    app.stdin.write("\r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Set 1 row"), {
      timeout: 3000,
    });
    app.stdin.write("\r");
    await vi.waitFor(
      async () =>
        expect(await readFile(path.join(global, "opencode.json"), "utf8")).toContain(
          "openrouter/model-compare/balanced",
        ),
      { timeout: 5000 },
    );
    expect(strip(app.lastFrame())).toContain("0 sel");
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
      { timeout: 5000 },
    );
    expect(history).toHaveLength(1);
    expect(history[0]?.summary).toContain("Set 1 row");
    app.stdin.write("u");
    await vi.waitFor(
      async () =>
        expect(await readFile(path.join(global, "opencode.json"), "utf8")).toContain(
          "openrouter/old/model",
        ),
      { timeout: 5000 },
    );
    expect(history).toHaveLength(0);
    app.unmount();
  });
});
