import { createContext, useContext } from "react";

/**
 * Shared semantic palette with oc-sessions (Python). Keep the role names and
 * values in sync:
 * https://github.com/rkratky/oc-sessions/blob/main/oc-sessions
 */

export type ThemeName = "dark" | "light" | "mono" | "plain";

export type ColorRole = "body" | "muted" | "chrome" | "accent" | "success" | "warning" | "danger";

export type Rgb = { r: number; g: number; b: number };

export type Palette = {
  name: ThemeName;
  body?: string;
  muted?: string;
  chrome?: string;
  accent?: string;
  success?: string;
  warning?: string;
  danger?: string;
};

export type Theme = {
  palette: Palette;
  depth: number;
  background: Rgb | null;
};

export const DARK: Palette = {
  name: "dark",
  muted: "#8b949e",
  chrome: "#8b949e",
  accent: "#58a6ff",
  success: "#3fb950",
  warning: "#d29922",
  danger: "#ff7b72",
};

export const LIGHT: Palette = {
  name: "light",
  muted: "#57606a",
  chrome: "#57606a",
  accent: "#0969da",
  success: "#1a7f37",
  warning: "#966300",
  danger: "#cf222e",
};

export const MONO: Palette = { name: "mono" };
export const PLAIN: Palette = { name: "plain" };

/** xterm-256 indices; identical values to the Python implementation. */
const ANSI256: Record<"dark" | "light", Partial<Record<ColorRole, number>>> = {
  dark: { muted: 246, chrome: 246, accent: 75, success: 71, warning: 172, danger: 209 },
  light: { muted: 241, chrome: 241, accent: 26, success: 29, warning: 94, danger: 160 },
};

const COLORS = ["muted", "chrome", "accent", "success", "warning", "danger"] as const;

const MONO_ATTRS: Record<ColorRole, { bold?: boolean; italic?: boolean }> = {
  body: {},
  muted: { italic: true },
  chrome: {},
  accent: { bold: true },
  success: {},
  warning: { italic: true },
  danger: { bold: true, italic: true },
};

const OSC11 = /\x1b\]11;rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})(?:\x07|\x1b\\)/i;

function hexToRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number): number => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a);
  const second = luminance(b);
  const high = Math.max(first, second);
  const low = Math.min(first, second);
  return (high + 0.05) / (low + 0.05);
}

export function classifyBackground(rgb: Rgb): "dark" | "light" {
  return luminance(rgb) > 0.5 ? "light" : "dark";
}

export function paletteMeetsContrast(palette: Palette, background: Rgb): boolean {
  return COLORS.every((role) => {
    const hex = palette[role];
    return hex === undefined || contrastRatio(hexToRgb(hex), background) >= 4.5;
  });
}

export function parseOsc11(input: string): Rgb | null {
  const match = OSC11.exec(input);
  if (!match) return null;
  return {
    r: scaleChannel(match[1] ?? ""),
    g: scaleChannel(match[2] ?? ""),
    b: scaleChannel(match[3] ?? ""),
  };
}

function scaleChannel(value: string): number {
  const max = 16 ** value.length - 1;
  return Math.round((Number.parseInt(value, 16) / max) * 255);
}

export function parseColorFgbg(value: string | undefined): "dark" | "light" | null {
  if (!value) return null;
  const background = Number.parseInt(value.split(";").pop()?.trim() ?? "", 10);
  if (!Number.isFinite(background)) return null;
  return background === 7 || background >= 9 ? "light" : "dark";
}

type QueryOptions = {
  stdin?: NodeJS.ReadStream & {
    isRaw?: boolean;
    setRawMode?: (mode: boolean) => void;
  };
  stdout?: NodeJS.WriteStream;
  timeoutMs?: number;
};

export async function queryOsc11(options: QueryOptions = {}): Promise<Rgb | null> {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") return null;

  const wasRaw = Boolean(stdin.isRaw);
  try {
    stdin.setRawMode(true);
  } catch {
    return null;
  }

  return new Promise((resolve) => {
    let buffer = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;

    const finish = (value: Rgb | null): void => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      stdin.off("data", onData);
      if (!wasRaw) {
        try {
          stdin.setRawMode?.(false);
        } catch {
          // The stream may already be closing.
        }
      }
      stdin.pause();
      resolve(value);
    };

    const onData = (chunk: Buffer | string): void => {
      buffer += chunk.toString();
      if (buffer.length > 4096) {
        finish(null);
        return;
      }
      const rgb = parseOsc11(buffer);
      if (rgb) finish(rgb);
    };

    timer = setTimeout(() => finish(null), options.timeoutMs ?? 150);
    try {
      stdin.on("data", onData);
      stdin.resume();
      stdout.write("\x1b]11;?\x1b\\");
    } catch {
      finish(null);
    }
  });
}

type ResolveOptions = {
  theme?: string;
  noColor?: boolean;
  env?: NodeJS.ProcessEnv;
  depth?: number;
  query?: () => Promise<Rgb | null>;
};

export async function resolveTheme(options: ResolveOptions = {}): Promise<Theme> {
  const env = options.env ?? process.env;
  const depth = options.depth ?? 8;
  const noColor =
    options.noColor === true ||
    (env.NO_COLOR !== undefined && env.NO_COLOR !== "") ||
    env.FORCE_COLOR === "0";

  if (noColor || depth <= 1) {
    return { palette: PLAIN, depth, background: null };
  }

  const envTheme = env.OC_THEME;
  const explicit =
    options.theme === "dark" || options.theme === "light"
      ? options.theme
      : envTheme === "dark" || envTheme === "light"
        ? envTheme
        : null;
  if (explicit) {
    return { palette: explicit === "dark" ? DARK : LIGHT, depth, background: null };
  }

  if (depth >= 8) {
    const query = options.query ?? (() => queryOsc11());
    const background = await query();
    if (background) {
      const palette = classifyBackground(background) === "dark" ? DARK : LIGHT;
      const usable = paletteMeetsContrast(palette, background);
      return { palette: usable ? palette : MONO, depth, background };
    }
  }

  const fromFgbg = parseColorFgbg(env.COLORFGBG);
  if (fromFgbg) {
    return { palette: fromFgbg === "dark" ? DARK : LIGHT, depth, background: null };
  }

  return { palette: MONO, depth, background: null };
}

export function roleColor(palette: Palette, role: ColorRole, depth: number): string | undefined {
  if (palette.name === "mono" || palette.name === "plain" || depth <= 4) return undefined;
  const hex = palette[role];
  if (!hex) return undefined;
  if (depth >= 24) return hex;
  const index = ANSI256[palette.name]?.[role];
  return index === undefined ? undefined : `ansi256(${index})`;
}

export function roleProps(
  palette: Palette,
  role: ColorRole,
  depth: number,
  options: { bold?: boolean; italic?: boolean } = {},
): { color?: string; bold?: boolean; italic?: boolean } {
  if (palette.name === "plain" || depth <= 1) return {};
  const mono = palette.name === "mono" || depth < 8;
  const attributes = mono ? { ...MONO_ATTRS[role], ...options } : { ...options };
  const color = roleColor(palette, role, depth);
  return color === undefined ? attributes : { color, ...attributes };
}

export function sgrForRole(
  palette: Palette,
  role: ColorRole,
  depth: number,
  options: { bold?: boolean; italic?: boolean } = {},
): string {
  const props = roleProps(palette, role, depth, options);
  const codes: string[] = [];
  if (props.bold) codes.push("1");
  if (props.italic) codes.push("3");
  if (props.color?.startsWith("ansi256(")) {
    codes.push(`38;5;${props.color.slice(8, -1)}`);
  } else if (props.color?.startsWith("#")) {
    const { r, g, b } = hexToRgb(props.color);
    codes.push(`38;2;${r};${g};${b}`);
  }
  return codes.length === 0 ? "" : `\x1b[${codes.join(";")}m`;
}

export const ThemeContext = createContext<Theme>({
  palette: PLAIN,
  depth: 1,
  background: null,
});

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
