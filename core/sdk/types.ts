/**
 * Public module contract (PRD §5, §6). apiVersion 1.
 * This file is the single source of truth for types shared by core and modules.
 * Breaking changes require apiVersion 2 (PRD §5.3).
 */

export const API_VERSION = 1 as const;

export type ModuleKind = 'script' | 'stream' | 'ui';
export type SlotName = 'left' | 'center' | 'right';
export type ItemState = 'normal' | 'active' | 'warning' | 'critical' | 'muted';
export type PanelMode = 'popover' | 'sidebar' | 'user';
export type ActionName = 'click' | 'rightClick' | 'middleClick' | 'scrollUp' | 'scrollDown';
/** `openPanel` | `openSidebar` | `exec:<id>` | `glazewm:<command>` */
export type ActionTarget = string;

/**
 * Providers a module may request through `permissions.providers`: Zebar's, plus `spectrum` (band levels of
 * what the default playback device plays, from the native audio helper; see core/runtime/spectrum.ts).
 */
export type ProviderName =
  | 'audio'
  | 'battery'
  | 'cpu'
  | 'date'
  | 'disk'
  | 'glazewm'
  | 'host'
  | 'ip'
  | 'keyboard'
  | 'media'
  | 'memory'
  | 'network'
  | 'spectrum'
  | 'systray'
  | 'weather';

/** Field of the item output contract that a `command.map` template may fill (PRD §6.1.1). */
export type MappableField =
  'text' | 'icon' | 'tooltip' | 'state' | 'badge' | 'progress' | 'level' | 'hidden' | 'charging';

export interface CommandSpec {
  program: string;
  args: string[];
  /** Milliseconds between runs; >= 1000. Required for `script`. */
  interval?: number;
  /** Default 5000 for `script`. */
  timeoutMs?: number;
  cwd?: string;
  /** Default `json`. `text` puts trimmed stdout in `data.text` (PRD §6.1.1). */
  output?: 'json' | 'text';
  /** Output field → substitution-only template, e.g. `"{data.text}°"`. Never code. */
  map?: Partial<Record<MappableField, string>>;
}

export interface ExecParam {
  type: 'string' | 'integer' | 'boolean' | 'enum' | 'base64';
  enum?: string[];
  min?: number;
  max?: number;
  maxLength?: number;
}

export type ExecSpec =
  | { program: string; args: string[] }
  | { program: string; argsTemplate: string[]; params: Record<string, ExecParam> };

export interface Permissions {
  shell?: string[];
  providers?: ProviderName[];
  /** Exact origins (scheme + host + port). No wildcards in v1. */
  http?: string[];
  /**
   * Origins (also in `http`) that `ctx.http` reaches through the native helper (`axi.ps1 http`) instead of the
   * webview, for local apps that refuse browser requests (any `Origin` header).
   */
  httpNative?: string[];
  /** Logical secret names; modules never read the value. */
  secrets?: string[];
  /**
   * Per declared secret, files the native helper reads the token from before the Credential Manager
   * (absolute Windows paths, `%VAR%` expanded). Only used by `httpNative` requests.
   */
  secretFiles?: Record<string, string[]>;
  toast?: boolean;
}

export interface SidebarSectionSpec {
  entry: string;
  title: string;
  order: number;
}

/** Subset of JSON Schema accepted for module settings (PRD §7.3). */
export interface SettingsSchema {
  type: 'object';
  properties: Record<string, SettingsProperty>;
  required?: string[];
}

export interface SettingsProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  title?: string;
  description?: string;
  /** Required on every leaf property; absent on `object` groups (enforced by the validator). */
  default?: unknown;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: Omit<SettingsProperty, 'default'> & { default?: unknown };
  properties?: Record<string, SettingsProperty>;
  /** Logical secret name (in `permissions.secrets`) edited by this field; the value never lands in settings. */
  'x-axi-secret'?: string;
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  kind: ModuleKind;
  description?: string;
  depends?: string[];
  /** Optional only for section-only modules (a `sidebarSection` and no bar item). */
  slot?: SlotName;
  /** 0–100, default 50. */
  priority?: number;
  collapse?: 'never' | 'auto';
  icon?: string;
  command?: CommandSpec;
  entry?: string;
  panel?: string;
  panelMode?: PanelMode;
  sidebarSection?: SidebarSectionSpec;
  /**
   * Entry for the stage: a full-screen window behind every other window (the desktop background).
   * Exports `mountStage(target, ctx)`. Opened with `ctx.openStage()`.
   */
  stage?: string;
  actions?: Partial<Record<ActionName, ActionTarget>>;
  execs?: Record<string, ExecSpec>;
  permissions?: Permissions;
  settings?: SettingsSchema;
}

/** Output contract of `script` and `stream` modules (PRD §6.1). `text` or `icon` is required. */
export interface ItemOutput {
  text?: string;
  icon?: string;
  tooltip?: string;
  state?: ItemState;
  badge?: number;
  hidden?: boolean;
  progress?: number;
  level?: number;
  charging?: boolean;
  data?: Record<string, unknown>;
}

/** Svelte store contract, usable from plain JS. */
export interface Readable<T> {
  subscribe(run: (value: T) => void): () => void;
}

export interface HttpRequest {
  /** Absolute; its origin must be in `permissions.http`. */
  url: string;
  method?: 'GET' | 'POST' | 'PATCH';
  query?: Record<string, string>;
  body?: unknown;
  /** Name in `permissions.secrets` → `Authorization: Bearer <value>`. */
  secret?: string;
  /** Default 10000, max 30000. */
  timeoutMs?: number;
}

export interface HttpResponse<T> {
  status: number;
  ok: boolean;
  data: T | null;
  /**
   * `timeout` | `network` | `http_<code>` | `invalid_json` | `forbidden_origin` | `forbidden_secret` |
   * `secret_missing` | `invalid_request` | `too_large` | `busy` | `not_available`
   */
  error?: string;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

export interface ModuleContext {
  readonly apiVersion: typeof API_VERSION;
  readonly module: { id: string; version: string; dir: string };
  readonly where: 'bar' | 'panel' | 'sidebar' | 'stage';
  /** Name of the monitor this window is on; `null` until it is known (or outside Zebar). */
  readonly monitor: string | null;

  settings: { get<T = unknown>(): T; onChange(cb: (v: unknown) => void): () => void };
  providers: { get(name: ProviderName): Readable<unknown> };
  icons: {
    render(
      name: string,
      opts?: { level?: number; charging?: boolean; off?: boolean },
    ): SVGElement | HTMLElement;
  };

  exec(id: string, params?: Record<string, string>): Promise<ExecResult>;
  spawn(id: string, onLine: (line: string) => void): () => void;
  http<T = unknown>(req: HttpRequest): Promise<HttpResponse<T>>;

  openPanel(payload?: unknown, opts?: { mode?: 'popover' | 'sidebar' }): void;
  openSidebar(sectionId?: string): void;
  closePanel(): void;
  /**
   * Starts the stage on this window's monitor if it is not running there (the manifest needs `stage`).
   * Each monitor has its own stage. No-op in the stage.
   */
  openStage(): void;
  /** Closes the stage on this window's monitor (in the stage: closes itself). */
  closeStage(): void;

  notify(n: { level: 'info' | 'warning' | 'critical'; text: string }): void;
  toast(t: { title: string; body: string; tag?: string }): Promise<void>;
  glazewm(command: string): Promise<void>;
  emit(topic: string, data: unknown): void;
  on(topic: string, cb: (data: unknown) => void): () => void;
  /** The only timer a module may use. */
  schedule(everyMs: number, fn: () => void | Promise<void>): () => void;
  visible: Readable<boolean>;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
}

/** Returned by `mountPanel` / `mountSection` to release what the module created (DOM listeners, ...). */
export type MountCleanup = () => void;

/** What `mountPanel` receives: the full ctx of the panel window (`where === 'panel'`). */
export type PanelContext = ModuleContext & {
  /** Whatever was passed to `ctx.openPanel(payload)`. */
  readonly payload: unknown;
  /** Closes this panel. */
  close(): void;
};

/** What `mountStage` receives: the full ctx of the stage window (`where === 'stage'`). */
export type StageContext = ModuleContext;

export interface StageModule {
  mountStage(
    target: HTMLElement,
    ctx: StageContext,
  ): void | MountCleanup | Promise<void | MountCleanup>;
}

/** What `mountSection` receives: the full ctx of the sidebar window (`where === 'sidebar'`). */
export type SectionContext = ModuleContext;

export interface PanelModule {
  mountPanel(
    target: HTMLElement,
    ctx: PanelContext,
  ): void | MountCleanup | Promise<void | MountCleanup>;
}

export interface SectionModule {
  mountSection(
    target: HTMLElement,
    ctx: SectionContext,
  ): void | MountCleanup | Promise<void | MountCleanup>;
}

export interface UiModule {
  mount(el: HTMLElement, ctx: ModuleContext): void | Promise<void>;
  unmount?(): void;
  migrate?(old: unknown, fromVersion: string): unknown;
  /** Cross-field settings rules (PRD §7.3). Returns error messages; empty = valid. */
  validate?(values: Record<string, unknown>): string[];
}

/** Lifecycle states (PRD §4.4). */
export type ModuleStatus =
  'discovered' | 'validated' | 'rejected' | 'resolved' | 'active' | 'failed' | 'disabled';
