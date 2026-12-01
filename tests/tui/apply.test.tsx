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

async function applyCustomModel(
  app: ReturnType<typeof render>,
  model: string,
  options: { selectCurrent?: boolean; rows?: number } = {},
): Promise<void> {
  const { selectCurrent = true, rows = 1 } = options;
  if (selectCurrent) app.stdin.write(" ");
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
  app.stdin.write(model);
  await vi.waitFor(() => expect(strip(app.lastFrame())).toContain(model), { timeout: 2000 });
  app.stdin.write("\r");
  await vi.waitFor(() => expect(strip(app.lastFrame())).toContain(`Set ${rows} row`), {
    timeout: 3000,
  });
  app.stdin.write("\r");
  await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Applied 1 file"), {
    timeout: 5000,
  });
}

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

  it("keeps a check mark on rows changed in this session until they are selected again", async () => {
    const { root, project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Default model"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");

    await applyCustomModel(app, "openrouter/model-compare/balanced");

    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 5000 });
    app.stdin.write(" ");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[x]"), { timeout: 2000 });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.stdin.write(" ");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 2000 });
    expect(strip(app.lastFrame())).not.toContain("[x]");
    app.unmount();
  });

  it("removes the check mark when its change is undone", async () => {
    const { root, project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Default model"), {
      timeout: 5000,
    });
    await applyCustomModel(app, "openrouter/model-compare/balanced");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 5000 });

    app.stdin.write("u");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Undo restored"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.unmount();
  });

  it("marks every row changed by one apply", async () => {
    const { root, project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Default model"), {
      timeout: 5000,
    });
    app.stdin.write(" ");
    app.stdin.write("\u001b[B");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("> [ ] Build"), {
      timeout: 2000,
    });
    app.stdin.write(" ");

    await applyCustomModel(app, "openrouter/model-compare/balanced", {
      selectCurrent: false,
      rows: 2,
    });

    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 5000 });
    expect(strip(app.lastFrame()).match(/\[✓\]/g)).toHaveLength(2);
    app.unmount();
  });

  it("keeps the check mark while an earlier change to the row is still applied", async () => {
    const { root, project, global } = await fixture();
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Default model"), {
      timeout: 5000,
    });
    await applyCustomModel(app, "openrouter/model-compare/balanced");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 5000 });
    await applyCustomModel(app, "openrouter/model-compare/price");

    app.stdin.write("u");
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
      { timeout: 5000 },
    );
    expect(strip(app.lastFrame())).toContain("[✓]");

    app.stdin.write("u");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("openrouter/old/model"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.unmount();
  });

  it("ignores overlapping undo presses so one undo only pops one batch", async () => {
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
    await applyCustomModel(app, "openrouter/model-compare/balanced");
    await applyCustomModel(app, "openrouter/model-compare/price");

    app.stdin.write("u");
    app.stdin.write("u");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Undo restored"), {
      timeout: 5000,
    });
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
      { timeout: 5000 },
    );
    expect(app.frames.map(strip).join("\n")).not.toContain("Undo failed");
    expect(strip(app.lastFrame())).toContain("[✓]");
    expect(history).toHaveLength(1);
    app.unmount();
  });

  it("ignores double-confirm and cancel while apply is in flight", async () => {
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
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
      { timeout: 2000 },
    );
    app.stdin.write("\r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Set 1 row"), {
      timeout: 3000,
    });

    app.stdin.write("y");
    app.stdin.write("y");
    app.stdin.write("n");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Applied 1 file"), {
      timeout: 5000,
    });
    expect(app.frames.map(strip).join("\n")).not.toContain("Apply failed");
    expect(strip(app.lastFrame())).toContain("[✓]");
    expect(history).toHaveLength(1);
    app.unmount();
  });

  it("marks Small model without marking inheriting Title", async () => {
    const { root, project, global } = await fixture();
    await writeFile(
      path.join(global, "opencode.json"),
      JSON.stringify(
        { model: "openrouter/old/model", small_model: "openrouter/old/small" },
        null,
        2,
      ) + "\n",
    );
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Small model"), {
      timeout: 5000,
    });
    app.stdin.write("h");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Title"), { timeout: 2000 });
    app.stdin.write("\u001b[B");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("> [ ] Small model"), {
      timeout: 2000,
    });

    await applyCustomModel(app, "openrouter/model-compare/price");

    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓]"), { timeout: 5000 });
    expect(strip(app.lastFrame()).match(/\[✓\]/g)).toHaveLength(1);
    expect(strip(app.lastFrame())).toContain("[✓] Small model");
    expect(strip(app.lastFrame())).toContain("[ ] Title H");
    expect(strip(app.lastFrame())).toMatch(/\[ \] Title H\s+openrouter\/model-compare\/price/);

    app.stdin.write("u");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Undo restored"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.unmount();
  });

  it("does not mark an inheriting built-in row when clear is a no-op", async () => {
    const { root, project, global } = await fixture();
    await writeFile(
      path.join(global, "opencode.json"),
      JSON.stringify(
        { model: "openrouter/old/model", small_model: "openrouter/old/small" },
        null,
        2,
      ) + "\n",
    );
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Small model"), {
      timeout: 5000,
    });
    app.stdin.write("h");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Title"), { timeout: 2000 });
    for (let i = 0; i < 8; i++) {
      if (strip(app.lastFrame()).includes("> [ ] Title")) break;
      app.stdin.write("\u001b[B");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("> [ ] Title"), {
      timeout: 2000,
    });

    app.stdin.write("c");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Clear model from 0 row"), {
      timeout: 3000,
    });
    app.stdin.write("\r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("No changes"), {
      timeout: 2000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.unmount();
  });

  it("marks a definition row on apply and clear, and removes the mark on undo", async () => {
    const { root, project, global } = await fixture();
    await mkdir(path.join(global, "agents"), { recursive: true });
    await writeFile(
      path.join(global, "agents", "builder.md"),
      "---\nmodel: openrouter/old/builder\n---\nBody\n",
    );
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });
    for (let i = 0; i < 8; i++) {
      if (strip(app.lastFrame()).includes("> [ ] builder")) break;
      app.stdin.write("\u001b[B");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("> [ ] builder"), {
      timeout: 2000,
    });

    await applyCustomModel(app, "openrouter/model-compare/balanced");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓] builder"), {
      timeout: 5000,
    });

    app.stdin.write(" ");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[x] builder"), {
      timeout: 2000,
    });
    app.stdin.write(" ");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓] builder"), {
      timeout: 2000,
    });

    app.stdin.write("c");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Clear model from 1 row"), {
      timeout: 3000,
    });
    app.stdin.write("\r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Applied 1 file"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).toContain("[✓] builder");
    expect(strip(app.lastFrame())).toContain("inherits default");

    app.stdin.write("u");
    await vi.waitFor(
      () => expect(strip(app.lastFrame())).toContain("openrouter/model-compare/balanced"),
      { timeout: 5000 },
    );
    expect(strip(app.lastFrame())).toContain("[✓] builder");

    app.stdin.write("u");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("openrouter/old/builder"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).not.toContain("[✓]");
    app.unmount();
  });

  it("keeps the check mark on a definition row when another definition is removed before reload", async () => {
    const { root, project, global } = await fixture();
    await mkdir(path.join(global, "agents"), { recursive: true });
    await writeFile(
      path.join(global, "agents", "reviewer.md"),
      "---\nmodel: openrouter/old/global\n---\nBody\n",
    );
    await writeFile(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { reviewer: { model: "openrouter/old/project" } } }, null, 2) + "\n",
    );
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("Project"), { timeout: 5000 });
    for (let i = 0; i < 10; i++) {
      const frame = strip(app.lastFrame());
      const projectSection = frame.slice(frame.indexOf("Project"));
      if (projectSection.includes("> [ ] reviewer")) break;
      app.stdin.write("\u001b[B");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await vi.waitFor(
      () => {
        const frame = strip(app.lastFrame());
        expect(frame.slice(frame.indexOf("Project"))).toContain("> [ ] reviewer");
      },
      { timeout: 2000 },
    );

    await applyCustomModel(app, "openrouter/model-compare/balanced");
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓] reviewer"), {
      timeout: 5000,
    });

    await rm(path.join(global, "agents", "reviewer.md"));
    app.stdin.write("r");
    await vi.waitFor(() => expect(strip(app.lastFrame())).not.toContain("Global"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame())).toContain("[✓] reviewer");
    app.unmount();
  });

  it("only marks changed rows when a selection includes a skipped row", async () => {
    const { root, project, global } = await fixture();
    await mkdir(path.join(global, "agents"), { recursive: true });
    await writeFile(
      path.join(global, "agents", "builder.md"),
      "---\nmodel: openrouter/model-compare/balanced\n---\nBody\n",
    );
    vi.stubEnv("OPENCODE_CONFIG_DIR", global);
    vi.stubEnv("XDG_STATE_HOME", path.join(root, "state"));
    const app = render(React.createElement(App, { location: project, noApi: true, offline: true }));
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("builder"), { timeout: 5000 });

    app.stdin.write(" ");
    for (let i = 0; i < 8; i++) {
      if (strip(app.lastFrame()).includes("> [ ] builder")) break;
      app.stdin.write("\u001b[B");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("> [ ] builder"), {
      timeout: 2000,
    });
    app.stdin.write(" ");

    await applyCustomModel(app, "openrouter/model-compare/balanced", {
      selectCurrent: false,
      rows: 1,
    });

    await vi.waitFor(() => expect(strip(app.lastFrame())).toContain("[✓] Default model"), {
      timeout: 5000,
    });
    expect(strip(app.lastFrame()).match(/\[✓\]/g)).toHaveLength(1);
    expect(strip(app.lastFrame())).toContain("[ ] builder");
    app.unmount();
  });
});
