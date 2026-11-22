import { type Node, parseTree } from "jsonc-parser";
import { toConfigModel } from "../model/ref.js";
import { isEffectivelyEmptyJsonc, readJsonc } from "./jsonc.js";
import type { ModelRef } from "./types.js";

export type ModelAction = { kind: "set"; model: ModelRef } | { kind: "clear" };

export function editJsoncModel(raw: string, agentID: string, action: ModelAction): string {
  const read = readJsonc(raw);
  if (read.errors.length > 0 || read.duplicateKeys.length > 0) {
    throw new Error("cannot edit a JSONC file with parse errors or duplicate keys");
  }
  const bom = read.hasBom ? "\uFEFF" : "";
  let text = read.hasBom ? raw.slice(1) : raw;
  if (isEffectivelyEmptyJsonc(text)) text = `${text}{}\n`;
  const { root, agents, agent } = locateAgent(text, agentID);
  if (action.kind === "clear") {
    if (!agent) return raw;
    let next = removeProperty(text, agent, "model");
    const updatedAgent = locateAgent(next, agentID).agent;
    if (updatedAgent) next = removeProperty(next, updatedAgent, "variant");
    return finish(next, bom);
  }
  const value = modelValue(action.model);
  if (agent) {
    const modelProp = findProperty(agent, "model");
    if (modelProp) {
      const valueNode = propValue(modelProp);
      if (valueNode) return finish(replace(text, valueNode.offset, valueNode.length, value), bom);
    }
    let next = insertProperty(text, agent, JSON.stringify("model"), value);
    const updatedAgent = locateAgent(next, agentID).agent;
    if (updatedAgent) next = removeProperty(next, updatedAgent, "variant");
    return finish(next, bom);
  }
  if (agents) {
    const agentValue = `{${newline(text)}${indent(text, agents)}"model": ${value}${newline(text)}${outerIndent(text, agents)}}`;
    return finish(insertProperty(text, agents, JSON.stringify(agentID), agentValue), bom);
  }
  if (root) {
    const agentValue = `{${newline(text)}${indent(text, root)}"model": ${value}${newline(text)}${outerIndent(text, root)}}`;
    const agentsValue = `{${newline(text)}${indent(text, root)}${JSON.stringify(agentID)}: ${agentValue}${newline(text)}${outerIndent(text, root)}}`;
    return finish(insertProperty(text, root, '"agents"', agentsValue), bom);
  }
  throw new Error("config root is not an object");
}

export function editJsoncDefault(
  raw: string,
  key: "model" | "small_model",
  action: ModelAction,
): string {
  const read = readJsonc(raw);
  if (read.errors.length > 0 || read.duplicateKeys.length > 0) {
    throw new Error("cannot edit a JSONC file with parse errors or duplicate keys");
  }
  const bom = read.hasBom ? "\uFEFF" : "";
  let text = read.hasBom ? raw.slice(1) : raw;
  if (isEffectivelyEmptyJsonc(text)) text = `${text}{}\n`;
  const root = parseTree(text);
  if (!root || root.type !== "object") throw new Error("config root is not an object");
  if (action.kind === "clear") return finish(removeProperty(text, root, key), bom);
  const value = modelValue(action.model);
  const prop = findProperty(root, key);
  if (prop) {
    const valueNode = propValue(prop);
    if (valueNode) return finish(replace(text, valueNode.offset, valueNode.length, value), bom);
  }
  return finish(insertProperty(text, root, JSON.stringify(key), value), bom);
}

function locateAgent(
  text: string,
  agentID: string,
): { root: Node | undefined; agents: Node | undefined; agent: Node | undefined } {
  const root = parseTree(text);
  if (!root || root.type !== "object")
    return { root: undefined, agents: undefined, agent: undefined };
  const agentsProp = findProperty(root, "agents");
  const agents = agentsProp ? propValue(agentsProp) : undefined;
  if (!agents || agents.type !== "object") return { root, agents: undefined, agent: undefined };
  const agentProp = findProperty(agents, agentID);
  const agent = agentProp ? propValue(agentProp) : undefined;
  return { root, agents, agent: agent?.type === "object" ? agent : undefined };
}

function findProperty(object: Node, key: string): Node | undefined {
  if (object.type !== "object" || !object.children) return undefined;
  return object.children.find((property) => {
    const keyNode = property.children?.[0];
    return keyNode?.type === "string" && keyNode.value === key;
  });
}

function propValue(property: Node): Node | undefined {
  return property.children?.[1];
}

function replace(text: string, offset: number, length: number, value: string): string {
  return text.slice(0, offset) + value + text.slice(offset + length);
}

function finish(text: string, bom: string): string {
  const full = bom + text;
  const read = readJsonc(full);
  if (read.errors.length > 0 || read.duplicateKeys.length > 0) {
    throw new Error("edit would produce invalid JSONC");
  }
  return full;
}

function modelValue(model: ModelRef): string {
  const config = toConfigModel(model);
  if (model.form === "object") {
    return JSON.stringify(config);
  }
  return JSON.stringify(
    model.variant
      ? `${model.providerID}/${model.modelID}#${model.variant}`
      : `${model.providerID}/${model.modelID}`,
  );
}

function newline(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function indentUnit(text: string): string {
  const match = text.match(/\n([ \t]+)"/);
  return match?.[1] ?? "  ";
}

function indent(text: string, object: Node): string {
  const lineStart = text.lastIndexOf("\n", object.offset) + 1;
  const line = text.slice(lineStart, object.offset);
  const base = line.match(/^[ \t]*/)?.[0] ?? "";
  return base + indentUnit(text);
}

function outerIndent(text: string, object: Node): string {
  const lineStart = text.lastIndexOf("\n", object.offset) + 1;
  return text.slice(lineStart, object.offset).match(/^[ \t]*/)?.[0] ?? "";
}

function insertProperty(text: string, object: Node, key: string, value: string): string {
  const nl = newline(text);
  const inner = indent(text, object);
  const outer = outerIndent(text, object);
  const close = object.offset + object.length - 1;
  if (object.children && object.children.length > 0) {
    const last = object.children[object.children.length - 1]!;
    const end = last.offset + last.length;
    return text.slice(0, end) + `,${nl}${inner}${key}: ${value}` + text.slice(end);
  }
  return (
    text.slice(0, object.offset + 1) +
    `${nl}${inner}${key}: ${value}${nl}${outer}` +
    text.slice(close)
  );
}

function removeProperty(text: string, object: Node, key: string): string {
  const property = findProperty(object, key);
  if (!property) return text;
  const lineStart = text.lastIndexOf("\n", property.offset) + 1;
  const after = property.offset + property.length;
  const lineEnd = text.indexOf("\n", after);
  const onlyWhitespaceBefore = /^[ \t]*$/.test(text.slice(lineStart, property.offset));
  const onlyWhitespaceAfter =
    lineEnd === -1 || /^[ \t]*(,)?[ \t]*\r?$/.test(text.slice(after, lineEnd));
  if (onlyWhitespaceBefore && onlyWhitespaceAfter) {
    return text.slice(0, lineStart) + (lineEnd === -1 ? "" : text.slice(lineEnd + 1));
  }
  const previous = property.offset - 1;
  let start = property.offset;
  let end = after;
  if (text[previous] === ",") start = previous;
  else if (text[after] === ",") end = after + 1;
  while (start > 0 && /[ \t]/.test(text[start - 1] ?? "")) start--;
  return text.slice(0, start) + text.slice(end);
}
