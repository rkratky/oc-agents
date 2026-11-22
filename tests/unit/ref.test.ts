import { describe, expect, it } from "vitest";
import {
  formatModelRef,
  ModelRefError,
  modelRefsEqual,
  normalizeApiModel,
  parseModelRef,
  parseModelString,
  parseModelValue,
  toConfigModel,
} from "../../src/model/ref.js";

describe("parseModelRef", () => {
  it("parses provider/model", () => {
    expect(parseModelRef("openrouter/z-ai/glm-5.3-flash")).toEqual({
      form: "string",
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
      variant: undefined,
    });
  });

  it("parses a variant", () => {
    expect(parseModelRef("openrouter/z-ai/glm-5.3-flash#high")).toEqual({
      form: "string",
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
      variant: "high",
    });
  });

  it("keeps @ in the model ID", () => {
    expect(parseModelRef("google-vertex/claude-haiku-4-5@20251001")).toEqual({
      form: "string",
      providerID: "google-vertex",
      modelID: "claude-haiku-4-5@20251001",
      variant: undefined,
    });
  });

  it("rejects quotes, backslashes, control characters, and empty variants", () => {
    expect(() => parseModelRef('openrouter/bad"model')).toThrow(ModelRefError);
    expect(() => parseModelRef("openrouter/bad\\model")).toThrow(ModelRefError);
    expect(() => parseModelRef("openrouter/bad\nmodel")).toThrow(ModelRefError);
    expect(() => parseModelRef("openrouter/model#")).toThrow(ModelRefError);
  });
});

describe("parseModelValue", () => {
  it("parses expanded objects", () => {
    expect(
      parseModelValue({ providerID: "openrouter", model: "z-ai/glm-5.3-flash", variant: "high" }),
    ).toEqual({
      form: "object",
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
      variant: "high",
    });
  });

  it("detects JSON and Markdown templates", () => {
    expect(parseModelString("{env:MODEL}", "json").form).toBe("templated");
    expect(parseModelString("{file:./model.txt}", "markdown").form).toBe("templated-unsupported");
  });
});

describe("normalization", () => {
  it("uses the API id, not modelID", () => {
    expect(
      normalizeApiModel({ id: "claude-fable-5-2@default-fast", providerID: "google-vertex" }),
    ).toEqual({
      form: "string",
      providerID: "google-vertex",
      modelID: "claude-fable-5-2@default-fast",
      variant: undefined,
    });
  });

  it("formats strings and config objects", () => {
    const ref = parseModelRef("openrouter/z-ai/glm-5.3-flash#high");
    expect(formatModelRef(ref)).toBe("openrouter/z-ai/glm-5.3-flash#high");
    expect(toConfigModel(ref)).toEqual({
      providerID: "openrouter",
      model: "z-ai/glm-5.3-flash",
      variant: "high",
    });
  });

  it("compares including the variant", () => {
    const base = parseModelRef("openrouter/z-ai/glm-5.3-flash");
    const high = parseModelRef("openrouter/z-ai/glm-5.3-flash#high");
    expect(modelRefsEqual(base, high)).toBe(false);
    expect(modelRefsEqual(base, parseModelRef("openrouter/z-ai/glm-5.3-flash"))).toBe(true);
  });
});
