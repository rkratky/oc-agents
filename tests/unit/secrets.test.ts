import { describe, expect, it } from "vitest";
import type { Source } from "../../src/discovery/sources.js";
import {
  collectSecretValues,
  findLiteralSecrets,
  redactText,
  sanitizeDisplay,
  secretWarningText,
} from "../../src/security/secrets.js";

const source = {
  kind: "config",
  path: "/tmp/opencode.json",
  realpath: "/tmp/opencode.json",
  scope: "global",
  precedence: 0,
  readOnly: false,
  ignored: false,
  homeWide: false,
  text: "",
  json: {
    value: {
      model: "openrouter/a/b",
      mcp: { servers: { gitlab: { environment: { GITLAB_TOKEN: "SUPERSECRET123" } } } },
      safe: { token: "{env:TOKEN}" },
    },
    errors: [],
    duplicateKeys: [],
    hasBom: false,
    text: "",
  },
} as unknown as Source;

describe("literal secrets", () => {
  it("finds a literal credential by key path and ignores templates", () => {
    const warnings = findLiteralSecrets([source]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.keyPath).toBe("mcp.servers.gitlab.environment.GITLAB_TOKEN");
    expect(warnings[0]?.value).toBe("SUPERSECRET123");
    expect(secretWarningText(warnings[0]!)).toContain("/tmp/opencode.json");
    expect(secretWarningText(warnings[0]!)).not.toContain("SUPERSECRET123");
  });

  it("redacts secret values from a diff", () => {
    const secrets = collectSecretValues([source]);
    expect(redactText("-a: SUPERSECRET123\n+b: SUPERSECRET123", secrets)).not.toContain(
      "SUPERSECRET123",
    );
  });

  it("strips ANSI and control characters from display strings", () => {
    expect(sanitizeDisplay("\u001b[31mevil\u001b[0m\nname")).toBe("evilname");
  });
});
