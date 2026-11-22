import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Catalog,
  fetchCatalog,
  modelMetrics,
  topRanked,
} from "../../src/sources/modelCompare.js";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-agents-cat-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const catalog: Catalog = {
  schema_version: 6,
  generated_at: "2026-11-21T00:00:00Z",
  models: [
    {
      id: "z-ai/glm-5.3-flash",
      name: "GLM",
      quality: 58,
      quality_effort: "high",
      context: 1_000_000,
      pricing: { blended_per_1m: 0.2 },
    },
  ],
  rankings: {
    balanced: ["z-ai/glm-5.3-flash"],
    price: ["z-ai/glm-5.3-flash"],
    quality: ["z-ai/glm-5.3-flash"],
  },
};

describe("fetchCatalog", () => {
  it("fetches and caches a v6 catalog", async () => {
    const cache = await tmp();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(catalog), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const first = await fetchCatalog({ cacheDir: cache, now: 1000 });
    expect(first.source).toBe("remote");
    expect(first.catalog.schema_version).toBe(6);
    const second = await fetchCatalog({ cacheDir: cache, now: 2000 });
    expect(second.source).toBe("cache");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to a stale cache offline", async () => {
    const cache = await tmp();
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(catalog), { status: 200 }));
    await fetchCatalog({ cacheDir: cache, now: 1000 });
    const offline = await fetchCatalog({
      cacheDir: cache,
      offline: true,
      now: 1000 + 7 * 60 * 60 * 1000,
    });
    expect(offline.source).toBe("cache");
    expect(offline.stale).toBe(true);
  });

  it("rejects a schema mismatch and HTTPS downgrade", async () => {
    const cache = await tmp();
    vi.stubGlobal(
      "fetch",
      async () => new Response(JSON.stringify({ ...catalog, schema_version: 5 }), { status: 200 }),
    );
    await expect(fetchCatalog({ cacheDir: cache })).rejects.toThrow(/schema/);
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(null, {
          status: 301,
          headers: { location: "http://example.com/catalog.json" },
        }),
    );
    await expect(fetchCatalog({ cacheDir: cache })).rejects.toThrow(/HTTPS/);
  });

  it("maps top picks and metrics", () => {
    const picks = topRanked(catalog, "price", 1);
    expect(picks[0]?.id).toBe("z-ai/glm-5.3-flash");
    expect(modelMetrics(catalog, picks[0]!).rank.price).toBe(1);
  });
});
