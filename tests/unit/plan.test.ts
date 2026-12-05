import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discover } from "../../src/discovery/sources.js";
import { buildPlan } from "../../src/edit/plan.js";
import { applyPlan, undoLast } from "../../src/edit/transaction.js";
import { parseModelRef } from "../../src/model/ref.js";

const dirs: string[] = [];
async function fixture(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "oc-agents-plan-")));
  dirs.push(dir);
  return dir;
}
async function write(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const price = parseModelRef("openrouter/model-compare/price");

describe("buildPlan", () => {
  it("plans and applies a Markdown and a JSONC definition", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "agents", "builder.md"),
      "---\nmodel: openrouter/old/builder\n---\nBody\n",
    );
    await write(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { reviewer: { model: "openrouter/old/reviewer" } } }, null, 2) +
        "\n",
    );
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const builderDef = discovery.definitions.find((definition) => definition.agentID === "builder");
    const reviewerDef = discovery.definitions.find(
      (definition) => definition.agentID === "reviewer",
    );
    expect(builderDef?.file).toBeTruthy();
    expect(reviewerDef?.file).toBeTruthy();
    const plan = await buildPlan(
      discovery,
      [
        { type: "definition", file: builderDef!.file!, agentID: "builder" },
        { type: "definition", file: reviewerDef!.file!, agentID: "reviewer" },
      ],
      price,
      { kind: "global" },
    );
    expect(plan.files).toHaveLength(2);
    await applyPlan(plan, { stateDir: path.join(root, "state") });
    expect(await readFile(path.join(global, "agents", "builder.md"), "utf8")).toContain(
      "model: openrouter/model-compare/price",
    );
    expect(await readFile(path.join(project, "opencode.json"), "utf8")).toContain(
      "openrouter/model-compare/price",
    );
    await undoLast(path.join(root, "state"));
    expect(await readFile(path.join(global, "agents", "builder.md"), "utf8")).toContain(
      "openrouter/old/builder",
    );
  });

  it("creates a global config for a built-in override", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(global, "opencode.json"), "{}\n");
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const plan = await buildPlan(discovery, [{ type: "builtin", agentID: "plan" }], price, {
      kind: "global",
    });
    await applyPlan(plan, { stateDir: path.join(root, "state") });
    expect(await readFile(path.join(global, "opencode.json"), "utf8")).toContain('"plan"');
    expect(await readFile(path.join(global, "opencode.json"), "utf8")).toContain(
      "openrouter/model-compare/price",
    );
  });

  it("refuses to create a home-wide project config", async () => {
    const root = await fixture();
    const home = path.join(root, "home");
    const project = path.join(home, "repo");
    await mkdir(path.join(home, ".git"), { recursive: true });
    await mkdir(project, { recursive: true });
    const discovery = await discover(project, {
      HOME: home,
      OPENCODE_CONFIG_DIR: path.join(home, ".config", "opencode"),
    });
    expect(discovery.info.homeWide).toBe(true);
    await expect(
      buildPlan(discovery, [{ type: "builtin", agentID: "plan" }], price, { kind: "project" }),
    ).rejects.toThrow(/home-wide/);
  });

  it("skips read-only definitions and already-target rows", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(global, "opencode.json"), JSON.stringify({ model: "openrouter/a/b" }));
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const plan = await buildPlan(
      discovery,
      [{ type: "default", file: path.join(global, "opencode.json"), key: "model" }],
      parseModelRef("openrouter/a/b"),
      { kind: "global" },
    );
    expect(plan.files).toHaveLength(0);
    expect(plan.skipped).toHaveLength(1);
  });

  it("skips clearing a built-in absent from the target file", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "opencode.json"),
      JSON.stringify({
        small_model: "openrouter/a/small",
        agents: { build: { model: "openrouter/a/build" } },
      }),
    );
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const titlePlan = await buildPlan(
      discovery,
      [{ type: "builtin", agentID: "title" }],
      { form: "unknown", providerID: "", modelID: "", raw: "" },
      { kind: "global" },
      "clear",
    );
    expect(titlePlan.files).toHaveLength(0);
    expect(titlePlan.skipped).toHaveLength(1);
    expect(titlePlan.summary).toBe("Clear model from 0 row(s)");

    const mixedPlan = await buildPlan(
      discovery,
      [
        { type: "default", file: path.join(global, "opencode.json"), key: "small_model" },
        { type: "builtin", agentID: "title" },
      ],
      { form: "unknown", providerID: "", modelID: "", raw: "" },
      { kind: "global" },
      "clear",
    );
    expect(mixedPlan.files).toHaveLength(1);
    expect(mixedPlan.files[0]?.changes).toHaveLength(1);
    expect(mixedPlan.files[0]?.changes[0]?.row).toEqual({
      type: "default",
      file: path.join(global, "opencode.json"),
      key: "small_model",
    });
    expect(mixedPlan.skipped).toHaveLength(1);
    expect(mixedPlan.summary).toBe("Clear model from 1 row(s)");

    const projectClearPlan = await buildPlan(
      discovery,
      [{ type: "builtin", agentID: "build" }],
      { form: "unknown", providerID: "", modelID: "", raw: "" },
      { kind: "project" },
      "clear",
    );
    expect(projectClearPlan.files).toHaveLength(0);
    expect(projectClearPlan.skipped).toHaveLength(1);
  });

  it("skips setting an object-form Markdown model to the equivalent string form", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "agents", "builder.md"),
      "---\nmodel:\n  providerID: openrouter\n  model: model-compare/price\n---\nBody\n",
    );
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const builderDef = discovery.definitions.find((definition) => definition.agentID === "builder");
    expect(builderDef?.file).toBeTruthy();
    const plan = await buildPlan(
      discovery,
      [{ type: "definition", file: builderDef!.file!, agentID: "builder" }],
      price,
      { kind: "global" },
    );
    expect(plan.files).toHaveLength(0);
    expect(plan.skipped).toHaveLength(1);
    expect(plan.summary).toBe("Set 0 row(s) to openrouter/model-compare/price");
  });
});
