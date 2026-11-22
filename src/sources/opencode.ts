import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ModelRef } from "../edit/types.js";
import { modelRefsEqual, normalizeApiModel } from "../model/ref.js";

const execFileAsync = promisify(execFile);

export type Runner = (args: string[]) => Promise<string>;

export type OpenCodeModel = {
  id: string;
  modelID?: string;
  providerID: string;
  name?: string;
  variants: Array<{ id: string }>;
  enabled: boolean;
  status?: string;
  cost?: unknown;
  limit?: { context?: number; output?: number };
};

export type OpenCodeAgent = {
  id: string;
  name?: string;
  mode?: "primary" | "subagent" | "all";
  hidden?: boolean;
  description?: string;
  model?: ModelRef;
};

export type ModelCatalog = {
  models: OpenCodeModel[];
  source: "api" | "cli" | "none";
  approximate: boolean;
  warning?: string;
};

export type AgentCatalog = {
  agents: OpenCodeAgent[];
  source: "api" | "none";
  approximate: boolean;
  warning?: string;
};

export function defaultRunner(args: string[]): Promise<string> {
  return execFileAsync("opencode", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }).then((result) => result.stdout);
}

export async function listModels(options: {
  location: string;
  runner?: Runner;
  noApi?: boolean;
}): Promise<ModelCatalog> {
  const runner = options.runner ?? defaultRunner;
  if (!options.noApi) {
    try {
      const payload = JSON.parse(await runner(["api", "GET", modelUrl(options.location)])) as {
        data?: unknown[];
      };
      const models = (payload.data ?? []).flatMap(parseModel);
      if (models.length > 0) {
        return { models, source: "api", approximate: false };
      }
      const cli = await listModelsFromCli(runner);
      return {
        ...cli,
        approximate: true,
        warning: `OpenCode API returned an empty model list; using the home-scoped CLI list`,
      };
    } catch (error) {
      const cli = await listModelsFromCli(runner);
      return {
        ...cli,
        warning: `OpenCode API unavailable: ${(error as Error).message}`,
      };
    }
  }
  return listModelsFromCli(runner);
}

async function listModelsFromCli(runner: Runner): Promise<ModelCatalog> {
  try {
    const output = await runner(["models"]);
    const models = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line) => {
        const slash = line.indexOf("/");
        if (slash <= 0) return [];
        return [
          {
            id: line.slice(slash + 1),
            providerID: line.slice(0, slash),
            variants: [],
            enabled: true,
          } satisfies OpenCodeModel,
        ];
      });
    return {
      models,
      source: "cli",
      approximate: true,
      warning: "opencode models is home-scoped and does not expose variants",
    };
  } catch (error) {
    return {
      models: [],
      source: "none",
      approximate: true,
      warning: `cannot list OpenCode models: ${(error as Error).message}`,
    };
  }
}

export async function listAgents(options: {
  location: string;
  runner?: Runner;
  noApi?: boolean;
  waitMs?: number;
  expected?: (agents: OpenCodeAgent[]) => boolean;
}): Promise<AgentCatalog> {
  if (options.noApi) {
    return { agents: [], source: "none", approximate: true, warning: "API disabled" };
  }
  const runner = options.runner ?? defaultRunner;
  const deadline = Date.now() + (options.waitMs ?? 3000);
  let last: OpenCodeAgent[] = [];
  let lastError: unknown;
  while (Date.now() <= deadline) {
    try {
      const payload = JSON.parse(await runner(["api", "GET", agentUrl(options.location)])) as {
        data?: unknown[];
      };
      last = (payload.data ?? []).flatMap(parseAgent);
      if (last.length > 0 && (!options.expected || options.expected(last))) {
        return { agents: last, source: "api", approximate: false };
      }
    } catch (error) {
      lastError = error;
      break;
    }
    await delay(250);
  }
  if (last.length > 0) {
    return {
      agents: last,
      source: "api",
      approximate: true,
      warning: lastError
        ? `OpenCode API error: ${(lastError as Error).message}`
        : "OpenCode agents did not fully load before timeout",
    };
  }
  return {
    agents: [],
    source: "none",
    approximate: true,
    warning: lastError
      ? `OpenCode API error: ${(lastError as Error).message}`
      : "OpenCode agents unavailable",
  };
}

export function parseModel(value: unknown): OpenCodeModel[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.providerID !== "string") return [];
  const variants = Array.isArray(record.variants)
    ? record.variants.flatMap((variant) => {
        if (typeof variant === "string") return [{ id: variant }];
        if (
          variant &&
          typeof variant === "object" &&
          typeof (variant as { id?: unknown }).id === "string"
        ) {
          return [{ id: (variant as { id: string }).id }];
        }
        return [];
      })
    : [];
  return [
    {
      id: record.id,
      modelID: typeof record.modelID === "string" ? record.modelID : undefined,
      providerID: record.providerID,
      name: typeof record.name === "string" ? record.name : undefined,
      variants,
      enabled: record.enabled !== false,
      status: typeof record.status === "string" ? record.status : undefined,
      cost: record.cost,
      limit:
        record.limit && typeof record.limit === "object"
          ? (record.limit as { context?: number; output?: number })
          : undefined,
    },
  ];
}

export function parseAgent(value: unknown): OpenCodeAgent[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string") return [];
  let model: ModelRef | undefined;
  if (record.model && typeof record.model === "object" && !Array.isArray(record.model)) {
    const api = record.model as { id?: unknown; providerID?: unknown; variant?: unknown };
    if (typeof api.id === "string" && typeof api.providerID === "string") {
      model = normalizeApiModel({
        id: api.id,
        providerID: api.providerID,
        variant: typeof api.variant === "string" ? api.variant : undefined,
      });
    }
  }
  return [
    {
      id: record.id,
      name: typeof record.name === "string" ? record.name : undefined,
      mode:
        record.mode === "primary" || record.mode === "subagent" || record.mode === "all"
          ? record.mode
          : undefined,
      hidden: record.hidden === true,
      description: typeof record.description === "string" ? record.description : undefined,
      model,
    },
  ];
}

export function expectedAgentsLoaded(
  agents: OpenCodeAgent[],
  expected: {
    nonBuiltinIDs: string[];
    builtinModels: Record<string, ModelRef | undefined>;
    templateBuiltins?: Set<string>;
  },
): boolean {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  for (const id of expected.nonBuiltinIDs) {
    if (!byId.has(id)) return false;
  }
  for (const [id, model] of Object.entries(expected.builtinModels)) {
    if (!model) continue;
    if (expected.templateBuiltins?.has(id)) {
      const actual = byId.get(id)?.model;
      if (!actual || actual.modelID.length === 0) return false;
      continue;
    }
    if (!modelRefsEqual(byId.get(id)?.model, model)) return false;
  }
  return true;
}

function modelUrl(location: string): string {
  return `/api/model?location%5Bdirectory%5D=${encodeURIComponent(location)}`;
}

function agentUrl(location: string): string {
  return `/api/agent?location%5Bdirectory%5D=${encodeURIComponent(location)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
