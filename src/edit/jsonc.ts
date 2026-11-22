import { type Node, type ParseError, parse, parseTree } from "jsonc-parser";

export type JsoncReadResult = {
  value: unknown;
  errors: ParseError[];
  duplicateKeys: string[];
  hasBom: boolean;
  text: string;
};

export function stripBom(text: string): { text: string; hasBom: boolean } {
  if (text.charCodeAt(0) === 0xfeff) {
    return { text: text.slice(1), hasBom: true };
  }
  return { text, hasBom: false };
}

export function isEffectivelyEmptyJsonc(text: string): boolean {
  return (
    text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\/\/.*$/gm, "")
      .trim().length === 0
  );
}

export function readJsonc(raw: string): JsoncReadResult {
  const { text, hasBom } = stripBom(raw);
  if (isEffectivelyEmptyJsonc(text)) {
    return { value: {}, errors: [], duplicateKeys: [], hasBom, text: raw };
  }
  const errors: ParseError[] = [];
  const value = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  return {
    value,
    errors,
    duplicateKeys: findDuplicateKeys(text),
    hasBom,
    text: raw,
  };
}

export function findDuplicateKeys(text: string): string[] {
  const root = parseTree(text);
  if (!root) return [];
  const duplicates: string[] = [];
  walk(root, "$", duplicates);
  return duplicates;
}

function walk(node: Node, path: string, duplicates: string[]): void {
  if (node.type === "object" && node.children) {
    const seen = new Set<string>();
    for (const property of node.children) {
      const [keyNode, valueNode] = property.children ?? [];
      if (!keyNode || keyNode.type !== "string") continue;
      const key = String(keyNode.value);
      if (seen.has(key)) duplicates.push(`${path}.${key}`);
      seen.add(key);
      if (valueNode) walk(valueNode, `${path}.${key}`, duplicates);
    }
  } else if (node.type === "array" && node.children) {
    node.children.forEach((child, index) => walk(child, `${path}[${index}]`, duplicates));
  }
}

export function getAgentEntry(value: unknown, agentID: string): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const agents = (value as Record<string, unknown>).agents;
  if (!agents || typeof agents !== "object" || Array.isArray(agents)) return null;
  const entry = (agents as Record<string, unknown>)[agentID];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  return entry as Record<string, unknown>;
}

export function listAgentEntries(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const agents = (value as Record<string, unknown>).agents;
  if (!agents || typeof agents !== "object" || Array.isArray(agents)) return [];
  return Object.keys(agents as Record<string, unknown>);
}

export function listLegacyAgentEntries(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const agents = (value as Record<string, unknown>).agent;
  if (!agents || typeof agents !== "object" || Array.isArray(agents)) return [];
  return Object.keys(agents as Record<string, unknown>);
}
