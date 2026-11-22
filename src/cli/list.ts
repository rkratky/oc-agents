import path from "node:path";
import {
  type AgentState,
  type Discovery,
  discover,
  filterGlobalOnly,
  mergeApiAgents,
} from "../discovery/sources.js";
import type { Definition } from "../edit/types.js";
import { formatModelRef, modelRefsEqual } from "../model/ref.js";
import { findLiteralSecrets, sanitizeDisplay, secretWarningText } from "../security/secrets.js";
import { listAgents } from "../sources/opencode.js";

export type ListOptions = {
  location: string;
  env?: NodeJS.ProcessEnv;
  noApi?: boolean;
  json?: boolean;
  globalOnly?: boolean;
};

export type ListResult = {
  discovery: Discovery;
  approximate: boolean;
  effectiveSource: "file" | "api";
  effectiveSourceMixed: boolean;
  warnings: string[];
};

export async function listCommand(options: ListOptions): Promise<ListResult> {
  const env = options.env ?? process.env;
  let discovery = await discover(options.location, env);
  if (options.globalOnly) discovery = filterGlobalOnly(discovery);
  const warnings = [
    ...discovery.warnings,
    ...findLiteralSecrets(discovery.sources).map((warning) => secretWarningText(warning)),
  ];
  let approximate = options.noApi === true || options.globalOnly === true;
  let apiAgents: Awaited<ReturnType<typeof listAgents>> | null = null;
  if (!options.noApi && !options.globalOnly) {
    apiAgents = await listAgents({
      location: options.location,
      waitMs: 1500,
      expected: (agents) => {
        const byId = new Map(agents.map((agent) => [agent.id, agent]));
        for (const agent of discovery.agents) {
          if (agent.disabled) continue;
          const active = agent.definitions.filter(
            (definition) => !definition.ignored && !definition.readOnly,
          );
          if (!agent.builtin) {
            if (active.length > 0 && !byId.has(agent.id)) return false;
          } else if (agent.effectiveModel) {
            const apiModel = byId.get(agent.id)?.model;
            if (!apiModel) return false;
            if (agent.effectiveModel.form === "templated") continue;
            if (!modelRefsEqual(apiModel, agent.effectiveModel)) return false;
          }
        }
        return true;
      },
    });
    approximate = apiAgents.approximate;
    if (apiAgents.warning) warnings.push(apiAgents.warning);
    discovery = mergeApiAgents(discovery, apiAgents.agents, apiAgents.approximate);
  }
  const sources = new Set(
    discovery.agents.map((agent) => (agent.effectiveSource === "api" ? "api" : "file")),
  );
  return {
    discovery,
    approximate,
    effectiveSource: sources.has("api") && !sources.has("file") ? "api" : "file",
    effectiveSourceMixed: sources.size > 1,
    warnings,
  };
}

export function toJson(result: ListResult): string {
  const discovery = result.discovery;
  return JSON.stringify(
    {
      version: 1,
      generatedAt: new Date().toISOString(),
      location: discovery.info.location,
      projectDetected: discovery.info.projectDetected,
      effectiveSource: result.effectiveSource,
      effectiveSourceMixed: result.effectiveSourceMixed,
      approximate: result.approximate,
      sources: discovery.sources.map((source) => ({
        path: source.path,
        realpath: source.realpath,
        scope: source.scope,
        kind: source.kind,
        precedence: source.precedence,
        readOnly: source.readOnly,
      })),
      defaults: discovery.defaults.map((value) => ({
        key: value.key,
        value: value.value ? formatModelRef(value.value) : null,
        file: value.file,
        readOnly: value.readOnly,
        form: value.form,
        effective: true,
      })),
      agents: discovery.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        mode: agent.mode,
        hidden: agent.hidden,
        disabled: agent.disabled,
        description: agent.description,
        definitions: agent.definitions.map((definition) => ({
          file: definition.file,
          kind: definition.kind,
          scope: definition.scope,
          readOnly: Boolean(definition.readOnly),
          setsModel: Boolean(definition.model),
          model: definition.model ? formatModelRef(definition.model) : null,
          form: definition.model?.form ?? "absent",
          effective: isEffective(agent, definition),
        })),
        effectiveModel: agent.effectiveModel ? formatModelRef(agent.effectiveModel) : null,
        effectiveModelSource: agent.effectiveSource ?? null,
        approximate: result.approximate || agent.effectiveSource !== "api",
        warnings: agent.warnings,
      })),
      warnings: [
        ...result.warnings.map((message) => ({
          code: "warning",
          severity: "warning",
          message,
        })),
        ...findLiteralSecrets(discovery.sources).map((warning) => ({
          code: "literal-secret",
          severity: "warning",
          file: warning.file,
          realpath: warning.realpath,
          keyPath: warning.keyPath,
          message: "Literal credential; consider {env:...} or {file:...}",
        })),
      ],
    },
    null,
    2,
  );
}

export function toTable(result: ListResult): string {
  const lines = ["ID", "MODE", "MODEL", "SOURCE", "EFFECTIVE"];
  const rows: string[][] = [];
  for (const agent of result.discovery.agents) {
    if (agent.definitions.length === 0) {
      rows.push([
        agent.id,
        agent.mode,
        agent.effectiveModel ? formatModelRef(agent.effectiveModel) : "inherits default",
        agent.builtin ? "built-in" : "runtime",
        "yes",
      ]);
    }
    for (const definition of agent.definitions) {
      rows.push([
        agent.id,
        agent.mode,
        definition.model ? formatModelRef(definition.model) : "not set",
        definition.file ?? "env content",
        isEffective(agent, definition) ? "yes" : "",
      ]);
    }
  }
  for (const value of result.discovery.defaults) {
    rows.push([
      `default:${value.key}`,
      "default",
      value.value ? formatModelRef(value.value) : "not set",
      value.file ?? "env content",
      "yes",
    ]);
  }
  const widths = lines.map((line, index) =>
    Math.max(line.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const render = (row: string[]) =>
    row
      .map((cell, index) => cell.padEnd(widths[index] ?? 0))
      .join("  ")
      .trimEnd();
  return [render(lines), ...rows.map((row) => render(row.map(sanitizeDisplay)))].join("\n") + "\n";
}

function isEffective(agent: AgentState, definition: Definition): boolean {
  if (!agent.effectiveModel) return false;
  if (!definition.model) return false;
  if (!modelRefsEqual(definition.model, agent.effectiveModel)) return false;
  if (agent.effectiveSource === "api") return true;
  return (definition.file ?? "env:OPENCODE_CONFIG_CONTENT") === agent.effectiveSource;
}
