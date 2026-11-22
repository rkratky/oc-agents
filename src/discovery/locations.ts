import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type Env = Record<string, string | undefined>;

export type LocationInfo = {
  location: string;
  home: string;
  globalDir: string;
  projectRoot: string | null;
  projectDetected: boolean;
  homeWide: boolean;
  systemDir: string;
};

export function resolveGlobalConfigDir(env: Env, cwd: string): string {
  const home = env.HOME ?? os.homedir();
  const explicit = env.OPENCODE_CONFIG_DIR;
  if (explicit && explicit.length > 0) {
    return path.resolve(cwd, explicit);
  }
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg && xdg.length > 0) {
    return path.join(path.resolve(cwd, xdg), "opencode");
  }
  return path.join(home, ".config", "opencode");
}

export function resolveSystemConfigDir(env: Env): string {
  if (process.platform === "darwin") {
    return "/Library/Application Support/opencode";
  }
  return "/etc/opencode";
}

export function getLocationInfo(location: string, env: Env = process.env): LocationInfo {
  const home = path.resolve(env.HOME ?? os.homedir());
  const rawLocation = path.resolve(location);
  const resolved = safeReal(resolvedOr(rawLocation));
  const rawGlobal = resolveGlobalConfigDir(env, rawLocation);
  const globalDir = safeReal(rawGlobal);
  const systemDir = resolveSystemConfigDir(env);
  const root = findProjectRoot(resolved, env, globalDir);
  const projectDetected = root !== null && root !== globalDir;
  return {
    location: resolved,
    home,
    globalDir,
    projectRoot: projectDetected ? root : null,
    projectDetected,
    homeWide: root === home,
    systemDir,
  };
}

export function findProjectRoot(
  location: string,
  env: Env = process.env,
  globalDir?: string,
): string | null {
  const global = path.resolve(globalDir ?? resolveGlobalConfigDir(env, location));
  if (isWithin(global, location)) return null;
  try {
    const output = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: location,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (output.length > 0) {
      const root = path.resolve(output);
      return root === global ? null : root;
    }
  } catch {
    // fall through to filesystem markers
  }
  let current = location;
  while (true) {
    if (current === global) return null;
    const git = path.join(current, ".git");
    if (existsSync(git)) {
      try {
        if (statSync(git).isDirectory() || statSync(git).isFile()) return current;
      } catch {
        // ignore
      }
    }
    if (
      existsSync(path.join(current, "opencode.json")) ||
      existsSync(path.join(current, "opencode.jsonc"))
    ) {
      return current;
    }
    if (existsSync(path.join(current, ".opencode"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function safeReal(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

function resolvedOr(file: string): string {
  return path.resolve(file);
}

export function ancestorDirs(from: string): string[] {
  const dirs: string[] = [];
  let current = path.resolve(from);
  while (true) {
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs.reverse();
}

export function isWithin(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
