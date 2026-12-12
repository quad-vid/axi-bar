import { resolve } from 'node:path';
import { buildModules } from './lib/build-modules.mjs';

try {
  const root = resolve(process.argv[2] ?? resolve(import.meta.dirname, '..'));
  buildModules(root);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
