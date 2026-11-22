import { describe, expect, it } from "vitest";
import { formatSummary, printSummary } from "../../src/cli/summary.js";

const strip = (value: string): string => value.replace(/\u001b\[[0-9;]*m/g, "");

describe("change summary", () => {
  it("formats applied changes with files", () => {
    const text = strip(
      formatSummary([
        {
          summary: "Set 2 row(s) to openrouter/model-compare/price",
          model: "openrouter/model-compare/price",
          files: ["/a/builder.md", "/a/opencode.json"],
          at: "2026-01-01T00:00:00.000Z",
        },
      ]),
    );
    expect(text).toContain("Applied changes (1)");
    expect(text).toContain("Set 2 row(s)");
    expect(text).toContain("/a/builder.md");
  });

  it("is silent with no changes", () => {
    expect(formatSummary([])).toBe("");
    const writes: string[] = [];
    printSummary([], (text) => writes.push(text));
    expect(writes).toEqual([]);
  });
});
