import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { type JsoncReadResult, readJsonc } from "../edit/jsonc.js";
import { type MarkdownReadResult, readMarkdownAgent } from "../edit/markdown.js";
import type { Definition, ModelRef, Scope } from "../edit/types.js";
import { modelRefsEqual, parseModelValue } from "../model/ref.js";
import type { OpenCodeAgent } from "../sources/opencode.js";
import {
  ancestorDirs,
  type Env,
  getLocationInfo,
  isWithin,
  type LocationInfo,
} from "./locations.js";

const MAX_FILE = 1_048_576;
const MAX_FILES = 2000;
const MAX_DEPTH = 16;

export type ConfigSource = {
  kind: "config" | "env-content";
  path: string | null;
  realpath: string | null;
  scope: Scope;
  precedence: number;
  readOnly: boolean;
  ignored: boolean;
  homeWide: boolean;
  text: string;
  json: JsoncReadResult;
};

export type MarkdownSource = {
  kind: "markdown";
  path: string;
  realpath: string;
  scope: Scope;
  precedence: number;
  readOnly: boolean;
  ignored: boolean;
  homeWide: boolean;
  text: string;
  markdown: MarkdownReadResult;
  agentID: string;
  legacy: boolean;
};

export type Source = ConfigSource | MarkdownSource;

export type AgentState = {
  id: string;
  name: string;
  mode: "primary" | "subagent" | "all";
  hidden: boolean;
  disabled: boolean;
  description?: string;
  builtin: boolean;
  effectiveModel?: ModelRef;
  effectiveSource?: string;
  definitions: Definition[];
  warnings: string[];
};

export type DefaultValue = {
  key: "model" | "small_model";
  value?: ModelRef;
  rawValue?: unknown;
  file: string | null;
  readOnly: boolean;
  precedence: number;
  form: "string" | "object" | "templated" | "templated-unsupported" | "unknown" | "absent";
};

export type Discovery = {
  info: LocationInfo;
  sources: Source[];
  definitions: Definition[];
  agents: AgentState[];
  defaults: DefaultValue[];
  warnings: string[];
  projectDisabled: boolean;
};

const BUILTINS: Array<{ id: string; name: string; mode: AgentState["mode"]; hidden?: boolean }> = [
  { id: "build", name: "Build", mode: "primary" },
  { id: "plan", name: "Plan", mode: "primary" },
  { id: "general", name: "General", mode: "subagent" },
  { id: "explore", name: "Explore", mode: "subagent" },
  { id: "compaction", name: "Compaction", mode: "primary", hidden: true },
  { id: "title", name: "Title", mode: "primary", hidden: true },
  { id: "summary", name: "Summary", mode: "primary", hidden: true },
];

export async function discover(location: string, env: Env = process.env): Promise<Discovery> {
  const info = getLocationInfo(location, env);
  const projectDisabled =
    isTruthy(env.OPENCODE_CONFIG_PROJECT_DISABLE) || isTruthy(env.OPENCODE_DISABLE_PROJECT_CONFIG);
  const sources: Source[] = [];
  const warnings: string[] = [];
  let precedence = 0;
  const add = (source: Source) => {
    sources.push({ ...source, precedence: precedence++ });
  };

  // Global config files.
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const file = path.join(info.globalDir, name);
    if (!existsSync(file)) continue;
    const loaded = await loadConfig(file, "global", info.globalDir, false, false);
    if (loaded) add(loaded);
    else warnings.push(`invalid or unreadable config: ${file}`);
  }

  // Global Markdown agents.
  await walkMarkdown(
    path.join(info.globalDir, "agent"),
    "global",
    info.globalDir,
    true,
    false,
    true,
    add,
    warnings,
  );
  await walkMarkdown(
    path.join(info.globalDir, "agents"),
    "global",
    info.globalDir,
    false,
    false,
    false,
    add,
    warnings,
  );

  // OPENCODE_CONFIG (global-level, read-only).
  if (env.OPENCODE_CONFIG) {
    const loaded = await loadConfig(path.resolve(env.OPENCODE_CONFIG), "env", null, true, false);
    if (loaded) add(loaded);
    else warnings.push(`invalid or unreadable OPENCODE_CONFIG: ${env.OPENCODE_CONFIG}`);
  }

  // Direct project configs, ancestor order.
  const ancestors = ancestorDirs(info.location);
  for (const dir of ancestors) {
    if (dir === info.systemDir) continue;
    const homeWide =
      info.projectRoot === null || (dir !== info.projectRoot && !isWithin(info.projectRoot, dir));
    const ignored = projectDisabled;
    for (const name of ["opencode.json", "opencode.jsonc"]) {
      const loaded = await loadConfig(
        path.join(dir, name),
        "project",
        info.projectRoot ?? dir,
        false,
        ignored,
        homeWide,
      );
      if (loaded) add(loaded);
    }
  }

  // .opencode layer per directory: config then agents.
  for (const dir of ancestors) {
    if (dir === info.systemDir) continue;
    const base = path.join(dir, ".opencode");
    const homeWide =
      info.projectRoot === null || (dir !== info.projectRoot && !isWithin(info.projectRoot, dir));
    const ignored = projectDisabled;
    for (const name of ["opencode.json", "opencode.jsonc"]) {
      const loaded = await loadConfig(
        path.join(base, name),
        "project",
        info.projectRoot ?? dir,
        false,
        ignored,
        homeWide,
      );
      if (loaded) add(loaded);
    }
    await walkMarkdown(
      path.join(base, "agent"),
      "project",
      homeWide ? base : (info.projectRoot ?? dir),
      true,
      ignored,
      true,
      add,
      warnings,
      homeWide,
    );
    await walkMarkdown(
      path.join(base, "agents"),
      "project",
      homeWide ? base : (info.projectRoot ?? dir),
      false,
      ignored,
      false,
      add,
      warnings,
      homeWide,
    );
  }

  // OPENCODE_CONFIG_CONTENT (runtime, fileless).
  if (env.OPENCODE_CONFIG_CONTENT) {
    const json = readJsonc(env.OPENCODE_CONFIG_CONTENT);
    if (json.errors.length === 0 && json.duplicateKeys.length === 0) {
      add({
        kind: "env-content",
        path: null,
        realpath: null,
        scope: "env",
        precedence: 0,
        readOnly: true,
        ignored: false,
        homeWide: false,
        text: env.OPENCODE_CONFIG_CONTENT,
        json,
      });
    } else {
      warnings.push("invalid OPENCODE_CONFIG_CONTENT");
    }
  }

  // System config and agents (read-only).
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const loaded = await loadConfig(
      path.join(info.systemDir, name),
      "system",
      info.systemDir,
      true,
      false,
    );
    if (loaded) add(loaded);
  }
  await walkMarkdown(
    path.join(info.systemDir, "agents"),
    "system",
    info.systemDir,
    true,
    false,
    false,
    add,
    warnings,
  );

  const dedupedSources = dedupeSources(sources);
  const definitions = buildDefinitions(dedupedSources, warnings);
  const agents = resolveAgents(definitions);
  const defaults = resolveDefaults(dedupedSources);
  const title = agents.find((agent) => agent.id === "title");
  const small = defaults.find((value) => value.key === "small_model")?.value;
  if (title && !title.effectiveModel && small) {
    title.effectiveModel = small;
    title.effectiveSource = "small_model";
  }
  return {
    info,
    sources: dedupedSources,
    definitions,
    agents,
    defaults,
    warnings,
    projectDisabled,
  };
}

async function loadConfig(
  file: string,
  scope: Scope,
  originRoot: string | null,
  readOnly: boolean,
  ignored: boolean,
  homeWide = false,
): Promise<ConfigSource | null> {
  const loaded = await readTextFile(file);
  if (!loaded) return null;
  const json = readJsonc(loaded.text);
  if (json.errors.length > 0 || json.duplicateKeys.length > 0) return null;
  let escapes = false;
  if (originRoot) {
    try {
      const realRoot = await realpath(originRoot);
      escapes = !isWithin(realRoot, loaded.realpath);
    } catch {
      escapes = true;
    }
  }
  return {
    kind: "config",
    path: file,
    realpath: loaded.realpath,
    scope,
    precedence: 0,
    readOnly: readOnly || escapes,
    ignored,
    homeWide,
    text: loaded.text,
    json,
  };
}

async function readTextFile(file: string): Promise<{ text: string; realpath: string } | null> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_FILE) return null;
    const real = await realpath(file);
    const buffer = await readFile(real);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return { text, realpath: real };
  } catch {
    return null;
  }
}

async function walkMarkdown(
  root: string,
  scope: Scope,
  originRoot: string,
  readOnly: boolean,
  ignored: boolean,
  legacy: boolean,
  add: (source: Source) => void,
  warnings: string[],
  homeWide = false,
): Promise<void> {
  let count = 0;
  let realOrigin = originRoot;
  try {
    realOrigin = await realpath(originRoot);
  } catch {
    // keep the lexical root
  }
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || count > MAX_FILES) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (count > MAX_FILES) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        count++;
        const loaded = await readTextFile(full);
        if (!loaded) continue;
        const real = loaded.realpath;
        if (!isWithin(realOrigin, real)) {
          warnings.push(`skipping agent outside its origin: ${full}`);
          continue;
        }
        const markdown = readMarkdownAgent(loaded.text);
        if (markdown.error) {
          warnings.push(`${full}: ${markdown.error}`);
          continue;
        }
        const agentID = path.relative(root, full).replace(/\\/g, "/").replace(/\.md$/, "");
        add({
          kind: "markdown",
          path: full,
          realpath: real,
          scope,
          precedence: 0,
          readOnly,
          ignored,
          homeWide,
          text: loaded.text,
          markdown,
          agentID,
          legacy,
        });
      }
    }
  };
  await visit(root, 0);
}

function dedupeSources(sources: Source[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const source of [...sources].sort((a, b) => b.precedence - a.precedence)) {
    const key =
      source.kind === "markdown"
        ? `${source.realpath}\u0000${source.agentID}`
        : (source.realpath ?? `env-content:${source.text}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  return out.sort((a, b) => a.precedence - b.precedence);
}

function buildDefinitions(sources: Source[], warnings: string[]): Definition[] {
  const definitions: Definition[] = [];
  for (const source of sources) {
    if (source.kind === "markdown") {
      definitions.push({
        agentID: source.agentID,
        kind: "markdown",
        scope: source.scope,
        file: source.realpath,
        precedence: source.precedence,
        fields: {
          description: asString(source.markdown.fields.description),
          mode: asMode(source.markdown.fields.mode),
          hidden: asBool(source.markdown.fields.hidden),
          disable: asBool(source.markdown.fields.disable),
          disabled: asBool(source.markdown.fields.disabled),
          model: source.markdown.model,
          variant: source.markdown.variant,
        },
        model: source.markdown.model,
        variantField: source.markdown.variant,
        legacy: source.legacy,
        ignored: source.ignored,
        readOnly: source.readOnly || source.ignored,
      });
      continue;
    }
    const json = source.json.value;
    const roots = isRecord(json) ? json : {};
    for (const [key, legacy] of [
      ["agent", true],
      ["agents", false],
    ] as const) {
      const entries = roots[key];
      if (!isRecord(entries)) continue;
      for (const [agentID, entry] of Object.entries(entries)) {
        if (!isRecord(entry)) continue;
        const model = parseEntryModel(entry);
        definitions.push({
          agentID,
          kind: source.kind,
          scope: source.scope,
          file: source.realpath,
          precedence: source.precedence + (legacy ? -0.01 : 0),
          fields: {
            description: asString(entry.description),
            mode: asMode(entry.mode),
            hidden: asBool(entry.hidden),
            disable: asBool(entry.disable),
            disabled: asBool(entry.disabled),
            model,
            variant: asString(entry.variant),
          },
          model,
          legacy,
          ignored: source.ignored,
          readOnly: source.readOnly || source.ignored || legacy,
        });
      }
    }
  }
  return definitions.sort((a, b) => a.precedence - b.precedence);
}

function parseEntryModel(entry: Record<string, unknown>): ModelRef | undefined {
  const value = entry.model;
  if (value === undefined || value === null || value === "") return undefined;
  try {
    return parseModelValue(value, "json");
  } catch {
    return { form: "unknown", providerID: "", modelID: "", raw: String(value) };
  }
}

export function resolveAgents(definitions: Definition[]): AgentState[] {
  const byId = new Map<string, AgentState>();
  for (const builtin of BUILTINS) {
    byId.set(builtin.id, {
      id: builtin.id,
      name: builtin.name,
      mode: builtin.mode,
      hidden: builtin.hidden ?? false,
      disabled: false,
      builtin: true,
      definitions: [],
      warnings: [],
    });
  }
  for (const definition of [...definitions].sort((a, b) => a.precedence - b.precedence)) {
    const current = byId.get(definition.agentID) ?? {
      id: definition.agentID,
      name: definition.agentID,
      mode: "primary" as const,
      hidden: false,
      disabled: false,
      builtin: false,
      definitions: [],
      warnings: [],
    };
    current.definitions.push(definition);
    if (definition.ignored) {
      byId.set(definition.agentID, current);
      continue;
    }
    if (definition.fields.description !== undefined)
      current.description = definition.fields.description;
    if (definition.fields.mode !== undefined) current.mode = definition.fields.mode;
    if (definition.fields.hidden !== undefined) current.hidden = definition.fields.hidden;
    const disabled = definition.fields.disable === true || definition.fields.disabled === true;
    if (disabled) current.disabled = true;
    if (definition.fields.model && definition.fields.model.form !== "unknown") {
      current.effectiveModel = definition.fields.model;
      current.effectiveSource = definition.file ?? "env:OPENCODE_CONFIG_CONTENT";
    }
    byId.set(definition.agentID, current);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveDefaults(sources: Source[]): DefaultValue[] {
  const result: DefaultValue[] = [];
  for (const key of ["model", "small_model"] as const) {
    let chosen: DefaultValue | undefined;
    for (const source of sources) {
      if (source.kind !== "config" && source.kind !== "env-content") continue;
      if (source.ignored) continue;
      const root = source.json.value;
      if (!isRecord(root)) continue;
      const rawValue = root[key];
      if (rawValue === undefined || rawValue === null || rawValue === "") continue;
      let value: ModelRef | undefined;
      try {
        value = parseModelValue(rawValue, "json");
      } catch {
        value = { form: "unknown", providerID: "", modelID: "", raw: String(rawValue) };
      }
      chosen = {
        key,
        value,
        rawValue,
        file: source.realpath,
        readOnly: source.readOnly || source.ignored,
        precedence: source.precedence,
        form: value?.form ?? "unknown",
      };
    }
    if (chosen) result.push(chosen);
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asBool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asMode(value: unknown): "primary" | "subagent" | "all" | undefined {
  return value === "primary" || value === "subagent" || value === "all" ? value : undefined;
}

function isTruthy(value: string | undefined): boolean {
  return Boolean(value && value !== "0" && value.toLowerCase() !== "false");
}

export function mergeApiAgents(
  discovery: Discovery,
  apiAgents: OpenCodeAgent[],
  approximate: boolean,
): Discovery {
  if (approximate || apiAgents.length === 0) return discovery;
  const byId = new Map(apiAgents.map((agent) => [agent.id, agent]));
  const agents = discovery.agents.map((agent) => {
    const api = byId.get(agent.id);
    if (!api?.model) return agent;
    const warnings = [...agent.warnings];
    if (agent.effectiveModel && !modelRefsEqual(agent.effectiveModel, api.model)) {
      warnings.push(
        `effective model differs: file ${agent.effectiveModel.modelID}, API ${api.model.modelID}`,
      );
    }
    return {
      ...agent,
      effectiveModel: api.model,
      effectiveSource: "api",
      warnings,
    };
  });
  return { ...discovery, agents };
}

export function filterGlobalOnly(discovery: Discovery): Discovery {
  const sources = discovery.sources.filter(
    (source) => source.scope !== "project" && source.scope !== "system",
  );
  const definitions = discovery.definitions.filter(
    (definition) => definition.scope !== "project" && definition.scope !== "system",
  );
  const agents = resolveAgents(definitions);
  const defaults = resolveDefaults(sources);
  const title = agents.find((agent) => agent.id === "title");
  const small = defaults.find((value) => value.key === "small_model")?.value;
  if (title && !title.effectiveModel && small) {
    title.effectiveModel = small;
    title.effectiveSource = "small_model";
  }
  return {
    ...discovery,
    info: { ...discovery.info, projectRoot: null, projectDetected: false, homeWide: false },
    sources,
    definitions,
    agents,
    defaults,
    projectDisabled: true,
  };
}

export function effectiveModelMatches(a: ModelRef | undefined, b: ModelRef | undefined): boolean {
  return modelRefsEqual(a, b);
}
