/**
 * Builds the `ModuleContext` (PRD §5.3) handed to `ui` modules. Limited to what exists in M2:
 * settings (in-memory, manifest defaults), providers (permission-checked), icons, declared static
 * execs, workspace focus, schedule, visible and log. Everything that belongs to M3/M4 is a stub that logs
 * "not available until M3/M4" and never throws.
 */
import { createModuleBus } from '../bus/module-bus';
import type { Bus } from '../bus/bus';
import { renderIcon } from '../icons/render';
import type { OverlayController } from '../overlays/controller';
import type { StageLauncher } from '../overlays/stage';
import { assertWorkspaceFocusCommand, type Providers } from '../runtime/providers';
import { buildExecArgs } from '../runtime/exec-template';
import { createHttpClient, type FetchLike, type NativeHelper } from '../runtime/http';
import type { Scheduler } from '../runtime/scheduler';
import type { Toaster } from '../runtime/toast';
import type { SecretStore } from '../secrets/store';
import type { Shell } from '../runtime/shell';
import type { RegistryEntry } from '../registry/registry';
import type {
  ExecResult,
  HttpRequest,
  HttpResponse,
  Manifest,
  ModuleContext,
  ProviderName,
  Readable,
  SettingsProperty,
  SettingsSchema,
} from '../sdk/types';
import { API_VERSION } from '../sdk/types';

export interface ContextLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface SettingsStore {
  get<T = unknown>(): T;
  set(value: Record<string, unknown>): void;
  onChange(cb: (value: unknown) => void): () => void;
}

export interface ContextDeps {
  entry: RegistryEntry;
  providers: Providers;
  shell: Shell;
  scheduler: Scheduler;
  visible: Readable<boolean>;
  log: ContextLog;
  where?: ModuleContext['where'];
  settings?: SettingsStore;
  /** Window bus; without it ctx.emit/ctx.on stay "not available" stubs. */
  bus?: Bus;
  /** Overlay controller; without it ctx.openPanel/openSidebar/closePanel stay "not available" stubs. */
  overlays?: Pick<OverlayController, 'openPanel' | 'openSidebar' | 'closePanel'>;
  /** Window secret store; without it (and `fetch`) ctx.http stays a "not available" stub. */
  secrets?: SecretStore;
  fetch?: FetchLike;
  /** Native HTTP helper for `permissions.httpNative` origins; without it they answer `not_available`. */
  helperHttp?: NativeHelper;
  /** Window toast limiter; without it ctx.toast stays a "not available" stub. */
  toaster?: Toaster;
  /** Stage launcher; without it ctx.openStage/closeStage only warn. */
  stage?: Pick<StageLauncher, 'open' | 'close'>;
  /** Name of this window's monitor, once known. */
  monitor?: () => string | null;
}

export interface ContextHandle {
  ctx: ModuleContext;
  settings: SettingsStore;
  /** Releases everything the module acquired through ctx (timers, provider subscriptions). */
  dispose(): void;
}

function defaultOf(prop: SettingsProperty): unknown {
  if (prop.type === 'object' && prop.properties) {
    return Object.fromEntries(
      Object.entries(prop.properties).map(([key, child]) => [key, defaultOf(child)]),
    );
  }
  return structuredClone(prop.default);
}

/** Settings defaults declared by the manifest schema (PRD §7.3). */
export function defaultsFromSchema(schema: SettingsSchema | undefined): Record<string, unknown> {
  if (!schema) return {};
  return Object.fromEntries(
    Object.entries(schema.properties).map(([key, prop]) => [key, defaultOf(prop)]),
  );
}

/** In-memory fallback used when no persisted settings store is injected (tests, script modules). */
export function createSettingsStore(manifest: Manifest): SettingsStore {
  let value: Record<string, unknown> = defaultsFromSchema(manifest.settings);
  const listeners = new Set<(value: unknown) => void>();
  return {
    get: <T = unknown>(): T => structuredClone(value) as T,
    set(next) {
      value = structuredClone(next);
      for (const cb of [...listeners]) cb(structuredClone(value));
    },
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}

const format = (args: unknown[]): string =>
  args
    .map((a) => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return a.message;
      try {
        return JSON.stringify(a) ?? String(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');

export function createModuleContext(deps: ContextDeps): ContextHandle {
  const { entry, providers, shell, scheduler, visible, log } = deps;
  const { manifest } = entry;
  if (!manifest) throw new Error(`module "${entry.id}" has no manifest`);
  const id = manifest.id;
  const prefix = `[${id}]`;
  const settings = deps.settings ?? createSettingsStore(manifest);
  const cleanups = new Set<() => void>();

  const track = (off: () => void): (() => void) => {
    cleanups.add(off);
    return () => {
      if (cleanups.delete(off)) off();
    };
  };
  const unavailable = (api: string, milestone: 'M3' | 'M4'): void => {
    log.warn(`${prefix} ctx.${api} is not available until ${milestone}`);
  };

  const moduleBus = deps.bus ? createModuleBus(deps.bus, id) : undefined;
  if (moduleBus)
    cleanups.add(() => {
      moduleBus.dispose();
    });

  const overlays = deps.overlays;
  const guard = (action: string, run: Promise<void>): void => {
    run.catch((error: unknown) => {
      log.error(
        `${prefix} ctx.${action} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  };

  const allowedProviders = new Set<string>(manifest.permissions?.providers ?? []);
  const requireProvider = (name: ProviderName): void => {
    if (!allowedProviders.has(name)) {
      throw new Error(
        `module "${id}": provider "${name}" is not declared in permissions.providers`,
      );
    }
  };

  const permissions = manifest.permissions;
  const httpClient =
    deps.fetch && deps.secrets
      ? createHttpClient({
          moduleId: id,
          origins: permissions?.http ?? [],
          secretNames: permissions?.secrets ?? [],
          secrets: deps.secrets,
          fetch: deps.fetch,
          nativeOrigins: permissions?.httpNative ?? [],
          helper: deps.helperHttp,
          log,
        })
      : undefined;
  const toaster = deps.toaster;

  const ctx: ModuleContext = {
    apiVersion: API_VERSION,
    module: { id, version: manifest.version, dir: entry.baseUrl },
    where: deps.where ?? 'bar',
    get monitor() {
      return deps.monitor?.() ?? null;
    },

    settings: {
      get: <T = unknown>(): T => settings.get<T>(),
      onChange: (cb) => track(settings.onChange(cb)),
    },

    providers: {
      get(name: ProviderName): Readable<unknown> {
        requireProvider(name);
        const source = providers.get(name);
        return { subscribe: (run) => track(source.subscribe(run)) };
      },
    },

    icons: { render: (name, opts) => renderIcon(name, opts) },

    async exec(execId, params): Promise<ExecResult> {
      const spec = manifest.execs?.[execId];
      if (!spec) throw new Error(`module "${id}": exec "${execId}" is not declared in execs`);
      let args: string[];
      try {
        args = buildExecArgs(spec, params);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`module "${id}": exec "${execId}" ${reason}`, { cause: error });
      }
      return shell.exec(spec.program, args);
    },

    schedule: (everyMs, fn) => track(scheduler.schedule(everyMs, fn)),
    visible,

    log: {
      info: (...a) => {
        log.info(`${prefix} ${format(a)}`);
      },
      warn: (...a) => {
        log.warn(`${prefix} ${format(a)}`);
      },
      error: (...a) => {
        log.error(`${prefix} ${format(a)}`);
      },
    },

    async glazewm(command) {
      requireProvider('glazewm');
      assertWorkspaceFocusCommand(command);
      await providers.runWorkspaceFocus(command);
    },

    // --- stubs until their dependencies are injected (M3: spawn/notify; M4: http, toast) ---
    spawn() {
      unavailable('spawn', 'M3');
      return () => undefined;
    },
    openPanel(payload, opts) {
      if (!overlays) {
        unavailable('openPanel', 'M3');
        return;
      }
      if (manifest.panel === undefined) {
        log.warn(`${prefix} ctx.openPanel: the manifest declares no panel`);
        return;
      }
      guard(
        'openPanel',
        overlays.openPanel(
          id,
          payload,
          // 'user' (settings-chosen mode) behaves as popover until the settings window (M3-5).
          opts?.mode ?? (manifest.panelMode === 'sidebar' ? 'sidebar' : 'popover'),
          manifest.sidebarSection ? id : undefined,
        ),
      );
    },
    openSidebar(sectionId) {
      if (!overlays) {
        unavailable('openSidebar', 'M3');
        return;
      }
      guard('openSidebar', overlays.openSidebar(sectionId ?? id));
    },
    closePanel() {
      if (!overlays) {
        unavailable('closePanel', 'M3');
        return;
      }
      overlays.closePanel();
    },
    openStage() {
      if (manifest.stage === undefined) {
        log.warn(`${prefix} ctx.openStage: the manifest declares no stage`);
        return;
      }
      if (!deps.stage) {
        log.warn(`${prefix} ctx.openStage is not available in this window`);
        return;
      }
      guard('openStage', deps.stage.open());
    },
    closeStage() {
      if (!deps.stage) {
        log.warn(`${prefix} ctx.closeStage is not available in this window`);
        return;
      }
      deps.stage.close();
    },
    notify() {
      unavailable('notify', 'M3');
    },
    emit(topic, data) {
      if (!moduleBus) {
        unavailable('emit', 'M3');
        return;
      }
      moduleBus.emit(topic, data);
    },
    on(topic, cb) {
      if (!moduleBus) {
        unavailable('on', 'M3');
        return () => undefined;
      }
      return moduleBus.on(topic, cb);
    },
    http<T = unknown>(req: HttpRequest): Promise<HttpResponse<T>> {
      if (!httpClient) {
        unavailable('http', 'M4');
        return Promise.resolve({ status: 0, ok: false, data: null, error: 'not_available' });
      }
      return httpClient<T>(req);
    },
    toast(t) {
      if (!toaster) {
        unavailable('toast', 'M4');
        return Promise.resolve();
      }
      if (permissions?.toast !== true) {
        log.warn(`${prefix} ctx.toast ignored: permissions.toast is not true`);
        return Promise.resolve();
      }
      return toaster.send(id, t);
    },
  };

  return {
    ctx,
    settings,
    dispose() {
      for (const off of [...cleanups]) off();
      cleanups.clear();
    },
  };
}
