# axi-bar — PRD 1.1

18 Nov 2026 · @quad-vid · **Status: draft for review**
Supersedes PRD 1.0 (13 Nov 2026). The milestone execution plan is in [`plan.md`](plan.md).

## 0. What changes from 1.0

1.0 still holds in essence (small core, modules with a manifest, public Zebar API only).
1.1 adds the visual direction, the first module of our own and the quality rules, and fixes inconsistencies.

| Change                                                                                                                 | Where                |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **Native Aurora** visual direction, ΛXI logo, side sidebar that reserves space (toggle), `--axi-*` tokens              | §4.6, D3, D5–D7      |
| New **quota** module (AI plan limits) reading CLIProxyAPI's `cpa-quota-api-extension` plugin                           | §10.5, D8–D11        |
| `ctx` and manifest extend permissions: `http`, `secrets`, `toast`; `ctx.http`, `ctx.toast`, `ctx.icons`, `openSidebar` | §5, §7               |
| Compiled Svelte 5 core with no network at runtime; bundled Nerd Font                                                   | D2, D4               |
| `execs` with typed `argsTemplate` (solves launcher)                                                                    | C3, §7               |
| Mandatory engineering rules: lint, formatting, types, tests, docs                                                      | §9                   |
| Spikes S1–S12 (S11 secrets and HTTP, S12 notifications) and partial findings                                           | §11                  |
| Plan rewritten as milestones M0–M6 with a definition of done                                                           | [`plan.md`](plan.md) |
| All code in English; i18n after v1                                                                                     | D15                  |

Fixes to 1.0 applied in the text: C1 4 widgets · C2 idle windows · C3 variable args ·
C4 `where: 'sidebar'` and `icons` · C5 phase 0 = S1–S10 (now S1–S12) · C6 battery retry in `power-net` ·
C7 `openPanel` signature · C8 `modules.json` as an optional cache.

---

## 1. Summary

axi-bar is a **widget pack for Zebar v3** that hosts modules. A bar with its own core
discovers modules, places them in the bar, opens their panels and generates a single settings screen.
It is inspired by Odoo: small core, modules with a manifest, dependencies and extension points.

The practical goal: add features (battery and network, AI quotas, utilities) by **creating a folder in
`modules/`**, without editing the core or Zebar and without losing anything on update.

### Goals

1. **Extension without touching the base.** A new module = a folder with `manifest.json` and, if needed, JS. Zero changes in `core/`.
2. **Own standard.** Versioned manifest contract and `ctx` API (`apiVersion`), documented and validated on load.
3. **A single place for configuration.** Settings generated from each module's JSON Schema.
4. **Performance.** At idle, one window per monitor (the bar). In addition, at most the sidebar (on one monitor) and one panel or settings window.
5. **Information one click away.** Each item can open details in a popover or in the side sidebar.
6. **Survive updates.** Only Zebar's public API (`zebar` npm package, `zpack.json`). No forks.
7. **Verifiable quality.** Every change passes lint, formatting, types and tests locally and in CI, and leaves the documentation up to date (§9).

### Non-goals (v1)

- Own marketplace or remote module installation.
- Komorebi or a mode without GlazeWM (not prevented, not tested).
- macOS and Linux as runtime platforms (development does happen in WSL).
- Strong sandboxing between modules: `ui` modules are code trusted by the user.
- Replacing data sources: axi-bar displays and launches actions. It **never** talks to AI providers (D9).
- Agents module (postponed, §13).

---

## 2. Context: what Zebar provides and what it does not

Zebar has no UI module system: each widget is an isolated window. Extensibility lives inside
a host widget: axi-bar.

### What Zebar v3 does offer (public API)

| Piece                       | What it does                                                                                                     | Use in axi-bar                                                              |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Widget packs (`zpack.json`) | Folders with `zpack.json` in `~/.glzr/zebar`, one level deep                                                     | axi-bar is a pack with **4 widgets**: `bar`, `panel`, `sidebar`, `settings` |
| Webview per widget          | WebView2 per window                                                                                              | Minimize open windows                                                       |
| Providers (npm `zebar`)     | audio, battery, cpu, date, disk, glazewm, host, ip, keyboard, komorebi, media, memory, network, systray, weather | The core creates each provider once and shares it                           |
| `shellExec` / `shellSpawn`  | Run and wait, or launch with streaming stdout. Privileges per widget                                             | `script` and `stream` modules, `bin/axi.ps1` helper                         |
| `startWidget`               | Open a widget from code                                                                                          | Panel, sidebar and settings                                                 |
| `currentWidget()`           | `.window`, `.tauriWindow`, `close()`                                                                             | Close on focus loss; possible bus (S3)                                      |
| Widget presets              | `anchor`, `offsetX/Y`, `width/height`, `monitorSelection`, `dockToEdge`                                          | Bar per monitor, side sidebar                                               |
| Marketplace                 | Packs downloaded to `%AppData%/zebar/downloads/`                                                                 | axi-bar lives in `~/.glzr/zebar/axi-bar/` from the start                    |

Findings already confirmed by reading Aurora's `zpack.json` (schema v3.1.1) and the local install (settings v3.3.1):

- Privileges: `privileges.shellCommands: [{ program, argsRegex }]`. There are **regexes over the arguments** (basis of C3).
- Presets: `monitorSelection: { type: "all" }` gives one bar per monitor natively (narrows S6).
- Presets: `anchor`, `offsetX/Y`, `width/height` in % or px and `dockToEdge { enabled, edge, windowMargin }` (narrows S9).

### What Zebar does not offer

Slots or extension points · a shared registry of icons, commands or settings · a documented channel between widgets ·
persistence shared with external processes · a secret store.

### Why not modify Zebar

Zebar is Rust/Tauri (GPL-3.0). A fork forces us to build and merge every release, and the public API is enough.
axi-bar's core is the only "core" we maintain.

### References (inspiration, not dependency)

- **Aurora** (sakyasumedh.aurora@1.0.0): visual base adopted as is (D3).
- **neosoft-zebar** (Svelte + Tailwind, MIT): single on-demand flyout, own settings, shared providers, Web Locks.
- **overline-zebar** (React, pnpm monorepo): widgets as folders, shared UI packages.
- **neon-bar**: pure `render(state)` fed by providers.
- **Waybar `custom/`**: script that returns JSON (model for `script`/`stream`).
- **YASB `custom`** (amnweb/yasb): the closest to the `script` type. In YAML you declare a command (`run_cmd`), an interval (`run_interval`) and a template (`label: "{data[field]}"`); the command returns text or JSON (`return_format`), with examples that call PowerShell. What we take: the first external module is useful **without writing JS or compiling anything**, just a `manifest.json` and a command.
- **Seelen UI — Fancy Toolbar** (eythaann/Seelen-UI): the closest in architecture. Clock, battery and network are independent plugins that the bar discovers; each plugin is a `metadata.yml` with `id`, `target` (the target widget, `@seelen/fancy-toolbar`) and `plugin` (its data). The core does not interpret that data: the target widget defines the schema and how to run it (sandboxed JS templates, `scopes` that inject system data, `remoteData` with `fetch`). What we take: **separating the manifest from the code** and having axi-bar define and validate its own contract (§5). What we do not: JS inside the YAML or executable templates; our templates (`command.map`, D16) only substitute fields.

---

## 3. Users and stories

Main user: the author. Windows 11, GlazeWM + Zebar + Flow Launcher, keyboard-driven workflow, several AI agents
through **CLIProxyAPI** (CPA). Their tasks live in Super Productivity (future module, out of v1). Second profile: whoever writes modules (the same user or a coding agent).

### Bar user

- See the GPU temperature without writing a script: an existing command (`nvidia-smi`) and a manifest.
- See battery and Wi-Fi icons that change with the level and signal; on click, see the detail.
- **See how much I have left of each AI plan (Antigravity, Claude, Codex) and when it resets, without opening CPAMC.**
- **Get a Windows notification when an account runs out of quota, is rate-limited (429) or loses authorization.**
- Launch quick utilities from a launcher.
- Enable, disable and reorder modules from a single screen.
- Have the bar use no noticeable resources at idle.
- Update the core without losing modules or settings.

### Module author

- Create a module with just `manifest.json` and a command that returns JSON.
- Write an interactive module in plain JS or Svelte with a stable, typed `ctx` API.
- Declare settings with JSON Schema and get the form for free.
- Have an error in my module not break the bar.
- Validate my manifest with a command and see the errors.
- (Coding agent) Generate valid modules using only the guide and the examples.

---

## 4. Architecture

A pack with four widgets sharing the `core/` core. Modules are folders in `modules/` that the
core discovers and mounts in slots. **Modules never import `zebar`**: they receive `ctx`. Only `core/runtime`
calls Zebar, external processes and the network.

### 4.1 Repository vs. installation

The code lives in the private repo `labs/lab05-axi-bar` (D1) and is built in WSL. The result is copied to the
pack installed on Windows (`/mnt/c/Users/<user>/.glzr/zebar/axi-bar/`) with `pnpm deploy:win`.

```text
lab05-axi-bar/                     # repo
├── core/                          # core (Svelte 5 + strict TS)
│   ├── registry/  runtime/  slots/  overlays/  bus/  settings/  secrets/  notify/  sdk/
├── modules/                       # modules shipped with v1 (copied if missing)
├── bin/axi.ps1                    # Windows helper (index, settings, secrets, toasts)
├── zpack.base.json                # privilege base; zpack.json is generated (S4)
├── tests/                         # shared fixtures (e.g. CPA responses)
├── design/                        # artboards and briefs (visual source)
└── docs/                          # prd.md, plan.md, spikes.md, modules.md, adr/
```

```text
~/.glzr/zebar/axi-bar/             # installation
├── zpack.json                     # 4 widgets + privileges (generated)
├── dist/                          # bar.html, panel.html, sidebar.html, settings.html + assets
├── bin/axi.ps1
├── modules/                       # NEVER touched by a core update
│   ├── modules.json               # mandatory index (S2: Zebar does not list directories)
│   └── <id>/ manifest.json  index.js  panel.js  section.js ...
└── user/
    ├── settings.json              # settings (S5: atomic write + backup)
    ├── theme.css                  # token overrides
    └── backups/
```

**Golden rule:** updating the core replaces only `dist/`, `bin/` and `zpack.json`. `modules/` and `user/` belong to the user. The only exception is `pnpm deploy:win -- --update-modules [id...]`, which replaces bundled modules that are already installed (all or the ones given) and first saves a copy in `modules/.backup/<id>-<date>/`; it never touches `user/` or third-party modules.
Secrets are **not** in any file: they live in the Windows Credential Manager (D13).

### 4.2 Core components

| #   | Component     | Responsibility                                                                                                                                                                                                                       |
| --- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Registry      | Reads `modules/modules.json` (mandatory: Zebar does not list directories, S2), does an `import()` of each module, validates manifests (own JSON Schema), checks `apiVersion`, resolves `depends` (topological order, cycles = error) |
| 2   | Runtime       | Shared providers; process scheduler (global queue, max. 2 simultaneous `script`); `stream` processes; **HTTP client with an allowlist** (D13)                                                                                        |
| 3   | Slots         | Places items in `left`/`center`/`right` by `priority` and by the user's layout; collapses `auto`                                                                                                                                     |
| 4   | Item renderer | Draws the state of `script`/`stream` modules (icon, text, badge, state, tooltip, progress)                                                                                                                                           |
| 5   | Module host   | Mounts `ui` modules with an error boundary; if `mount` throws or takes > 2 s → `failed`                                                                                                                                              |
| 6   | Overlays      | Panel (popover) on demand; side sidebar with a toggle that reserves space; destroyed on close                                                                                                                                        |
| 7   | Bus           | Messages between windows via `BroadcastChannel` (S3: ~0.5 ms; same origin for all widgets)                                                                                                                                           |
| 8   | Settings      | Typed store, defaults, per-version migrations, generated form                                                                                                                                                                        |
| 9   | Secrets       | Reads secrets from Credential Manager via `bin/axi.ps1`; injects them into requests; never hands them to modules                                                                                                                     |
| 10  | Notify        | Badge in the bar and **Windows notification** (toast) with AppUserModelID `axi-bar` registered in HKCU (S12)                                                                                                                         |

### 4.3 Panel and sidebar

| Mode    | Window    | Size and position                                                                                                                                | What for                                          |
| ------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| popover | `panel`   | 360–400 px island, 8 px below the chip; aligned to the chip's island (left: left edge; center: centered; right: right edge); floats over windows | Detail of one module                              |
| sidebar | `sidebar` | **Right side, full height below the bar**, width `core.sidebar.width` (320–560, default 400); **reserves its space** (D7)                        | Control center with sections from several modules |

**Sidebar: a single mode, toggle.**

- **Open/close** with the same thing: GlazeWM shortcut, core button in the bar or `openSidebar()` from an item. It does not close with Esc, click outside or focus loss: it coexists with windows.
- **How it closes (S9):** Zebar ignores a second opening of the same widget and there is no way to close it from outside. Therefore:
  - the bar button and `openSidebar()` close it over the bus (`sidebar:close`, ~1 ms);
  - the GlazeWM shortcut opens the invisible `toggle` widget (`shell-exec zebar start-widget-preset --pack axi-bar --widget-name toggle --preset default`), which notifies the bars over the bus and closes itself;
  - the shortcut is optional: axi-bar never edits GlazeWM's configuration; the README has the line to paste.
- **Measured times (S9):** opening and GlazeWM re-tiling, ~1.0–1.2 s; closing and recovering the width, ~0.9–1.0 s.
- **Reserves space:** it registers as a Windows AppBar (`dockToEdge`), so the work area shrinks and GlazeWM re-tiles windows on open and close. It never covers windows.
- **Look:** Aurora's island (radius 10, 8 px margin at top, right and bottom) inside the reserved strip.
- **Monitor:** it opens on the monitor where it is invoked (the clicked bar's, or the one focused in GlazeWM if by shortcut). Only one sidebar at a time; if invoked on another monitor, it closes and opens on that one (preset with `monitorSelection: {type:'name'}`, ~1.5 s). Each window knows its monitor via `tauriWindow.currentMonitor()` (S6).
- **Sections:** each module can contribute one (`sidebarSection`); the core stacks them by `order` with a collapsible header. `openSidebar(sectionId)` opens the sidebar, expands that section and scrolls to it.
  - **The user rules** over the author: `core.sidebar.sections` (§7.1) sets the order, hides and collapses sections. The ones that do not appear in `order` go after, by their manifest `order`.
  - **Panel and section are different views** of the same data: the panel gives the detail (cards, charts, actions) and the section a compact summary that coexists with others. They are different files and the core never turns one into the other.
  - **Isolation:** if a section fails to load or mount, only that one shows the error; the others carry on.
- **With the sidebar open**, a click on an item with a section goes to its section instead of opening a popover. Popover and sidebar never open at the same time.
- **Plan B (S9)** if GlazeWM does not re-tile when the AppBar appears or disappears: a floating island over the windows with the same toggle.

### 4.4 Module lifecycle

1. `discovered` → appears in the index.
2. `validated` → valid manifest and compatible `apiVersion`; otherwise `rejected` with a reason visible in settings.
3. `resolved` → dependencies satisfied.
4. `active` → mounted; its command, stream or `mount` starts.
5. `failed` → runtime error; chip at 50 % with a red alert and tooltip; retry with backoff (5 s, 30 s, 2 min).
6. `disabled` → turned off by the user; consumes nothing.

### 4.5 Data flow of a module with network (quota)

```text
quota module (ui) ──ctx.http({ url, secret:'cpa-management-key' })──▶ core/runtime
   core/runtime: is the url in permissions.http? is the secret in permissions.secrets?
   core/secrets: value in memory (read once with axi.ps1 secret get)
   fetch → http://127.0.0.1:8317/v0/management/plugins/cpa-quota-api-extension/v1/…
   ◀── JSON (without the secret) ── module draws popover / section; on a transition → ctx.toast(...)
```

### 4.6 Visual direction (D3, D5–D7)

Source of truth: `design/axi-bar-aurora/BRIEF.md`, `01-aurora-native.html` and `02-quota-module.html`.

- **Bar identical to Aurora**: grid `1fr auto 1fr`, three islands, height 32, offsetY 4.
- **Only five pieces** for everything new: island, chip, focused workspace (gradient = selected/ON), 2 px meter, separator.
- **`--axi-*` tokens** mapped 1:1 to Aurora (Catppuccin Mocha + `#8dbcff` accent). Changing the palette = touching `:root` or `user/theme.css`.
- Radii 10 (surfaces), 7 (inner), 4 (checkboxes). Motion 160 ms ease only on interaction. No `backdrop-filter`.
- Dimmed text `#8f94ad` for AA contrast. `:focus-visible` and `prefers-reduced-motion` are mandatory.
- **ΛXI logo** in the left chip (D6). Workspaces with plain numbers.
- Icons: **bundled woff2 Nerd Font subset** (D2). Never remote fonts or scripts.

---

### 4.7 Module suites and connectors (D17)

A suite is several small modules that work together: for example, a chip, a sidebar section and a panel for the same app. Each one is still a module with its own `id`.

**What exists in v1:**

| Need              | How it is done                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Share functions   | Relative `import` of another module (`../sp-client/api`). The other module has to be in `depends`     |
| Share state       | Each window computes its own. The bus (`ctx.emit`/`ctx.on`) carries notices, it does not store values |
| Chained disabling | If a module is disabled or rejected, the registry rejects its dependents with the reason              |

Rules:

- A module has at most one chip, one panel and one section. Several chips = several modules of the same suite.
- Each window (bar per monitor, sidebar, panel, settings) loads its own copy of each file. A module-level variable exists once **per window**, not once in total.
- `depends` and the import check are ordering, not security: all modules are trusted (§7).

**Connector contract (fixed now, implemented when needed):**

A connector is the only module that talks to an external app. There is one per app; a visible module can depend on several. The other modules in the suite declare no permissions, only `depends`.

| Bus topic               | Direction       | Contents                                                             |
| ----------------------- | --------------- | -------------------------------------------------------------------- |
| `<connector>:status`    | connector → all | `starting` · `connected` · `down`                                    |
| `<connector>:<event>`   | connector → all | What the app reports, with `{ epoch, seq }` to discard stale notices |
| `<connector>:get-state` | request         | Current state, for whoever mounts late                               |
| `<connector>:<command>` | request         | Command to the app, with an id so it is not executed twice           |

Requests never throw: they return `{ ok: true, data }` or `{ ok: false, error }`, with `error` in `no_owner`, `timeout`, `down`, `rejected`, `too_large` or `disabled`.

**Pending a spike (when the first app needs a persistent connection):**

- A single owner of the connection across all windows (Web Locks), competing only from the bar because it is the only window with execution permission, and with heartbeats to detect a hung owner.
- `ctx.request` with the reply over the bus, `background` modules with no chip or section, a single helper process that shuts down if it stops receiving heartbeats, `ctx.spawn` with `write`.
- Line-based JSON-RPC 2.0 as a convention for helper processes, not as a core API.

**Discarded for v1:** `ctx.dependency` (the connector only lives in the owner window), semver ranges in `depends`, `retain` on the bus, `exports` field and import maps.

---

## 5. Specification: manifest and `ctx` API

The public contract is two things: `manifest.json` and the `ctx` object. Both are versioned with `apiVersion` (integer; v1 = 1).

### 5.1 Manifest fields

| Field            | Type                             | Req.             | Description                                                                                                                     |
| ---------------- | -------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | `^[a-z][a-z0-9-]{1,31}$`         | yes              | Same as the folder name                                                                                                         |
| `name`           | string                           | yes              | Visible name                                                                                                                    |
| `version`        | semver                           | yes              | Triggers settings migrations                                                                                                    |
| `apiVersion`     | integer                          | yes              | Contract version                                                                                                                |
| `kind`           | `script` \| `stream` \| `ui`     | yes              | §6                                                                                                                              |
| `description`    | string                           | no               | One line                                                                                                                        |
| `depends`        | string[]                         | no               | Required ids. Mandatory to import code from another module (§4.7)                                                               |
| `slot`           | `left` \| `center` \| `right`    | no (see note)    | Default slot                                                                                                                    |
| `priority`       | integer 0–100                    | no               | Order within the slot (default 50)                                                                                              |
| `collapse`       | `never` \| `auto`                | no               | Hideable if space is short                                                                                                      |
| `icon`           | string                           | no               | Glyph from the core set or the module's SVG                                                                                     |
| `command`        | object                           | if script/stream | `{ program, args, interval?, timeoutMs?, cwd?, output?, map? }`; `interval` ≥ 1000 ms; `output`/`map` in §6.1.1                 |
| `entry`          | string                           | if ui            | ES module of the item                                                                                                           |
| `panel`          | string                           | no               | ES module of the panel                                                                                                          |
| `panelMode`      | `popover` \| `sidebar` \| `user` | no               | Default `popover`                                                                                                               |
| `sidebarSection` | `{ entry, title, order }`        | no               | Sidebar section                                                                                                                 |
| `actions`        | object                           | no               | `click`, `rightClick`, `middleClick`, `scrollUp`, `scrollDown` → `openPanel` \| `openSidebar` \| `exec:<id>` \| `glazewm:<cmd>` |
| `execs`          | object                           | no               | `{ "<id>": { program, args } }` or `{ program, argsTemplate, params }` (C3)                                                     |
| `permissions`    | object                           | no               | See 5.2. Anything not declared is rejected                                                                                      |
| `settings`       | JSON Schema (subset, §7.3)       | no               | `type: object`, `default` on every property                                                                                     |

**Visible pieces:** a module needs a **chip** (`slot`) **or a section** (`sidebarSection`). Without `slot` it has no chip in the bar; that is why `panel`, `actions` and `collapse` require `slot`. Logic-only modules (no chip or section) are left for a future version.

### 5.2 Permissions

```json
{
  "shell": ["explorer"],
  "providers": ["battery", "network"],
  "http": ["http://127.0.0.1:8317"],
  "secrets": ["cpa-management-key"],
  "toast": true
}
```

- `http` replaces 1.0's `network: bool`: a list of exact **origins** (scheme + host + port). No wildcards in v1.
- `secrets`: logical names. The module never reads the value; it only asks the core to inject it into a request.
- `httpNative` (a subset of `http`) and `secretFiles`: for local apps that reject browser requests (any
  `Origin` header), `ctx.http` goes through the `axi.ps1 http` helper, which reads the token itself (from `secretFiles` or from
  Credential Manager). See [ADR 0001](adr/0001-native-http-helper.md).
- `toast`: may launch Windows notifications.
- The Modules page shows the permissions before enabling a module for the first time.
- **Applying `shell` permissions requires restarting Zebar** (S4 partial): Zebar does not reload `zpack.json`. `axi.ps1 sync` warns about it and `sync -Restart` restarts Zebar (the notice in Settings is left for later). `dist/` and `modules/` are picked up when the widget is reopened.

### 5.3 `ctx` API

```ts
export interface UiModule {
  mount(el: HTMLElement, ctx: ModuleContext): void | Promise<void>;
  unmount?(): void;
  migrate?(old: unknown, fromVersion: string): unknown;
}

export interface ModuleContext {
  readonly apiVersion: 1;
  readonly module: { id: string; version: string; dir: string };
  readonly where: 'bar' | 'panel' | 'sidebar';

  settings: { get<T = unknown>(): T; onChange(cb: (v: unknown) => void): () => void };
  providers: { get(name: ProviderName): Readable<unknown> };
  icons: {
    render(
      name: string,
      opts?: { level?: number; charging?: boolean; off?: boolean },
    ): SVGElement | HTMLElement;
  };

  exec(
    id: string,
    params?: Record<string, string>,
  ): Promise<{ stdout: string; stderr: string; code: number }>;
  spawn(id: string, onLine: (line: string) => void): () => void;
  http<T = unknown>(req: HttpRequest): Promise<HttpResponse<T>>; // only origins from permissions.http

  openPanel(payload?: unknown, opts?: { mode?: 'popover' | 'sidebar' }): void;
  openSidebar(sectionId?: string): void;
  closePanel(): void;

  notify(n: { level: 'info' | 'warning' | 'critical'; text: string }): void; // badge/state in the bar
  toast(t: { title: string; body: string; tag?: string }): Promise<void>; // Windows notification
  glazewm(command: string): Promise<void>;
  emit(topic: string, data: unknown): void; // prefixed with the module id
  on(topic: string, cb: (data: unknown) => void): () => void;
  schedule(everyMs: number, fn: () => void | Promise<void>): () => void; // the only timer allowed
  visible: Readable<boolean>; // false with the bar hidden or in full screen
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
}

export interface HttpRequest {
  url: string; // absolute; its origin must be in permissions.http
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: unknown; // JSON
  secret?: string; // name in permissions.secrets → Authorization: Bearer <value>
  timeoutMs?: number; // default 10000, max. 30000
}
export interface HttpResponse<T> {
  status: number;
  ok: boolean;
  data: T | null;
  error?: string;
}
```

Contract rules:

- `ctx` is the only door. A module does not import `zebar` nor use `fetch`/`setInterval` directly (enforced by the module lint, §9).
- `Readable` follows Svelte's store contract (`subscribe`), usable from plain JS.
- `ctx.http` never returns request headers or the secret; errors are normalized (`timeout`, `network`, `http_<code>`, `invalid_json`).
- `ctx.toast` is limited to 1 per `tag` every 5 min and 10 per hour per module.
- Incompatible changes = `apiVersion: 2`; core v2 loads v1 modules with an adapter for at least one major version.

### 5.4 Example: `power-net`

```json
{
  "id": "power-net",
  "name": "Power and network",
  "version": "1.0.0",
  "apiVersion": 1,
  "kind": "ui",
  "slot": "right",
  "priority": 30,
  "collapse": "never",
  "entry": "index.js",
  "panel": "panel.js",
  "panelMode": "user",
  "sidebarSection": { "entry": "section.js", "title": "Power and network", "order": 10 },
  "actions": { "click": "openPanel", "rightClick": "exec:wifi-settings" },
  "execs": {
    "wifi-settings": { "program": "explorer", "args": ["ms-settings:network-wifi"] },
    "power-settings": { "program": "explorer", "args": ["ms-settings:powersleep"] }
  },
  "permissions": { "shell": ["explorer"], "providers": ["battery", "network"] },
  "settings": {
    "type": "object",
    "properties": {
      "showPercent": { "type": "boolean", "default": true, "title": "Show percentage" },
      "showWifiName": { "type": "boolean", "default": false, "title": "Show network name" },
      "lowThreshold": {
        "type": "integer",
        "default": 20,
        "minimum": 5,
        "maximum": 50,
        "title": "Low battery (%)"
      },
      "criticalThreshold": {
        "type": "integer",
        "default": 10,
        "minimum": 1,
        "maximum": 30,
        "title": "Critical battery (%)"
      },
      "hideBatteryIfNone": {
        "type": "boolean",
        "default": true,
        "title": "Hide battery if there is none"
      }
    }
  }
}
```

The `quota` manifest is in §10.5.

---

## 6. Module types and data contract

| Type     | Data                                        | Interface             | Cost                     | Typical case               |
| -------- | ------------------------------------------- | --------------------- | ------------------------ | -------------------------- |
| `script` | `shellExec` every `interval`                | Generic item          | One process per run      | gpu-temp                   |
| `stream` | `shellSpawn` once; one JSON line per update | Generic item          | One live process         | logs, watchers             |
| `ui`     | `ctx` (providers, exec, spawn, http, bus)   | Written by the module | Whatever the module does | power-net, launcher, quota |

### 6.1 Output contract (`script` and `stream`)

```json
{
  "text": "3",
  "icon": "check-square",
  "tooltip": "3 pending, 1 due today",
  "state": "warning",
  "badge": 1,
  "hidden": false,
  "progress": 0.4,
  "level": 0.6,
  "charging": false,
  "data": {}
}
```

| Field               | Type                                               | Effect                                                    |
| ------------------- | -------------------------------------------------- | --------------------------------------------------------- |
| `text`              | string ≤ 40                                        | Text (ellipsis)                                           |
| `icon`              | string                                             | Overrides the manifest's                                  |
| `tooltip`           | string                                             | On hover                                                  |
| `state`             | `normal`\|`active`\|`warning`\|`critical`\|`muted` | Color by tokens                                           |
| `badge`             | integer ≥ 0                                        | Red pill; 0 hides it                                      |
| `hidden`            | bool                                               | Hides the item                                            |
| `progress`          | 0–1                                                | 2 px meter                                                |
| `level`, `charging` | 0–1, bool                                          | Icon variant with level (battery, wifi, ethernet, volume) |
| `data`              | object                                             | Passed to the panel; the core does not interpret it       |

Only `text` or `icon` are required.

### 6.1.1 Third-party commands without a wrapper (`output` and `map`, D16)

To use any existing command (like YASB's `custom` widget) without writing a script that translates its output:

| `command` field | Values                       | Effect                                                                                                                                 |
| --------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `output`        | `json` (default) \| `text`   | `json`: the output must follow §6.1 or be transformed with `map`. `text`: the output (without trailing whitespace) goes to `data.text` |
| `map`           | object §6.1 field → template | Builds the §6.1 output from the command's                                                                                              |

- **Templates:** field substitution only, `{data.path.to.field}` or `{data.list.0}`; code is never executed. A nonexistent field is replaced by an empty string and leaves a warning in the log.
- **Types:** `text`, `tooltip`, `icon` and `state` are strings. `progress`, `level` and `badge` accept a template that is a single numeric field (`"{data.load}"`); if it is not a number, the item becomes `muted`.
- With `map`, the result is validated the same as §6.1. Without `map` and with `output: json`, the output is validated as is.

```json
{
  "id": "gpu-temp",
  "kind": "script",
  "command": {
    "program": "nvidia-smi",
    "args": ["--query-gpu=temperature.gpu", "--format=csv,noheader"],
    "interval": 10000,
    "output": "text",
    "map": { "text": "{data.text}°", "icon": "thermometer", "tooltip": "GPU {data.text} °C" }
  }
}
```

### 6.2 Robustness

- Invalid or out-of-schema JSON → last valid state in `muted` and an error in the log.
- `script`: default timeout 5000 ms; it is killed and counts as a failure; never two simultaneous runs of the same module.
- `stream`: if it ends, it is relaunched with backoff (1 s, 5 s, 30 s, then every 2 min). Partial lines accumulate; max. 64 KB per line. Empty line = heartbeat.
- stdin: nothing in v1. S1 confirmed it works (with the wrapper below); v1.1+ will send panel commands as JSON Lines.

### 6.2.1 Process rules (S1)

- **Own `kill`/`write`:** in zebar 3.3.1, `ShellProcess.kill()` and `.write()` always fail (they send `processId`; Rust expects `pid`). The core wraps them in `core/runtime/shell.ts` with `__TAURI_INTERNALS__.invoke('shell_kill' | 'shell_write', { pid, … })`, verified in S1, and it is re-tested on every Zebar version.
- **Tracked children:** the core stores the `pid` of each `shellSpawn` and kills them when the module or widget unloads. Zebar does not: in S1 `ping -t` processes were left orphaned.
- **Line output:** `onStdout` delivers lines with their `\r\n`; the core strips it. `onExit` carries `code` (not `exitCode`, as the types say).
- **Encoding:** every PowerShell child starts with `[Console]::OutputEncoding=[Text.Encoding]::UTF8;` (without it, `ñ` and `Λ` arrive broken). `axi.ps1` sets it on startup.
- **Arguments:** never pass JSON through `cmd /c echo` (quotes come back escaped). A large argument is split: Windows cuts the command line at 32,767 characters.
- **Privileges:** `argsRegex` is matched against the args joined by spaces, anchored with `^…$`. Errors: `No shell privileges found for program 'x'` and `Arguments '…' are not allowed for program 'x'`.

### 6.3 Minimal `ui` module

```js
// modules/launcher/index.js
export function mount(el, ctx) {
  const btn = document.createElement('button');
  btn.className = 'axi-chip';
  btn.append(ctx.icons.render('bolt'));
  btn.title = 'Utilities';
  btn.onclick = () => ctx.openPanel();
  el.append(btn);
}
export function unmount() {}
```

The core exposes base classes (`axi-chip`, `axi-island`, `axi-meter`, `axi-sep`, `axi-badge`, `axi-state-*`) and the `--axi-*` tokens.

---

## 7. Settings, persistence, secrets and permissions

### 7.1 Settings document

A single document with `core` and `modules.<id>` sections, in `user/settings.json` (S5). It is read with `fetch` and written with
`axi.ps1 settings-write` (chunked base64, temp file + `Move-Item`, copy in `user/backups/`). Saving takes ~0.35 s.
`localStorage` keeps a mirror so startup does not wait for the `fetch`.

```json
{
  "schemaVersion": 1,
  "core": {
    "theme": "aurora",
    "height": 32,
    "layout": {
      "left": ["workspaces", "focused-window"],
      "center": ["clock", "media"],
      "right": ["quota", "gpu-temp", "launcher", "system", "systray", "power-net"]
    },
    "disabled": [],
    "sidebar": {
      "width": 400,
      "sections": { "order": ["power-net", "quota"], "hidden": [], "collapsed": ["system"] }
    },
    "animations": "interaction"
  },
  "modules": {
    "quota": {
      "_version": "0.1.0",
      "baseUrl": "http://127.0.0.1:8317",
      "refreshSeconds": 120,
      "warnBelow": 25,
      "criticalBelow": 10,
      "notify": {
        "quotaCritical": true,
        "rateLimited": true,
        "unauthorized": true,
        "degraded": false,
        "recovery": false
      }
    }
  }
}
```

**Secrets are never stored here**, nor in `localStorage`, nor in exports.

### 7.2 Settings window

- **Layout:** three columns with a 60 % preview of the bar; drag to move; a switch per module.
- **Modules:** list with lifecycle state, version, permissions and generated form. `secret` fields with "Save in Credential Manager" and "Test connection".
- **Appearance:** theme, height, font; overrides in `user/theme.css`.
- **Diagnostics:** live processes, last run and duration, recent HTTP requests (without headers), errors, memory if obtainable.
- Import/Export; undo the last change; a single instance (Web Locks).

### 7.3 Form from JSON Schema

Supported subset: `boolean` (switch), `string` (input), `string`+`enum` (chips or select),
`integer`/`number` with `minimum`/`maximum` (slider), array of `string` (list), one-level nested `object` (group),
and the extension `"x-axi-secret": "<name>"` for secret fields (not saved in the document).
`title` and `description` as label and help. Everything else is rejected on validation, with a clear message.
Cross-field rules (e.g. `criticalBelow < warnBelow`) are provided by the module with an optional `validate(values)` in its entry.

### 7.4 Migrations

When `version` changes: applies new defaults, removes keys that no longer exist, saves a copy in
`user/backups/settings-<date>.json`. `migrate(old, fromVersion)` for complex cases.

### 7.5 Secrets (D13)

- They are stored in the **Windows Credential Manager** with target `axi-bar:<name>` (e.g. `axi-bar:cpa-management-key`), generic type, local persistence. Tested in S11 from PowerShell 5.1 without extra modules.
- `bin/axi.ps1 secret set|get|delete <name>`. `set` reads the value from stdin (never from arguments, which would end up in history and in `argsRegex`).
- The core reads each secret **once** on first use with `shellExec` of `axi.ps1 secret get` (S11: ~0.35–0.45 s cold), with an exact `argsRegex` for that name, and keeps it only in `core/secrets` memory. If a request returns 401, it re-reads it once.
- Modules never receive the value. Logs and Diagnostics mask any `Authorization`.
- Honest limit: the core and `ui` modules share a webview; this is a barrier of **convention**, documented as such (§8, Security).

### 7.6 Shell permissions

**S4 findings:** `argsRegex` searches within the args joined by spaces; without `^…$` it lets extra text through, so the core
**always anchors** the templates. Zebar only reads `zpack.json` at startup, and `start-widget-preset` exits with code 0 even if it fails
(the error only shows up in `errors.log`). `axi.ps1 sync` generates `zpack.json` from the modules' permissions and warns about
restarting Zebar. After M3: store its hash and, if it differs from the loaded one, show "Restart Zebar" in Settings.

1. Each manifest declares in `permissions.shell` the programs of `command` and `execs`.
2. `zpack.json` is generated from `zpack.base.json` + manifests with `axi.ps1 sync` (S4), PowerShell only; `deploy:win` runs it. For `argsTemplate`, the sync generates an exact `argsRegex` with the typed parameters (C3). `string` allows only `[A-Za-z0-9 ._-]` (up to 200); the rest of the text travels in base64. Module rules go to bar, panel and sidebar.
3. The core rejects at runtime any undeclared `exec`/`spawn`/`http`, even if Zebar would allow it.
4. `ui` modules do not receive the `zebar` object; only `ctx`.

---

## 8. Non-functional requirements

### Performance

| Requirement                     | v1 target                                                                                                  | How it is measured             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Idle windows                    | 1 per monitor (bar)                                                                                        | Zebar tray                     |
| Max. open windows               | Bar per monitor + sidebar (on one monitor) + one panel or settings window                                  | Tray + Diagnostics             |
| Panel / sidebar                 | Panel: created on open and destroyed on close or after 30 s without focus. Sidebar: lives while it is open | Diagnostics                    |
| Simultaneous `script` processes | Max. 2 (global queue)                                                                                      | Diagnostics                    |
| Minimum interval                | 1000 ms; the scheduler aligns to multiples of 1 s and staggers                                             | Diagnostics                    |
| HTTP requests                   | Max. 2 simultaneous per module; none with the bar hidden                                                   | Diagnostics                    |
| Startup                         | Bar with native modules in < 1 s                                                                           | `performance.now()` in the log |
| Idle CPU                        | ≤ Zebar's starter bar with the same providers (S8 baseline)                                                | Task Manager, 5 min            |
| Memory                          | ≤ empty webview baseline (S8: ~190 MB private per pack) + 30 % with 6 modules                              | Task Manager                   |
| `dist/` size                    | ≤ 400 KB without the font; font subset ≤ 60 KB                                                             | `pnpm size` in CI              |

Practices: Svelte 5 with runes, no UI libraries; animations only on interaction; no per-module `setInterval`
(everything goes through the scheduler, `ctx.schedule`); polling and requests paused with `ctx.visible = false`.

### Compatibility

- Zebar **3.3.x** (installed: settings schema v3.3.1). npm `zebar` version pinned and documented.
- GlazeWM 3.x. axi-bar **never** uses `runCommand('shell-exec …')` (restriction announced in Zebar 3.3.0).
- Windows 11 (10 if it is cheap). Updated WebView2. Multiple monitors. DPI 100–200 %.
- CLIProxyAPI ≥ v8 with `plugins.enabled: true` and the `cpa-quota-api-extension` plugin v0.3.x (only for `quota`).

### Reliability

- A module never takes the bar down: error boundary, timeouts and backoff per module.
- Corrupt settings → defaults, broken file as `.bak`, notice.
- Errors in a circular buffer visible in Diagnostics.

### Security

- Only programs in `permissions.shell` and origins in `permissions.http`. Fixed `args` or typed `argsTemplate`.
- Secrets only in Credential Manager; never in files, logs, exports or process arguments.
- No network except what is declared. axi-bar does not call AI providers (D9).
- Recommendation to the user (outside the code): CPA with `allow-remote: false` and the port published only on `127.0.0.1`.

### Accessibility

- AA contrast, `:focus-visible`, keyboard navigation in popover, sidebar and settings; Esc closes.
- `prefers-reduced-motion` disables animations. Correct ARIA roles (`dialog`, `switch`, `radiogroup`, `listbox`).

---

## 9. Engineering and quality (mandatory)

No milestone is closed without meeting this section. The plan applies it as the **definition of done** (`plan.md` §2).

### 9.1 Toolchain

| Area              | Tool                                                                                                                                                                                          | Rule                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Packages          | pnpm (version pinned in `packageManager`), Node LTS pinned in `.nvmrc`                                                                                                                        | Versioned lockfile; `pnpm install --frozen-lockfile` in CI                                                |
| Language          | TypeScript `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`                                                                                                               | No implicit `any`; explicit `any` only with a justifying comment                                          |
| UI                | Svelte 5 (runes) + Vite                                                                                                                                                                       | No third-party runtime in the bar except `zebar`                                                          |
| Lint              | ESLint flat config: `typescript-eslint` (type-checked), `eslint-plugin-svelte`, own `no-restricted-imports/globals` rule in `modules/` (`zebar`, `fetch`, `setInterval`)                      | 0 errors, 0 warnings                                                                                      |
| Format            | Prettier + `prettier-plugin-svelte`; EditorConfig                                                                                                                                             | `format:check` in CI                                                                                      |
| Types             | `tsc --noEmit` + `svelte-check`                                                                                                                                                               | 0 errors                                                                                                  |
| Unit tests        | Vitest + `@testing-library/svelte` (jsdom)                                                                                                                                                    | Coverage ≥ 85 % lines in `core/registry`, `core/settings`, `core/runtime`, `core/slots` and `quota` logic |
| Contracts         | Manifest and settings JSON Schema in `core/sdk/schemas/`; parity tests of the own validator against Ajv (dev only)                                                                            | Ajv never enters `dist/`                                                                                  |
| External fixtures | Real responses from the CPA plugin in `tests/fixtures/cpa-quota/` (from `design/axi-bar-aurora/samples/`)                                                                                     | Every plugin version change regenerates fixtures with its own code                                        |
| E2E/visual        | Playwright (Chromium) over the `dist/` HTML files with a simulated `zebar`                                                                                                                    | Screenshots of the key views compared with a threshold                                                    |
| Accessibility     | `@axe-core/playwright` in the e2e tests                                                                                                                                                       | 0 serious/critical violations                                                                             |
| PowerShell        | PSScriptAnalyzer + Pester 5 (run with `powershell.exe` from WSL or on a Windows runner)                                                                                                       | 0 warnings; `axi.ps1` tests                                                                               |
| Markdown          | markdownlint-cli2 + relative link check                                                                                                                                                       | 0 errors                                                                                                  |
| Size              | `size-limit` (or own script) over `dist/`                                                                                                                                                     | Limits from §8                                                                                            |
| Hooks             | lefthook: pre-commit (format + lint of changed files), commit-msg (Conventional Commits)                                                                                                      | `--no-verify` is not used                                                                                 |
| CI                | GitHub Actions: Linux job (lint, format, types, unit, e2e, size, md) on every change; Windows job (Pester, PSScriptAnalyzer, `axi.ps1` smoke) only if PowerShell files or the workflow change | All green to merge (protected branch if the GitHub plan allows it)                                        |

Single command: `pnpm check` = `format:check` + `lint` + `typecheck` + `test` + `test:e2e` + `size` + `lint:md`.
`pnpm check:ps` runs the PowerShell part.

### 9.2 Practices

- **Test first** on pure logic (validator, layout, scheduler, `quota` state computation, notification transitions).
- **No side effects in logic modules:** `core/*/logic.ts` pure and testable; thin adapters for Zebar, `fetch`, `shellExec`.
- **Simulated Zebar adapter** (`core/runtime/zebar.fake.ts`) for tests and e2e; no test needs Windows except the PowerShell ones.
- **Commits per unit of work** (code + tests + docs together), Conventional Commits, PR ≤ 400 changed lines except generated files.
- **Review:** each PR describes what to review first, what is out of scope and how it was verified.
- **Versioning:** SemVer for the core and each module; `CHANGELOG.md` (Keep a Changelog) updated in the same PR.

### 9.3 Living documentation

| Document                 | Contents                                                         | Updated when                                           |
| ------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------ |
| `README.md`              | What it is, installation, development, commands                  | Installation or commands change                        |
| `docs/prd.md`            | This PRD                                                         | A decision, contract or scope changes                  |
| `docs/plan.md`           | Milestones and status                                            | A milestone is closed or rethought                     |
| `docs/spikes.md`         | Result of each spike with version, code, decision and source     | A spike is resolved                                    |
| `docs/modules.md`        | Author guide: three types, permissions, `ctx`, copyable examples | `ctx`, manifest or permissions change                  |
| `docs/adr/NNNN-*.md`     | Non-trivial architecture decisions                               | A decision is made that contradicts or extends the PRD |
| `core/sdk/*.d.ts`        | Generated public types                                           | The contract changes                                   |
| `modules/<id>/README.md` | What it does, permissions, settings, data source                 | The module changes                                     |
| `CHANGELOG.md`           | Changes per version                                              | Every PR with a visible effect                         |

---

## 10. Initial modules

v1 ships with **eleven** modules covering the three types. References: `power-net` (provider and icon contract) and `quota` (network and secrets contract).

| Module         | Type   | Slot   | What it does                                                                   | Click                             |
| -------------- | ------ | ------ | ------------------------------------------------------------------------------ | --------------------------------- |
| power-net      | ui     | right  | Battery (5 levels, bolt, color) and network (wifi 0–4, ethernet, disconnected) | Detail (popover or sidebar)       |
| workspaces     | ui     | left   | GlazeWM workspaces, focus on click, scroll, tiling mode                        | —                                 |
| focused-window | ui     | left   | Process and title of the focused window                                        | —                                 |
| clock          | ui     | center | Configurable date and time                                                     | Calendar                          |
| media          | ui     | center | Current track and controls                                                     | Sessions                          |
| system         | ui     | right  | CPU, RAM and volume with a meter                                               | 5 min charts (sidebar section)    |
| systray        | ui     | right  | System tray                                                                    | —                                 |
| gpu-temp       | script | right  | GPU temperature with `nvidia-smi`, `output: text` + `map` (D16)                | Tooltip                           |
| launcher       | ui     | right  | Utilities panel                                                                | Grid of actions                   |
| **quota**      | ui     | right  | AI plan quotas via CPA                                                         | Accounts popover; sidebar section |
| demo-stream    | stream | right  | Example and test of the stream type; off by default                            | —                                 |

### 10.1 gpu-temp

First `script` module and an example of D16: only `manifest.json`, no JS or own script.

- `command`: `nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader`, `interval` 10,000 ms, `output: "text"`.
- `map`: `text` = `{data.text}°`, `icon` = `thermometer`, `tooltip` = `GPU {data.text} °C`.
- `permissions.shell`: `nvidia-smi` with an exact `argsRegex`. If the command fails (no NVIDIA GPU), the item becomes `muted`.
- Settings: interval; hide with 0.

It replaces `tasks` in v1. Tasks will arrive with a module for **Super Productivity** (out of scope, §13).

### 10.2 power-net

- Reads `battery` and `network` from `ctx.providers`; icons with `ctx.icons`. Fields confirmed in S10:
  - Battery: `chargePercent`, `state` (`charging`/`discharging`/`full`/`empty`/`unknown`), `isCharging`, `timeTillEmpty`/`timeTillFull` (ms or `null`), `healthPercent`.
  - Network: only `defaultInterface` (`type` `wifi`/`ethernet`, `ipv4Addresses` with `/24` prefix) and `defaultGateway` (`ssid`, `signalStrength` 0–100). Never `interfaces[]`: Wi-Fi Direct shows up as `wifi` and Bluetooth PAN as `ethernet`. A speed of 2⁶⁴ means "unknown".
  - Read `errorMap`, not `hasErrors` (it is `true` with no errors). Without a battery (desktop machine): unverified.
- Bar: level and bolt; color below `lowThreshold`/`criticalThreshold`; wifi by signal, ethernet or crossed out.
- Without a battery: hidden if `hideBatteryIfNone`. If the provider fails at startup (3.3.1 bug), it retries with backoff.
- Detail: percentage, state, remaining time, health; network with type, SSID, signal, IP and live traffic (only with the panel open).
- Sidebar section "Power and network", order 10. No external processes.

### 10.3 launcher

Actions in settings `{ label, icon, program, args }`, only with programs from `permissions.shell`. Optional shortcut from GlazeWM.

### 10.4 system, media, systray, workspaces, focused-window, clock

Equivalent to Aurora with the pieces from §4.6. `system` contributes a "System" section (order 20).

### 10.5 quota — AI plan limits

Design: `design/axi-bar-aurora/02-quota-module.html` and `BRIEF-quota.md`. Real sample data: `samples/`.

**Data source (D9).** Only the **`cpa-quota-api-extension`** plugin (dinhkarate, MIT, v0.3.0) installed in CPA.
axi does not talk to providers, does not replicate CPAMC logic and does not use `/requests/api-call`.

Base: `http://127.0.0.1:8317/v0/management/plugins/cpa-quota-api-extension/v1` (under `/v8` it returns 404).
`Authorization: Bearer <management-key>` header injected by the core.

| Route                      | When                                        | Use                                                                                 |
| -------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /status`              | On startup and after a failure              | Plugin loaded (`plugin_id`, `version`); if it fails → module `failed` with a reason |
| `GET /quotas`              | Every `refreshSeconds` with the bar visible | Cards. Reads the plugin's cache (TTL 30 min, `request-triggered`)                   |
| `GET /quotas?refresh=true` | Only the "Check now" button (60 s cooldown) | Forces a query to providers through CPA                                             |
| `GET /health`              | In the same cycle as `/quotas`              | Per-account state and summary; basis of the notifications                           |
| `GET /incidents?limit=10`  | With the sidebar open, in the same cycle    | Latest failures                                                                     |

Frequency (resolves the former Q3): reading every 120 s (60–900) is cheap because the plugin serves its cache;
at most it triggers one real query to each provider every 30 min, compatible with Claude's limit.
No reads with the bar hidden or in full screen.

**Internal data model** (pure adapter `quota/logic.ts`, tested with the fixtures):

| Provider    | Source in `/quotas`                             | Bars                                                                                                          |
| ----------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Claude      | `windows[]`: `five_hour`, `seven_day`           | "5 h", "Weekly"                                                                                               |
| Codex       | `windows[]`: `primary` (5 h), `secondary` (7 d) | "5 h", "Weekly"                                                                                               |
| Antigravity | flat `models[]`                                 | "Gemini" (`gemini-*`) and "Claude · GPT" (`claude-*`, `gpt-*`): minimum of the group; tooltip with the models |
| Gemini CLI  | per the plugin                                  | generic: one bar per window or model                                                                          |
| Unknown     | —                                               | Generic list, without breaking                                                                                |

- Account with `status: "error"` → error card with `error.code`/`upstream_status` and a suggested action.
- **Own state** per account, by precedence: `/health` state (`unauthorized`, `forbidden`, `rate_limited`, `unavailable`, `degraded`, `disabled`; `unknown` or no entry = no data, the quota decides) > quota (`critical` if the minimum < `criticalBelow`, `warning` if < `warnBelow`) > `ok`.
  The plugin's `status: available` is not used, since it is `available` as long as **any** bucket has > 0 %.
- Join `/quotas` ↔ `/health` by `auth_index`. `/incidents` carries no email: it is cross-referenced with `/quotas` by `auth_index`.
- A module that depends on a disabled one ends up `rejected` with a reason (registry, M2-2).

**Surfaces.**

- **Chip (D10):** only the icon, no %, meter or badge (for now). `failed` state if the plugin does not respond.
- **400 px popover:** header with the cache age and the `/health` summary; filters by provider with a count; sorted cards (attention first, then lowest quota) with provider, email, state pill, context line (last code, last success) and bars; footer "Check now" and "Open in the control center". **The account's plan is not shown.**
- **Sidebar "AI quotas" (order 25):** summary, the worst account per provider, latest failures from `/incidents`, "View all N accounts" button.
- **Settings:** connection (URL, key, plugin state, "Test connection"), interval, thresholds and notifications.

**Notifications (D11).** They are computed in memory by comparing the previous cycle with the current one; the first cycle only sets the baseline.

| Event                                                         | Setting                | Default | Example text                                            |
| ------------------------------------------------------------- | ---------------------- | ------- | ------------------------------------------------------- |
| Quota below `criticalBelow` (once per window, key `reset_at`) | `notify.quotaCritical` | on      | "Claude miguel@: 5 h at 8 %, resets 16:42"              |
| → `rate_limited`                                              | `notify.rateLimited`   | on      | "Antigravity dani@ rate-limited until 15:10"            |
| → `unauthorized`/`forbidden`                                  | `notify.unauthorized`  | on      | "Antigravity eli@ unauthorized: sign in again in CPAMC" |
| → `degraded`                                                  | `notify.degraded`      | off     | "Antigravity caro@ degraded: 3 × 503 failures"          |
| Back to `healthy`                                             | `notify.recovery`      | off     | "Claude miguel@ operational again"                      |

The plugin's webhook is not used (it only carries pool aggregates and requires an HTTP server). No state of its own on disk.

**Manifest.**

```json
{
  "id": "quota",
  "name": "AI quotas",
  "version": "0.1.0",
  "apiVersion": 1,
  "kind": "ui",
  "description": "Limits of your AI plans, read from CLIProxyAPI's cpa-quota-api-extension plugin",
  "slot": "right",
  "priority": 20,
  "collapse": "auto",
  "entry": "index.js",
  "panel": "panel.js",
  "panelMode": "popover",
  "sidebarSection": { "entry": "section.js", "title": "AI quotas", "order": 25 },
  "actions": { "click": "openPanel", "rightClick": "openSidebar" },
  "permissions": {
    "http": ["http://127.0.0.1:8317"],
    "secrets": ["cpa-management-key"],
    "toast": true
  },
  "settings": {
    "type": "object",
    "properties": {
      "baseUrl": {
        "type": "string",
        "default": "http://127.0.0.1:8317",
        "title": "CLIProxyAPI URL"
      },
      "managementKey": {
        "type": "string",
        "default": "",
        "title": "Management key",
        "x-axi-secret": "cpa-management-key"
      },
      "refreshSeconds": {
        "type": "integer",
        "default": 120,
        "minimum": 60,
        "maximum": 900,
        "title": "Read the plugin every (s)"
      },
      "warnBelow": {
        "type": "integer",
        "default": 25,
        "minimum": 5,
        "maximum": 50,
        "title": "Warning below (%)"
      },
      "criticalBelow": {
        "type": "integer",
        "default": 10,
        "minimum": 1,
        "maximum": 30,
        "title": "Critical below (%)"
      },
      "hidden": {
        "type": "array",
        "items": { "type": "string" },
        "default": [],
        "title": "Hidden accounts (auth_index)"
      },
      "notify": {
        "type": "object",
        "title": "Windows notifications",
        "properties": {
          "quotaCritical": {
            "type": "boolean",
            "default": true,
            "title": "Quota below critical"
          },
          "rateLimited": {
            "type": "boolean",
            "default": true,
            "title": "Rate-limited account (429)"
          },
          "unauthorized": {
            "type": "boolean",
            "default": true,
            "title": "Unauthorized account (401/403)"
          },
          "degraded": { "type": "boolean", "default": false, "title": "Degraded account" },
          "recovery": { "type": "boolean", "default": false, "title": "When it recovers" }
        }
      }
    }
  }
}
```

`baseUrl` can only point to an origin from `permissions.http`; changing it to another host requires editing the manifest (and accepting the permission).
`validate` requires `criticalBelow < warnBelow`.

**External dependencies of the module (and their state on the author's machine):** CPA v8.0.72 in Docker, `plugins.enabled: true`,
plugin v0.3.0 loaded (18 Nov 2026), 5 Antigravity accounts and 2 Claude accounts.

---

## 11. Spikes

They are resolved on Windows with Zebar 3.3.x before building what they block. Deliverable: `docs/spikes.md`
(versions, code, result, decision, source) and this PRD updated.

**Results:** [docs/spikes.md](spikes.md). S1–S5 and S7–S12 resolved (18 Nov 2026); S6 researched and resolved. No plan B was needed. Decisions in §4.3, §4.2, §5.2, §6.2.1, §7.2, §7.5, §7.6, §8 and §10.2.

| Id      | Question                                                                                                                                                                                  | What we already know                                                                                                                                    | Plan B                                                                                              | Blocks |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| S1      | Signatures of `shellExec`/`shellSpawn`; stdin; killing processes; privileges                                                                                                              | **Resolved:** works; own `kill`/`write` (§6.2.1)                                                                                                        | No stdin: execs. No kill: one process per module                                                    | M2     |
| S2      | Can `modules/` be listed and `import()` done dynamically from the webview?                                                                                                                | —                                                                                                                                                       | Modules compiled with the core (Vite glob) + documented `pnpm build`                                | M2     |
| S3      | Channel between bar, panel, sidebar and settings                                                                                                                                          | —                                                                                                                                                       | `user/bus.json` + 250 ms polling only with an overlay open                                          | M3     |
| S4      | Combine module privileges into `zpack.json`; hot reload                                                                                                                                   | `argsRegex` per command                                                                                                                                 | "Copy block" button in settings                                                                     | M3     |
| S5      | Read/write `user/settings.json`?                                                                                                                                                          | —                                                                                                                                                       | `localStorage` + export/import                                                                      | M3     |
| S6      | Bar per monitor and the panel's monitor                                                                                                                                                   | `monitorSelection: {type:"all"}`                                                                                                                        | Primary monitor only                                                                                | M5     |
| S7      | Weight of the Nerd Font subset                                                                                                                                                            | Bundled Nerd Font decided (D2)                                                                                                                          | Lucide in a sprite                                                                                  | M2     |
| S8      | Cost of an empty widget, the starter and the prototype                                                                                                                                    | —                                                                                                                                                       | —                                                                                                   | M2     |
| S9      | Side sidebar as an AppBar: does it reserve space and does GlazeWM re-tile on open and close? Can a GlazeWM shortcut toggle a Zebar widget? Moving between monitors?                       | `anchor`, `offset`, `%`, `dockToEdge`                                                                                                                   | Floating island over the windows, same toggle                                                       | M3     |
| S10     | Fields of `battery` and `network`                                                                                                                                                         | —                                                                                                                                                       | `netsh`/`Get-NetAdapter` every 30 s only with the panel open                                        | M2     |
| **S11** | From Zebar's webview: does `fetch` to `http://127.0.0.1:8317` work (CSP, mixed content, CORS)? Does `axi.ps1 secret get` read Credential Manager without extra modules in PowerShell 5.1? | CPA answers `Access-Control-Allow-Origin: *` and allows `Authorization`                                                                                 | HTTP via `axi.ps1 http` (`Invoke-RestMethod`) through `shellExec`, secret read in the script itself | M4     |
| **S12** | Windows toast from the bar without a console window                                                                                                                                       | lab04 SPK-8: an **unregistered** AppID is silently dropped; with `HKCU\…\AppUserModelId\Axi` registered it works via PowerShell with `CREATE_NO_WINDOW` | Notification only in the bar (badge/state)                                                          | M4     |

---

## 12. Risks

| Risk                                                                       | Impact                                                       | Mitigation                                                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Dynamic `import()` or listing `modules/` does not work (S2)                | Adding modules requires a build                              | Plan B with Vite glob; one-step `pnpm build`                                                                                              |
| No reliable channel between windows (S3)                                   | Worse-integrated overlays                                    | File-based bus only with an overlay open                                                                                                  |
| Changes in Zebar's API                                                     | Bar broken after an update                                   | All access goes through `core/runtime`; pinned version; test every version                                                                |
| Launching processes on Windows is expensive                                | CPU spikes                                                   | Global scheduler, 1 s minimum, prefer stream; HTTP instead of processes where possible                                                    |
| Privileges incompatible with dynamic modules (S4)                          | Manual step on install                                       | `axi.ps1 sync` or a copy button                                                                                                           |
| `ui` modules access the whole webview                                      | A buggy module affects the bar or reads the secret in memory | Only own modules in v1; error boundary; documented limit                                                                                  |
| Provider bugs in 3.3.1 (battery)                                           | Empty items                                                  | `runtime` retries providers with backoff                                                                                                  |
| **Third-party quota plugin (v0.3.0, tested by its author up to CPA v7.2)** | `quota` stops working when CPA or the plugin is updated      | Isolated adapter + fixtures; `/status` checks the version; generic card for unknown shapes; pin the plugin version in the module's README |
| **The plugin's `/v0` path changes**                                        | 404                                                          | `basePath` as a module constant with a test; clear message in the chip                                                                    |
| **Internal Google endpoints / Claude limit**                               | Missing or late data                                         | Respect the 30 min cache; `refresh=true` only manual with a cooldown                                                                      |
| **The plugin does not renew OAuth tokens**                                 | Accounts in error                                            | Message "sign in again in CPAMC" + `unauthorized` notification                                                                            |
| **Exposed management key**                                                 | Full control of CPA                                          | Credential Manager; never in files or arguments; masked; recommend `allow-remote: false`                                                  |
| **Toast with an unregistered AppID is lost (SPK-8)**                       | Silent alerts                                                | Register the AppID at install (`axi.ps1 install`) and test it in "Test connection"                                                        |
| Drift between artboards and code                                           | UI different from what was approved                          | e2e with screenshots compared against the artboard views                                                                                  |

---

## 13. Decisions, questions and out of scope

### Decisions

| #   | Decision                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D0  | (1.0) Name axi-bar; Svelte 5 + TS + Vite; agnostic module contract (`mount`/`unmount`); only Zebar's public API; panel and sidebar on demand and never at the same time                   |
| D1  | Private repo at `labs/lab05-axi-bar`; own license to be decided before publishing                                                                                                         |
| D2  | Nerd Font as a bundled woff2 subset; never a remote `@import`                                                                                                                             |
| D3  | Native Aurora: identical bar, `--axi-*` tokens 1:1, new surfaces with its 5 pieces                                                                                                        |
| D4  | No React/Babel at runtime; compiled Svelte, bundled `zebar`; works without a network                                                                                                      |
| D5  | Aurora palette (Catppuccin Mocha + `#8dbcff`) until further notice; change only in `:root`                                                                                                |
| D6  | ΛXI logo in the left chip                                                                                                                                                                 |
| D7  | Right side sidebar, full height below the bar, configurable width (400), reserves space as an AppBar; a single toggle mode (shortcut, button or item); on the monitor where it is invoked |
| D8  | First module of our own: `quota`                                                                                                                                                          |
| D9  | `quota` reads only the `cpa-quota-api-extension` plugin; axi never calls AI providers, not even via `api-call`                                                                            |
| D10 | `quota` chip: icon only (for now); the account's plan is not shown                                                                                                                        |
| D11 | Configurable thresholds and Windows notifications on `/health` transitions and critical quota; the plugin's webhook is not used                                                           |
| D12 | Mandatory quality (§9): lint, formatting, types, tests, coverage, e2e, living docs, CI                                                                                                    |
| D13 | Secrets in Credential Manager; `ctx.http` with an origin allowlist; the API does not hand the secret to the module (trusted, §4.7)                                                        |
| D16 | `command.output` (`json`\|`text`) and `command.map` with substitution-only templates, to use existing commands without a wrapper (inspired by YASB `custom`). Never code in templates     |
| D15 | All code in English (identifiers, config, comments, tests, logs, messages and UI texts, README and CHANGELOG). i18n after v1                                                              |
| D14 | `execs` with `argsTemplate` and typed parameters; generated `argsRegex` (C3)                                                                                                              |
| D17 | One chip per module. Suites with shared imports and `depends`; external apps, with one connector per app and the §4.7 contract. The single-owner mechanism awaits a spike                 |

### Open questions

- License before publishing (D1).
- (When agents are picked up again) which agents and how they expose their state.

### Out of scope (after v1)

Agents module · Wi-Fi network list with connection · stdin commands to streams · **tasks module with Super Productivity** (replaces the Markdown `tasks`; requires a spike of its API or its sync file) · module installer from a repo · Komorebi · Zebar marketplace ·
`quota` chip with a meter or badge · **i18n** (UI texts in translation files, Spanish and English) · always-open fixed sidebar · showing each account's plan · asking the plugin's author for changes.

### References

- Zebar: glzr-io/zebar repository, `resources/zpack-schema.json`, release notes for 2.6, 2.7, 3.0.1, 3.1.0 and 3.3.0; glzr-io/glazewm.
- Community: Aurora (sakyasumedh), neosoft-zebar and its PR #48, overline-zebar, neon-bar, zebar-nord-frosted, Gelio/dotfiles PR #44.
- Seelen UI: eythaann/Seelen-UI, seelen.io/docs (`plugin-guidelines`, `toolbar-plugins`, `widget-guidelines`).
- YASB: amnweb/yasb, `docs/widgets/(Widget)-Custom.md` (`custom` widget: `exec_options.run_cmd`, `run_interval`, `return_format`, `label`).
- CPA: router-for-me/CLIProxyAPI (`docs/management-api-v8.md`, `internal/api/handlers/management/`), CPAMC.
- Plugin: dinhkarate/cpa-quota-api-extension (`README.md`, `docs/api.md`, `health.go`, `providers.go`).
- Design: `design/axi-bar-aurora/` (BRIEF, BRIEF-quota, artboards 01 and 02, `samples/`).
- lab04: `spikes/spk8-toast` (Windows toasts).
- Models: Odoo (`__manifest__`), Waybar `custom/`, YASB `custom`, Seelen UI plugins, Omarchy shell.
