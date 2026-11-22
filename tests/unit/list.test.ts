import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listCommand, toJson, toTable } from "../../src/cli/list.js";

const dirs: string[] = [];
async function fixture(): Promise<{
  project: string;
  global: string;
  env: Record<string, string>;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), "oc-agents-list-"));
  dirs.push(root);
  const global = path.join(root, "global");
  const project = path.join(root, "project");
  await mkdir(path.join(project, ".git"), { recursive: true });
  await mkdir(path.join(global, "agents"), { recursive: true });
  await writeFile(path.join(global, "opencode.json"), JSON.stringify({ model: "openrouter/a/b" }));
  await writeFile(
    path.join(global, "agents", "builder.md"),
    "---\nmodel: openrouter/model-compare/price\n---\n",
  );
  await writeFile(
    path.join(project, "opencode.json"),
    JSON.stringify({ agents: { reviewer: { model: "openrouter/model-compare/quality" } } }),
  );
  return {
    project,
    global,
    env: { HOME: path.join(root, "home"), OPENCODE_CONFIG_DIR: global },
  };
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("listCommand", () => {
  it("prints a table with effective definitions", async () => {
    const { project, env } = await fixture();
    const result = await listCommand({ location: project, env, noApi: true });
    const table = toTable(result);
    expect(table).toContain("builder");
    expect(table).toContain("reviewer");
    expect(table).toContain("openrouter/model-compare/price");
    expect(table).toContain("default:model");
  });

  it("removes project sources for global-only", async () => {
    const { project, env } = await fixture();
    const result = await listCommand({ location: project, env, noApi: true, globalOnly: true });
    expect(result.discovery.sources.every((source) => source.scope !== "project")).toBe(true);
    expect(result.discovery.definitions.every((definition) => definition.scope !== "project")).toBe(
      true,
    );
    expect(result.discovery.info.projectRoot).toBeNull();
  });

  it("prints the stable JSON shape", async () => {
    const { project, env } = await fixture();
    const result = await listCommand({ location: project, env, noApi: true });
    const json = JSON.parse(toJson(result));
    expect(json.version).toBe(1);
    expect(json.sources.length).toBeGreaterThan(0);
    expect(
      json.agents.find((agent: { id: string }) => agent.id === "builder")?.effectiveModel,
    ).toBe("openrouter/model-compare/price");
    expect(json.defaults[0]?.key).toBe("model");
    expect(json.approximate).toBe(true);
  });
});
