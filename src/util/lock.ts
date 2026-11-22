import { open, readFile, unlink } from "node:fs/promises";
import path from "node:path";

export type Lock = { path: string; release: () => Promise<void> };

export async function acquireLock(dir: string): Promise<Lock> {
  const file = path.join(dir, "lock");
  let handle;
  try {
    handle = await open(file, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const record = await readLock(file);
      try {
        const parsed = JSON.parse(record) as { pid?: number; host?: string };
        if (parsed.pid && !isAlive(parsed.pid)) {
          await unlink(file);
          return acquireLock(dir);
        }
        throw new Error(
          `another oc-agents instance holds the lock: ${file} (pid ${parsed.pid ?? "?"})`,
        );
      } catch (readError) {
        if (readError instanceof SyntaxError) {
          throw new Error(`another oc-agents instance holds the lock: ${file}`);
        }
        throw readError;
      }
    }
    throw error;
  }
  await handle.writeFile(
    JSON.stringify({
      pid: process.pid,
      host: process.env.HOSTNAME ?? "",
      at: new Date().toISOString(),
    }),
  );
  await handle.close();
  return {
    path: file,
    release: async () => {
      try {
        await unlink(file);
      } catch {
        // already gone
      }
    },
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export async function readLock(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return "";
  }
}
