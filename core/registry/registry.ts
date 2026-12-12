/**
 * Module registry (PRD §4.2, §4.4): reads the module index, validates every manifest and
 * resolves `depends` into a load order. Pure with respect to the environment: all I/O goes
 * through the injected {@link RegistryDeps}, so it runs unchanged in tests and in Zebar.
 *
 * Lifecycle states produced here: `rejected`, `disabled` and `resolved`
 * (`discovered` → `validated` → `resolved` happen inside one call). `active` and `failed`
 * belong to the module host and the runtime.
 *
 * One bad module never breaks the others: every failure is confined to that module's entry
 * (status `rejected` plus a human-readable `reason`) and logged.
 */
import { API_VERSION, type Manifest, type ModuleStatus, type UiModule } from '../sdk/types';
import { validateManifest, validateModulesIndex } from '../sdk/validate';

/**
 * Shape of `modules/modules.json` (mandatory: Zebar cannot list directories, S2):
 *
 * ```json
 * { "modules": ["clock", "gpu-temp"] }
 * ```
 *
 * Each item is a module id (`^[a-z][a-z0-9-]{1,31}$`) and the name of the folder under
 * `modules/` that holds its `manifest.json`. Order is the tie-breaker for load order.
 * JSON Schema: `core/sdk/schemas/modules-index.schema.json`.
 */
export interface ModulesIndex {
  modules: string[];
}

export interface RegistryLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface RegistryDeps {
  /** Fetches and parses JSON. Rejects on network/HTTP/parse errors. */
  fetchJson(url: string): Promise<unknown>;
  /** Dynamic `import()` of an absolute or page-relative URL. */
  importModule(url: string): Promise<unknown>;
  log: RegistryLog;
  /** Whether the user left the module on. Default: every module is enabled. */
  isEnabled?: (id: string) => boolean;
  /** Where `modules.json` lives, relative to the page. Default `../modules/`. */
  modulesUrl?: string;
}

export interface RegistryEntry {
  id: string;
  /** Present when the manifest was fetched and valid (also for later rejections, e.g. apiVersion). */
  manifest?: Manifest;
  status: ModuleStatus;
  /** Why the module is `rejected`; shown in settings. */
  reason?: string;
  /** Folder URL with trailing slash; module files resolve against it. Empty for invalid ids. */
  baseUrl: string;
}

const ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/u;
const DEFAULT_MODULES_URL = '../modules/';

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Result of the per-module loading phase, before dependency resolution. */
type Loaded = RegistryEntry & { status: 'validated' | 'rejected' | 'disabled' };

function rejected(id: string, baseUrl: string, reason: string, manifest?: Manifest): Loaded {
  return { id, baseUrl, status: 'rejected', reason, ...(manifest ? { manifest } : {}) };
}

async function loadOne(deps: RegistryDeps, id: string, baseUrl: string): Promise<Loaded> {
  let raw: unknown;
  try {
    raw = await deps.fetchJson(`${baseUrl}manifest.json`);
  } catch (error) {
    return rejected(id, baseUrl, `could not load manifest.json: ${describeError(error)}`);
  }
  const result = validateManifest(raw);
  if (!result.ok) return rejected(id, baseUrl, `invalid manifest: ${result.errors.join('; ')}`);
  const { manifest } = result;
  if (manifest.id !== id) {
    return rejected(id, baseUrl, `manifest id "${manifest.id}" does not match folder "${id}"`);
  }
  if (manifest.apiVersion !== API_VERSION) {
    return rejected(
      id,
      baseUrl,
      `unsupported apiVersion ${manifest.apiVersion} (this core supports ${API_VERSION})`,
      manifest,
    );
  }
  if (deps.isEnabled && !deps.isEnabled(id)) return { id, baseUrl, status: 'disabled', manifest };
  return { id, baseUrl, status: 'validated', manifest };
}

/**
 * Resolves `depends` over the `validated` entries. Returns the ids in dependency order
 * (dependencies first, ties by index order) and fills `failures` with the reason for every
 * module that cannot be resolved.
 */
function resolveDependencies(entries: Loaded[], failures: Map<string, string>): string[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const order: string[] = [];
  const visiting: string[] = [];
  const done = new Set<string>();

  const visit = (id: string): void => {
    if (done.has(id)) return;
    visiting.push(id);
    const manifest = byId.get(id)?.manifest;
    for (const dep of manifest?.depends ?? []) {
      if (failures.has(id)) break;
      const target = byId.get(dep);
      if (!target) {
        failures.set(id, `missing dependency "${dep}"`);
      } else if (target.status === 'disabled') {
        failures.set(id, `dependency "${dep}" is disabled`);
      } else if (target.status === 'rejected') {
        failures.set(id, `dependency "${dep}" was rejected`);
      } else if (visiting.includes(dep)) {
        const cycle = [...visiting.slice(visiting.indexOf(dep)), dep];
        const reason = `dependency cycle: ${cycle.join(' -> ')}`;
        for (const member of cycle) failures.set(member, reason);
      } else {
        visit(dep);
        if (!failures.has(id) && failures.has(dep)) {
          failures.set(id, `dependency "${dep}" was rejected`);
        }
      }
    }
    visiting.pop();
    done.add(id);
    if (!failures.has(id)) order.push(id);
  };

  for (const entry of entries) if (entry.status === 'validated') visit(entry.id);
  return order;
}

/**
 * Loads `modules.json`, every manifest and resolves dependencies.
 *
 * Returns resolved modules first in dependency order, then `rejected` and `disabled` ones in
 * index order. Never throws: an unreadable or malformed index yields `[]` and a log error.
 * `ui` modules are not imported here (the module host does it, see {@link importEntry}).
 */
export async function loadRegistry(deps: RegistryDeps): Promise<RegistryEntry[]> {
  const root = (deps.modulesUrl ?? DEFAULT_MODULES_URL).replace(/\/*$/u, '/');

  let index: unknown;
  try {
    index = await deps.fetchJson(`${root}modules.json`);
  } catch (error) {
    deps.log.error(`registry: could not load ${root}modules.json: ${describeError(error)}`);
    return [];
  }
  if (!isObject(index) || !Array.isArray(index.modules)) {
    const check = validateModulesIndex(index);
    const detail = check.ok ? 'invalid index' : check.errors.join('; ');
    deps.log.error(`registry: invalid ${root}modules.json: ${detail}`);
    return [];
  }

  const seen = new Set<string>();
  const pending: Promise<Loaded>[] = [];
  const items: unknown[] = index.modules;
  items.forEach((item, position) => {
    if (typeof item !== 'string') {
      deps.log.warn(`registry: modules[${position}] is not a string, skipped`);
      return;
    }
    if (!ID_PATTERN.test(item)) {
      pending.push(
        Promise.resolve(
          rejected(item, '', `modules[${position}]: must match ${ID_PATTERN.source}`),
        ),
      );
      return;
    }
    const baseUrl = `${root}${item}/`;
    if (seen.has(item)) {
      pending.push(
        Promise.resolve(rejected(item, baseUrl, `duplicate module id "${item}" in modules.json`)),
      );
      return;
    }
    seen.add(item);
    pending.push(loadOne(deps, item, baseUrl));
  });
  const loaded = await Promise.all(pending);

  // Dependencies only see the first entry of each id (duplicates are never candidates).
  const firstOfId = loaded.filter(
    (entry, i) => loaded.findIndex((other) => other.id === entry.id) === i,
  );
  const failures = new Map<string, string>();
  const order = resolveDependencies(firstOfId, failures);

  const resolved = order.map((id): RegistryEntry => {
    const found = firstOfId.find((e) => e.id === id)!;
    return { id, manifest: found.manifest!, status: 'resolved', baseUrl: found.baseUrl };
  });
  const others = loaded.map((entry): RegistryEntry => {
    const failure = entry.status === 'validated' ? failures.get(entry.id) : undefined;
    if (entry.status === 'validated' && failure === undefined) return entry;
    return failure === undefined
      ? entry
      : rejected(entry.id, entry.baseUrl, failure, entry.manifest);
  });
  const tail = others.filter((e) => e.status !== 'validated');

  for (const entry of tail) {
    if (entry.status === 'rejected') {
      deps.log.warn(`registry: module "${entry.id}" rejected: ${entry.reason ?? 'unknown reason'}`);
    }
  }
  return [...resolved, ...tail];
}

/**
 * Applies the user's disabled list (known only after settings boot) to registry entries.
 * Resolved entries in `disabled` become `disabled`; resolved entries that depend, directly or
 * transitively, on a disabled or non-resolved module become `rejected` (same reasons as
 * {@link loadRegistry}). Same order contract as `loadRegistry`. Pure: the input is not mutated.
 */
export function applyDisabled(
  entries: readonly RegistryEntry[],
  disabled: ReadonlySet<string> | readonly string[],
): RegistryEntry[] {
  const off = new Set(disabled);
  let current = entries.map((entry): RegistryEntry => {
    if (entry.status !== 'resolved' || !off.has(entry.id)) return entry;
    return {
      id: entry.id,
      status: 'disabled',
      baseUrl: entry.baseUrl,
      ...(entry.manifest ? { manifest: entry.manifest } : {}),
    };
  });

  // Fixed point: each pass may reject dependents of modules rejected in the previous pass.
  for (let changed = true; changed;) {
    changed = false;
    const statusOf = new Map(current.map((e) => [e.id, e.status]));
    current = current.map((entry): RegistryEntry => {
      if (entry.status !== 'resolved') return entry;
      for (const dep of entry.manifest?.depends ?? []) {
        const status = statusOf.get(dep);
        if (status === undefined || status === 'resolved') continue;
        changed = true;
        const reason =
          status === 'disabled'
            ? `dependency "${dep}" is disabled`
            : `dependency "${dep}" was rejected`;
        return rejected(entry.id, entry.baseUrl, reason, entry.manifest);
      }
      return entry;
    });
  }

  return [
    ...current.filter((e) => e.status === 'resolved'),
    ...current.filter((e) => e.status !== 'resolved'),
  ];
}

/**
 * Imports the entry module of a resolved `ui` module (`<baseUrl><manifest.entry>`) and checks
 * that it exports a `mount` function. Throws a descriptive error otherwise; the module host
 * turns that into status `failed`.
 */
export async function importEntry(
  entry: RegistryEntry,
  deps: Pick<RegistryDeps, 'importModule'>,
): Promise<UiModule> {
  const { manifest } = entry;
  if (!manifest) throw new Error(`module "${entry.id}" has no manifest`);
  if (entry.status !== 'resolved') {
    throw new Error(`module "${entry.id}": status "${entry.status}" cannot be imported`);
  }
  if (manifest.kind !== 'ui' || manifest.entry === undefined) {
    throw new Error(
      `module "${entry.id}": only ui modules have an entry (kind "${manifest.kind}")`,
    );
  }
  const url = `${entry.baseUrl}${manifest.entry}`;
  let mod: unknown;
  try {
    mod = await deps.importModule(url);
  } catch (error) {
    throw new Error(`module "${entry.id}": cannot import ${url}: ${describeError(error)}`, {
      cause: error,
    });
  }
  if (!isObject(mod) || typeof mod.mount !== 'function') {
    throw new Error(`module "${entry.id}": entry "${manifest.entry}" must export a mount function`);
  }
  return mod as unknown as UiModule;
}
