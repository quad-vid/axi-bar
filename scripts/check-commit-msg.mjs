// Conventional Commits check for lefthook's commit-msg hook.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/check-commit-msg.mjs <message-file>');
  process.exit(2);
}

const subject = readFileSync(file, 'utf8').split('\n')[0] ?? '';
const types = 'build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test';
const pattern = new RegExp(`^(${types})(\\([a-z0-9-]+\\))?!?: .+`);
const allowed = /^(Merge|Revert) /.test(subject) || /^(fixup|squash)! /.test(subject);

if (!pattern.test(subject) && !allowed) {
  console.error(`Invalid commit message: "${subject}"`);
  console.error('Use Conventional Commits: <type>(<scope>)?: <description>');
  console.error(`Types: ${types.replaceAll('|', ', ')}`);
  process.exit(1);
}
