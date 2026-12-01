import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { readTextStrict } from "../util/file.js";
import { sha256 } from "../util/hash.js";
import { acquireLock } from "../util/lock.js";
import type { EditPlan, FileEdit } from "./types.js";
import { applyInversePatches, createPatches, type Patch } from "./undo.js";

export type JournalFile = {
  path: string;
  realpath: string;
  beforeSha256: string | null;
  afterSha256: string;
  created: boolean;
  mode: number;
  targetDir: string;
  tempPath: string;
  patches: Patch[];
};

export type Journal = {
  version: 1;
  id: string;
  createdAt: string;
  status: "pending" | "applied" | "undone";
  summary: string;
  files: JournalFile[];
};

export type ApplyResult = { journalPath: string; journal: Journal };

export async function applyPlan(
  plan: EditPlan,
  options: { stateDir: string; lock?: boolean },
): Promise<ApplyResult> {
  await mkdir(path.join(options.stateDir, "undo"), { recursive: true, mode: 0o700 });
  const lock = options.lock === false ? null : await acquireLock(options.stateDir);
  try {
    await recoverPending(options.stateDir);
    const journal = await buildJournal(plan, options.stateDir);
    const journalPath = await writeJournal(options.stateDir, journal);
    const temps: Array<{ file: FileEdit; tempPath: string }> = [];
    try {
      for (const file of plan.files) {
        const tempPath = file.tempPath || tempPathFor(file.realpath);
        file.tempPath = tempPath;
        file.targetDir = path.dirname(file.realpath);
        await mkdir(file.targetDir, { recursive: true });
        const handle = await open(tempPath, "wx", 0o600);
        try {
          await handle.writeFile(file.after, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        temps.push({ file, tempPath });
      }
      for (const { file, tempPath } of temps) {
        if (file.created) {
          if (await exists(file.realpath))
            throw new Error(`target already exists: ${file.realpath}`);
          await linkNoReplace(tempPath, file.realpath);
          await unlink(tempPath);
        } else {
          const current = await readTextStrict(file.realpath);
          if (sha256(current.text) !== file.beforeSha256) {
            throw new Error(`file changed on disk: ${file.realpath}`);
          }
          await rename(tempPath, file.realpath);
        }
        await chmod(file.realpath, file.mode).catch(() => undefined);
        file.applied = true;
      }
      for (const file of plan.files) await fsyncDir(file.targetDir);
      journal.status = "applied";
      await writeJournal(options.stateDir, journal);
      return { journalPath, journal };
    } catch (error) {
      await rollback(temps.map(({ file, tempPath }) => ({ file, tempPath })));
      throw error;
    }
  } finally {
    await lock?.release();
  }
}

export async function recoverPending(stateDir: string): Promise<number> {
  await mkdir(path.join(stateDir, "undo"), { recursive: true, mode: 0o700 });
  const entries = await readdir(path.join(stateDir, "undo"));
  let recovered = 0;
  for (const name of entries.filter((entry) => entry.endsWith(".json"))) {
    const file = path.join(stateDir, "undo", name);
    const journal = JSON.parse(await readFile(file, "utf8")) as Journal;
    if (journal.status !== "pending") continue;
    for (const entry of journal.files) {
      if (entry.tempPath) await unlink(entry.tempPath).catch(() => undefined);
      if (entry.created) {
        if (!(await exists(entry.realpath))) continue;
        const current = (await readTextStrict(entry.realpath)).text;
        if (sha256(current) !== entry.afterSha256) {
          throw new Error(`pending recovery conflict: ${entry.realpath}`);
        }
        await unlink(entry.realpath);
        continue;
      }
      const current = (await readTextStrict(entry.realpath)).text;
      const hash = sha256(current);
      if (hash === entry.beforeSha256) continue;
      if (hash !== entry.afterSha256) {
        throw new Error(`pending recovery conflict: ${entry.realpath}`);
      }
      await writeAtomic(entry.realpath, applyInversePatches(current, entry.patches), entry.mode);
    }
    journal.status = "undone";
    await writeJournal(stateDir, journal);
    recovered++;
  }
  return recovered;
}

export async function undoLast(
  stateDir: string,
): Promise<{ restored: number; skipped: number } | null> {
  await mkdir(path.join(stateDir, "undo"), { recursive: true, mode: 0o700 });
  const lock = await acquireLock(stateDir);
  try {
    const entries = await readdir(path.join(stateDir, "undo"));
    const journals = entries
      .filter((name) => name.endsWith(".json"))
      .sort()
      .reverse();
    for (const name of journals) {
      const file = path.join(stateDir, "undo", name);
      const journal = JSON.parse(await readFile(file, "utf8")) as Journal;
      if (journal.status !== "applied") continue;
      let restored = 0;
      let skipped = 0;
      for (const entry of journal.files) {
        if (entry.created) {
          if (!(await exists(entry.realpath))) {
            skipped++;
            continue;
          }
          const current = (await readTextStrict(entry.realpath)).text;
          if (sha256(current) !== entry.afterSha256) {
            throw new Error(`undo conflict: ${entry.realpath} changed since apply`);
          }
          await unlink(entry.realpath);
          restored++;
          continue;
        }
        const current = (await readTextStrict(entry.realpath)).text;
        const hash = sha256(current);
        if (hash === entry.beforeSha256) {
          skipped++;
          continue;
        }
        if (hash !== entry.afterSha256) {
          throw new Error(`undo conflict: ${entry.realpath} changed since apply`);
        }
        const previous = applyInversePatches(current, entry.patches);
        await writeAtomic(entry.realpath, previous, entry.mode);
        restored++;
      }
      journal.status = "undone";
      await writeJournal(stateDir, journal);
      return { restored, skipped };
    }
    return null;
  } finally {
    await lock.release();
  }
}

async function buildJournal(plan: EditPlan, stateDir: string): Promise<Journal> {
  const files: JournalFile[] = [];
  for (const file of plan.files) {
    const targetDir = path.dirname(file.realpath);
    const tempPath = file.tempPath || tempPathFor(file.realpath);
    file.targetDir = targetDir;
    file.tempPath = tempPath;
    const before = file.created ? "" : (await readTextStrict(file.realpath)).text;
    if (!file.created && file.beforeSha256 && sha256(before) !== file.beforeSha256) {
      throw new Error(`file changed on disk: ${file.realpath}`);
    }
    if (file.created && (await exists(file.realpath))) {
      throw new Error(`target already exists: ${file.realpath}`);
    }
    files.push({
      path: file.path,
      realpath: file.realpath,
      beforeSha256: file.created ? null : sha256(before),
      afterSha256: sha256(file.after),
      created: file.created,
      mode: file.mode,
      targetDir,
      tempPath,
      patches: file.created ? [] : createPatches(before, file.after),
    });
  }
  return {
    version: 1,
    id: randomBytes(6).toString("hex"),
    createdAt: new Date().toISOString(),
    status: "pending",
    summary: plan.summary,
    files,
  };
}

async function writeJournal(stateDir: string, journal: Journal): Promise<string> {
  const dir = path.join(stateDir, "undo");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${journal.createdAt.replace(/[:.]/g, "-")}-${journal.id}.json`);
  const temp = `${file}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(journal, null, 2), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
  await fsyncDir(dir);
  return file;
}

async function rollback(files: Array<{ file: FileEdit; tempPath: string }>): Promise<void> {
  for (const { file, tempPath } of files.reverse()) {
    if (file.applied) {
      if (file.created) {
        await unlink(file.realpath).catch(() => undefined);
      } else if (file.beforeSha256) {
        await writeAtomic(file.realpath, file.before, file.mode).catch(() => undefined);
      }
    }
    await unlink(tempPath).catch(() => undefined);
  }
}

async function linkNoReplace(temp: string, target: string): Promise<void> {
  try {
    await link(temp, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`target already exists: ${target}`);
    }
    throw error;
  }
}

async function writeAtomic(file: string, text: string, mode: number): Promise<void> {
  const dir = path.dirname(file);
  const temp = tempPathFor(file);
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
  await chmod(file, mode).catch(() => undefined);
  await fsyncDir(dir);
}

function tempPathFor(file: string): string {
  return path.join(path.dirname(file), `.oc-agents-${randomBytes(6).toString("hex")}.tmp`);
}

async function fsyncDir(dir: string): Promise<void> {
  try {
    const handle = await open(dir, constants.O_RDONLY);
    await handle.sync();
    await handle.close();
  } catch {
    // best effort; some platforms do not allow directory fsync
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
}
