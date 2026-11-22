import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const DEFAULT_CATALOG_URL = "https://model-compare.dev/catalog.json";
export const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

export const ALIASES = [
  "openrouter/model-compare/balanced",
  "openrouter/model-compare/price",
  "openrouter/model-compare/quality",
] as const;

export type Priority = "balanced" | "price" | "quality";

const ModelSchema = z
  .object({
    id: z.string(),
    name: z.string().optional(),
    quality: z.number().nullable().optional(),
    quality_effort: z.string().nullable().optional(),
    context: z.number().optional(),
    pricing: z
      .object({
        blended_per_1m: z.number().optional(),
        input_per_1m: z.number().optional(),
        output_per_1m: z.number().optional(),
      })
      .optional(),
  })
  .catchall(z.unknown());

const CatalogSchema = z
  .object({
    schema_version: z.literal(6),
    generated_at: z.string().optional(),
    models: z.array(ModelSchema),
    rankings: z.object({
      balanced: z.array(z.string()),
      price: z.array(z.string()),
      quality: z.array(z.string()),
    }),
  })
  .catchall(z.unknown());

export type CatalogModel = z.infer<typeof ModelSchema>;
export type Catalog = z.infer<typeof CatalogSchema>;

export type CatalogResult = {
  catalog: Catalog;
  source: "remote" | "cache";
  fetchedAt: number;
  stale: boolean;
  warning?: string;
};

type CacheRecord = {
  version: 1;
  fetchedAt: number;
  etag?: string;
  catalog: unknown;
};

export async function fetchCatalog(options: {
  cacheDir: string;
  url?: string;
  offline?: boolean;
  refresh?: boolean;
  now?: number;
}): Promise<CatalogResult> {
  const url = options.url ?? DEFAULT_CATALOG_URL;
  const cacheFile = path.join(options.cacheDir, "catalog.json");
  const cached = await readCache(cacheFile);
  const now = options.now ?? Date.now();
  if (cached && !options.refresh) {
    const age = now - cached.fetchedAt;
    const parsed = CatalogSchema.safeParse(cached.catalog);
    if (parsed.success && (options.offline || age < CATALOG_TTL_MS)) {
      return {
        catalog: parsed.data,
        source: "cache",
        fetchedAt: cached.fetchedAt,
        stale: age >= CATALOG_TTL_MS,
      };
    }
  }
  if (options.offline) {
    if (cached) {
      const parsed = CatalogSchema.safeParse(cached.catalog);
      if (parsed.success) {
        return {
          catalog: parsed.data,
          source: "cache",
          fetchedAt: cached.fetchedAt,
          stale: true,
          warning: "offline; using cached catalog",
        };
      }
    }
    throw new Error("offline and no valid catalog cache");
  }

  try {
    const response = await fetchWithRedirects(url);
    if (response.status !== 200) throw new Error(`catalog returned HTTP ${response.status}`);
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > 10 * 1024 * 1024) throw new Error("catalog is too large");
    const text = await response.text();
    if (text.length > 10 * 1024 * 1024) throw new Error("catalog is too large");
    const json = JSON.parse(text);
    const parsed = CatalogSchema.safeParse(json);
    if (!parsed.success) {
      throw new Error(
        `unsupported catalog schema: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      );
    }
    await mkdir(options.cacheDir, { recursive: true });
    const record: CacheRecord = {
      version: 1,
      fetchedAt: now,
      etag: response.headers.get("etag") ?? undefined,
      catalog: parsed.data,
    };
    await writeFile(cacheFile, JSON.stringify(record), { mode: 0o644 });
    return { catalog: parsed.data, source: "remote", fetchedAt: now, stale: false };
  } catch (error) {
    if (cached) {
      const parsed = CatalogSchema.safeParse(cached.catalog);
      if (parsed.success) {
        return {
          catalog: parsed.data,
          source: "cache",
          fetchedAt: cached.fetchedAt,
          stale: true,
          warning: `catalog refresh failed: ${(error as Error).message}`,
        };
      }
    }
    throw error;
  }
}

async function fetchWithRedirects(url: string): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    validateCatalogUrl(current);
    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("catalog redirect without a location");
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }
  throw new Error("too many catalog redirects");
}

function validateCatalogUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol === "https:") return;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return;
  }
  throw new Error(`catalog URL must be HTTPS or localhost: ${url}`);
}

async function readCache(file: string): Promise<CacheRecord | null> {
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as CacheRecord;
    if (raw.version !== 1 || typeof raw.fetchedAt !== "number") return null;
    return raw;
  } catch {
    return null;
  }
}

export function topRanked(catalog: Catalog, priority: Priority, n: number): CatalogModel[] {
  const ids = catalog.rankings[priority].slice(0, n);
  const byId = new Map(catalog.models.map((model) => [model.id, model]));
  return ids.map((id) => byId.get(id) ?? { id });
}

export function modelMetrics(
  catalog: Catalog,
  model: CatalogModel,
): {
  rank: Record<Priority, number | null>;
  quality?: number;
  blended?: number;
  context?: number;
  effort?: string;
} {
  const rank = {} as Record<Priority, number | null>;
  for (const priority of ["balanced", "price", "quality"] as const) {
    const index = catalog.rankings[priority].indexOf(model.id);
    rank[priority] = index === -1 ? null : index + 1;
  }
  return {
    rank,
    quality: model.quality ?? undefined,
    blended: model.pricing?.blended_per_1m,
    context: model.context,
    effort: model.quality_effort ?? undefined,
  };
}
