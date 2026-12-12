// Relative link check for Markdown (PRD §9.1). No dependencies.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  'design',
  'playwright-report',
  'test-results',
  '.git',
  '.atl',
]);

/** Strips code blocks (``` and ~~~) and inline code so examples are not analyzed. */
function stripCode(/** @type {string} */ text) {
  return text
    .replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$)/gm, (m) =>
      m.replace(/[^\n]/g, ' '),
    )
    .replace(/(`+)[^`\n]*?\1/g, (m) => ' '.repeat(m.length));
}

/**
 * Extracts targets of links/images `[t](dest)` and definitions `[ref]: dest`.
 * @param {string} markdown
 * @returns {{ target: string, line: number }[]}
 */
export function extractLinks(markdown) {
  const text = stripCode(markdown);
  /** @type {{ target: string, line: number }[]} */
  const out = [];
  const lineOf = (/** @type {number} */ idx) => text.slice(0, idx).split('\n').length;
  const inline = /!?\[[^\]\n]*\]\(\s*(?:<([^>\n]*)>|([^()\s]*(?:\([^()\s]*\)[^()\s]*)*))/g;
  for (const m of text.matchAll(inline)) {
    out.push({ target: m[1] ?? m[2] ?? '', line: lineOf(m.index) });
  }
  const refDef = /^ {0,3}\[[^\]\n]+\]:\s*(?:<([^>\n]*)>|(\S+))/gm;
  for (const m of text.matchAll(refDef)) {
    out.push({ target: m[1] ?? m[2] ?? '', line: lineOf(m.index) });
  }
  return out;
}

/**
 * Returns the relative path to check, or null if the target is ignored.
 * @param {string} target
 * @returns {string | null}
 */
export function localPath(target) {
  const t = target.trim();
  if (t === '' || t.startsWith('#')) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(t)) return null; // http:, https:, mailto:, etc.
  const bare = t.replace(/[#?].*$/s, '');
  if (bare === '') return null;
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
}

/**
 * Broken links in a document.
 * @param {string} filePath
 * @param {string} markdown
 * @param {(p: string) => boolean} [exists]
 * @returns {{ file: string, line: number, target: string }[]}
 */
export function findBrokenLinks(filePath, markdown, exists = existsSync) {
  /** @type {{ file: string, line: number, target: string }[]} */
  const broken = [];
  for (const { target, line } of extractLinks(markdown)) {
    const rel = localPath(target);
    if (rel === null) continue;
    if (!exists(resolve(dirname(filePath), rel))) broken.push({ file: filePath, line, target });
  }
  return broken;
}

/** @param {string} dir @returns {string[]} */
export function listMarkdown(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) out.push(...listMarkdown(join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) out.push(join(dir, entry.name));
  }
  return out.sort();
}

/**
 * @param {string} root
 * @returns {{ file: string, line: number, target: string }[]}
 */
export function checkMarkdownLinks(root) {
  return listMarkdown(root).flatMap((file) => findBrokenLinks(file, readFileSync(file, 'utf8')));
}
