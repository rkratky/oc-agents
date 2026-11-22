import type { Source } from "../discovery/sources.js";

export type SecretWarning = {
  file: string | null;
  realpath: string | null;
  keyPath: string;
  value: string;
};

const SECRET_KEY =
  /(token|secret|password|passwd|api[_-]?key|apikey|credential|authorization|private[_-]?key|access[_-]?key)/i;
const PLACEHOLDER = /\{(env|file):|\$\{|<[^>]*>|^(changeme|example|redacted)$/i;

export function findLiteralSecrets(sources: Source[]): SecretWarning[] {
  const found: SecretWarning[] = [];
  for (const source of sources) {
    if (source.kind === "markdown") {
      walk(source.markdown.fields, "", source.path, source.realpath, found);
    } else if (source.json.value && typeof source.json.value === "object") {
      walk(source.json.value, "", source.path, source.realpath, found);
    }
  }
  return found;
}

function walk(
  value: unknown,
  path: string,
  file: string | null,
  realpath: string | null,
  out: SecretWarning[],
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${path}[${index}]`, file, realpath, out));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const keyPath = path ? `${path}.${key}` : key;
    if (typeof child === "string" && SECRET_KEY.test(key)) {
      const trimmed = child.trim();
      if (trimmed.length >= 8 && !PLACEHOLDER.test(trimmed)) {
        out.push({ file, realpath, keyPath, value: child });
      }
    }
    walk(child, keyPath, file, realpath, out);
  }
}

export function secretWarningText(warning: SecretWarning): string {
  return `literal-secret: ${warning.file ?? "env content"} (${warning.keyPath})`;
}

export function collectSecretValues(sources: Source[]): string[] {
  return [...new Set(findLiteralSecrets(sources).map((warning) => warning.value))]
    .filter((value) => value.length >= 8)
    .sort((a, b) => b.length - a.length);
}

export function redactText(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) result = result.split(secret).join("[redacted]");
  return result;
}

export function sanitizeDisplay(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}
