# M1 spikes

Results of the spikes from [PRD §11](prd.md#11-spikes). Each row says what was tested, what happened and what we decided.
The spike code and raw evidence (reports, captures, `FINDINGS.md` files) are not part of the public repository; the `spikes/...` paths below are kept as plain-text references to where they lived.

**Environment:** Windows 11, Zebar 3.3.1 (npm `zebar@3.3.1`), WebView2 157, GlazeWM running, laptop with Wi-Fi and two monitors
(DISPLAY5 1920×1080 primary, DISPLAY1 1920×1200 at 125 %). Date: 18 Nov 2026.

## Status

| Spike | Status                 | Decision in one line                                                                     |
| ----- | ---------------------- | ---------------------------------------------------------------------------------------- |
| S1    | Resolved, with caveats | `shellExec`/`shellSpawn` work; `kill`/`write` are wrapped because of a zebar 3.3.1 bug   |
| S2    | Resolved               | Dynamic `import()` from `modules/` driven by `modules.json`; plan B not needed           |
| S7    | Resolved               | Nerd Font subset: 74 glyphs, 5.1 KB woff2; pre-build script                              |
| S8    | Resolved (baseline)    | See the S8 table                                                                         |
| S10   | Resolved (laptop)      | Use `defaultInterface`/`defaultGateway` and `errorMap`; desktop machine unverified       |
| S3    | Resolved               | `BroadcastChannel` (~0.5 ms p50, 1–2 ms p95); one window can close another               |
| S4    | Resolved               | `argsRegex` always anchored; `zpack.json` changes require restarting Zebar               |
| S5    | Resolved               | `user/settings.json` via `fetch` + atomic write in base64; no stale cache                |
| S6    | Resolved (researched)  | `all` opens one window per monitor; `currentMonitor()`; panel by monitor name            |
| S9    | Resolved               | `dockToEdge` reserves space and GlazeWM re-tiles (~1 s); toggle with bus + script        |
| S11   | Resolved               | Credential Manager `axi-bar:<name>` + direct `fetch` with `Authorization` (200, CORS ok) |
| S12   | Resolved               | Toast with AppID `axi-bar` in HKCU; UTF-8 ok; replacement by tag                         |
| S13   | Resolved               | SP 20.0.0 local API: everything the MVP needs works; ~0.5 s and ~0.47 s of CPU per query |

## S1 · Processes

**Code:** `spikes/probe/src/probe.ts`. **Evidence:** `spikes/probe/results/FINDINGS.md`, `probe-report.json`.

| Test                        | Result                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `shellExec`                 | Works: `{ code, signal, stdout, stderr }`. cmd 22 ms, PowerShell ~300 ms                                          |
| Missing privilege           | `Error("… No shell privileges found for program 'whoami'.")`                                                      |
| `argsRegex`                 | Matched against the args joined by spaces; `^…$` works; blocks `& whoami`                                         |
| JSON via `cmd /c echo`      | Quotes come back escaped (`{\"text\":…}`); `JSON.parse` fails                                                     |
| PowerShell encoding         | Output arrives in OEM by default (`ñ ΛXI` → `� ?XI`); with `OutputEncoding=UTF8` it arrives correctly             |
| `shellSpawn`                | Resolves in 6–9 ms; stdout line by line, with `\r\n`; `onExit` carries `code` (the types say `exitCode`)          |
| Public `kill()` / `write()` | **Always fail** in 3.3.1: they send `processId` and Rust expects `pid`. Children are left orphaned                |
| Direct IPC with `{ pid }`   | `shell_kill` kills (confirmed with `tasklist`); `shell_write` reaches the stdin of PowerShell and of `cmd set /p` |
| Large argument              | Split into 5 base64 chunks works (38,512 characters in 2 s); the Windows limit is 32,767 per line                 |

**Decision:** keep `shellExec`/`shellSpawn`, with the new rules of PRD §6.2.1: own wrapper for `kill`/`write`,
`pid` of each child tracked and killed on unload, UTF-8 forced in PowerShell and split arguments. stdin is left for v1.1+.

## S2 · Dynamic module loading

| Test                                  | Result                                               |
| ------------------------------------- | ---------------------------------------------------- |
| Widget origin                         | `http://127.0.0.1:6124/dist/…` (Zebar's HTTP server) |
| `fetch('../modules/modules.json')`    | 200, `application/json`                              |
| Listing `../modules/`                 | 404                                                  |
| `import()` of `modules/demo/index.js` | Works, also with `import './helper.js'` inside       |
| Files outside `includeFiles`          | 404 (including `zpack.json`)                         |

**Decision:** the core reads `modules/modules.json` and does an `import()` of each module. The index is mandatory. `includeFiles`
must cover `modules/**` and `user/**`. Plan B (Vite glob) is not needed.

## S7 · Icon font

| Variant                  | Glyphs | woff2    |
| ------------------------ | ------ | -------- |
| Artboard inventory       | 74     | 5.1 KB   |
| Inventory ×2             | 148    | 7.4 KB   |
| Material Design range    | ~6,900 | 383 KB   |
| Entire Symbols Nerd Font | all    | 1,048 KB |

Nerd Fonts Symbols v3.5.1, MIT license. The 74 glyphs show up in the screenshot, with no tofu. Aurora loads its font from
`nerdfonts.com` on every start; axi-bar does not (D2).

**Decision:** bundled subset generated by `scripts/build-icons.mjs` (pyftsubset via `uvx`) with the core glyphs
and the `icons` from the manifests. The generated woff2 is versioned so CI does not need `uv`. `pnpm size` requires ≤ 60 KB.
No plan B.

## S8 · Idle cost

Measured with PowerShell on the `zebar.exe` process tree, 5 min idle (20 logical cores).

| Process                                     | Processes | Private memory | CPU in 5 min | Average CPU |
| ------------------------------------------- | --------- | -------------- | ------------ | ----------- |
| `zebar.exe` (Zebar core)                    | 1         | 48 MB          | 0.05 s       | < 0.01 %    |
| `axi-bar` pack (M0 prototype, static clock) | 7         | 188 MB         | 0.25 s       | 0.004 %     |
| `aimp-ticker` pack (user's widget)          | 6         | 148 MB         | 0.34 s       | 0.006 %     |
| Zebar's default WebView2 (no pack)          | 6         | 137 MB         | —            | —           |

- **Each pack has its own WebView2** (`webview-cache\<pack>`): 6–7 processes and ~140–190 MB of private memory per pack,
  even if the widget is almost empty. Windows of the same pack (`bar`, `panel`, `sidebar`, `settings`) share that tree.
- **Idle CPU:** practically zero without providers or timers.

**Decision:**

- Memory baseline for PRD §8: **~190 MB private** for the `axi-bar` pack with one widget.
- All of axi-bar lives in **a single pack**: a module is never published as a separate pack, because each pack costs another WebView2.
- The comparison with `glzr-io.starter` (same providers) is done in M2, when the bar has real providers.

## S10 · Battery and network

- **Battery:** `chargePercent`, `state`, `isCharging`, `timeTillEmpty`/`timeTillFull`, `healthPercent`, `cycleCount`, `voltage`.
- **Network:** `defaultInterface.type` (`wifi`/`ethernet`), `defaultGateway.ssid` and `signalStrength` (0–100), `traffic`.
- `interfaces[]` lies: Wi-Fi Direct shows up as `wifi` and Bluetooth PAN as `ethernet`. Speed 2⁶⁴ = unknown.
- `hasErrors` is `true` with no errors; read `errorMap`.
- First output at ~70 ms.

**Decision:** `power-net` uses only `defaultInterface`, `defaultGateway` and `errorMap` (PRD §10.2). Plan B (`netsh`) is not needed.
A machine without a battery still has to be checked before publishing.

## Side findings

- **S4 (batch 1):** Zebar only discovers new packs at startup, and does not reload `zpack.json` (privileges) even if it changes. `dist/` and `modules/`
  are picked up on the widget's next start. Consequence: installing a module with new privileges requires restarting Zebar.
- **S11:** from the widget, `fetch('http://127.0.0.1:8317/')` returns 200 with `type: 'cors'` (no key). Still to test:
  `/v0/management/...` with `Authorization` and Credential Manager.
- **S3:** `BroadcastChannel` and `localStorage` exist; all widgets share an origin (`127.0.0.1:6124`). Still to test between widgets.
- **Zebar command line:** `start-widget-preset` opens a widget and `query monitors` lists monitors; there is no way to close
  a widget from outside. Useful for S9 (the GlazeWM shortcut can open the sidebar; closing it is done by the widget itself).
- `currentWidget().configPath` is `undefined` at runtime, even though the types say `string`.

## Batch 2

**Code:** `spikes/probe/src/{s3-bus,s4-args,s5-settings,s6-monitors,s9-sidebar,s11-key}.ts` and `spikes/s11-s12/`.
**Evidence:** `spikes/probe/results/FINDINGS-batch2.md`, `batch2-*.json`, `spikes/s11-s12/FINDINGS.md` and screenshots in `spikes/s11-s12/evidence/`.

### S3 · Messages between windows

| Channel                   | Round trip p50 | p95     |
| ------------------------- | -------------- | ------- |
| `BroadcastChannel`        | ~0.5 ms        | 1–2 ms  |
| `storage` event           | ~0.5 ms        | 1–2 ms  |
| Tauri events (direct IPC) | ~3.8 ms        | ~6.5 ms |

No losses in either direction. The greeting (`hello`) also works when a window is reopened, and one window can close another
by asking it over the bus. **Decision:** `BroadcastChannel`; plan B (`user/bus.json`) is not needed.

### S4 · Permissions

- `argsRegex` searches inside the args joined by spaces: **without `^…$` it lets text before or after through**. The `{1,8000}` limits are respected.
- Changing `zpack.json` and adding a widget require restarting Zebar (confirmed with timestamps).
- `zebar start-widget-preset` exits with code 0 even if the widget does not open; the error is only left in `errors.log`.

**Decision:** the core generates `zpack.json` with anchored templates, stores its hash and Settings offers "Restart Zebar" if it changed (PRD §7.6).
Untested: launching the restart from a widget.

### S5 · Settings in a file

- Reading `../user/settings.json` with `fetch`: works (requires `user/**` in `includeFiles`).
- Writing with PowerShell from base64: ~0.35 s; 30 KB in 6 chunks, 2.6 s. Temp file + `Move-Item -Force` and backup work.
- Re-reading returns the up-to-date file instantly, with and without `no-store`, even with the real pack's 604,800 s cache.
- 199 reads during a chunked write: none saw a half-written file.

**Decision:** `user/settings.json` is the primary store; `localStorage` is only a mirror (PRD §7.2).

### S6 · Monitors

- `monitorSelection: all` opens one window per monitor.
- Each window knows its monitor only through `tauriWindow.currentMonitor()` (name, position, size, scale, work area); `__ZEBAR_STATE` does not carry it.
- `startWidget` with `monitorSelection: {type:'name', match}` opens the panel on the requested monitor, also on DISPLAY1 at 125 %.

Untested: hot monitor changes and the `pagehide` notice.

### S9 · Sidebar as AppBar

| Measurement           | DISPLAY5 (100 %)    | DISPLAY1 (125 %)                  |
| --------------------- | ------------------- | --------------------------------- |
| Work area             | 1920 → **1520**     | 1920 → **1420** (500 physical px) |
| GlazeWM tiled windows | 1900 → 1500         | 942 → 692                         |
| On close              | Back to 1920 / 1900 | Back to 1920 / 942                |

- Opening until GlazeWM re-tiles: ~1.0–1.2 s. Closing until the width is recovered: ~0.9–1.0 s. Screenshots show no overlaps or gaps.
- **Zebar silently ignores a second opening of the same widget and preset**, and there is no way to close it from outside.
  With a twin preset (`default-b`) the greeting over the bus closes both: the toggle works.
- In GlazeWM's `shell-exec`, quoted paths fail; the 8.3 path `C:\PROGRA~1\glzr.io\Zebar\zebar.exe` works.
- The floating preset (without `dockToEdge`) does not change the work area.

**Decision:** sidebar with right `dockToEdge`, no plan B. Close over the bus from the bar; GlazeWM shortcut via `axi.ps1 sidebar-toggle`
with a twin preset (PRD §4.3). Floating mode stays as a user option. Untested: the toggle script.

### S11 · Secrets and HTTP

| Step                                                 | Result                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| Store/read in Credential Manager (PowerShell 5.1)    | Works with P/Invoke to `advapi32`; shows up in `cmdkey /list`           |
| Cold key read                                        | ~0.40 s with the compiled DLL cached (0.56 s compiling every time)      |
| Read from the widget via `shellExec`                 | 0.36–0.43 s cold; another secret name, rejected by `argsRegex`          |
| `secrets.psm1` served over HTTP                      | No: 404 (it lives in `bin/`, outside `includeFiles`)                    |
| `fetch` `/status`, `/quotas`, `/health` with the key | 200 in 6–18 ms; `/quotas` uncached, ~1.5 s                              |
| Wrong key or no header                               | 401, readable from the widget                                           |
| CORS from `http://127.0.0.1:6124`                    | Preflight 204, `Access-Control-Allow-Origin: *`, allows `Authorization` |

The key did not appear in any report or event (checked by searching for the value from Windows). **Decision:** direct `fetch`
from the webview with the key read once through `shellExec`; `axi.ps1 http` remains only as a fallback. `/quotas` needs a timeout and a loading state.

Note: the CPA management key was regenerated on 18 Nov 2026 (the previous one only existed as a bcrypt hash). Copy of the
previous `config.yaml` in `CLIProxyAPI/config.yaml.bak-20261118`.

### S12 · Windows notifications

- Idempotent registration of `HKCU\Software\Classes\AppUserModelId\axi-bar`; without it, Windows silently drops the toast (lab04).
- Title and body in UTF-8 base64: `ñ ΛXI ⚠` displays correctly (screenshot).
- Same tag = replaces the previous one; the history keeps one.
- ~150–210 ms inside the script, ~0.5 s with PowerShell startup.
- Launched hidden (four variants), no console was seen. Untested: launched from Zebar.

**Decision:** toasts via `axi.ps1 toast`, AppID `axi-bar` registered at install time. Plan B is not needed.

## S13 · Super Productivity local API (SP-0)

**Code:** `spikes/s13-sp/probe.ps1` (does not print the token). **Environment:** SP 20.0.0 from the Microsoft Store, Windows
PowerShell 5.1, run from WSL. Date: 21 Nov 2026. Context: [`tasks-design.md`](tasks-design.md) §3.

| Test                                            | Result                                                                                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Token file (Store version)                      | `%LOCALAPPDATA%\Packages\53707johannesjo.SuperProductivity_ch45amy23cdv6\LocalCache\Roaming\superProductivity\local-rest-api-token`, 32 characters |
| `GET /health` without token                     | 200, `rendererReady: true`                                                                                                                         |
| `GET /status` without token                     | 401                                                                                                                                                |
| With `Origin: http://127.0.0.1:6124` (Zebar's)  | 403 `FORBIDDEN` “Requests from web origins are not allowed”                                                                                        |
| With `Origin: null`                             | 200 (useless: the browser does not let you read the response without CORS either)                                                                  |
| `GET /status`                                   | 200, **without `todayStr`** (it arrived after 20.0.0)                                                                                              |
| `GET /tasks?tagId=TODAY`                        | 200 in 4 ms; returns timed tasks and day tasks without a time. Fields: `id`, `title`, `isDone`, `dueWithTime`, `dueDay`, `timeEstimate`…           |
| `POST /tasks` (test task, deleted afterwards)   | 201                                                                                                                                                |
| `PATCH` `timeEstimate`, `dueWithTime`, `isDone` | All three 200; `isDone: true` repeated is also 200                                                                                                 |
| `PATCH` on a nonexistent task                   | 404 `TASK_NOT_FOUND`                                                                                                                               |
| `-NoProxy`                                      | **Does not exist in PowerShell 5.1.** `HttpWebRequest` with `Proxy = $null` is used                                                                |
| One query in a fresh PowerShell (×9)            | 0.49–0.60 s wall clock, 0.42–0.52 s CPU; 75–85 ms inside the script                                                                                |

Untested: that SP's reminder moves with `dueWithTime` (the test task had no reminder) and the request from a real Zebar
widget (the header is the same one that was tested).

**Decision:** keep `axi.ps1 http` (D5). Every 30 s it costs ~1 s of CPU per minute on one core; almost all of it is starting
PowerShell. If it becomes noticeable, plan B in `tasks-design.md` §5 (a process that stays open and only reads) brings the query down to
~80 ms in exchange for fixed memory. Without `todayStr`, the “Ignore” day is the local date until SP returns it.
