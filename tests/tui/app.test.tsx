import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { render } from "ink-testing-library";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/app.js";

const dirs: string[] = [];
async function fixture(): Promise<{ root: string; project: string; global: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "oc-agents-tui-"));
  dirs.push(root);
  const global = path.join(root, "global");
  const project = path.join(root, "project");
  await mkdir(path.join(project, ".git"), { recursive: true });
  await mkdir(path.join(global, "agents"), { recursive: true });
  await writeFile(
    path.join(global, "opencode.json"),
    JSON.stringify(
      { model: "openrouter/z-ai/glm-5.3-flash", small_model: "openrouter/xiaomi/mimo-v2.6-flash" },
      null,
      2,
    ) + "\n",
  );
  await writeFile(
    path.join(global, "agents", "builder.md"),
    "---\nmodel: openrouter/model-compare/price\n---\nBody\n",
  );
  await writeFile(
    path.join(project, "opencode.json"),
    JSON.stringify(
      { agents: { reviewer: { model: "openrouter/model-compare/quality" } } },
      null,
      2,
    ) + "\n",
  );
  return { root, project, global };
}

const strip = (value: string | undefined): string =>
  (value ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("TUI", () => {
  it("renders agents and opens the help overlay", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    expect(strip(app.lastFrame())).toContain("Defaults");
    expect(strip(app.lastFrame())).toContain("Built-ins");
    app.stdin.write("?");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Keys"), { timeout: 2000 });
    app.stdin.write("\u001b");
    app.unmount();
  });

  it("filters agents from the main screen", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    app.stdin.write("/");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("(typing)"), { timeout: 2000 });
    app.stdin.write("builder");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("filter: builder"), {
      timeout: 2000,
    });
    expect(strip(app.lastFrame())).not.toContain("reviewer");
    app.stdin.write("\u001b");
    app.unmount();
  });

  it("supports group and all selection shortcuts", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Defaults"), { timeout: 5000 });
    app.stdin.write("a");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("2 sel"), { timeout: 2000 });
    app.stdin.write("d");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("0 sel"), { timeout: 2000 });
    app.stdin.write("A");
    await vi.waitFor(() => expect(strip(app.lastFrame())).not.toContain("0 sel"), {
      timeout: 2000,
    });
    app.stdin.write("D");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("0 sel"), { timeout: 2000 });
    app.unmount();
  });

  it("shows each help shortcut on its own line", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    app.stdin.write("?");
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("select all agents in the current group"),
      {
        timeout: 2000,
      },
    );
    expect(strip(app.lastFrame())).toContain("deselect all listed agents");
    expect(strip(app.lastFrame())).toContain("esc");
    app.unmount();
  });

  it("labels the picker columns by source", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    app.stdin.write("m");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Choose a model"), {
      timeout: 3000,
    });
    expect(strip(app.lastFrame())).toContain("SOURCE");
    expect(strip(app.lastFrame())).toContain("Custom");
    app.unmount();
  });

  it("keeps the picker open while typing q into the filter", async () => {
    const { project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    app.stdin.write(" ");
    app.stdin.write("m");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Choose a model"), {
      timeout: 2000,
    });
    app.stdin.write("q");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("filter: q"), {
      timeout: 2000,
    });
    expect(strip(app.lastFrame())).toContain("Choose a model");
    app.stdin.write("\u001b");
    app.unmount();
  });
});
