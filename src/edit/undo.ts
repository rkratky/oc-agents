import { diffChars } from "diff";

export type Patch = { offset: number; before: string; after: string };

export function createPatches(before: string, after: string): Patch[] {
  const parts = diffChars(before, after);
  const patches: Patch[] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  let removed = "";
  let added = "";
  let afterStart = 0;
  const flush = () => {
    if (removed.length === 0 && added.length === 0) return;
    patches.push({ offset: afterStart, before: removed, after: added });
    removed = "";
    added = "";
  };
  for (const part of parts) {
    if (part.removed) {
      if (removed.length === 0 && added.length === 0) afterStart = afterIndex;
      removed += part.value;
      beforeIndex += part.value.length;
    } else if (part.added) {
      if (removed.length === 0 && added.length === 0) afterStart = afterIndex;
      added += part.value;
      afterIndex += part.value.length;
    } else {
      flush();
      beforeIndex += part.value.length;
      afterIndex += part.value.length;
    }
  }
  flush();
  return patches;
}

export function applyInversePatches(after: string, patches: Patch[]): string {
  let text = after;
  for (const patch of [...patches].sort((a, b) => b.offset - a.offset)) {
    const current = text.slice(patch.offset, patch.offset + patch.after.length);
    if (patch.after.length > 0 && current !== patch.after) {
      throw new Error(`undo patch does not match at offset ${patch.offset}`);
    }
    text =
      text.slice(0, patch.offset) + patch.before + text.slice(patch.offset + patch.after.length);
  }
  return text;
}
