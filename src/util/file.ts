import { lstat, readFile, realpath, stat } from "node:fs/promises";

export const MAX_FILE_BYTES = 1_048_576;

export type StrictRead = { text: string; realpath: string; mode: number; size: number };

export async function readTextStrict(file: string): Promise<StrictRead> {
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`not a regular file: ${file}`);
  if (info.size > MAX_FILE_BYTES) throw new Error(`file is too large: ${file}`);
  const real = await realpath(file);
  const buffer = await readFile(real);
  if (buffer.length !== info.size) throw new Error(`file changed while reading: ${file}`);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  return { text, realpath: real, mode: info.mode & 0o777, size: info.size };
}

export async function assertRegularTarget(file: string): Promise<void> {
  const info = await lstat(file);
  if (info.isSymbolicLink()) throw new Error(`target is a symlink: ${file}`);
  if (!info.isFile()) throw new Error(`target is not a regular file: ${file}`);
  if (info.size > MAX_FILE_BYTES) throw new Error(`target is too large: ${file}`);
}
