import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { ancestorDirs, isWithin } from "../discovery/locations.js";
import type { Discovery } from "../discovery/sources.js";
import { formatModelRef, modelRefsEqual, parseModelRef } from "../model/ref.js";
import { assertRegularTarget, readTextStrict } from "../util/file.js";
import { sha256 } from "../util/hash.js";
import { editJsoncDefault, editJsoncModel } from "./jsonc-edit.js";
import { editMarkdownModel } from "./markdown-edit.js";
import type { EditChange, EditPlan, FileEdit, ModelRef, RowRef } from "./types.js";

export type Target = { kind: "global" | "project"; file?: string };

export async function buildPlan(
  discovery: Discovery,
  rows: RowRef[],
  model: ModelRef,
  target: Target,
  actionKind: "set" | "clear" = "set",
): Promise<EditPlan> {
  const action =
    actionKind === "clear" ? ({ kind: "clear" } as const) : ({ kind: "set", model } as const);
  const warnings: string[] = [];
  const skipped: RowRef[] = [];
  const byFile = new Map<string, FileEdit>();
  const targetFile = await resolveTargetFile(discovery, target);

  for (const row of rows) {
    if (row.type === "definition") {
      const definition = discovery.definitions.find(
        (candidate) => candidate.agentID === row.agentID && candidate.file === row.file,
      );
      if (!definition) {
        skipped.push(row);
        warnings.push(`definition not found: ${row.agentID}`);
        continue;
      }
      if (
        definition.readOnly ||
        definition.ignored ||
        definition.kind === "env-content" ||
        !definition.file
      ) {
        skipped.push(row);
        warnings.push(`read-only definition skipped: ${row.agentID}`);
        continue;
      }
      if (actionKind === "clear" && !definition.model) {
        skipped.push(row);
        continue;
      }
      if (
        actionKind === "set" &&
        modelRefsEqual(definition.model, model) &&
        (definition.variantField ?? undefined) === model.variant
      ) {
        skipped.push(row);
        continue;
      }
      const shadowed = definition.ignored;
      if (shadowed) warnings.push(`shadowed definition: ${definition.file}`);
      const edit = await fileEditFor(
        byFile,
        definition.file,
        definition.kind === "markdown" ? "markdown" : "jsonc",
        action,
        { row, kind: actionKind, agentID: definition.agentID },
        undefined,
        definition.agentID,
      );
      if (edit) byFile.set(definition.file, edit);
      else skipped.push(row);
      continue;
    }

    if (row.type === "default") {
      const current = discovery.defaults.find(
        (value) => value.key === row.key && value.file === row.file,
      );
      if (!current || !current.file || current.readOnly) {
        skipped.push(row);
        warnings.push(`read-only or missing default skipped: ${row.key}`);
        continue;
      }
      if (actionKind === "clear" && !current.value) {
        skipped.push(row);
        continue;
      }
      if (actionKind === "set" && modelRefsEqual(current.value, model)) {
        skipped.push(row);
        continue;
      }
      const edit = await fileEditFor(
        byFile,
        current.file,
        "jsonc",
        action,
        { row, kind: actionKind, defaultKey: row.key },
        row.key,
      );
      if (edit) byFile.set(current.file, edit);
      else skipped.push(row);
      continue;
    }

    if (row.type === "builtin") {
      const current = discovery.agents.find((agent) => agent.id === row.agentID);
      if (actionKind === "clear" && !current?.effectiveModel) {
        skipped.push(row);
        continue;
      }
      if (actionKind === "set" && current && modelRefsEqual(current.effectiveModel, model)) {
        skipped.push(row);
        continue;
      }
      const file = targetFile;
      const edit = await fileEditFor(
        byFile,
        file,
        "jsonc",
        action,
        { row, kind: actionKind, agentID: row.agentID },
        undefined,
        row.agentID,
      );
      if (edit) byFile.set(file, edit);
      else skipped.push(row);
    }
  }

  return {
    summary:
      actionKind === "clear"
        ? `Clear model from ${rows.length - skipped.length} row(s)`
        : `Set ${rows.length - skipped.length} row(s) to ${formatModelRef(model)}`,
    model,
    files: [...byFile.values()],
    warnings,
    skipped,
  };
}

export async function resolveTargetFile(discovery: Discovery, target: Target): Promise<string> {
  const chosen = (() => {
    if (target.file) return target.file;
    if (target.kind === "global") {
      const json = path.join(discovery.info.globalDir, "opencode.json");
      const jsonc = path.join(discovery.info.globalDir, "opencode.jsonc");
      if (existsSync(json)) return json;
      if (existsSync(jsonc)) return jsonc;
      return json;
    }
    if (!discovery.info.projectRoot) throw new Error("no project detected");
    if (discovery.projectDisabled) throw new Error("project config is disabled");
    if (discovery.info.homeWide) throw new Error("home-wide target requires confirmation");
    const root = discovery.info.projectRoot;
    const chain = ancestorDirs(discovery.info.location)
      .reverse()
      .filter((dir) => dir === root || isWithin(root, dir));
    for (const dir of chain) {
      for (const name of ["opencode.json", "opencode.jsonc"]) {
        const candidate = path.join(dir, name);
        if (existsSync(candidate)) return candidate;
      }
      for (const name of ["opencode.json", "opencode.jsonc"]) {
        const candidate = path.join(dir, ".opencode", name);
        if (existsSync(candidate)) return candidate;
      }
      if (dir === root) break;
    }
    const json = path.join(root, "opencode.json");
    const jsonc = path.join(root, "opencode.jsonc");
    if (existsSync(json)) return json;
    if (existsSync(jsonc)) return jsonc;
    return json;
  })();
  if (existsSync(chosen)) await assertRegularTarget(chosen);
  return chosen;
}

async function fileEditFor(
  byFile: Map<string, FileEdit>,
  file: string,
  format: "markdown" | "jsonc",
  action: { kind: "set"; model: ModelRef } | { kind: "clear" },
  change: EditChange,
  defaultKey?: "model" | "small_model",
  agentID?: string,
): Promise<FileEdit | null> {
  const existing = byFile.get(file);
  const strict = existing ? null : existsSync(file) ? await readTextStrict(file) : null;
  const original = existing?.before ?? strict?.text ?? "";
  const input =
    existing?.after ?? (format === "jsonc" && original.trim().length === 0 ? "{}\n" : original);
  let after: string;
  if (format === "markdown") {
    after = editMarkdownModel(input, action);
  } else if (agentID) {
    after = editJsoncModel(input, agentID, action);
  } else if (defaultKey) {
    after = editJsoncDefault(input, defaultKey, action);
  } else {
    return null;
  }
  if (after === input) return null;
  if (existing) {
    existing.after = after;
    existing.afterSha256 = sha256(after);
    existing.changes.push(change);
    return existing;
  }
  const created = !existsSync(file);
  const mode = created ? 0o644 : (strict?.mode ?? 0o644);
  return {
    path: file,
    realpath: file,
    before: original,
    after,
    beforeSha256: created ? null : sha256(original),
    afterSha256: sha256(after),
    mode,
    targetDir: path.dirname(file),
    tempPath: "",
    created,
    applied: false,
    createdDirs: [],
    createdEntries: [],
    changes: [change],
  };
}

export function modelFromString(value: string): ModelRef {
  return parseModelRef(value);
}
