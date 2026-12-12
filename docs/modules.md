# Write an axi-bar module

## Module layout

Every module follows the same layout, so any module reads the same way. `tests/modules/structure.test.ts` enforces
it; `pnpm test` fails on a module that breaks it.

```text
modules/<id>/
  manifest.json      required: id, kind, entry points, permissions
  README.md          required: what it shows, settings, secrets, data sources
  index.ts           ui modules only: the bar chip (manifest "entry")
  panel.ts           popover or sidebar panel (manifest "panel")
  section.ts         sidebar section (manifest "sidebarSection.entry")
  stage.ts           full-screen stage (manifest "stage")
  model.ts           pure logic: parsing, view models, no DOM, no I/O
  data.ts            I/O through ctx (http, shell, streams) and the mapping to the model
  styles.ts          the module's CSS
  <domain>/          anything else, grouped by concern (kebab-case): engine/, scenes/, view/ ...
  __tests__/         shared test helpers (harness.ts), never shipped
  fonts/ | assets/   static files the module loads at runtime
  *.test.ts          tests next to the file they cover
```

Rules:

- **Root files have one role each.** Only the names above may sit at the root. A helper used by several root files
  goes in a domain folder (for example `view/dom.ts`), not in a new root file.
- **Script modules have no TypeScript.** `kind: "script"` modules are a manifest and a README.
- **Keep the root small.** At most 8 root source files; group a bigger module into domain folders.
- **Tests sit next to the code.** Shared fixtures and fakes go in `__tests__/`; modules never import helpers from
  the top-level `tests/` folder.
- **Manifest paths match the files.** `"entry": "index.js"` is built from `index.ts`; a panel in a folder is
  `"panel": "view/panel.js"`.

## Start with a manifest-only module

This is the shipped [`modules/hello/manifest.json`](../modules/hello/manifest.json). It displays `Hello` in the right slot by running a fixed Windows command. No JavaScript or core changes are needed.

```json
{
  "id": "hello",
  "name": "Hello",
  "version": "0.1.0",
  "apiVersion": 1,
  "kind": "script",
  "slot": "right",
  "priority": 100,
  "collapse": "auto",
  "command": {
    "program": "cmd",
    "args": ["/d", "/c", "echo", "Hello"],
    "interval": 60000,
    "output": "text",
    "map": {
      "text": "{data.text}"
    }
  },
  "permissions": {
    "shell": ["cmd"]
  }
}
```

1. To make your own module in the repo, save a copy as `modules/<id>/manifest.json` and change `id` to match the folder. Use a unique lowercase ID: 2–32 letters, digits or hyphens, starting with a letter. Keep `apiVersion: 1` in M2.
2. Run `pnpm build:modules` to generate the module files and index in `dist-modules/`. For a Windows install, [`pnpm deploy:win`](../README.md#deploy) builds the pack and seeds missing module folders. To edit an installed module, work in the installed folder: deployment does not replace it.
3. Check that the installed [module index](#build-and-install-the-module-index) lists the ID and that the bar has the [exact shell privilege](#grant-only-the-exact-shell-command). Open the bar in Zebar. Expect `Hello` after the first successful poll. A plain browser preview does not load installed modules.

Use `kind: "script"` to turn a command's stdout into a chip, or `kind: "ui"` to render your own DOM. Set `slot` to `left`, `center`, or `right`; `priority` is `0`–`100` (default `50`). The [manifest schema](../core/sdk/schemas/manifest.schema.json) and [SDK types](../core/sdk/types.ts) are the field reference, not a list of features already available in M2.

## Turn stdout into a bar item

`command.args` is an array of strings. Set `command.interval` in milliseconds (at least `1000`); `command.timeoutMs` defaults to `5000`.

| `command.output`   | Without `map`                                                                                                     | With `map`                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `"json"` (default) | Stdout is one JSON object in the [item contract](../core/sdk/types.ts), e.g. `{"text":"Hello","state":"normal"}`. | The parsed object is the template root: `{"temp":42}` exposes `{data.temp}`. |
| `"text"`           | Trimmed stdout becomes the item's `text`.                                                                         | Trimmed stdout is available as `{data.text}`.                                |

The shipped [`gpu-temp` manifest](../modules/gpu-temp/manifest.json) polls `nvidia-smi` every 10 seconds. If stdout is `42`, its map produces text `42°`, the `thermometer` icon and the tooltip `GPU 42 °C`. It needs `nvidia-smi` on Windows. Prefer text mode for `cmd` echo: quoting JSON through `cmd /c echo` can produce invalid JSON.

- A map builds a new item using only the fields it sets. Templates substitute values from data paths (e.g. `{data.sensors.0.temp}`); they cannot run code or evaluate expressions.
- For text substitutions, missing paths log a warning and become empty strings. Numeric fields (`badge`, `progress`, `level`) need a single placeholder that resolves to a number or a numeric string. Boolean fields (`hidden`, `charging`) must produce `true` or `false`.
- A valid item has string `text` or `icon`. It can also carry a `tooltip`, `state` (`normal`, `active`, `warning`, `critical`, `muted`), a non-negative integer `badge`, `progress` or `level` from `0` to `1`, `hidden` or `charging` flags, and a `data` object in direct JSON output.

If the command fails, times out, or returns empty or invalid output, the runner logs the failure and mutes the last valid item (or the initial placeholder). The next valid result restores it.

## Write a UI entry in TypeScript

For `kind: "ui"`, put `index.ts` next to `manifest.json`, but set `"entry": "index.js"` in the manifest. `pnpm build:modules` emits browser-loadable JavaScript in `dist-modules/<id>/`; Zebar loads that JavaScript, not the TypeScript. The module build rewrites relative imports to shipped files. It does not bundle dependencies, so keep runtime imports relative to shipped files. Use `import type` for SDK types.

For a separate UI example, save this as `modules/hello-ui/manifest.json`:

```json
{
  "id": "hello-ui",
  "name": "Hello UI",
  "version": "0.1.0",
  "apiVersion": 1,
  "kind": "ui",
  "slot": "right",
  "entry": "index.js"
}
```

Then add `modules/hello-ui/index.ts`:

```ts
import type { ModuleContext } from '../../core/sdk';

export function mount(el: HTMLElement, ctx: ModuleContext): void {
  el.textContent = 'Hello';
  ctx.log.info('Mounted');
}
```

Export `mount(el, ctx)` and, if you own resources such as DOM listeners, export `unmount()` to release them. The [`clock` manifest](../modules/clock/manifest.json) and its [TypeScript entry](../modules/clock/index.ts) show a permission-checked provider subscription and cleanup. Do not import `zebar` or use `fetch` or `setInterval` from a module; go through `ctx`.

### What `ctx` supports in M2

| Available                             | Use it for                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `apiVersion`, `module`, `where`       | Module metadata and mount location (the bar in M2).                                                                             |
| `settings.get`, `settings.onChange`   | Reading settings (manifest defaults + user values), persisted in `user/settings.json`.                                          |
| `providers.get(name)`, `icons.render` | Subscribing to a provider listed in `permissions.providers` and rendering a built-in icon.                                      |
| `exec(id, params?)`                   | Running a manifest `execs` entry (fixed `args`, or `argsTemplate` with validated `params`), subject to Zebar's shell allowlist. |
| `schedule`, `visible`, `log`          | Scheduling recurring work, observing visibility, and logging with the module ID.                                                |

**Later milestones:** Don't rely on `ctx.spawn`, overlays, the event bus, or persisted settings in M2 (M3). `stream` modules are described in [Stream modules](#stream-modules). `ctx.http` and `ctx.toast` are described in [Secrets and toasts](#secrets-and-toasts). A declaration in the SDK does not make a later API usable. The GlazeWM provider is not a general-purpose command API.

## Stream modules

A `stream` module has a `command` (`program`, `args`, optional `cwd`, `output`, `map`) and no `interval`. The core starts the process once and treats every stdout line as one update, parsed like a `script` output (so `output: "text"` and `map` apply per line).

- One JSON line per update, following the output contract in the PRD (§6.1).
- An empty line is a heartbeat: ignored, the view does not change.
- An invalid line keeps the last valid view, mutes it and logs an error. The next good line recovers.
- Lines longer than 64 KB (65536 characters) are dropped with an error, and the view is muted.
- stderr lines are logged as warnings.
- If the process exits (any code) or cannot start, the view is muted and the process is relaunched after 1 s, 5 s, 30 s, then every 2 min. The delay goes back to 1 s once a process has stayed alive for 60 s after its first valid line.
- PowerShell commands (`powershell` or `pwsh` with `-Command`/`-c`) automatically get a UTF-8 output prefix. `axi.ps1 sync` accounts for it when it generates the Zebar shell allowlist, so write the script as you want it run.

```json
{
  "id": "demo-stream",
  "kind": "stream",
  "slot": "right",
  "command": {
    "program": "powershell",
    "args": [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "<script that prints one JSON line per update>"
    ]
  },
  "permissions": { "shell": ["powershell"] }
}
```

[`modules/demo-stream`](../modules/demo-stream/manifest.json) is a working example. It is not built or installed by default; copy it into your `modules/` folder to try it.

## Exec parameters

An `execs` entry is either `{ "program", "args" }` (fixed arguments, no params allowed) or `{ "program", "argsTemplate", "params" }`. Each `argsTemplate` element is literal text with optional `{name}` placeholders. Every placeholder must be declared in `params`, and every declared param must be used. A literal `{` or `}` that is not a placeholder is invalid, and there is no escaping.

`ctx.exec(id, params)` takes string values. It checks them against the declared types, substitutes them, and only then runs the program. A missing, undeclared or invalid param rejects with `module "<id>": exec "<execId>" param "<name>" <reason>` and nothing is spawned.

| Type      | Accepted values                                                                             |
| --------- | ------------------------------------------------------------------------------------------- |
| `string`  | `[A-Za-z0-9 ._-]`, 1 to `maxLength` characters. `maxLength` is required (1 to 200).         |
| `integer` | `-?[0-9]{1,10}`, then optional inclusive `min` / `max` (integer only).                      |
| `boolean` | exactly `true` or `false`.                                                                  |
| `enum`    | one of `enum`; each value matches `[A-Za-z0-9 ._:/=-]{1,200}`.                              |
| `base64`  | `[A-Za-z0-9+/]+={0,2}`, length a multiple of 4, at most `maxLength` (default and cap 8000). |

```json
{
  "execs": {
    "open": {
      "program": "cmd",
      "argsTemplate": ["/c", "start", "{app}"],
      "params": { "app": { "type": "string", "maxLength": 40 } }
    }
  },
  "permissions": { "shell": ["cmd"] }
}
```

```ts
await ctx.exec('open', { app: 'Notepad' });
```

Zebar only runs a program when its `argsRegex` matches the arguments joined by single spaces, so the same rules are enforced twice. Run `axi.ps1 sync`, then restart Zebar, to apply new or changed permissions.

## Add a panel

A module with `"panel": "panel.js"` in its manifest gets a detail panel. The core opens it as a popover (the `panel` window, an Aurora island 360 px wide with 12 px padding) when the module calls `ctx.openPanel(payload)`. The panel file exports `mountPanel(target, ctx)`:

```ts
import type { PanelContext } from '../../core/sdk/types';

export function mountPanel(target: HTMLElement, ctx: PanelContext): void | (() => void) {
  target.textContent = JSON.stringify(ctx.payload);
  const off = ctx.providers.get('battery').subscribe((b) => ctx.log.info(b));
  return () => {
    off(); // optional cleanup
  };
}
```

- `target` is the island's content box; fill it with your own DOM.
- `ctx` is the full [`ModuleContext`](#what-ctx-supports-in-m2) (`where === 'panel'`): `providers`, `settings`, `exec`, `schedule`, `emit`/`on`, and so on.
- Two extra fields: `ctx.payload` is whatever was passed to `ctx.openPanel(payload)` (JSON-serializable, up to 64 KiB). `ctx.close()` closes the panel.
- **Cleanup:** `mountPanel` may return a `() => void` (or a promise of one). The core calls it, then releases the ctx (timers, provider subscriptions, bus listeners), when the panel is shown again or the window closes. There is no `unmountPanel` export.
- In the panel, `ctx.closePanel()` closes it like `ctx.close()`. `ctx.openPanel()` and `ctx.openSidebar()` only log `ctx.openPanel is not available in the panel`.
- The panel also closes on Escape, on a click outside it, and after 30 s without focus.
- A later `openPanel` for the same module closes the panel (toggle). If `mountPanel` throws or is missing, the error is logged and the island stays empty; the panel still closes on Escape, outside click or idle.
- **Own copy:** the panel window has its own providers, scheduler and settings. It subscribes to providers separately from the bar, and module-level variables are not shared with the chip.

### Sidebar sections

A module with `"sidebarSection": { "entry": "section.js", "title": "Power and network", "order": 10 }` adds a collapsible section to the sidebar (the "Control center"). The section file exports `mountSection(target, ctx)`:

```ts
import type { SectionContext } from '../../core/sdk/types';

export function mountSection(target: HTMLElement, ctx: SectionContext): void | (() => void) {
  target.textContent = `${ctx.module.id}: Battery 64 %`;
}
```

- **A section is a summary, not the panel.** The panel shows the detail of one module; a section shares the sidebar with others, so keep it to a few compact rows. They are separate files, and the core never turns one into the other.
- `ctx` is the full [`ModuleContext`](#what-ctx-supports-in-m2) (`where === 'sidebar'`), one per section. There is no `moduleId` field: use `ctx.module.id`.
- **Cleanup:** same as the panel. Return a `() => void` from `mountSection`; the core calls it and releases the ctx when the sidebar sections are rebuilt or the window closes. There is no `unmountSection` export.
- `ctx.openSidebar(sectionId?)` expands that section (default: its own) and scrolls to it in this window.
- `ctx.openPanel()` does not open a popover: the popover and the sidebar are never open together. It expands and scrolls to the module's own section.
- `ctx.closePanel()` does nothing in the sidebar.
- **Own copy:** the sidebar window has its own providers, scheduler and settings. Module-level variables are not shared with the bar or the panel.
- **Order:** the user's order in settings wins. Sections the user has not placed follow, by `order` (lower first).
- **Users can hide and collapse** sections. A collapsed section is not mounted until it is expanded.
- **Errors stay local.** If `section.js` fails to load or `mountSection` throws, only that section shows an error; the rest of the sidebar keeps working.
- `ctx.openSidebar(sectionId)` from the bar opens the sidebar, expands that section and scrolls to it.

### Stage

A module with `"stage": "stage.js"` in its manifest can draw on the stage: a full-screen window behind every other
window (Zebar `zOrder: bottom_most`), so it shows in the gaps between tiled windows and on an empty workspace. Each
monitor has its own stage. The stage file exports `mountStage(target, ctx)`:

```ts
import type { StageContext } from '../../core/sdk/types';

export function mountStage(target: HTMLElement, ctx: StageContext): void | (() => void) {
  const canvas = target.ownerDocument.createElement('canvas');
  target.append(canvas);
  return () => {
    canvas.remove();
  };
}
```

- `ctx.openStage()` (bar, panel or sidebar) starts the stage on the monitor of the calling window, unless that
  monitor already has one: a second call, from any window on that monitor, does not start a second copy.
  `ctx.closeStage()` closes the stage of that monitor only. The manifest needs `stage`.
- `ctx.monitor` is the name of the monitor a window is on (`null` until known). Stages on several monitors share the
  module's bus topics: put `ctx.monitor` in what the stage emits, and have the chip ignore other monitors' messages.
- `target` fills the window. `ctx` is the full [`ModuleContext`](#what-ctx-supports-in-m2) (`where === 'stage'`).
- Every enabled module with a `stage` entry gets its own full-size layer, stacked in registry order.
- **Cleanup:** return a `() => void`; the core calls it, then releases the ctx, when the window closes.
- **Own copy:** like the panel and the sidebar, the stage has its own providers and scheduler. Talk to your chip with
  `ctx.emit` / `ctx.on`.
- `requestAnimationFrame` is allowed (it is not a timer the lint forbids); pause your loop when there is nothing to
  show.
- The [`bga` module](../modules/bga/README.md) is the reference stage.

### The `spectrum` provider

`permissions.providers: ["spectrum"]` gives `ctx.providers.get('spectrum')`: what the default playback device is
playing, about 60 times a second (4 while nothing has played for 2 s):

```ts
{ t: number /* helper ms */, sampleRate: number, rms: number, peak: number, silent: boolean, bands: number[] /* 48 */ }
```

Levels are 0..1. `bands` are 48 log-spaced bands from 30 Hz to 16 kHz, in dB mapped from −72..−6 dBFS. It is not a
Zebar provider: `bin\axi-audio.exe` (WASAPI loopback, compiled from `bin/AxiAudio.cs` by `axi.ps1 sync`) runs while
something in the window subscribes, and exits on its own if the window goes away. Each subscribing window runs its own
helper, so subscribe from one window (usually the stage) and share coarse values over the bus. Without the helper the
provider reports an error and keeps retrying (1 s, 5 s, 30 s, then every 2 min).

### Which pieces a module needs

| The module has           | Valid?                   | Example         |
| ------------------------ | ------------------------ | --------------- |
| Chip only                | yes                      | clock           |
| Chip and panel           | yes                      | system          |
| Chip, panel and section  | yes                      | power-net       |
| Section only (no `slot`) | yes                      | notes, calendar |
| Chip, panel and stage    | yes                      | bga             |
| Panel without chip       | **no**: nothing to click | —               |

A module needs `slot` or `sidebarSection`. `panel`, `actions` and `collapse` require `slot`.

Need two chips? Make two modules. To share code and state between them, build a suite (below).

### Build a suite of modules

A suite is several small modules that work together, such as a chip, a sidebar section and a panel for the same app.

| To do this                 | Do this                                                                         |
| -------------------------- | ------------------------------------------------------------------------------- |
| Share a function           | Add the module to `depends`, then `import { getTask } from '../sp-client/api';` |
| Share state                | Compute it in each window. Use `ctx.emit`/`ctx.on` for events only.             |
| React to a disabled module | Nothing: the registry rejects dependents and shows the reason.                  |

Rules:

- Import from another module only if it is in `depends`. The build fails otherwise.
- Dynamic `import()` needs a string literal. The build rejects computed specifiers.
- Each window (one bar per monitor, the sidebar, the panel, settings) loads its own copy of every file. Module-level variables exist once per window.
- `depends` is not a security boundary. All modules are trusted.

Talking to an external app both ways (connectors) is designed but not built yet. See PRD §4.7.

## Build and install the module index

The build writes `dist-modules/modules.json`, a list of shipped IDs in alphabetical order. The bar reads the **installed** `modules/modules.json`; it does not scan directories. For example:

```json
{ "modules": ["hello", "gpu-temp"] }
```

Each ID points to `modules/<id>/manifest.json`. If you're installing a module by hand, copy its folder with the manifest and any emitted JavaScript, then add its ID once to the existing list. Keep other entries. The registry checks the manifest and API version, resolves `depends` before dependents, and logs rejections such as bad manifests or missing dependencies.

Seeding copies shipped folders only when the destination folder is absent. It does not overwrite installed modules or fill in missing files inside their folders. The installed index keeps its existing entries in order; shipped IDs not yet listed are appended in shipped index order. `user/` data is preserved. To update an installed copy, update its files deliberately instead of expecting another deploy to refresh them.

## Grant only the exact shell command

`permissions.shell` declares program names in the module manifest; it does **not** grant shell access by itself. Zebar only allows what the installed pack's `zpack.json` lists in `privileges.shellCommands`, and you don't edit that file by hand: `axi.ps1 sync` generates it.

`zpack.json` = the core's `zpack.base.json` + one rule per module command. For each installed `modules/<dir>/manifest.json`, sync reads `command` and every `execs` entry, keeps only commands whose program is in `permissions.shell`, and adds a rule to the `bar`, `panel` and `sidebar` widgets. The `settings` widget and the others keep the base rules, plus the axi helper rules below. For the two shipped examples, the generated entries are:

```json
[
  {
    "program": "nvidia-smi",
    "argsRegex": "^--query-gpu=temperature\\.gpu --format=csv,noheader$"
  },
  { "program": "cmd", "argsRegex": "^/d /c echo Hello$" }
]
```

To apply a new or changed module:

1. Run `bin\axi.ps1 sync` from the installed pack (`pnpm deploy:win` runs it for you). Use `-PackDir <path>` for another pack folder.
2. Restart Zebar. Run `axi.ps1 sync -Restart` to do both steps at once. Reloading just the widget does not apply new privileges.

Sync skips, with a warning on stderr, a manifest with invalid JSON or a bad `id`, and any command whose program is not in `permissions.shell`, is not a plain program name (`[A-Za-z0-9._-]{1,64}`) or has an inconsistent `argsTemplate`. Other commands are still synced.

Zebar matches `argsRegex` against the arguments joined with spaces. Sync anchors both ends (`^…$`) and escapes literal regex characters, so a rule matches exactly the arguments the manifest declares. Templated execs get one fragment per typed parameter. Never grant a general `cmd` or PowerShell rule to run one fixed command.

Make sure the installed bar widget's `includeFiles` also covers `modules/**` so Zebar serves the index and module files. For changes confined to module files or the index, reopening the widget is enough. Editing an installed manifest does not change privileges until you run sync again, and redeploying rewrites `zpack.json` with core rules only until sync runs (`pnpm deploy:win` does it for you).

## Secrets and toasts

`permissions.secrets` (names matching `[a-z0-9][a-z0-9._-]{0,63}`) and `permissions.toast: true` make `axi.ps1 sync` add helper rules to `bar`, `panel`, `sidebar` and `settings`: one `secret get <name>` and one `secret status <name>` per distinct name, and one `toast` rule. There is never a rule for `secret set` or `secret delete`: store secrets yourself from a console (`powershell -NoProfile -ExecutionPolicy Bypass -File <pack>\bin\axi.ps1 secret set <name>`, hidden prompt). Secrets live in Windows Credential Manager as `axi-bar:<name>`. Invalid names are skipped with a warning. `axi.ps1 install` (run by `pnpm deploy:win`) registers the `axi-bar` toast AppUserModelID.

### Trust model

Modules run in the same page as the core, not in a sandbox. A module that declares `permissions.secrets` is trusted with that secret: core keeps the value out of the module's API, but code in the same page could still reach it. Only install modules you trust.

### `ctx.http(req)`

Never use `fetch` in a module (the module lint forbids it). `ctx.http({ url, method?, query?, body?, secret?, timeoutMs? })` always resolves to `{ status, ok, data, error? }` and never throws.

- `url`'s origin (scheme, host and port) must be exactly one of `permissions.http`, otherwise `error: 'forbidden_origin'` and no request is made. Redirects are not followed.
- `query` is appended to the URL. `method` is `GET` (default), `POST` or `PATCH`; a `body` is sent as JSON.
- `secret` is a name from `permissions.secrets`: core reads it once (cached in memory for the window) and sends `Authorization: Bearer <value>`. The API never hands the value to the module, and it is kept out of the response, logs and errors (see [Trust model](#trust-model)). An undeclared name gives `forbidden_secret` (the secret is not read); a missing one gives `secret_missing` (no request). On a 401 core re-reads the secret and retries once; a second 401 is `http_401`.
- `timeoutMs` defaults to 10000 and is capped at 30000 (`error: 'timeout'`). At most 4 requests per module run at once; up to 32 more wait, and beyond that the call returns `busy`. Responses over 1 MB return `too_large`. If the server echoes the token in a response, core replaces it with `[redacted]`.
- Only `GET`, `POST` and `PATCH` exist. Anything malformed (bad method, non-string query values, a body that cannot be JSON) returns `invalid_request` without a request.
- Errors: `forbidden_origin`, `forbidden_secret`, `secret_missing`, `invalid_request`, `too_large`, `busy`, `timeout`, `network`, `http_<code>` (`data` holds the body when it is JSON, else `null`), `invalid_json` (2xx with a body that is not JSON). A 204 or empty body is `ok: true, data: null`.

### Apps that refuse browser requests (`permissions.httpNative`)

Some local apps reject any request carrying an `Origin` header, and the webview always sends one. Super Productivity's
local API is one of them. List such origins in `permissions.httpNative` as well as in `permissions.http`, and
`ctx.http` sends their requests through the PowerShell helper (`axi.ps1 http`) instead of the webview. The module code
does not change.

```json
"permissions": {
  "http": ["http://127.0.0.1:3876"],
  "httpNative": ["http://127.0.0.1:3876"],
  "secrets": ["sp-api-token"],
  "secretFiles": {
    "sp-api-token": ["%LOCALAPPDATA%\\Packages\\…\\local-rest-api-token"]
  }
}
```

- The helper reads the token itself, so it never reaches the webview. It tries the `secretFiles` of that secret first
  (1–4 absolute Windows paths, `%VAR%` expanded; use it when the app keeps its own token file), then the Credential
  Manager. `secretFiles` only applies to `httpNative` origins.
- Only `GET`, `POST` and `PATCH`, no proxy, no redirects. The URL may only use `A–Z a–z 0–9 . _ ~ % / ? & = : , + -`
  after the origin (otherwise `invalid_request`), and the JSON body is capped at 8000 characters of base64 (`too_large`).
- Each request starts a PowerShell process (about 0.5 s and 0.5 s of CPU): poll slowly and share results between
  windows.
- `axi.ps1 sync` adds one rule per such module (its id, its origins and its secrets). Restart Zebar to apply it.
- Errors are the same as for `fetch`; a missing token is `secret_missing`.

### `ctx.toast({ title, body, tag? })`

Needs `permissions.toast: true` (otherwise it logs a warning and does nothing). The title is trimmed to 120 characters and the body to 400. The shown tag is `<moduleId>.<tag>` (default tag: the module id), so the same tag replaces its previous toast. Limits: one toast per tag every 5 minutes and 10 per module per hour, counted across all windows (bar, panel, sidebar share them through `localStorage`); extra toasts are dropped and logged. Title and body must be strings. The promise always resolves, even when the helper fails.
