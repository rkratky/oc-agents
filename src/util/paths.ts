import os from "node:os";
import path from "node:path";

export type Env = Record<string, string | undefined>;

export function stateDir(env: Env = process.env): string {
  const home = env.HOME ?? os.homedir();
  const xdg = env.XDG_STATE_HOME;
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, "oc-agents");
  return path.join(home, ".local", "state", "oc-agents");
}

export function cacheDir(env: Env = process.env): string {
  const home = env.HOME ?? os.homedir();
  const xdg = env.XDG_CACHE_HOME;
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, "oc-agents");
  return path.join(home, ".cache", "oc-agents");
}
