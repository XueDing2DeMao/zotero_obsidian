/**
 * Pure path/naming utilities — no Zotero dependencies (unit-testable in Node).
 */

/** Characters forbidden in file names on common platforms. */
const ILLEGAL = /[\\/:*?"<>|]/g;
const CONTROL = /[\u0000-\u001f\u007f]/g;

/**
 * Turn a literature title into a legal, reasonably short file base name.
 * Design rule: illegal chars → space; collapse whitespace; strip trailing
 * dots/spaces (Windows); fall back to "Untitled".
 */
export function sanitizeTitle(title: string, maxLen = 120): string {
  let s = (title ?? '').replace(CONTROL, ' ').replace(ILLEGAL, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  s = s.replace(/[.\s]+$/, '');
  return s || 'Untitled';
}

/** Same rules for collection folder names. */
export function sanitizeFolderName(name: string): string {
  return sanitizeTitle(name, 80) || '未命名分类';
}

/** Build a vault-relative path from folder segments (always '/'). */
export function joinVaultPath(...segments: string[]): string {
  return segments
    .map((s) => (s ?? '').trim().replace(/^\/+|\/+$/g, ''))
    .filter((s) => s.length > 0)
    .join('/');
}

/** Convert a vault-relative ('a/b/c.md') path into OS-specific segments. */
export function vaultPathSegments(relative: string): string[] {
  return relative.split('/').filter((s) => s.length > 0);
}

/** Escape a string for a double-quoted YAML scalar. */
export function yamlString(value: string): string {
  const s = value ?? '';
  return `"${s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n')}"`;
}

/** Quote a value only when needed (keeps frontmatter tidy). */
export function yamlValue(value: string): string {
  if (value === '' || /[:#"'\\\n]/.test(value) || /^\s|\s$/.test(value)) {
    return yamlString(value);
  }
  return value;
}
