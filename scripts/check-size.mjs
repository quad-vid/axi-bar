// Fails when dist/ (excluding fonts) exceeds the PRD §8 budget.
import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_BYTES = 400 * 1024;
const FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf', '.otf']);
const root = fileURLToPath(new URL('../dist', import.meta.url));

/** @param {string} dir @returns {number} */
function sumDir(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += sumDir(path);
    else if (!FONT_EXTENSIONS.has(extname(entry.name))) total += statSync(path).size;
  }
  return total;
}

let total;
try {
  total = sumDir(root);
} catch {
  console.error('dist/ does not exist: run `pnpm build` first.');
  process.exit(1);
}

const kb = (total / 1024).toFixed(1);
if (total > LIMIT_BYTES) {
  console.error(`dist/ is ${kb} KB (limit ${LIMIT_BYTES / 1024} KB, excluding fonts).`);
  process.exit(1);
}
console.log(`dist/ is ${kb} KB (limit ${LIMIT_BYTES / 1024} KB, excluding fonts).`);
