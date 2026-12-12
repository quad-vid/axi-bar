# axi-bar — Implementation plan v1

18 Nov 2026 · **Status: approved; M0–M2 closed** · Accompanies [`prd.md`](prd.md) (PRD 1.1).

Seven milestones (M0–M6). Each milestone ends in a **gate**: verifiable criteria + definition of done.
No milestone starts before the previous one's gate is closed, except for work marked **parallel**.

## 1. Summary

| Milestone                          | Visible result                                                                                                  | Where it is tested    | Blocked by               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------ |
| **M0** Repo base                   | `pnpm check` green with a Svelte "hello"; CI on GitHub                                                          | WSL + CI              | —                        |
| **M1** Spikes                      | `docs/spikes.md` with S1–S12 resolved or with a plan B                                                          | Windows + Zebar 3.3.x | M0                       |
| **M2** Minimal core                | Real Aurora bar in Zebar with clock, workspaces, focused-window, system, gpu-temp and power-net (icons)         | Windows               | M1 (S1, S2, S7, S8, S10) |
| **M3** Overlays, settings, streams | Popover, side sidebar (toggle), settings window, bus, `demo-stream`, power-net detail, launcher, media, systray | Windows               | M2 + S3, S4, S5, S9      |
| **M4** Quota module                | Real AI quotas from CPA, popover, sidebar section, Windows notifications                                        | Windows + CPA         | M3 + S11, S12            |
| **M5** Polish and robustness       | Multi-monitor, Diagnostics, migrations, themes, measured performance                                            | Windows               | M4                       |
| **M6** Release v1.0.0              | SDK and author guide; agent test; `CHANGELOG` and tag                                                           | WSL + Windows         | M5                       |

**Parallel** work allowed (pure logic, no Zebar, testable in WSL):

- From M0: manifest validator, slot layout, scheduler and form generator.
- From M1: `quota/logic.ts` (`/quotas` and `/health` adapter, per-account state, notification transitions) against the fixtures in `samples/`.

## 2. Definition of done (applies to every PR and every milestone)

A PR is only merged if:

- [ ] `pnpm check` is green: format, lint (0 warnings), `tsc` + `svelte-check`, unit, e2e, size, markdownlint.
- [ ] `pnpm check:ps` is green if it touches PowerShell (PSScriptAnalyzer + Pester).
- [ ] New tests for all new behavior; pure logic is written test-first.
- [ ] Coverage ≥ 85 % in `core/registry`, `core/settings`, `core/runtime`, `core/slots` and `modules/quota/logic`.
- [ ] No `fetch`, `setInterval` or `import 'zebar'` in `modules/` (lint rule).
- [ ] Affected documentation updated in the same PR (PRD §9.3 table) and an entry in `CHANGELOG.md`.
- [ ] If a decision or contract changes: PRD updated or a new ADR in `docs/adr/`.
- [ ] Conventional commits, PR ≤ 400 changed lines (not counting generated files or fixtures), description with "what to review first", "out of scope" and "how it was verified".
- [ ] UI changes: e2e screenshot updated and compared with the matching artboard.

A milestone is closed when all its PRs meet the above, its acceptance criteria are checked off and
the status table in §6 is updated.

---

## M0 · Repo base

**Goal:** every later change is born with lint, formatting, types, tests, CI and docs.
Everything happens in WSL; Windows is not needed.

| PR   | Contents                                                                                                                                                                                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0-1 | `package.json` (pnpm pinned in `packageManager`), `.nvmrc`, `.editorconfig`, `.gitignore`, initial `README.md`, `CHANGELOG.md`, provisional "all rights reserved" license (D1)                                                                                                                                                                   |
| M0-2 | Vite + Svelte 5 + strict TS; four empty HTML entries (`bar`, `panel`, `sidebar`, `settings`); `--axi-*` tokens and the five Aurora pieces as base CSS (from `design/axi-bar-aurora/01-aurora-native.html`)                                                                                                                                       |
| M0-3 | ESLint flat (type-checked + svelte + rules for `modules/`), Prettier, `svelte-check`, markdownlint, lefthook (pre-commit, commit-msg)                                                                                                                                                                                                            |
| M0-4 | Vitest + Testing Library + coverage; Playwright + axe with a smoke test of `bar.html`; minimal `zebar.fake.ts`                                                                                                                                                                                                                                   |
| M0-5 | GitHub Actions: Linux job (`pnpm check`) on every change and Windows job (PSScriptAnalyzer + Pester over a skeleton `bin/axi.ps1`) **only when `**/*.ps1`, `**/*.psm1`, `tests/ps/**` or the workflow itself change**; branch protection (not available on a private repo with GitHub Free: replaced by local hooks and green CI before merging) |
| M0-6 | `pnpm deploy:win` (copies `dist/`, `bin/`, `zpack.json` to `~/.glzr/zebar/axi-bar/` via `/mnt/c`), without touching `modules/` or `user/`                                                                                                                                                                                                        |
| M0-7 | `tests/fixtures/cpa-quota/` from `design/axi-bar-aurora/samples/` + `scripts/gen-cpa-fixtures` (documents how to regenerate them with the plugin's code)                                                                                                                                                                                         |

### M0 acceptance

- [ ] `pnpm install --frozen-lockfile && pnpm check` green locally and in CI.
- [ ] A formatting error, an implicit `any` or a `fetch` in `modules/` makes `pnpm check` fail.
- [ ] `pnpm deploy:win` leaves a pack that Zebar lists in its tray (even if the bar is empty).
- [ ] `README.md` explains how to install, develop, check and deploy.

---

## M1 · Spikes

**Goal:** turn the unknowns about Zebar and Windows into decisions. Test code in `spikes/sNN-*/`, outside `core/`.

| Spike | Minimal test                                                                                                                                                           | Blocks             |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| S1    | Widget that runs `shellExec('cmd', ['/c','echo'])` and `shellSpawn` of a `ping -t`; read lines, kill it, try stdin; read the types of the `zebar` npm package          | M2                 |
| S2    | `fetch('../modules/modules.json')` and `import('../modules/demo/index.js')` from `bar.html`                                                                            | M2                 |
| S7    | Generate a Nerd Font woff2 subset with the artboards' glyphs and measure its weight                                                                                    | M2                 |
| S8    | CPU/memory for 5 min: empty widget, `glzr-io.starter`, M0 prototype                                                                                                    | M2                 |
| S10   | Dump `battery` and `network` on a laptop with Wi-Fi and on a wired connection                                                                                          | M2                 |
| S3    | Tauri events, `BroadcastChannel`, `storage`; latency in all three directions                                                                                           | M3                 |
| S4    | `argsRegex` with parameters; hot reload of `zpack.json`?                                                                                                               | M3                 |
| S5    | Read `user/settings.json` with `fetch`; write with `axi.ps1 settings-write` (base64)                                                                                   | M3                 |
| S9    | `sidebar` widget as an AppBar on the right (full height, 400 px): does it reserve space and does GlazeWM re-tile? Toggle from a GlazeWM shortcut; move across monitors | M3                 |
| S11   | From the webview: `fetch` to `http://127.0.0.1:8317/v0/.../status` with `Authorization`; `axi.ps1 secret set/get` with Credential Manager in PowerShell 5.1            | M4                 |
| S12   | Toast from `bar` via `axi.ps1 toast` with AppID `axi-bar` registered in HKCU, without a console window (reuse lab04 `spk8-toast`)                                      | M4                 |
| S6    | `monitorSelection: all` and the panel's monitor                                                                                                                        | M5 (research only) |

### M1 acceptance

- [x] `docs/spikes.md` with, for each spike: Zebar/Windows version, code, result, decision, source.
- [x] PRD updated with each decision (or chosen plan B) before opening M2.
- [x] S1, S2, S7, S8 and S10 resolved (18 Nov 2026, see `docs/spikes.md`); S3, S4, S5, S9, S11, S12 resolved or with a plan B; S6 researched. (All resolved on 18 Nov 2026, without plan Bs.)

---

## M2 · Minimal core

**Goal:** the real Aurora bar in Zebar with modules loaded by the registry.

| PR   | Contents                                                                                                                                                                               |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M2-1 | `core/sdk`: public types, JSON Schema for the manifest and settings (subset + `x-axi-secret`); own validator + parity test with Ajv                                                    |
| M2-2 | `core/registry`: index, validation, `apiVersion`, `depends` (topological, cycles), lifecycle states                                                                                    |
| M2-3 | `core/runtime`: Zebar adapter (the only `import 'zebar'`), shared providers with retry, scheduler (global queue 2, minimum 1 s, staggered, `ctx.schedule`, pause with `visible=false`) |
| M2-4 | `core/slots` + item renderer (contract §6.1, `output`/`map` §6.1.1 with template tests) + module host with error boundary and 2 s timeout                                              |
| M2-5 | Icons: Nerd Font subset at build time + `ctx.icons.render` with levels                                                                                                                 |
| M2-6 | Modules `clock`, `workspaces`, `focused-window`, `system` (visual parity with artboard 01)                                                                                             |
| M2-7 | `gpu-temp` (script, manifest only: `nvidia-smi` + `output: text` + `map`, D16)                                                                                                         |
| M2-8 | `power-net` icons only in the bar                                                                                                                                                      |
| M2-9 | `docs/modules.md` v0 (types, manifest, output contract) + `modules/hello` and an example with `output: text` + `map`                                                                   |

### M2 acceptance (PRD 1.0 phase 1 + quality)

- [x] Copying the pack and enabling `bar` from the tray shows the bar with no extra steps.
  - `pnpm deploy:win` over the installed pack and activation from the tray, confirmed by the user.
- [x] `modules/hello/manifest.json` shows up without touching `core/`.
  - In real Zebar it shows `Hello` (`cmd /d /c echo Hello`, `output: text`). The literal JSON case `{"text":"hola"}` is only covered by unit tests.
- [x] A module with `output: "text"` and `map` shows the mapped text; a nonexistent field does not break the bar.
  - Live: `gpu-temp` shows `60°` from `nvidia-smi`. Nonexistent field: `core/slots/script-runner.test.ts`.
- [x] An invalid manifest does not break the bar; the error shows up in the log (`e2e/bar-modules.spec.ts`).
- [x] A script that exceeds the timeout is killed and its item becomes `muted` (unit test; no live test).
- [x] Never more than 2 simultaneous `script` processes (6 modules at 1 s; unit test + manual verification).
  - Live: 6 scripts of ~2 s every 1 s give 20 runs in 19 s, with a maximum overlap of 2 and turns taken in pairs.
- [x] E2E screenshot (`e2e/bar-visual.spec.ts`) of each island of the bar against artboard 01, rendered in the test itself (no versioned reference PNG).
  - **Threshold:** differing pixels per island ≤ 1 % on left and center, ≤ 2 % on right. Stable regions only; a different island size is a failure.
  - **Deviations accepted in M2 (hidden on both sides):** Tasks, Launcher, media, tray and any module absent in M2; glyphs (icon font vs the SVG sprite, masked and keeping their 13 px box); date text (`en-GB` vs the artboard's Spanish at that time); `power-net` text (SSID and %) and its pressed state, which arrive in M3.
  - **Accepted deviation (built side only):** the volume chip's meter (`.axi-meter`) is hidden; it is kept per PRD §10.1 (the PRD prevails over artboard 01).
- [x] Startup < 1 s measured with `performance.now()`: 21–54 ms until mounted, in 7 openings in real Zebar.

#### Live evidence (18 Nov 2026, Zebar 3.3.1, disposable pack `axi-m2-test`)

- **Modules:** all 7 mount (workspaces, focused-window, clock, system, gpu-temp, power-net, hello), none in `failed`.
- **Workspaces with real GlazeWM:** the wheel goes from 3 to 2 in 1243 ms and the click on `2` in 239 ms, confirmed with `glazewm query`.
- **Fixed bug:** the first `gpu-temp` read gave `empty output` even though `nvidia-smi` emitted the temperature.
  - **Cause:** zebar 3.3.1's `shellSpawn` listens for `shell-emit` after the spawn and does not forward earlier output.
  - **Fix:** `core/runtime/zebar.ts` uses direct IPC; it listens before the spawn and stores events per PID.
  - **Check:** 4 openings after two restarts, no errors and with the chip normal (59–60°).

---

## M3 · Overlays, settings and streams

**Goal:** popover, side sidebar and settings working across windows.

| PR    | Contents                                                                                                                                                                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M3-1  | `core/bus` according to S3 (or plan B)                                                                                                                                                                                        |
| M3-2  | `core/overlays`: panel under the chip (closes with Esc, click outside, 30 s without focus) and side sidebar with toggle (shortcut, button, `openSidebar`), on the monitor where it is invoked; never both; window destruction |
| M3-3  | Sidebar sections (`mountSection`), collapsible header, user ordering/hiding/collapsing, optional `slot`, `openSidebar(sectionId)`                                                                                             |
| M3-4  | `core/settings`: store, defaults, persistence (S5), migrations, backups, Web Locks                                                                                                                                            |
| M3-5  | Settings window: Layout (drag, 60 % preview), Modules (state, permissions, generated form)                                                                                                                                    |
| M3-5s | Suites base (PRD §4.7, D17): `isEnabled` applied before mounting (disabling rejects dependents) and a build that rejects imports between modules without `depends`                                                            |
| M3-6  | `execs` with `argsTemplate` + `axi.ps1 sync` for `zpack.json` (S4)                                                                                                                                                            |
| M3-7  | `stream` type + `demo-stream` with backoff                                                                                                                                                                                    |
| M3-8  | `power-net` detail and section; `system` section; `media`, `systray`                                                                                                                                                          |
| M3-9  | `launcher` with `execs` and `argsTemplate` (C3) as a real case of parameters                                                                                                                                                  |

### M3-2 notes

- The sidebar shortcut is optional: axi-bar never edits GlazeWM's configuration. The line to paste is in the README ("Sidebar shortcut") and in `axi.ps1 help`.
- `axi.ps1 sidebar-toggle` was removed: it opened a visible console and the shortcut calls `zebar` directly.
- **Pending:** review whether the invisible `toggle` widget (messenger between GlazeWM and the bus) can be replaced by something simpler.

### M3-3 and M3-4 notes

- Done: collapsible sections (`41961d2`), settings document and service (`0c39a03`), atomic write through PowerShell (`419d0b4`), bar and sidebar read and save settings (`c926ad5`).
- Tested live: at startup, Zebar creates `user/settings.json` and its copy `settings.json.bak`.
- Outside Zebar (vite preview, e2e without IPC) settings live only in memory and in the mirror.
- `panelMode: user` stays as a popover until the settings window (M3-5).

### M3-5 notes

- Settings window with Modules (`a9f73fb`) and Layout (`5747902`); solid background `--axi-bg-solid`.
- In Zebar two things failed that the tests did not see: the window was painted twice (`652cf3c`) and HTML5 drag does not work in WebView2; it was switched to pointer events (`ebd404b`).
- Lesson: UI interactions are tested inside Zebar before being considered done.
- Decision D17: one chip per module; suites with shared imports and `depends` (M3-5s).
- The first version of D17 (`fbb871d`: `ctx.dependency`, semver, `retain`) did not survive three critiques against the code: the schema rejected modules without a chip, `retain` had no owner across windows and the per-window logic duplicated connections and commands. It was redone as a minimal base plus a connector contract.

### M3-6 notes

- `ctx.exec(id, params)` with `argsTemplate` (`0dfe3be`): types `string` (`[A-Za-z0-9 ._-]`, up to 200), `integer`, `boolean`, `enum` and `base64` (4–8000). An invalid parameter is rejected without calling Zebar.
- `axi.ps1 sync` generates `zpack.json` from `zpack.base.json` and the manifests. It only exists in PowerShell; the `tests/fixtures/exec-templates.json` fixture pins that TypeScript and PowerShell generate the same regex.
- Module rules go to the bar, the panel and the sidebar. `zpack.base.json` only carries the core's rules.
- `deploy:win` no longer overwrites `zpack.json`: it writes `zpack.base.json` and calls `sync`. `sync -Restart` restarts Zebar.
- Tested live: after `sync -Restart`, gpu-temp and hello show data with generated rules.
- An adversarial critique found 8 bugs before the commit (invalid `{4,3}` range in Rust, case-insensitive comparisons not distinguished, non-atomic replacement…). The real test found another: `File.Replace` with `$null` fails in PowerShell.

### M3-7 notes

- `stream` type (`76d9398`): one process per module and per bar; each line is an update; empty line = heartbeat; relaunched after 1 s, 5 s, 30 s and then every 2 min.
- The generated rules include the UTF-8 prefix that the core adds to PowerShell; without it, Zebar rejected any `powershell` module.
- `demo-stream` lives in the repo but is neither compiled nor installed.
- Tested live with `demo-stream` copied by hand: it counts every second; when killed it comes back in 1 s, then 5 s, then 30 s.
- `sync -Restart` killed Zebar with `Stop-Process -Force` and left the `stream` processes orphaned (the unload hook never gets to run). It now kills the whole tree with `taskkill /T /F`; tested with three restarts in a row: always 2 processes (one per bar). Closing Zebar from the tray is not covered.

### M3-8a notes (`power-net`)

- The chip becomes a button that opens the popover (battery and network cards, with a 5 min traffic chart) and the module adds the "Power and network" section to the sidebar.
- The buttons open Windows Settings with `explorer ms-settings:…`, with no console window.
- The core now also passes the network provider's traffic, but only `traffic.received.bytes` and `traffic.transmitted.bytes`; before, it stripped it together with `interfaces[]`. They are global counters, not per interface.
- The popover is destroyed when closed, so the bar keeps the last 5 min of traffic and passes it to the popover with `openPanel({traffic})`. The chart comes out full on open. This is the pattern to follow for the `system` charts (M3-8b).
- Adversarial review before the commit: chip accessible label with its content, SSID without bidi characters and cut with "…".
- Zebar 3.3.1 already gives `traffic.received/transmitted` in bytes per second; the module only converts them to bits.
- The e2e tests only served each module's `index.js`; they now serve the whole folder, because a module can import its own files.
- Tested live: chip, popover, rates and chart, both buttons and the section.
- Found while testing: `deploy:win` does not update a bundled module that is already installed (it only seeds new folders). `power-net` was replaced by hand; how to update modules is still to be decided.
- Decided: `pnpm deploy:win -- --update-modules [id...]` is opt-in (without ids, all the bundled ones). It prepares the new copy, moves the old folder to `modules/.backup/<id>-<YYYYMMDD-HHmm>/` and puts the new one in place; if anything fails, the old one stays where it was. It rejects ids that are not in `dist-modules/modules.json` and paths that are a link or a file. Without the option, the deployment does not change. `axi.ps1 sync` walks the folders in `modules/`, but `.backup/` has no `manifest.json` of its own and is ignored without warnings.

### M3-8b notes (`system`)

- `system` adds the "System" section (order 20) to the sidebar: 5 min CPU and RAM charts, side by side, with the current value large and a line (viewBox 160×42, stroke 1.5, `--axi-peach` / `--axi-mauve`).
- The sidebar only exists while it is open, so the bar keeps the history (`{t, cpu, ram}`, max. 120 samples and 5 min) and delivers it over the bus: the section emits `history-request` when mounted and the bar answers with `history` (a new copy).
- The bus also delivers events to whoever emits them (`core/bus/bus.ts`, `emit` calls `deliver` before `postMessage`). That is why the bar only listens to `history-request` and the section only to `history`; neither answers itself.
- There is one bar per monitor and several answers can arrive: the section keeps the one with the most samples and validates the content (finite numbers from 0 to 100, finite `t`, bounded length). Then it adds its own samples from its `cpu` and `memory` subscriptions.
- CPU and memory emit separately: two emissions less than 2.5 s apart are merged into one sample, so that 120 samples cover the 5 min.

### M3-8c notes (`media`)

- `media` goes in the `center` slot, with `priority` 60, so it comes after the clock (which uses the default 50). Chip: previous · note (pulses while playing) · "Artist — Title" · next. The previous and next buttons are only visible on hover or focus; with no current session the chip is removed from the DOM and takes no space.
- The controls (`togglePlayPause`, `next`, `previous`…) travel inside the `media` provider's output object. `project()` in `core/runtime/providers.ts` only filters `glazewm` and `network`, so `media` reaches `ctx.providers.get('media')` whole and the core did not need to be touched. The module calls each control only if it is a function, as a method of the object and with `{sessionId}`; if it is missing, throws or rejects, it only warns with `ctx.log.warn`.
- Click on the title = play/pause. Right click on the chip, or `ContextMenu` / Shift+F10 on the title button, opens the popover with all the sessions (the current session first, with an accent dot; each card has ⏮ ⏯ ⏭ over its own `sessionId`). The title's accessible label explains it.
- Titles and artists go through the same bidi filtering as `sanitizeSsid` (copied into `model.ts`, without importing between modules).
- The pulse animation is CSS and is disabled with `prefers-reduced-motion` (the core has no other switch for modules). Optional setting: `showArtist`.
- `scrollTitle` setting (`always` | `system` | `never`, default `always`): if the text does not fit in 260 px, it scrolls in a continuous loop at ~30 px/s (text + " • " + an `aria-hidden` copy; the scrolling uses the Web Animations API (`element.animate`, one exact unit, a single live animation) because the core's reduced-motion rule (`pieces.css`) blocks CSS animations with `!important`) and pauses on hover/focus. It is only measured when the label or setting changes (or while the chip has no layout); with `prefers-reduced-motion` (only in `system`, which reacts live to the change) or `scrollTitle: false` the ellipsis remains. With `always` it scrolls even if Windows has animations reduced (user decision: their Windows has them disabled); `system` respects `prefers-reduced-motion`; the old booleans are read as `always`/`never`.
- e2e to review: `e2e/bar-visual.spec.ts` hides `.center .media` only on the artboard side; in the real bar the chip does not appear without a media session in the fixture.

### M3-8d notes (`systray`)

- `systray` goes in the `right` slot, with `priority` 80: after `system` (50) and right before `power-net` (90), as in the PRD's layout example (`"system", "systray", "power-net"`). `.m-tray` chip: a row of 16 px icons, `--axi-text-dim`, an 8 px gap and `--axi-text` on hover. Without icons the chip is removed from the DOM.
- The `systray` provider reaches `ctx.providers.get('systray')` whole (`project()` in `core/runtime/providers.ts` does not filter it), so the core was not touched. The handlers (`onLeftClick`, `onRightClick`…) are called only if they are functions, as a method and with the icon's `id`; if they are missing, throw or reject, it only warns with `ctx.log.warn` (with the id). Icons without a text `id` are ignored and deduplicated by `id`.
- `maxIcons` setting (integer 0–30, default 6): the bar shows the first `maxIcons` icons in the provider's order. If there are more, a button with `chevron_up` appears (`aria-label` "Show hidden icons") that calls `ctx.openPanel()`; the popover shows the rest in a 5-column grid with 32 px cells, or "No hidden icons". With `maxIcons` 0 only the button is visible.
- The panel receives `maxIcons` through `ctx.settings` (the `PanelContext` is the full ctx), not through `openPanel(payload)`. It subscribes to the provider and to the settings itself, and repaints on every emission.
- Mouse: click → `onLeftClick`, right click (`contextmenu`, with `preventDefault`) → `onRightClick`, `dblclick` → `onLeftDoubleClick`, middle click (`auxclick`, button 1) → `onMiddleClick`, `mouseenter`/`mouseleave` → `onHoverEnter`/`onHoverLeave` and `mousemove` → `onHoverMove` limited to one call every 100 ms. Keyboard: Enter/Space → left click (without repeat); `ContextMenu` or Shift+F10 → right click.
- Double click: each event is forwarded as is, like Windows: a native double click gives `click`, `click`, `dblclick`, that is, `onLeftClick` ×2 and then `onLeftDoubleClick`. No delays are invented to tell a click from a double click.
- The buttons are reused by `id` and the `<img>` only changes `src` when `iconHash` changes. Tooltips go through bidi and control-character filtering (fallback "Tray icon").
- Limitation: the bar does not know whether the popover is open (it is another window), so the button's `aria-expanded` stays `false`.
- Zebar 3.3.1 bug: the `systray` provider cannot be recreated inside the same process. When the bar reloads (Settings does it when enabling or disabling modules), `stop()` fails with "Failed to send shutdown signal" and the new provider never emits until Zebar is restarted. If no emission arrives in 8 s (`STALL_MS`), the chip shows "Restart Zebar" in yellow (`role="status"`, title "Restart Zebar to show tray icons"). A late emission replaces it with the icons.

### Pending after M3

- **Report the tray bug to Zebar:** open the issue in `glzr-io/zebar` with the draft in [`docs/upstream/zebar-systray-restart.md`](upstream/zebar-systray-restart.md). If they fix it, remove the "Restart Zebar" notice from `modules/systray`.
- **`aria-expanded` of the `systray` arrow:** the core would have to tell each module when its popover opens or closes. Only screen readers notice.
- **Sidebar with the bar at the bottom or on another monitor:** Zebar places the docked sidebar at the very top (y = 0) and ignores `offsetY`. axi then lowers it to the top edge of its monitor's work area. Only tested with the bar at the top on the same monitor. With the bar at the bottom, on another monitor or with another Windows bar at the top it may end up wrong. Test those cases and decide whether it is enough.
- **Optimize the sidebar's AppBar reservation** (provisional fix in `00a4470`): the sidebar forwards the reservation itself (QUERYPOS + SETPOS) because Zebar's stopped taking effect (unknown cause). Since phase 2 of the sidebar polish it is done by `bin\axi-appbar.exe`, which `axi.ps1 sync` compiles once from `bin/AxiAppBar.cs`: ~30 ms per opening instead of ~0.63 s (measured: PowerShell alone starts in ~0.28 s and `Add-Type` adds ~0.35 s). If it is missing, it falls back to the PowerShell script. Pending:
  - Find the root cause and, if it is Zebar's, remove the helper and the script.
  - ~~Reduce the delay of about 0.5 s (compiling `Add-Type` on every opening).~~ Done with the native helper.
  - Recover the reservation if another AppBar changes (ABN_POSCHANGED).
  - Target the own window instead of looking it up by title: with two sidebars, `FindWindow` can pick the wrong one (JD-B-001).
  - ~~Check that the reservation took effect (read the work area), instead of trusting SETPOS's value (JD-B-002).~~ Done: the helper exits with code 6 and the sidebar warns if the work area does not shrink.
- **Connectors with a persistent connection** (PRD §4.7): done when the first app needs it. They start with a spike with a disposable pack that measures:
  - Web Locks between widgets: handover on close, with the owner hidden and with the monitor asleep.
  - Helper process: orphans on abrupt close, shutdown for lack of heartbeats, console window.
  - Commands: 100 requests with 3 bars and a handover halfway, each executed exactly once.
  - Response over 64 KB → `too_large`; reload on layout change without duplicating the helper.
- **Key outside the bar (option A, M4 review):** today the core reads the key and calls with `fetch` from the page. Since modules share that page, a hostile module could take the key. That is why modules with `permissions.secrets` are trusted (§7). It will be done together with the connectors' helper process:
  - The helper reads the key from Credential Manager and makes the request; only the response reaches the bar.
  - Key per service, with destinations approved by the user when saving it.
  - Same persistent process as the connectors (line-based JSON-RPC), not a PowerShell per request: measured, that costs ~0.6 s, ~0.4 s of CPU and ~88 MB per call.
- **Super Productivity:** before designing it, check whether its local API (`127.0.0.1:3876`) answers with CORS to `Origin: http://127.0.0.1:6124`. If it does, `ctx.http` (M4) is enough without a persistent connector.
- **Choose popover or sidebar per module (`panelMode: user`):** today `user` behaves as a popover (`core/slots/context.ts`). The "Open details in" selector is still missing in Settings for the modules that allow it, and so is checking off M3's two deferred criteria.
- **Tidy the modules' folder structure:** today each module is a flat folder with code, styles, tests and manifest mixed together (`modules/cpamc-quota/` has 19 files). Define a common structure before third-party modules: for example `manifest.json` and `README.md` at the root, `src/` (chip, popover, section, styles, logic) and `tests/`. Adjust `build-modules`, the module lint, coverage and `docs/modules.md`, and migrate the bundled modules.
- `exports` field per module and import maps: after v1, if third-party modules arrive.

### M3 acceptance (PRD 1.0, phase 2)

- [x] Unplugging the laptop changes the icon in < 10 s; below `lowThreshold` it turns to a warning.
- [x] Turning off Wi-Fi shows it as disconnected; reconnecting shows bars by signal.
- [x] power-net popover under the chip; losing focus closes it; no live window after 30 s.
- [ ] In sidebar mode, the same click opens the sidebar on "Power and network"; "System" appears below without touching `core/`. **Deferred:** the `panelMode: user` selector in Settings is missing (see "Pending after M3").
- [x] The GlazeWM shortcut opens and closes the sidebar; when it opens, windows are re-tiled without ending up underneath; when it closes, they recover the space.
- [x] Killing the `demo-stream` process relaunches it with backoff and the bar reflects it.
- [x] Moving one module and disabling another is applied without restarting Zebar (the bar reloads itself) and persists. Changing `panelMode`: **deferred** along with the sidebar-mode criterion.
- [x] A setting outside the JSON Schema subset is rejected with a clear message. (`validateSettingsSchema`; the module ends up `rejected` and Settings shows the reason.)
- [x] An undeclared `exec` or one with an invalid parameter is rejected at runtime.
- [x] axe with no serious violations in popover, sidebar and settings; full keyboard navigation. (`e2e/a11y.spec.ts` + live axe over power-net, sidebar and all the Settings pages.)

---

## M4 · Quota module

**Goal:** see the real quotas of the author's 7 accounts from the bar and receive useful alerts.
Visual source of truth: `design/axi-bar-aurora/02-quota-module.html`.

| PR   | Contents                                                                                                                                                                                                                                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M4-1 | **(parallel from M1)** `modules/quota/logic.ts`: parsing of `/quotas`, `/health`, `/incidents`, `/status`; Antigravity grouping by prefix; own state by precedence; card ordering; tests against fixtures, including the Claude account with 5 h at 0 % marked `available` by the plugin |
| M4-2 | **(parallel from M1)** `modules/quota/notify.ts`: differences between cycles → events (`quotaCritical` once per `reset_at`, `rateLimited`, `unauthorized`, `degraded`, `recovery`); first cycle without alerts; table tests                                                              |
| M4-3 | `core/secrets` + `axi.ps1 secret set/get/delete` (stdin, Credential Manager) + Pester; masking in logs                                                                                                                                                                                   |
| M4-4 | `ctx.http` with an origin allowlist, secret injection, timeout, concurrency limit, normalized errors, secret re-read on 401                                                                                                                                                              |
| M4-5 | `ctx.toast` + `axi.ps1 toast` + AppID registration in `axi.ps1 install`; limits per `tag` and per hour                                                                                                                                                                                   |
| M4-6 | Chip (icon only) and popover: header with cache and summary, filters, cards, "Check now" with a 60 s cooldown                                                                                                                                                                            |
| M4-7 | Sidebar section (state and lowest remaining quota per account; no incident history)                                                                                                                                                                                                      |
| M4-8 | Settings: connection with "Test connection" (`/status` + test toast), interval, thresholds with `validate`, notifications                                                                                                                                                                |
| M4-9 | `modules/quota/README.md`: requirements (CPA ≥ v8, `plugins.enabled`, plugin v0.3.x, `/v0` path), how to save the key, privacy, limits; `allow-remote: false` recommendation                                                                                                             |

### M4 acceptance

- [ ] With the real CPA and plugin, the popover shows the 5 Antigravity accounts and the 2 Claude accounts with correct bars against CPAMC → CPA Quota.
- [ ] Antigravity shows up in two bars ("Gemini", "Claude · GPT") with a model tooltip.
- [ ] An account with 5 h at 0 % shows up as critical even if the plugin says `available`.
- [ ] With CPA stopped or the plugin disabled, the chip becomes `failed` with a reason and the bar stays alive; when it is back, it recovers on its own.
- [ ] The key does not appear in `user/`, in `localStorage`, in exports, in logs or on the command line of any process (checked with `Get-CimInstance Win32_Process`).
- [ ] A request to an origin outside `permissions.http` is rejected.
- [ ] With the bar visible and the popover closed: at most 2 requests (`/quotas` and `/health`) every `refreshSeconds`; none with the bar hidden; `refresh=true` only from the button.
- [ ] Switching an account to `rate_limited` (or simulating it with fixtures in e2e) produces **one** Windows toast; repeating the cycle does not duplicate it.
- [ ] A disabled `notify.*` suppresses its toast.
- [ ] E2E screenshots of the three views match artboard 02 within the threshold.

---

## M5 · Polish and robustness

**Future pending · Separate the health and quota frequency:** keep `/health` every 2 min by default and query `/quotas` when the snapshot expires, according to CPA's `generated_at` and `cache_ttl`. Only **Check now** forces a refresh. Until then, the current frequency is kept.

| PR   | Contents                                                                            |
| ---- | ----------------------------------------------------------------------------------- |
| M5-1 | Multi-monitor according to S6 (or primary only, documented)                         |
| M5-2 | Diagnostics page: processes, executions, HTTP requests (no headers), errors, memory |
| M5-3 | Appearance page and `user/theme.css`; "aurora" preset                               |
| M5-4 | Migrations with `migrate()` and backups; corrupt settings → `.bak` + notice         |
| M5-5 | Performance measurement against S8; `docs/perf.md`                                  |
| M5-6 | Core update: `pnpm deploy:win` over an installation with user modules and settings  |

### M5 acceptance (PRD 1.0, phase 3)

- [ ] Updating the core keeps `modules/` and `user/` and all modules stay active.
- [ ] Bumping a module's `version` with a new key applies its default and creates a backup.
- [ ] Performance documented and within the PRD §8 targets.
- [ ] Corrupt settings do not prevent startup.

---

## M6 · Release v1.0.0

| PR   | Contents                                                                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| M6-1 | `core/sdk` published as `.d.ts` + a complete `docs/modules.md` with copyable examples of the three types, `ctx.http`, secrets and toasts           |
| M6-2 | Agent test: a coding agent, with only `docs/modules.md`, creates a valid `script` module on the first try (recorded in `docs/spikes.md` or an ADR) |
| M6-3 | Final docs review, `CHANGELOG` 1.0.0, tag `v1.0.0`                                                                                                 |

### M6 acceptance

- [ ] Agent test passed.
- [ ] All the PRD §9.3 documentation up to date; links verified.
- [ ] Clean install from the README on a Windows user with nothing previously installed.

---

## 3. Testing strategy

| Level             | What it covers                                                                        | Tool                        | Where it runs                          |
| ----------------- | ------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------- |
| Unit              | Validator, registry, scheduler, slots, settings, `quota` logic and notifications      | Vitest                      | WSL + Linux CI                         |
| Component         | Item, chip, popover, sidebar, generated form                                          | Vitest + Testing Library    | WSL + Linux CI                         |
| Contract          | Manifest and settings against JSON Schema; `quota` against the plugin's fixtures      | Vitest + Ajv (dev)          | WSL + Linux CI                         |
| E2E/visual        | `dist/*.html` with `zebar.fake` and a simulated CPA (routes served with the fixtures) | Playwright + axe            | WSL (Docker) + Linux CI                |
| PowerShell        | `axi.ps1` (index, settings, secrets, toasts, sync)                                    | Pester 5 + PSScriptAnalyzer | `powershell.exe` from WSL + Windows CI |
| Manual on Windows | Criteria marked "Windows" in each milestone                                           | Checklist in the PR         | Author's machine                       |

Tests never call a real CPA or providers. The CPA fixtures are regenerated by running the plugin's code (M0-7).

## 4. Plan risks

| Risk                                     | Early signal          | Response                                                |
| ---------------------------------------- | --------------------- | ------------------------------------------------------- |
| S2 fails (no dynamic loading)            | M1                    | Build plan B; M2 does not change in size                |
| S11 fails (fetch blocked in the webview) | M1                    | HTTP via `axi.ps1 http`; M4-4 grows ~1 PR               |
| S12 fails (no toasts)                    | M1                    | Alerts only in the bar; D11 shrinks; reported before M4 |
| The plugin changes shape                 | Fixtures or `/status` | Adapter + generic card; regenerate fixtures             |
| Visual e2e is brittle                    | False positives       | Threshold per view and screenshots of stable areas only |

## 5. How to review this plan

1. Does the M0 → M6 order work for you, or do you want `quota` earlier (e.g. right after M2 with only a popover)?
2. Do the M4 acceptance criteria look right to you?
3. Is anything in the toolchain (§2 and PRD §9) superfluous to you, e.g. visual e2e or the Windows job in CI?

## 6. Status

| Milestone | Status                                                                                                                                                                                            | Date        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| M0        | **closed**: `pnpm check`, `check:ps` and CI (node, changes, powershell) green; pack visible in Zebar; private repo `quad-vid/axi-bar`. Branch protection not available on private GitHub Free     | 18 Nov 2026 |
| M1        | **closed**: S1–S12 resolved without plan Bs (`docs/spikes.md`); PRD updated. Minor pending: toggle by script, restart from a widget, desktop machine without a battery                            | 18 Nov 2026 |
| M2        | **closed**: 7 modules in real Zebar, startup 21–54 ms, visual parity per island, live cap of 2 scripts and activation from the tray. Minor pending: live timeout and the literal JSON case `hola` | 18 Nov 2026 |
| M3        | —                                                                                                                                                                                                 | —           |
| M4        | — (pure logic M4-1/M4-2 can start in M1)                                                                                                                                                          | —           |
| M5        | —                                                                                                                                                                                                 | —           |
| M6        | —                                                                                                                                                                                                 | —           |
