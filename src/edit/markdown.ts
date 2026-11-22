import { type Document, parseDocument } from "yaml";
import { parseModelValue } from "../model/ref.js";
import type { ModelRef } from "./types.js";

export type MarkdownReadResult = {
  hasFrontmatter: boolean;
  closed: boolean;
  terminator: "---" | "..." | null;
  fields: Record<string, unknown>;
  modelValue?: unknown;
  model?: ModelRef;
  variant?: string;
  bodyStart: number;
  frontmatterStart: number;
  frontmatterEnd: number;
  hasBom: boolean;
  error?: string;
};

export function readMarkdownAgent(raw: string): MarkdownReadResult {
  const hasBom = raw.charCodeAt(0) === 0xfeff;
  const text = hasBom ? raw.slice(1) : raw;
  const firstLineEnd = text.indexOf("\n");
  const firstLine = (firstLineEnd === -1 ? text : text.slice(0, firstLineEnd)).replace(/\r$/, "");
  if (firstLine.trim() !== "---") {
    return {
      hasFrontmatter: false,
      closed: false,
      terminator: null,
      fields: {},
      bodyStart: 0,
      frontmatterStart: 0,
      frontmatterEnd: 0,
      hasBom,
    };
  }

  const lines = text.split(/\r?\n/);
  let closeIndex = -1;
  let terminator: "---" | "..." | null = null;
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
      closeIndex = i;
      terminator = "---";
      break;
    }
    if (line === "..." && i === lastNonEmpty) {
      closeIndex = i;
      terminator = "...";
      break;
    }
  }

  if (closeIndex === -1) {
    return {
      hasFrontmatter: true,
      closed: false,
      terminator: null,
      fields: {},
      bodyStart: 0,
      frontmatterStart: 0,
      frontmatterEnd: 0,
      hasBom,
      error: "unterminated frontmatter",
    };
  }

  const content = lines.slice(1, closeIndex).join("\n");
  const doc: Document = parseDocument(content, { schema: "core" });
  if (doc.errors.length > 0) {
    return {
      hasFrontmatter: true,
      closed: true,
      terminator,
      fields: {},
      bodyStart: lineOffset(lines, closeIndex + 1),
      frontmatterStart: 0,
      frontmatterEnd: lineOffset(lines, closeIndex),
      hasBom,
      error: "invalid YAML frontmatter",
    };
  }
  const data = doc.toJSON();
  const fields =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const modelValue = fields.model;
  let model: ModelRef | undefined;
  try {
    if (modelValue !== undefined && modelValue !== null) {
      model = parseModelValue(modelValue, "markdown");
    }
  } catch {
    model = { form: "unknown", providerID: "", modelID: "", raw: String(modelValue) };
  }
  return {
    hasFrontmatter: true,
    closed: true,
    terminator,
    fields,
    modelValue,
    model,
    variant: typeof fields.variant === "string" ? fields.variant : undefined,
    bodyStart: lineOffset(lines, closeIndex + 1),
    frontmatterStart: 0,
    frontmatterEnd: lineOffset(lines, closeIndex),
    hasBom,
  };
}

export function lineOffset(lines: string[], lineIndex: number): number {
  let offset = 0;
  for (let i = 0; i < lineIndex && i < lines.length; i++) {
    offset += (lines[i] ?? "").length + 1;
  }
  return offset;
}
