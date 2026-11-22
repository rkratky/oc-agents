import { describe, expect, it, vi } from "vitest";
import {
  expectedAgentsLoaded,
  listAgents,
  listModels,
  parseAgent,
  parseModel,
  type Runner,
} from "../../src/sources/opencode.js";

const modelPayload = {
  data: [
    {
      id: "z-ai/glm-5.3-flash",
      modelID: "z-ai/glm-5.3-flash",
      providerID: "openrouter",
      name: "GLM",
      variants: [
        { id: "low", settings: {} },
        { id: "high", settings: {} },
      ],
      enabled: true,
      limit: { context: 1_000_000 },
    },
    {
      id: "google-vertex/claude-fable-5-2@default-fast",
      modelID: "claude-fable-5-2@default",
      providerID: "google-vertex",
      variants: [],
      enabled: false,
    },
  ],
};

const agentPayload = {
  data: [
    {
      id: "builder",
      name: "builder",
      mode: "subagent",
      hidden: false,
      description: "builds",
      model: { id: "z-ai/glm-5.3-flash", providerID: "openrouter" },
      system: "SECRET",
      request: { headers: { Authorization: "SECRET" } },
    },
  ],
};

describe("listModels", () => {
  it("uses the API and preserves id vs modelID and variants", async () => {
    const runner: Runner = async (args) => {
      expect(args[0]).toBe("api");
      expect(args[2]).toContain("location%5Bdirectory%5D=%2Frepo");
      return JSON.stringify(modelPayload);
    };
    const result = await listModels({ location: "/repo", runner });
    expect(result.source).toBe("api");
    expect(result.models[0]?.variants.map((variant) => variant.id)).toEqual(["low", "high"]);
    expect(result.models[1]).toMatchObject({
      id: "google-vertex/claude-fable-5-2@default-fast",
      modelID: "claude-fable-5-2@default",
      enabled: false,
    });
  });

  it("falls back to opencode models and keeps @ in the ID", async () => {
    const runner: Runner = async (args) => {
      if (args[0] === "api") throw new Error("no server");
      return "google-vertex/claude-haiku-4-5@20251001\nopenrouter/model-compare/price\n";
    };
    const result = await listModels({ location: "/repo", runner });
    expect(result.source).toBe("cli");
    expect(result.approximate).toBe(true);
    expect(result.models[0]).toMatchObject({
      providerID: "google-vertex",
      id: "claude-haiku-4-5@20251001",
    });
    expect(result.models[1]?.id).toBe("model-compare/price");
  });

  it("skips the API with noApi", async () => {
    const runner = vi.fn(async () => "openrouter/a/b\n");
    const result = await listModels({ location: "/repo", runner, noApi: true });
    expect(result.source).toBe("cli");
    expect(runner).toHaveBeenCalledWith(["models"]);
  });
});

describe("listAgents", () => {
  it("polls until a built-in override matches", async () => {
    let call = 0;
    const runner: Runner = async () => {
      call++;
      if (call < 2) {
        return JSON.stringify({
          data: [{ id: "plan", name: "Plan", model: null }],
        });
      }
      return JSON.stringify({
        data: [{ id: "plan", name: "Plan", model: { id: "test/plan", providerID: "openrouter" } }],
      });
    };
    const result = await listAgents({
      location: "/repo",
      runner,
      waitMs: 2000,
      expected: (agents) =>
        expectedAgentsLoaded(agents, {
          nonBuiltinIDs: [],
          builtinModels: {
            plan: { form: "string", providerID: "openrouter", modelID: "test/plan" },
          },
        }),
    });
    expect(result.approximate).toBe(false);
    expect(result.agents[0]?.model?.modelID).toBe("test/plan");
    expect(call).toBe(2);
  });

  it("whitelists agent fields and normalizes model.id", () => {
    const agents = parseAgent(agentPayload.data[0]);
    expect(agents[0]?.model).toMatchObject({
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
    });
    expect(JSON.stringify(agents)).not.toContain("SECRET");
  });
});

describe("parseModel", () => {
  it("rejects malformed entries", () => {
    expect(parseModel({ id: "x" })).toEqual([]);
  });
});
