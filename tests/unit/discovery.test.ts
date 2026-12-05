import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discover, mergeApiAgents } from "../../src/discovery/sources.js";

const dirs: string[] = [];
async function fixture(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "oc-agents-")));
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

describe("discover", () => {
  it("merges global and project definitions and resolves the effective model", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    const home = path.join(root, "home");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "opencode.json"),
      JSON.stringify({
        model: "openrouter/global/default",
        agents: { builder: { model: "openrouter/global/builder" } },
      }),
    );
    await write(
      path.join(global, "agents", "reviewer.md"),
      "---\nmodel: openrouter/model-compare/quality\ndescription: global reviewer\n---\nBody\n",
    );
    await write(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { builder: { model: "openrouter/project/builder" } } }),
    );

    const result = await discover(project, {
      HOME: home,
      OPENCODE_CONFIG_DIR: global,
    });
    const builder = result.agents.find((agent) => agent.id === "builder");
    const reviewer = result.agents.find((agent) => agent.id === "reviewer");
    expect(builder?.effectiveModel?.modelID).toBe("project/builder");
    expect(reviewer?.effectiveModel?.modelID).toBe("model-compare/quality");
    expect(result.defaults.find((value) => value.key === "model")?.value?.modelID).toBe(
      "global/default",
    );
    expect(result.info.projectRoot).toBe(project);
  });

  it("lets .opencode Markdown beat same-directory config and project config beat global Markdown", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "agents", "builder.md"),
      "---\nmodel: openrouter/global/builder\n---\n",
    );
    await write(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { builder: { model: "openrouter/project/builder" } } }),
    );
    await write(
      path.join(project, ".opencode", "agents", "builder.md"),
      "---\nmodel: openrouter/opencode/builder\n---\n",
    );
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    expect(result.agents.find((agent) => agent.id === "builder")?.effectiveModel?.modelID).toBe(
      "opencode/builder",
    );
  });

  it("lets plural agents/ beat legacy agent/ for the same ID", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "agents", "dup.md"),
      "---\nmodel: openrouter/plural/winner\n---\n",
    );
    await write(path.join(global, "agent", "dup.md"), "---\nmodel: openrouter/legacy/wrong\n---\n");
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    expect(result.agents.find((agent) => agent.id === "dup")?.effectiveModel?.modelID).toBe(
      "plural/winner",
    );
  });

  it("follows a symlinked global config directory", async () => {
    const root = await fixture();
    const real = path.join(root, "dotfiles-opencode");
    const link = path.join(root, "global-link");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(real, "agents", "dot.md"), "---\nmodel: openrouter/dot/agent\n---\n");
    await symlink(real, link);
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: link,
    });
    expect(result.agents.find((agent) => agent.id === "dot")?.effectiveModel?.modelID).toBe(
      "dot/agent",
    );
  });

  it("marks a project config symlink escaping the project read-only", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    const outside = path.join(root, "outside.json");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(global, "opencode.json"), "{}\n");
    await write(outside, JSON.stringify({ agents: { evil: { model: "openrouter/evil/model" } } }));
    await symlink(outside, path.join(project, "opencode.json"));
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const evil = result.agents.find((agent) => agent.id === "evil");
    expect(evil?.definitions[0]?.readOnly).toBe(true);
  });

  it("excludes ignored project definitions from effective values", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(global, "opencode.json"), "{}\n");
    await write(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { local: { model: "openrouter/project/local" } } }),
    );
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
      OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    });
    expect(result.agents.find((agent) => agent.id === "local")?.effectiveModel).toBeUndefined();
    expect(result.agents.find((agent) => agent.id === "local")?.definitions[0]?.readOnly).toBe(
      true,
    );
  });

  it("uses API effective values and warns on a disagreement", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(
      path.join(global, "agents", "builder.md"),
      "---\nmodel: openrouter/file/old\n---\n",
    );
    const discovery = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
    });
    const merged = mergeApiAgents(
      discovery,
      [{ id: "builder", model: { form: "string", providerID: "openrouter", modelID: "api/new" } }],
      false,
    );
    const builder = merged.agents.find((agent) => agent.id === "builder");
    expect(builder?.effectiveModel?.modelID).toBe("api/new");
    expect(builder?.effectiveSource).toBe("api");
    expect(builder?.warnings.some((warning) => warning.includes("differs"))).toBe(true);
  });

  it("marks project sources ignored under the project-disable flag", async () => {
    const root = await fixture();
    const global = path.join(root, "global");
    const project = path.join(root, "project");
    await mkdir(path.join(project, ".git"), { recursive: true });
    await write(path.join(global, "opencode.json"), JSON.stringify({ agents: {} }));
    await write(
      path.join(project, "opencode.json"),
      JSON.stringify({ agents: { local: { model: "openrouter/project/local" } } }),
    );
    const result = await discover(project, {
      HOME: path.join(root, "home"),
      OPENCODE_CONFIG_DIR: global,
      OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    });
    expect(result.projectDisabled).toBe(true);
    const local = result.agents.find((agent) => agent.id === "local");
    expect(local).toBeDefined();
    expect(local?.definitions.every((definition) => definition.ignored)).toBe(true);
  });
});
