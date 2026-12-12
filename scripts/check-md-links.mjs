// Fails if any relative link or image in the .md files points to a missing file.
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMarkdownLinks } from './lib/md-links.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const broken = checkMarkdownLinks(root);
for (const { file, line, target } of broken) {
  console.error(`${relative(root, file)}:${line}: broken link -> ${target}`);
}
if (broken.length > 0) {
  console.error(`${broken.length} broken relative link(s).`);
  process.exit(1);
}
console.log('Markdown relative links: OK.');
