import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyPlan, recoverPending, undoLast } from "../../src/edit/transaction.js";
import type { EditPlan, FileEdit } from "../../src/edit/types.js";
import { createPatches } from "../../src/edit/undo.js";
import { sha256 } from "../../src/util/hash.js";
import { acquireLock } from "../../src/util/lock.js";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oc-agents-tx-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fileEdit(file: string, before: string, after: string, created = false): FileEdit {
  return {
    path: file,
    realpath: file,
    before,
    after,
    beforeSha256: created ? null : sha256(before),
    afterSha256: sha256(after),
    mode: 0o644,
    targetDir: path.dirname(file),
    tempPath: "",
    created,
    applied: false,
    createdDirs: [],
    createdEntries: [],
    changes: [],
  };
}

function plan(files: FileEdit[]): EditPlan {
  return { summary: "test", model: {} as EditPlan["model"], files, warnings: [], skipped: [] };
}

describe("applyPlan/undoLast", () => {
  it("applies and undoes an existing file exactly", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    const file = path.join(root, "builder.md");
    const before = "---\nmodel: openrouter/old/model\n---\nBody\n";
    const after = "---\nmodel: openrouter/model-compare/price\n---\nBody\n";
    await writeFile(file, before);
    await applyPlan(plan([fileEdit(file, before, after)]), { stateDir: state });
    expect(await readFile(file, "utf8")).toBe(after);
    expect(await undoLast(state)).toEqual({ restored: 1, skipped: 0 });
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("creates and deletes a file", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    const file = path.join(root, "opencode.json");
    const after = '{"agents":{"x":{"model":"openrouter/a/b"}}}\n';
    await applyPlan(plan([fileEdit(file, "", after, true)]), { stateDir: state });
    expect(await readFile(file, "utf8")).toBe(after);
    await undoLast(state);
    await expect(readFile(file, "utf8")).rejects.toThrow();
  });

  it("refuses to overwrite a created target that appeared", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    const file = path.join(root, "opencode.json");
    await writeFile(file, "{}\n");
    await expect(
      applyPlan(plan([fileEdit(file, "", '{"agents":{}}\n', true)]), { stateDir: state }),
    ).rejects.toThrow(/already exists/);
  });

  it("undoes multiple patches in one file", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    const file = path.join(root, "opencode.json");
    const before =
      '{"agents":{"a":{"model":"openrouter/a/one"},"b":{"model":"openrouter/b/two"}}}\n';
    const after =
      '{"agents":{"a":{"model":"openrouter/a/three"},"b":{"model":"openrouter/b/four"}}}\n';
    await writeFile(file, before);
    await applyPlan(plan([fileEdit(file, before, after)]), { stateDir: state });
    await undoLast(state);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("refuses undo after an external edit", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    const file = path.join(root, "builder.md");
    const before = "---\nmodel: openrouter/old/model\n---\n";
    const after = "---\nmodel: openrouter/model-compare/price\n---\n";
    await writeFile(file, before);
    await applyPlan(plan([fileEdit(file, before, after)]), { stateDir: state });
    await writeFile(file, `${after}\nchanged\n`);
    await expect(undoLast(state)).rejects.toThrow(/conflict/);
  });

  it("recovers a pending journal", async () => {
    const root = await tmp();
    const file = path.join(root, "builder.md");
    const before = "---\nmodel: openrouter/old/model\n---\n";
    const after = "---\nmodel: openrouter/model-compare/price\n---\n";
    await writeFile(file, after);
    const dir = path.join(root, "state", "undo");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "pending.json"),
      JSON.stringify({
        version: 1,
        id: "pending",
        createdAt: "2026-01-01T00:00:00.000Z",
        status: "pending",
        summary: "test",
        files: [
          {
            path: file,
            realpath: file,
            beforeSha256: sha256(before),
            afterSha256: sha256(after),
            created: false,
            mode: 0o644,
            targetDir: root,
            tempPath: path.join(root, ".oc-agents-test.tmp"),
            patches: createPatches(before, after),
          },
        ],
      }),
    );
    expect(await recoverPending(path.join(root, "state"))).toBe(1);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("recovers a stale lock from a dead pid", async () => {
    const root = await tmp();
    await writeFile(path.join(root, "lock"), JSON.stringify({ pid: 999999, host: "test" }));
    const lock = await acquireLock(root);
    await lock.release();
  });

  it("refuses a second lock", async () => {
    const root = await tmp();
    const lock = await acquireLock(root);
    await expect(acquireLock(root)).rejects.toThrow(/lock/);
    await lock.release();
  });

  it("acquires the lock before scanning undo journals", async () => {
    const root = await tmp();
    const state = path.join(root, "state");
    await mkdir(path.join(state, "undo"), { recursive: true });

    const lock = await acquireLock(state);
    await expect(undoLast(state)).rejects.toThrow(/lock/);
    await lock.release();

    const file = path.join(root, "builder.md");
    const v1 = "---\nmodel: openrouter/old/one\n---\n";
    const v2 = "---\nmodel: openrouter/old/two\n---\n";
    const v3 = "---\nmodel: openrouter/old/three\n---\n";
    await writeFile(file, v1);
    await applyPlan(plan([fileEdit(file, v1, v2)]), { stateDir: state });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await applyPlan(plan([fileEdit(file, v2, v3)]), { stateDir: state });

    const results = await Promise.allSettled([undoLast(state), undoLast(state)]);
    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<{ restored: number; skipped: number } | null> =>
        result.status === "fulfilled",
    );
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0]?.value).toEqual({ restored: 1, skipped: 0 });
    expect(await readFile(file, "utf8")).toBe(v2);
    expect(await undoLast(state)).toEqual({ restored: 1, skipped: 0 });
    expect(await readFile(file, "utf8")).toBe(v1);
  });
});
