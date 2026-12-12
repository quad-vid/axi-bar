// Deploys dist/, bin/ and zpack.base.json to the installed Zebar pack (PRD §4.1), then runs
// `axi.ps1 sync` on Windows to generate zpack.json (base + module shell rules).
// Usage: `pnpm deploy:win`. Optional variable: AXI_ZEBAR_DIR (explicit target).
// Opt-in: `pnpm deploy:win -- --update-modules [id...]` replaces installed shipped modules (all, or the
// listed ids) with the shipped copy, saving the old folder in modules/.backup/<id>-<YYYYMMDD-HHmm>/.
import { fileURLToPath } from 'node:url';
import { executePlan, planDeploy, resolveTarget, runSync, summarize } from './lib/deploy-plan.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string[]} argv
 * @returns {{ updateModules?: string[] }}
 */
function parseArgs(argv) {
  /** @type {string[] | undefined} */
  let updateModules;
  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--update-modules') updateModules ??= [];
    else if (arg.startsWith('-'))
      throw new Error(`Unknown option "${arg}". Supported: --update-modules [id...]`);
    else if (updateModules) updateModules.push(arg);
    else throw new Error(`Unexpected argument "${arg}". Use --update-modules ${arg}`);
  }
  return { updateModules };
}

try {
  const { updateModules } = parseArgs(process.argv.slice(2));
  const { target, explicit } = resolveTarget();
  const plan = planDeploy({ repoRoot, target, explicit, updateModules });
  executePlan(plan);
  console.log(summarize(plan).join('\n'));
  runSync(plan.target);
} catch (error) {
  console.error(`deploy:win failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
