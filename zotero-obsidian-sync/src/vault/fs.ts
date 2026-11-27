/**
 * Filesystem helpers on top of IOUtils/PathUtils (Zotero 7 / Firefox 115).
 * All writes are atomic (tmpPath + rename) to avoid torn markdown files.
 */

export async function exists(path: string): Promise<boolean> {
  try {
    return await IOUtils.exists(path);
  } catch {
    return false;
  }
}

export async function ensureDir(path: string): Promise<void> {
  await IOUtils.makeDirectory(path, {
    createAncestors: true,
    ignoreExisting: true,
  });
}

export async function readText(path: string): Promise<string | null> {
  try {
    return await IOUtils.readUTF8(path);
  } catch {
    return null;
  }
}

export async function writeText(path: string, contents: string): Promise<void> {
  await IOUtils.writeUTF8(path, contents, {
    mode: 'overwrite',
    tmpPath: `${path}.zos.tmp`,
  });
}

/** Move a file, overwriting the destination (IOUtils default). */
export async function moveFile(src: string, dest: string): Promise<void> {
  await IOUtils.move(src, dest);
}

/**
 * Obsidian-compatible soft delete: move into the vault's `.trash` folder
 * (Obsidian's own "Deleted files → .trash folder" convention).
 */
export async function moveToTrash(
  vaultPath: string,
  relativePath: string,
  timestamp: string,
): Promise<string | null> {
  const src = PathUtils.join(vaultPath, ...relativePath.split('/'));
  if (!(await exists(src))) return null;
  const trashDir = PathUtils.join(vaultPath, '.trash');
  await ensureDir(trashDir);
  const segments = relativePath.split('/');
  const name = segments[segments.length - 1];
  const base = name.replace(/\.md$/i, '');
  let dest = PathUtils.join(trashDir, `${base}-${timestamp}.md`);
  let suffix = 0;
  while (await exists(dest)) dest = PathUtils.join(trashDir, `${base}-${timestamp}-${++suffix}.md`);
  await IOUtils.move(src, dest, { noOverwrite: true });
  return dest;
}

/** Resolve a vault-relative path ('a/b.md') to an absolute OS path. */
export function absPath(vaultPath: string, relative: string): string {
  return PathUtils.join(vaultPath, ...relative.split('/'));
}
