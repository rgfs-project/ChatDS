import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const TMP_RE = /^\..+\.[0-9a-f]{8}\.tmp$/;

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function fsyncDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return; // Directory fsync is not supported on Windows.
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(dir, 'r');
    await handle.sync();
  } catch {
    // Best effort: some filesystems refuse directory fsync.
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * Durable atomic write: temp file in the same directory -> fsync -> rename -> fsync parent.
 * Readers never observe a partially written file.
 */
export async function atomicWriteFile(
  filePath: string,
  data: string | Uint8Array,
  mode = 0o600,
): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDir(dir);
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${randomBytes(4).toString('hex')}.tmp`,
  );
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tmpPath, 'wx', mode);
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(tmpPath, filePath);
    await fsyncDir(dir);
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readFileOrNull(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  const raw = await readFileOrNull(filePath);
  if (raw === null) return null;
  return JSON.parse(raw) as T;
}

export async function listDirEntries(dir: string): Promise<import('node:fs').Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Removes only temp files matching our atomic-write naming pattern. */
export async function cleanupTempFiles(dir: string, olderThan: Date): Promise<number> {
  let removed = 0;
  for (const entry of await listDirEntries(dir)) {
    if (!entry.isFile() || !TMP_RE.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    try {
      const stat = await fs.stat(full);
      if (stat.mtime < olderThan) {
        await fs.rm(full, { force: true });
        removed += 1;
      }
    } catch {
      // Ignore files that disappear while scanning.
    }
  }
  return removed;
}

export async function removeDirSafe(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
}

export async function moveFile(from: string, to: string): Promise<void> {
  await ensureDir(path.dirname(to));
  await fs.rename(from, to);
}
