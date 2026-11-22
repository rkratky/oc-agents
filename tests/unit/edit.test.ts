import { describe, expect, it } from "vitest";
import { editJsoncModel } from "../../src/edit/jsonc-edit.js";
import { readMarkdownAgent } from "../../src/edit/markdown.js";
import { editMarkdownModel } from "../../src/edit/markdown-edit.js";
import { parseModelRef } from "../../src/model/ref.js";

const price = parseModelRef("openrouter/model-compare/price");

describe("editMarkdownModel", () => {
  it("changes a scalar model and preserves the body and comments", () => {
    const before = "---\ndescription: x\nmodel: openrouter/old/model # why\n---\nBody\n";
    const after = editMarkdownModel(before, { kind: "set", model: price });
    expect(after).toContain("model: openrouter/model-compare/price # why");
    expect(after).toContain("Body\n");
  });

  it("inserts a model when missing", () => {
    const before = "---\ndescription: x\n---\nBody\n";
    expect(editMarkdownModel(before, { kind: "set", model: price })).toBe(
      "---\ndescription: x\nmodel: openrouter/model-compare/price\n---\nBody\n",
    );
  });

  it("inserts frontmatter when absent", () => {
    const before = "Body\n";
    expect(editMarkdownModel(before, { kind: "set", model: price })).toBe(
      "---\nmodel: openrouter/model-compare/price\n---\nBody\n",
    );
  });

  it("clears the model and sibling variant", () => {
    const before = "---\nmodel: openrouter/old/model\nvariant: high\n---\nBody\n";
    expect(editMarkdownModel(before, { kind: "clear" })).toBe("---\n---\nBody\n");
  });

  it("updates a block map", () => {
    const before =
      "---\nmodel:\n  providerID: openrouter\n  model: old/model\n  variant: low\n---\n";
    const after = editMarkdownModel(before, { kind: "set", model: price });
    expect(after).toContain("providerID: openrouter");
    expect(after).toContain("model: model-compare/price");
    expect(after).not.toContain("variant: low");
    expect(after.match(/^model:/gm)).toHaveLength(1);
    expect(readMarkdownAgent(after).error).toBeUndefined();
  });

  it("preserves CRLF", () => {
    const before = "---\r\nmodel: openrouter/old/model\r\n---\r\nBody\r\n";
    expect(editMarkdownModel(before, { kind: "set", model: price })).toContain("\r\n");
  });
});

describe("editJsoncModel", () => {
  it("changes an existing string model", () => {
    const before = '{"agents":{"builder":{"model":"openrouter/old/model"}}}\n';
    expect(editJsoncModel(before, "builder", { kind: "set", model: price })).toBe(
      '{"agents":{"builder":{"model":"openrouter/model-compare/price"}}}\n',
    );
  });

  it("inserts a model into an existing agent", () => {
    const before = '{"agents":{"builder":{"description":"x"}}}\n';
    const after = editJsoncModel(before, "builder", { kind: "set", model: price });
    expect(after).toContain('"model": "openrouter/model-compare/price"');
    expect(after).toContain('"description":"x"');
  });

  it("creates the agents object when missing", () => {
    const before = "{}\n";
    const after = editJsoncModel(before, "builder", { kind: "set", model: price });
    expect(after).toContain('"agents"');
    expect(after).toContain('"builder"');
    expect(after).toContain('"model": "openrouter/model-compare/price"');
  });

  it("clears model and sibling variant without stale offsets", () => {
    for (const before of [
      '{"agents":{"builder":{"model":"openrouter/old/model","variant":"high","description":"d"}}}\n',
      '{"agents":{"builder":{"variant":"high","model":"openrouter/old/model","description":"d"}}}\n',
    ]) {
      const after = editJsoncModel(before, "builder", { kind: "clear" });
      expect(after).not.toContain('"model"');
      expect(after).not.toContain('"variant"');
      expect(after).toContain('"description"');
      expect(() => JSON.parse(after)).not.toThrow();
    }
  });

  it("clears a model", () => {
    const before = '{"agents":{"builder":{"description":"x","model":"openrouter/old/model"}}}\n';
    const after = editJsoncModel(before, "builder", { kind: "clear" });
    expect(after).not.toContain('"model"');
    expect(after).toContain('"description":"x"');
  });

  it("preserves comments and trailing commas around a replacement", () => {
    const before =
      '{\n  // keep\n  "agents": { "builder": { "model": "openrouter/old/model", }, },\n}\n';
    const after = editJsoncModel(before, "builder", { kind: "set", model: price });
    expect(after).toContain("// keep");
    expect(after).toContain("openrouter/model-compare/price");
    expect(after).toContain(", }");
  });
});
