import pc from "picocolors";
import type { ChangeSummary } from "../app.js";

export function formatSummary(history: ChangeSummary[]): string {
  if (history.length === 0) return "";
  const lines = [`\n${pc.bold("Applied changes")} ${pc.dim(`(${history.length})`)}`];
  history.forEach((change, index) => {
    lines.push(`  ${pc.cyan(`${index + 1}.`)} ${pc.bold(change.summary)}`);
    for (const file of change.files) lines.push(`     ${pc.dim(file)}`);
  });
  return `${lines.join("\n")}\n`;
}

export function printSummary(
  history: ChangeSummary[],
  write: (text: string) => void = (text) => process.stdout.write(text),
): void {
  const text = formatSummary(history);
  if (text) write(text);
}
