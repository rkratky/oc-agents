import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  classifyBackground,
  contrastRatio,
  DARK,
  LIGHT,
  MONO,
  PLAIN,
  paletteMeetsContrast,
  parseColorFgbg,
  parseOsc11,
  queryOsc11,
  resolveTheme,
  roleColor,
  roleProps,
  sgrForRole,
} from "../../src/theme.js";

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };
const MID_GRAY = { r: 192, g: 192, b: 192 };

describe("parseOsc11", () => {
  it("parses 4-digit channels with ST", () => {
    expect(parseOsc11("\x1b]11;rgb:f4f4/f4f4/f3f3\x1b\\")).toEqual({ r: 244, g: 244, b: 243 });
  });

  it("parses 2-digit channels with BEL", () => {
    expect(parseOsc11("\x1b]11;rgb:fa/fa/fa\x07")).toEqual({ r: 250, g: 250, b: 250 });
  });

  it("ignores unrelated text", () => {
    expect(parseOsc11("hello")).toBeNull();
  });

  it("parses a reply split across chunks", () => {
    expect(parseOsc11("\x1b]11;rgb:12/34")).toBeNull();
    expect(parseOsc11("\x1b]11;rgb:12/34/56")).toBeNull();
    expect(parseOsc11("\x1b]11;rgb:12/34/56\x07")).toEqual({ r: 18, g: 52, b: 86 });
  });

  it("rejects a reply without ST or BEL", () => {
    expect(parseOsc11("\x1b]11;rgb:f4f4/f4f4/f3f3")).toBeNull();
  });
});

describe("classifyBackground", () => {
  it("classifies white as light", () => {
    expect(classifyBackground(WHITE)).toBe("light");
  });

  it("classifies black as dark", () => {
    expect(classifyBackground(BLACK)).toBe("dark");
  });

  it("classifies Konsole's light gray as light", () => {
    expect(classifyBackground({ r: 0xf4, g: 0xf4, b: 0xf3 })).toBe("light");
  });
});

describe("parseColorFgbg", () => {
  it("reads dark from 15;0", () => {
    expect(parseColorFgbg("15;0")).toBe("dark");
  });

  it("reads light from 0;15", () => {
    expect(parseColorFgbg("0;15")).toBe("light");
  });

  it("reads the last field of urxvt's three-field form", () => {
    expect(parseColorFgbg("0;default;15")).toBe("light");
  });

  it("returns null for an unknown value", () => {
    expect(parseColorFgbg("bogus")).toBeNull();
    expect(parseColorFgbg(undefined)).toBeNull();
  });
});

describe("contrast", () => {
  it("gives white on black the maximum ratio", () => {
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 0);
  });

  it("accepts the dark palette on a dark gray", () => {
    expect(paletteMeetsContrast(DARK, { r: 0x23, g: 0x26, b: 0x29 })).toBe(true);
  });

  it("accepts the light palette on Konsole's light background", () => {
    expect(paletteMeetsContrast(LIGHT, { r: 0xf4, g: 0xf4, b: 0xf3 })).toBe(true);
  });

  it("rejects the light palette on mid gray", () => {
    expect(paletteMeetsContrast(LIGHT, MID_GRAY)).toBe(false);
  });
});

describe("resolveTheme", () => {
  const never = vi.fn(async () => null);

  it("lets an explicit theme win without querying", async () => {
    const result = await resolveTheme({ theme: "dark", env: {}, depth: 24, query: never });
    expect(result.palette).toBe(DARK);
    expect(never).not.toHaveBeenCalled();
  });

  it("lets OC_THEME win without querying", async () => {
    const result = await resolveTheme({
      theme: "auto",
      env: { OC_THEME: "light" },
      depth: 24,
      query: never,
    });
    expect(result.palette).toBe(LIGHT);
    expect(never).not.toHaveBeenCalled();
  });

  it("uses plain when color is disabled", async () => {
    expect(
      (await resolveTheme({ theme: "auto", noColor: true, env: {}, depth: 24, query: never }))
        .palette,
    ).toBe(PLAIN);
    expect(
      (await resolveTheme({ theme: "auto", env: { NO_COLOR: "1" }, depth: 24, query: never }))
        .palette,
    ).toBe(PLAIN);
  });

  it("uses plain at depth 1", async () => {
    expect((await resolveTheme({ theme: "auto", env: {}, depth: 1, query: never })).palette).toBe(
      PLAIN,
    );
  });

  it("uses plain for FORCE_COLOR=0", async () => {
    expect(
      (
        await resolveTheme({
          theme: "dark",
          env: { FORCE_COLOR: "0", COLORFGBG: "15;0" },
          depth: 24,
          query: never,
        })
      ).palette,
    ).toBe(PLAIN);
  });

  it("uses mono below 256 colors without querying", async () => {
    const result = await resolveTheme({ theme: "auto", env: {}, depth: 4, query: never });
    expect(result.palette).toBe(MONO);
    expect(never).not.toHaveBeenCalled();
  });

  it("uses the light palette for a light OSC reply", async () => {
    const result = await resolveTheme({
      theme: "auto",
      env: {},
      depth: 24,
      query: async () => WHITE,
    });
    expect(result.palette).toBe(LIGHT);
    expect(result.background).toEqual(WHITE);
  });

  it("uses the dark palette for a dark OSC reply", async () => {
    const result = await resolveTheme({
      theme: "auto",
      env: {},
      depth: 24,
      query: async () => BLACK,
    });
    expect(result.palette).toBe(DARK);
  });

  it("falls back to mono on a mid-gray OSC reply", async () => {
    const result = await resolveTheme({
      theme: "auto",
      env: {},
      depth: 24,
      query: async () => MID_GRAY,
    });
    expect(result.palette).toBe(MONO);
  });

  it("does not let an explicit theme be blocked by the contrast guard", async () => {
    const result = await resolveTheme({
      theme: "light",
      env: {},
      depth: 24,
      query: async () => MID_GRAY,
    });
    expect(result.palette).toBe(LIGHT);
  });

  it("uses COLORFGBG when OSC gets no reply", async () => {
    const result = await resolveTheme({
      theme: "auto",
      env: { COLORFGBG: "0;15" },
      depth: 24,
      query: never,
    });
    expect(result.palette).toBe(LIGHT);
  });

  it("falls back to mono when nothing answers", async () => {
    const result = await resolveTheme({ theme: "auto", env: {}, depth: 24, query: never });
    expect(result.palette).toBe(MONO);
  });
});

describe("role helpers", () => {
  it("returns truecolor at depth 24", () => {
    expect(roleColor(DARK, "accent", 24)).toBe("#58a6ff");
  });

  it("returns the shared 256 index at depth 8", () => {
    expect(roleColor(DARK, "accent", 8)).toBe("ansi256(75)");
    expect(roleColor(LIGHT, "accent", 8)).toBe("ansi256(26)");
  });

  it("returns no color at depth 4, 1, mono, or plain", () => {
    expect(roleColor(DARK, "accent", 4)).toBeUndefined();
    expect(roleColor(DARK, "accent", 1)).toBeUndefined();
    expect(roleColor(MONO, "accent", 24)).toBeUndefined();
    expect(roleColor(PLAIN, "accent", 24)).toBeUndefined();
  });

  it("adds color and explicit attributes in a detected theme", () => {
    expect(roleProps(DARK, "accent", 24, { bold: true })).toEqual({
      color: "#58a6ff",
      bold: true,
    });
    expect(roleProps(DARK, "muted", 24)).toEqual({ color: "#8b949e" });
  });

  it("uses mono attributes below 256 colors", () => {
    expect(roleProps(LIGHT, "accent", 4)).toEqual({ bold: true });
    expect(roleProps(LIGHT, "muted", 4)).toEqual({ italic: true });
    expect(roleProps(LIGHT, "danger", 4)).toEqual({ bold: true, italic: true });
  });

  it("honors an explicit attribute override in mono", () => {
    expect(roleProps(MONO, "accent", 8, { bold: false })).toEqual({ bold: false });
  });

  it("emits nothing at depth 1 or in plain", () => {
    expect(roleProps(DARK, "accent", 1)).toEqual({});
    expect(roleProps(PLAIN, "accent", 24)).toEqual({});
  });

  it("builds SGR for truecolor, 256, mono, and plain", () => {
    expect(sgrForRole(DARK, "accent", 24, { bold: true })).toBe("\x1b[1;38;2;88;166;255m");
    expect(sgrForRole(DARK, "accent", 8, { bold: true })).toBe("\x1b[1;38;5;75m");
    expect(sgrForRole(MONO, "danger", 8)).toBe("\x1b[1;3m");
    expect(sgrForRole(PLAIN, "accent", 24, { bold: true })).toBe("");
  });
});

describe("queryOsc11", () => {
  type FakeStdin = EventEmitter & {
    isTTY: boolean;
    isRaw: boolean;
    setRawMode: (mode: boolean) => void;
    resume: () => void;
    pause: () => void;
  };

  function fakeStdin(): {
    stream: FakeStdin;
    raw: boolean[];
    paused: () => number;
  } {
    const stream = new EventEmitter() as FakeStdin;
    stream.isTTY = true;
    stream.isRaw = false;
    const raw: boolean[] = [];
    stream.setRawMode = (mode) => {
      raw.push(mode);
      stream.isRaw = mode;
    };
    stream.resume = () => {};
    let paused = 0;
    stream.pause = () => {
      paused += 1;
    };
    return { stream, raw, paused: () => paused };
  }

  function fakeStdout(throwOnWrite = false): NodeJS.WriteStream {
    return {
      isTTY: true,
      write: () => {
        if (throwOnWrite) throw new Error("write failed");
        return true;
      },
    } as unknown as NodeJS.WriteStream;
  }

  const stdin = (stream: FakeStdin): NodeJS.ReadStream => stream as unknown as NodeJS.ReadStream;

  it("parses a reply split across chunks and restores raw mode", async () => {
    const { stream, raw, paused } = fakeStdin();
    const pending = queryOsc11({
      stdin: stdin(stream),
      stdout: fakeStdout(),
      timeoutMs: 100,
    });
    stream.emit("data", Buffer.from("\x1b]11;rgb:f4f4/f4f4/f3"));
    stream.emit("data", Buffer.from("f3\x1b\\"));
    await expect(pending).resolves.toEqual({ r: 244, g: 244, b: 243 });
    expect(raw).toEqual([true, false]);
    expect(paused()).toBe(1);
  });

  it("returns null for a reply without a terminator", async () => {
    const { stream, raw } = fakeStdin();
    const pending = queryOsc11({
      stdin: stdin(stream),
      stdout: fakeStdout(),
      timeoutMs: 20,
    });
    stream.emit("data", Buffer.from("\x1b]11;rgb:f4f4/f4f4/f3f3"));
    await expect(pending).resolves.toBeNull();
    expect(raw).toEqual([true, false]);
  });

  it("restores raw mode when the query write throws", async () => {
    const { stream, raw, paused } = fakeStdin();
    await expect(
      queryOsc11({
        stdin: stdin(stream),
        stdout: fakeStdout(true),
        timeoutMs: 20,
      }),
    ).resolves.toBeNull();
    expect(raw).toEqual([true, false]);
    expect(paused()).toBe(1);
  });
});
