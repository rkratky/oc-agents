import type { ModelRef } from "../edit/types.js";

const TEMPLATE = /\{(?:env|file):[^}]*\}/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ANSI = /\u001b\[[0-9;]*m/;

export class ModelRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelRefError";
  }
}

export function isTemplated(raw: string): boolean {
  return TEMPLATE.test(raw);
}

export function parseModelValue(value: unknown, format: "json" | "markdown" = "json"): ModelRef {
  if (typeof value === "string") {
    return parseModelString(value, format);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const providerID = record.providerID;
    const modelID = record.model;
    const variant = record.variant;
    if (typeof providerID !== "string" || typeof modelID !== "string") {
      return { form: "unknown", providerID: "", modelID: "", raw: JSON.stringify(value) };
    }
    return validateRef({
      form: "object",
      providerID,
      modelID,
      variant: typeof variant === "string" ? variant : undefined,
    });
  }
  return { form: "unknown", providerID: "", modelID: "", raw: String(value ?? "") };
}

export function parseModelString(raw: string, format: "json" | "markdown" = "json"): ModelRef {
  const value = raw.trim();
  if (value.length === 0) {
    return { form: "unknown", providerID: "", modelID: "", raw };
  }
  if (isTemplated(value)) {
    return {
      form: format === "markdown" ? "templated-unsupported" : "templated",
      providerID: "",
      modelID: "",
      raw,
    };
  }
  return parseModelRef(value);
}

export function parseModelRef(raw: string): ModelRef {
  const value = raw.trim();
  if (CONTROL.test(value) || ANSI.test(value)) {
    throw new ModelRefError("model reference contains control characters");
  }
  if (value.includes('"') || value.includes("\\")) {
    throw new ModelRefError("model reference contains quotes or backslashes");
  }
  const hash = value.indexOf("#");
  const base = hash === -1 ? value : value.slice(0, hash);
  const variant = hash === -1 ? undefined : value.slice(hash + 1);
  if (hash !== -1 && (variant === undefined || variant.length === 0)) {
    throw new ModelRefError("model variant is empty");
  }
  if (variant !== undefined && (variant.includes("#") || CONTROL.test(variant))) {
    throw new ModelRefError("invalid model variant");
  }
  const slash = base.indexOf("/");
  if (slash <= 0 || slash === base.length - 1) {
    throw new ModelRefError("model reference must be provider/model");
  }
  const providerID = base.slice(0, slash);
  const modelID = base.slice(slash + 1);
  if (providerID.includes("/") || providerID.includes("#")) {
    throw new ModelRefError("provider ID is invalid");
  }
  if (modelID.includes("#") || CONTROL.test(modelID)) {
    throw new ModelRefError("model ID is invalid");
  }
  return validateRef({ form: "string", providerID, modelID, variant });
}

function validateRef(ref: ModelRef): ModelRef {
  for (const part of [ref.providerID, ref.modelID, ref.variant ?? ""]) {
    if (CONTROL.test(part) || ANSI.test(part)) {
      throw new ModelRefError("model reference contains control characters");
    }
    if (part.includes('"') || part.includes("\\") || part.includes("#") || /\s/.test(part)) {
      throw new ModelRefError("model reference contains unsupported characters");
    }
  }
  if (!ref.providerID || !ref.modelID) {
    throw new ModelRefError("provider and model are required");
  }
  if (ref.providerID.includes("/")) {
    throw new ModelRefError("provider ID is invalid");
  }
  return ref;
}

export function formatModelRef(ref: ModelRef): string {
  if (ref.form === "templated" || ref.form === "templated-unsupported" || ref.form === "unknown") {
    return ref.raw ?? "";
  }
  return `${ref.providerID}/${ref.modelID}${ref.variant ? `#${ref.variant}` : ""}`;
}

export function normalizeApiModel(api: {
  id: string;
  providerID: string;
  variant?: string;
}): ModelRef {
  return validateRef({
    form: "string",
    providerID: api.providerID,
    modelID: api.id,
    variant: api.variant,
  });
}

export function toConfigModel(ref: ModelRef): {
  providerID: string;
  model: string;
  variant?: string;
} {
  return {
    providerID: ref.providerID,
    model: ref.modelID,
    ...(ref.variant ? { variant: ref.variant } : {}),
  };
}

export function modelRefsEqual(a: ModelRef | undefined, b: ModelRef | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.form !== b.form) return false;
  if (a.form === "templated" || a.form === "templated-unsupported" || a.form === "unknown") {
    return (a.raw ?? "") === (b.raw ?? "");
  }
  return a.providerID === b.providerID && a.modelID === b.modelID && a.variant === b.variant;
}
