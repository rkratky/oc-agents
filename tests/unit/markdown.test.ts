import { describe, expect, it } from "vitest";
import { readMarkdownAgent } from "../../src/edit/markdown.js";

describe("readMarkdownAgent", () => {
  it("reads scalar frontmatter", () => {
    const result = readMarkdownAgent(
      "---\ndescription: test\nmode: subagent\nmodel: openrouter/z-ai/glm-5.3-flash\n---\nBody\n",
    );
    expect(result.closed).toBe(true);
    expect(result.fields.description).toBe("test");
    expect(result.model).toMatchObject({
      form: "string",
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
    });
    expect(result.bodyStart).toBeGreaterThan(0);
  });

  it("reads block-map models", () => {
    const result = readMarkdownAgent(
      "---\nmodel:\n  providerID: openrouter\n  model: z-ai/glm-5.3-flash\n  variant: high\n---\n",
    );
    expect(result.model).toMatchObject({
      form: "object",
      providerID: "openrouter",
      modelID: "z-ai/glm-5.3-flash",
      variant: "high",
    });
    expect(result.variant).toBeUndefined();
  });

  it("handles no frontmatter", () => {
    const result = readMarkdownAgent("Just a body\n");
    expect(result.hasFrontmatter).toBe(false);
    expect(result.model).toBeUndefined();
  });

  it("rejects unterminated frontmatter", () => {
    const result = readMarkdownAgent("---\nmodel: openrouter/x/y\n");
    expect(result.hasFrontmatter).toBe(true);
    expect(result.closed).toBe(false);
    expect(result.error).toContain("unterminated");
  });

  it("accepts ... only at EOF", () => {
    expect(readMarkdownAgent("---\nmodel: openrouter/x/y\n...\n").terminator).toBe("...");
    const withBody = readMarkdownAgent("---\nmodel: openrouter/x/y\n...\nbody\n");
    expect(withBody.closed).toBe(false);
  });

  it("reads CRLF and a BOM", () => {
    const result = readMarkdownAgent("\uFEFF---\r\nmodel: openrouter/x/y\r\n---\r\nbody\r\n");
    expect(result.hasBom).toBe(true);
    expect(result.model?.modelID).toBe("x/y");
  });

  it("parses boolean frontmatter fields", () => {
    const result = readMarkdownAgent("---\ndisable: true\nhidden: true\n---\n");
    expect(result.fields.disable).toBe(true);
    expect(result.fields.hidden).toBe(true);
  });

  it("marks Markdown templates unsupported", () => {
    const result = readMarkdownAgent("---\nmodel: '{env:MODEL}'\n---\n");
    expect(result.model?.form).toBe("templated-unsupported");
  });
});
