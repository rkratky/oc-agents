import { parseModelString } from "../model/ref.js";
import type { ModelRef } from "./types.js";

export type ModelAction = { kind: "set"; model: ModelRef } | { kind: "clear" };

type Bounds = {
  lines: string[];
  eol: string;
  bom: string;
  open: number;
  close: number;
  terminator: "---" | "...";
};

export function editMarkdownModel(raw: string, action: ModelAction): string {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = bom ? raw.slice(1) : raw;
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const lines = body.split(/\r?\n/);
  const bounds = findFrontmatter(lines);
  if (!bounds) {
    if (action.kind === "clear") return raw;
    const value = formatForYaml(action.model);
    return `${bom}---${eol}model: ${value}${eol}---${eol}${body}`;
  }
  if (action.kind === "clear") {
    return bom + removeModel(lines, bounds, eol);
  }
  return bom + setModel(lines, bounds, eol, action.model);
}

function findFrontmatter(lines: string[]): Bounds | null {
  if ((lines[0] ?? "").trim() !== "---") return null;
  let lastNonEmpty = -1;
  for (let i = lines.length - 1; i >= 1; i--) {
    if ((lines[i] ?? "").trim().length > 0) {
      lastNonEmpty = i;
      break;
    }
  }
  for (let i = 1; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (line === "---") {
      return { lines, eol: "\n", bom: "", open: 0, close: i, terminator: "---" };
    }
    if (line === "..." && i === lastNonEmpty) {
      return { lines, eol: "\n", bom: "", open: 0, close: i, terminator: "..." };
    }
  }
  throw new Error("unterminated frontmatter");
}

function setModel(lines: string[], bounds: Bounds, eol: string, model: ModelRef): string {
  const siblingVariant = findTopLevelKey(lines, bounds, "variant");
  const modelIndex = findTopLevelKey(lines, bounds, "model");
  const scalar = formatScalar(model, siblingVariant !== -1);
  if (modelIndex === -1) {
    const next = [...lines];
    next.splice(bounds.close, 0, `model: ${scalar}`);
    return next.join(eol);
  }
  const line = lines[modelIndex] ?? "";
  const match = line.match(/^model\s*:\s*(.*)$/);
  if (!match) throw new Error("unsupported model field");
  const rawValue = (match[1] ?? "").trim();
  if (rawValue.length === 0) {
    // Block map: update model/providerID/variant lines until the next top-level key.
    let end = modelIndex + 1;
    while (
      end < bounds.close &&
      (/^\s+/.test(lines[end] ?? "") || (lines[end] ?? "").trim() === "")
    ) {
      end++;
    }
    const next = [...lines];
    const block = next.slice(modelIndex + 1, end);
    const updated = updateBlock(block, eol, model);
    next.splice(modelIndex, block.length + 1, ...updated);
    return next.join(eol);
  }
  const next = [...lines];
  const comment = extractComment(rawValue);
  next[modelIndex] = `model: ${scalar}${comment ? ` ${comment}` : ""}`;
  if (siblingVariant !== -1) {
    next[siblingVariant] = `variant: ${model.variant ?? ""}`.replace(/:\s*$/, ":");
  }
  return next.join(eol);
}

function removeModel(lines: string[], bounds: Bounds, eol: string): string {
  const next = [...lines];
  const modelIndex = findTopLevelKey(next, bounds, "model");
  if (modelIndex === -1) return next.join(eol);
  let end = modelIndex + 1;
  while (end < bounds.close && (/^\s+/.test(next[end] ?? "") || (next[end] ?? "").trim() === "")) {
    end++;
  }
  next.splice(modelIndex, end - modelIndex);
  const variant = findTopLevelKey(
    next,
    { ...bounds, close: bounds.close - (end - modelIndex) },
    "variant",
  );
  if (variant !== -1) next.splice(variant, 1);
  return next.join(eol);
}

function findTopLevelKey(lines: string[], bounds: Bounds, key: string): number {
  for (let i = bounds.open + 1; i < bounds.close; i++) {
    if (new RegExp(`^${key}\\s*:`).test(lines[i] ?? "")) return i;
  }
  return -1;
}

function updateBlock(block: string[], eol: string, model: ModelRef): string[] {
  const map = new Map<string, string>();
  for (const line of block) {
    const match = line.match(/^\s+([A-Za-z0-9_]+)\s*:\s*(.*)$/);
    if (match) map.set(match[1] ?? "", (match[2] ?? "").trim());
  }
  map.set("providerID", model.providerID);
  map.set("model", model.modelID);
  if (model.variant) map.set("variant", model.variant);
  else map.delete("variant");
  const indent = block.find((line) => /^\s+/.test(line))?.match(/^(\s+)/)?.[1] ?? "  ";
  return ["model:", ...[...map.entries()].map(([key, value]) => `${indent}${key}: ${value}`)];
}

function formatScalar(model: ModelRef, siblingVariant: boolean): string {
  const base = `${model.providerID}/${model.modelID}`;
  if (model.variant && !siblingVariant) return `${base}#${model.variant}`;
  return base;
}

function formatForYaml(model: ModelRef): string {
  const base = `${model.providerID}/${model.modelID}`;
  return model.variant ? `${base}#${model.variant}` : base;
}

function extractComment(value: string): string {
  const match = value.match(/\s+(#.*)$/);
  return match?.[1] ?? "";
}

export function readModelFromMarkdown(raw: string): ModelRef | undefined {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const lines = text.split(/\r?\n/);
  const bounds = findFrontmatter(lines);
  if (!bounds) return undefined;
  const index = findTopLevelKey(lines, bounds, "model");
  if (index === -1) return undefined;
  const value = (lines[index] ?? "").replace(/^model\s*:\s*/, "").trim();
  if (!value) return undefined;
  return parseModelString(value, "markdown");
}
