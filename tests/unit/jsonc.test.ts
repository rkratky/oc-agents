import { describe, expect, it } from "vitest";
import {
  findDuplicateKeys,
  isEffectivelyEmptyJsonc,
  listAgentEntries,
  readJsonc,
} from "../../src/edit/jsonc.js";

describe("readJsonc", () => {
  it("reads agents and root defaults", () => {
    const result = readJsonc(
      '{"model":"openrouter/a/b","agents":{"x":{"model":"openrouter/c/d"}}}\n',
    );
    expect(result.errors).toEqual([]);
    expect(listAgentEntries(result.value)).toEqual(["x"]);
  });

  it("accepts comments and trailing commas", () => {
    const result = readJsonc(
      '{\n  // comment\n  "agents": { "x": { "model": "openrouter/a/b", }, },\n}\n',
    );
    expect(result.errors).toEqual([]);
    expect(listAgentEntries(result.value)).toEqual(["x"]);
  });

  it("detects duplicate keys", () => {
    expect(findDuplicateKeys('{"agents":{"x":{"model":"a/b","model":"c/d"}}}')).toEqual([
      "$.agents.x.model",
    ]);
  });

  it("handles BOM and empty/comment-only files", () => {
    const bom = readJsonc('\uFEFF{"agents":{}}');
    expect(bom.hasBom).toBe(true);
    expect(bom.errors).toEqual([]);
    expect(isEffectivelyEmptyJsonc("  // hi\n/* there */\n")).toBe(true);
    expect(readJsonc("  // hi\n").value).toEqual({});
  });

  it("reports malformed JSON", () => {
    const result = readJsonc('{"agents":');
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
