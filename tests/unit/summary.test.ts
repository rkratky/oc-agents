import { describe, expect, it } from "vitest";
import { formatSummary, printSummary } from "../../src/cli/summary.js";
import { DARK, PLAIN } from "../../src/theme.js";

const strip = (value: string): string => value.replace(/\u001b\[[0-9;]*m/g, "");

const history = [
  {
    summary: "Set 2 row(s) to openrouter/model-compare/price",
    model: "openrouter/model-compare/price",
    files: ["/a/builder.md", "/a/opencode.json"],
    at: "2026-01-01T00:00:00.000Z",
  },
];

describe("change summary", () => {
  it("formats applied changes with files", () => {
    const text = strip(formatSummary(history, PLAIN, 1));
    expect(text).toContain("Applied changes (1)");
    expect(text).toContain("Set 2 row(s)");
    expect(text).toContain("/a/builder.md");
  });

  it("is silent with no changes", () => {
    expect(formatSummary([], PLAIN, 1)).toBe("");
    const writes: string[] = [];
    printSummary([], PLAIN, 1, (text) => writes.push(text));
    expect(writes).toEqual([]);
  });

  it("paints roles in a detected theme", () => {
    const text = formatSummary(history, DARK, 24);
    expect(text).toContain("\x1b[38;2;88;166;255m1.\x1b[0m");
    expect(text).toContain("\x1b[38;2;139;148;158m/a/builder.md\x1b[0m");
  });

  it("emits no styling in plain", () => {
    expect(formatSummary(history, PLAIN, 24)).not.toContain("\x1b[");
  });
});
