// Plan and execute `deploy:win` (PRD §4.1). Only dist/, bin/, zpack.base.json are refreshed (zpack.json only when absent); module seeding adds absent folders and merges the module index. Installed modules are only replaced with the explicit `updateModules` opt-in (old folder saved under modules/.backup/).
import { execFileSync, spawnSync } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const TARGET_SUFFIX = '.glzr/zebar/axi-bar';
/** Target folders that the deploy replaces. */
export const REPLACED_DIRS = ['dist', 'bin'];
/** Persistent folders: created if missing; only modules/ receives shipped seeds. */
export const USER_DIRS = ['modules', 'user'];
/** Files that `axi.ps1 sync` builds inside a replaced folder: never removed as stale (posix, relative to the target). */
export const GENERATED_FILES = ['bin/axi-appbar.exe', 'bin/axi-audio.exe'];

/** @param {string} p */
function toPosix(p) {
  return p.split(sep).join('/');
}

/**
 * Resolves the target directory. AXI_ZEBAR_DIR takes priority; otherwise WSL.
 * @param {{ env?: Record<string, string | undefined>, runner?: (cmd: string, args: string[], opts: { cwd?: string }) => string }} [opts]
 * @returns {{ target: string, explicit: boolean }}
 */
export function resolveTarget({ env = process.env, runner = defaultRunner } = {}) {
  const override = env['AXI_ZEBAR_DIR'];
  if (override && override.trim() !== '') {
    return { target: resolve(override.trim()), explicit: true };
  }
  let winProfile;
  try {
    winProfile = runner('cmd.exe', ['/c', 'echo %USERPROFILE%'], { cwd: '/mnt/c' })
      .replace(/\r/g, '')
      .trim();
  } catch (error) {
    throw new Error(`Could not get %USERPROFILE% from cmd.exe (not WSL?). Set AXI_ZEBAR_DIR.`, {
      cause: error,
    });
  }
  if (!winProfile || winProfile.includes('%')) {
    throw new Error('%USERPROFILE% is empty or unexpanded. Set AXI_ZEBAR_DIR.');
  }
  const unixProfile = runner('wslpath', ['-u', winProfile], {}).replace(/\r/g, '').trim();
  return { target: join(unixProfile, TARGET_SUFFIX), explicit: false };
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string }} opts
 */
function defaultRunner(cmd, args, opts) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  });
}

/** Expected name in the zpack.json of an already deployed target. */
export const PACK_NAME = 'axi-bar';

/**
 * Check parents before inspecting the leaf. In particular, dangling links are
 * not treated as missing paths that deploy may create.
 * @param {string} path Absolute, normalized path.
 * @param {'directory' | 'file'} kind
 * @returns {import('node:fs').Stats | undefined}
 */
function inspectPath(path, kind) {
  const parent = dirname(path);
  if (parent !== path && !inspectPath(parent, 'directory')) return;
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && !(kind === 'directory' ? info.isDirectory() : info.isFile())) {
    throw new Error(`Expected a regular ${kind} at "${path}" (no symlinks). Rejected.`);
  }
  return info;
}

/**
 * An existing, non-empty target is only valid if it is an axi-bar pack.
 * @param {string} target
 */
function assertEmptyOrAxiPack(target) {
  if (!inspectPath(target, 'directory')) return;
  if (readdirSync(target).length === 0) return;
  const refuse = (/** @type {string} */ why) =>
    new Error(
      `Target "${target}" is not empty and ${why}; it does not look like a ${PACK_NAME} install. Rejected.`,
    );
  const zpackPath = join(target, 'zpack.json');
  if (!inspectPath(zpackPath, 'file')) throw refuse('contains no zpack.json');
  let name;
  try {
    name = /** @type {{ name?: unknown }} */ (JSON.parse(readFileSync(zpackPath, 'utf8'))).name;
  } catch {
    throw refuse('its zpack.json is not valid JSON');
  }
  if (name !== PACK_NAME) throw refuse(`its zpack.json does not have "name": "${PACK_NAME}"`);
}

/**
 * Throws if the target is not safe.
 * @param {string} target
 * @param {boolean} explicit
 */
export function assertTarget(target, explicit) {
  if (!explicit && !toPosix(resolve(target)).endsWith(TARGET_SUFFIX)) {
    throw new Error(`Target "${target}" does not end in ${TARGET_SUFFIX}. Rejected.`);
  }
  assertEmptyOrAxiPack(resolve(target));
}

/** @param {string} dir @returns {string[]} relative (posix) paths of all files */
export function listFiles(dir) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} d */
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(toPosix(relative(dir, full)));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/**
 * Generates zpack.json from the base, injecting the version.
 * @param {string} repoRoot
 * @returns {{ zpack: Record<string, unknown>, version: string }}
 */
export function buildZpack(repoRoot) {
  const base = /** @type {Record<string, unknown>} */ (
    JSON.parse(readFileSync(join(repoRoot, 'zpack.base.json'), 'utf8'))
  );
  const pkg = /** @type {{ version: string }} */ (
    JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  );
  return { zpack: { ...base, version: pkg.version }, version: pkg.version };
}

// Mirrors the published modules-index schema. In addition, reject Windows
// device names (even on WSL), where this pack will eventually be read.
const MODULE_ID = /^[a-z][a-z0-9-]{1,31}$/u;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;

/** @param {string} name */
function safePathComponent(name) {
  return (
    !/[<>:"/\\|?*]|[. ]$/u.test(name) &&
    !WINDOWS_DEVICE.test(name) &&
    ![...name].some((c) => c.charCodeAt(0) < 32)
  );
}

/** @param {string} path @returns {string[] | undefined} */
function readModuleIndex(path) {
  if (!inspectPath(path, 'file')) return;
  let index;
  try {
    index = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${path} as JSON.`, { cause: error });
  }
  if (
    !index ||
    typeof index !== 'object' ||
    Array.isArray(index) ||
    Object.keys(index).length !== 1 ||
    !Array.isArray(index.modules) ||
    index.modules.some(
      (/** @type {unknown} */ id) =>
        typeof id !== 'string' || !MODULE_ID.test(id) || WINDOWS_DEVICE.test(id),
    )
  ) {
    throw new Error(`Invalid ${path}: expected an object with an array of safe module IDs.`);
  }
  return index.modules;
}

/**
 * Enumerate the complete shipped tree, rejecting links and unsafe Windows
 * names rather than copying or silently omitting them.
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {{ path: string, directory: boolean }[]}
 */
function shippedEntries(dir, prefix = '') {
  const entries = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const { name } = entry;
    const path = join(prefix, name);
    if (!safePathComponent(name) || !(entry.isDirectory() || entry.isFile())) {
      throw new Error(`Unsafe shipped module entry: ${join(dir, path)}`);
    }
    entries.push({ path, directory: entry.isDirectory() });
    if (entry.isDirectory()) entries.push(...shippedEntries(dir, path));
  }
  return entries;
}

export const BACKUP_DIR = '.backup';

/** Local time as YYYYMMDD-HHmm (no characters Windows rejects in file names). @param {Date} d */
export function backupStamp(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/**
 * @param {string} repoRoot
 * @param {string} target
 * @param {{ updateModules?: string[] | undefined, now?: Date }} [options] `updateModules`: undefined = never replace; [] = all shipped; otherwise the listed shipped ids.
 */
function planModuleSeed(repoRoot, target, { updateModules, now = new Date() } = {}) {
  const source = join(repoRoot, 'dist-modules');
  const dest = join(target, 'modules');
  const indexPath = join(dest, 'modules.json');
  const installed = readModuleIndex(indexPath);
  if (!inspectPath(source, 'directory')) {
    if (updateModules) throw new Error(`Cannot update modules: missing ${source}`);
    return;
  }
  const shippedIndex = join(source, 'modules.json');
  const shipped = readModuleIndex(shippedIndex);
  if (!shipped) throw new Error(`Missing shipped index: ${shippedIndex}`);

  if (updateModules) {
    const eligible = new Set(shipped);
    const bad = updateModules.filter((id) => !eligible.has(id));
    if (bad.length > 0) {
      throw new Error(
        `Cannot update ${bad.map((id) => `"${id}"`).join(', ')}: not in the shipped ${shippedIndex} ` +
          `(shipped: ${[...eligible].join(', ')}). Unknown and third-party modules are never updated.`,
      );
    }
  }
  const updating = updateModules && (updateModules.length > 0 ? new Set(updateModules) : undefined);
  const stamp = backupStamp(now);
  const merged = [...(installed ?? [])];
  const indexed = new Set(merged);
  const folders = [];
  for (const id of new Set(shipped)) {
    const from = join(source, id);
    const to = join(dest, id);
    if (!inspectPath(from, 'directory')) {
      throw new Error(`Missing shipped module folder listed in ${shippedIndex}: ${from}`);
    }
    // Any existing leaf belongs to the install, including a dangling link.
    // Do not inspect its contents, replace it, or fill in missing files.
    const existing = lstatSync(to, { throwIfNoEntry: false });
    if (!existing) {
      folders.push({ from, to, entries: shippedEntries(from), backupName: undefined });
    } else if (updateModules && (!updating || updating.has(id))) {
      if (!existing.isDirectory()) {
        throw new Error(
          `Cannot update module "${id}": ${to} is not a regular directory (symlink or file). Rejected.`,
        );
      }
      folders.push({ from, to, entries: shippedEntries(from), backupName: `${id}-${stamp}` });
    }
    if (!indexed.has(id)) merged.push(id);
  }
  return {
    folders,
    indexPath,
    indexJson:
      !installed || merged.length !== installed.length
        ? `${JSON.stringify({ modules: merged }, null, 2)}\n`
        : undefined,
  };
}

/** @param {NonNullable<ReturnType<typeof planModuleSeed>>} seed */
function seedModules({ folders, indexPath, indexJson }) {
  for (const { from, to, entries, backupName } of folders) {
    const staging = mkdtempSync(join(dirname(to), '.module-seed-'));
    try {
      const copyInto = (/** @type {string} */ root) => {
        for (const { path, directory } of entries) {
          const staged = join(root, path);
          if (directory) mkdirSync(staged);
          else copyFileSync(join(from, path), staged, constants.COPYFILE_EXCL);
        }
      };
      if (backupName !== undefined) {
        // Update: stage the full copy first, then old -> backup, then staged -> place.
        const staged = join(staging, 'new');
        mkdirSync(staged);
        copyInto(staged);
        const backups = join(dirname(to), BACKUP_DIR);
        inspectPath(backups, 'directory');
        mkdirSync(backups, { recursive: true });
        let backup = join(backups, backupName);
        for (let n = 2; lstatSync(backup, { throwIfNoEntry: false }); n++) {
          backup = join(backups, `${backupName}-${n}`);
        }
        const current = lstatSync(to, { throwIfNoEntry: false });
        if (!current?.isDirectory()) {
          throw new Error(`Cannot update module at ${to}: not a regular directory. Rejected.`);
        }
        renameSync(to, backup);
        try {
          renameSync(staged, to);
        } catch (error) {
          renameSync(backup, to);
          throw error;
        }
        continue;
      }
      copyInto(staging);
      const stagedChildren = readdirSync(staging);

      // Claim the destination only after every copy succeeds. Renaming the
      // staging directory directly could replace an existing empty directory.
      try {
        mkdirSync(to);
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') continue;
        throw error;
      }
      for (const name of stagedChildren) renameSync(join(staging, name), join(to, name));
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  if (indexJson === undefined) return;
  const oldIndex = inspectPath(indexPath, 'file');
  const staging = mkdtempSync(join(dirname(indexPath), '.modules-index-'));
  try {
    const staged = join(staging, 'modules.json');
    writeFileSync(staged, indexJson, {
      flag: 'wx',
      mode: oldIndex ? oldIndex.mode & 0o777 : 0o666,
    });
    renameSync(staged, indexPath);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Computes what to do without touching the disk (reads only).
 * @param {{ repoRoot: string, target: string, explicit?: boolean, updateModules?: string[] | undefined, now?: Date }} args
 *   `updateModules`: opt-in replacement of installed shipped modules ([] = all shipped, else the ids).
 */
export function planDeploy({
  repoRoot,
  target,
  explicit = false,
  updateModules,
  now = new Date(),
}) {
  target = resolve(target);
  repoRoot = resolve(repoRoot);
  assertTarget(target, explicit);
  if (!inspectPath(join(repoRoot, 'dist', 'bar.html'), 'file')) {
    throw new Error('Missing dist/bar.html: run `pnpm build` before deploying.');
  }
  const { zpack, version } = buildZpack(repoRoot);
  const moduleSeed = planModuleSeed(repoRoot, target, { updateModules, now });

  /** @type {{ from: string, to: string, size: number }[]} */
  const copies = [];
  /** @type {string[]} */
  const removals = [];
  /** @type {string[]} */
  const copiedDirs = [];
  for (const name of REPLACED_DIRS) {
    const srcDir = join(repoRoot, name);
    if (!inspectPath(srcDir, 'directory')) continue;
    copiedDirs.push(name);
    const destDir = join(target, name);
    inspectPath(destDir, 'directory');
    const srcFiles = listFiles(srcDir);
    const wanted = new Set(srcFiles);
    for (const rel of srcFiles) {
      const from = join(srcDir, rel);
      const info = inspectPath(from, 'file');
      if (!info) throw new Error(`Missing deploy source: ${from}`);
      copies.push({ from, to: join(destDir, rel), size: info.size });
    }
    for (const rel of listFiles(destDir)) {
      if (wanted.has(rel) || GENERATED_FILES.includes(`${name}/${toPosix(rel)}`)) continue;
      removals.push(join(destDir, rel));
    }
  }
  return {
    repoRoot,
    target,
    version,
    updateModules,
    now,
    moduleSeed,
    copiedDirs,
    copies,
    removals,
    zpackPath: join(target, 'zpack.json'),
    zpackBasePath: join(target, 'zpack.base.json'),
    zpackExists: Boolean(inspectPath(join(target, 'zpack.json'), 'file')),
    zpackJson: `${JSON.stringify(zpack, null, 2)}\n`,
    ensureDirs: USER_DIRS.map((d) => join(target, d)),
  };
}

/**
 * Executes the plan. Only deletes files inside the target's dist/ and bin/.
 * @param {ReturnType<typeof planDeploy>} plan
 */
export function executePlan(plan) {
  const target = resolve(plan.target);
  assertEmptyOrAxiPack(target);
  // Re-read both indexes and re-check folder availability before any writes;
  // the install may have changed since the caller created the plan.
  const moduleSeed = planModuleSeed(resolve(plan.repoRoot), target, {
    updateModules: plan.updateModules,
    now: plan.now,
  });
  const guarded = REPLACED_DIRS.map((d) => join(target, d) + sep);
  const ensureDirs = USER_DIRS.map((d) => join(target, d));
  const zpackPath = join(target, 'zpack.json');
  const zpackBasePath = join(target, 'zpack.base.json');
  /** @param {string} file @param {string} action */
  const guard = (file, action) => {
    if (file !== resolve(file) || !guarded.some((prefix) => file.startsWith(prefix))) {
      throw new Error(`${action} outside dist/ or bin/ denied: ${file}`);
    }
    if (!relative(target, file).split(sep).every(safePathComponent)) {
      throw new Error(`${action} with unsafe path denied: ${file}`);
    }
  };
  /** @param {string} file */
  const guardWrite = (file) => {
    if ((inspectPath(file, 'file')?.nlink ?? 0) > 1) {
      throw new Error(`Writing to hardlinked file denied: ${file}`);
    }
  };
  for (const file of plan.removals) {
    guard(file, 'Deletion');
    inspectPath(file, 'file');
  }
  for (const { from, to } of plan.copies) {
    guard(to, 'Copy');
    if (from !== resolve(from) || !inspectPath(from, 'file')) {
      throw new Error(`Invalid deploy source: ${from}`);
    }
    guardWrite(to);
  }
  for (const d of ensureDirs) inspectPath(d, 'directory');
  guardWrite(zpackPath);
  guardWrite(zpackBasePath);

  for (const file of plan.removals) rmSync(file);
  for (const { from, to } of plan.copies) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  for (const d of ensureDirs) mkdirSync(d, { recursive: true });
  // The base feeds `axi.ps1 sync`. An existing zpack.json (generated, with module rules) is never
  // overwritten; on a first install it is written from the base so the pack is valid before sync.
  writeFileSync(zpackBasePath, plan.zpackJson);
  if (!inspectPath(zpackPath, 'file')) writeFileSync(zpackPath, plan.zpackJson);
  if (moduleSeed) seedModules(moduleSeed);
}

/**
 * Runs `axi.ps1 <subcommand>` through Windows PowerShell (WSL interop).
 * @param {string} target
 * @param {string} subcommand
 * @param {string} manual
 * @param {{ spawn?: typeof spawnSync, wslpath?: (path: string) => string }} deps
 */
function runAxi(target, subcommand, manual, { spawn = spawnSync, wslpath = defaultWslpath }) {
  const script = join(target, 'bin', 'axi.ps1');
  let winScript;
  try {
    winScript = wslpath(script);
  } catch {
    throw new Error(`could not convert "${script}" with wslpath (not WSL?). ${manual}`);
  }
  const ps = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', winScript, subcommand],
    { stdio: 'inherit', cwd: '/mnt/c' },
  );
  if (ps.error) throw new Error(`powershell.exe is not available (${ps.error.message}). ${manual}`);
  if (ps.status !== 0) {
    throw new Error(`axi.ps1 ${subcommand} exited with ${ps.status ?? 'no exit code'}`);
  }
}

/**
 * Runs `axi.ps1 sync` through Windows PowerShell (WSL interop), then `axi.ps1 install` (non-fatal).
 * @param {string} target
 * @param {{ spawn?: typeof spawnSync, wslpath?: (path: string) => string, warn?: (message: string) => void }} [deps]
 */
export function runSync(target, deps = {}) {
  runAxi(target, 'sync', 'Run `bin\\axi.ps1 sync` on Windows to generate zpack.json.', deps);
  runInstall(target, deps);
}

/**
 * Runs `axi.ps1 install` (registers the toast AppUserModelID). Non-fatal: failures are warned, not thrown.
 * @param {string} target
 * @param {{ spawn?: typeof spawnSync, wslpath?: (path: string) => string, warn?: (message: string) => void }} [deps]
 * @returns {boolean} true when the install succeeded
 */
export function runInstall(target, { warn = console.warn, ...deps } = {}) {
  try {
    runAxi(target, 'install', 'Run `bin\\axi.ps1 install` on Windows to enable toasts.', deps);
    return true;
  } catch (error) {
    warn(`warning: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** @param {string} path */
function defaultWslpath(path) {
  return execFileSync('wslpath', ['-w', path], { encoding: 'utf8' }).trim();
}

/** @param {number} bytes */
export function formatSize(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * English summary.
 * @param {ReturnType<typeof planDeploy>} plan
 * @returns {string[]}
 */
export function summarize(plan) {
  const lines = [`axi-bar v${plan.version} deployed to ${plan.target}`];
  for (const name of plan.copiedDirs) {
    const prefix = join(plan.target, name) + sep;
    const files = plan.copies.filter((c) => c.to.startsWith(prefix));
    const total = files.reduce((n, c) => n + c.size, 0);
    const stale = plan.removals.filter((f) => f.startsWith(prefix)).length;
    lines.push(`  ${name}/: ${files.length} files, ${formatSize(total)}, ${stale} stale removed`);
  }
  const zpackSize = formatSize(Buffer.byteLength(plan.zpackJson));
  lines.push(`  zpack.base.json: ${zpackSize}`);
  lines.push(
    plan.zpackExists
      ? '  zpack.json: kept (generated by axi.ps1 sync)'
      : `  zpack.json: written from base, ${zpackSize} (run axi.ps1 sync for module rules)`,
  );
  if (plan.moduleSeed) {
    const { folders, indexJson } = plan.moduleSeed;
    const updates = folders.filter((f) => f.backupName !== undefined).length;
    const seeds = folders.length - updates;
    lines.push(
      `  modules/: ${seeds} shipped folders to seed${indexJson ? ', index to update' : ''}`,
    );
    if (plan.updateModules) {
      lines.push(`  modules/: ${updates} shipped folders to update (backup in modules/.backup/)`);
    }
  } else {
    lines.push('  modules/: no shipped seed');
  }
  lines.push('  user/: no files changed');
  lines.push('Reload the widget from the Zebar tray');
  return lines;
}
