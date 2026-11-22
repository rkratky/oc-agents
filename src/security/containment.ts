import { realpathSync, statSync } from "node:fs";
import { isWithin } from "../discovery/locations.js";

export type Origin =
  | { kind: "global-dir"; root: string }
  | { kind: "global-file"; file: string }
  | { kind: "env-config"; file: string }
  | { kind: "env-content" }
  | { kind: "project-chain"; root: string }
  | { kind: "home-wide"; file: string }
  | { kind: "system"; root: string };

export type Check = { allowed: boolean; reason?: string; realpath?: string };

export function safeRealpath(file: string): string | null {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
}

export function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function isReadable(origin: Origin, file: string): Check {
  const real = safeRealpath(file);
  if (!real) return { allowed: false, reason: "file does not exist" };
  switch (origin.kind) {
    case "global-dir":
      return isWithin(safeRealpath(origin.root) ?? origin.root, real)
        ? { allowed: true, realpath: real }
        : { allowed: false, reason: "outside global config directory", realpath: real };
    case "global-file":
      return real === (safeRealpath(origin.file) ?? origin.file)
        ? { allowed: true, realpath: real }
        : { allowed: false, reason: "not the confirmed global file", realpath: real };
    case "env-config":
      return real === (safeRealpath(origin.file) ?? origin.file)
        ? { allowed: true, realpath: real }
        : { allowed: false, reason: "not the configured env file", realpath: real };
    case "env-content":
      return { allowed: false, reason: "env content has no file" };
    case "project-chain":
      return isWithin(safeRealpath(origin.root) ?? origin.root, real)
        ? { allowed: true, realpath: real }
        : { allowed: false, reason: "project symlink escapes the project", realpath: real };
    case "home-wide":
      return { allowed: true, realpath: real };
    case "system":
      return isWithin(safeRealpath(origin.root) ?? origin.root, real)
        ? { allowed: true, realpath: real }
        : { allowed: false, reason: "outside system config directory", realpath: real };
  }
}

export function isWritable(origin: Origin, file: string, confirmed = false): Check {
  const read = isReadable(origin, file);
  if (!read.allowed) return read;
  if (origin.kind === "env-config" || origin.kind === "env-content" || origin.kind === "system") {
    return { ...read, allowed: false, reason: "read-only source" };
  }
  if (origin.kind === "global-file" && !confirmed) {
    return { ...read, allowed: false, reason: "global file symlink needs confirmation" };
  }
  if (origin.kind === "home-wide" && !confirmed) {
    return { ...read, allowed: false, reason: "home-wide config needs confirmation" };
  }
  return read;
}
