import type { ChangeSummary } from "../app.js";
import { type ColorRole, type Palette, sgrForRole } from "../theme.js";

const RESET = "\x1b[0m";

function paint(
  text: string,
  palette: Palette,
  depth: number,
  role: ColorRole,
  options: { bold?: boolean; italic?: boolean } = {},
): string {
  const prefix = sgrForRole(palette, role, depth, options);
  return prefix === "" ? text : `${prefix}${text}${RESET}`;
}

export function formatSummary(history: ChangeSummary[], palette: Palette, depth: number): string {
  if (history.length === 0) return "";
  const lines = [
    `\n${paint("Applied changes", palette, depth, "body", { bold: true })} ${paint(
      `(${history.length})`,
      palette,
      depth,
      "muted",
    )}`,
  ];
  history.forEach((change, index) => {
    lines.push(
      `  ${paint(`${index + 1}.`, palette, depth, "accent")} ${paint(
        change.summary,
        palette,
        depth,
        "body",
        { bold: true },
      )}`,
    );
    for (const file of change.files) {
      lines.push(`     ${paint(file, palette, depth, "muted")}`);
    }
  });
  return `${lines.join("\n")}\n`;
}

export function printSummary(
  history: ChangeSummary[],
  palette: Palette,
  depth: number,
  write: (text: string) => void = (text) => process.stdout.write(text),
): void {
  const text = formatSummary(history, palette, depth);
  if (text) write(text);
}
