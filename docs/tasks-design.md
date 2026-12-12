# axi-bar — Super Productivity tasks module (MVP)

21 Nov 2026 · **Status: SP-0 to SP-7 done and installed on Windows; manual acceptance (§5.1) is still pending.** Complements the [PRD](prd.md) (§13, “tasks module
with Super Productivity”) and the [plan](plan.md). Visual source of truth:
[`design/axi-bar-aurora/04-tasks-mvp.html`](../design/axi-bar-aurora/04-tasks-mvp.html).

## 1. Scope

Super Productivity (SP) already plans, notifies and handles routines. axi duplicates none of that: it only **makes the time visible** for
whatever is due now, to counter time blindness.

| In the MVP                                                                                     | Out (SP does it, or left for later)                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Current task according to today's schedule (routines included)                                 | Reminders and notifications (SP provides them)                |
| Elapsed time and countdown to the next one                                                     | Focus and Pomodoro                                            |
| Postpone +5 / +10 / +15 the current task or an upcoming one, with a clash rule                 | Sidebar, “Today” section, habits                              |
| **Done** button                                                                                | axi toasts                                                    |
| List of upcoming tasks                                                                         | Tasks without a time, other days, Google Calendar             |
| “Unmarked”: today's tasks whose turn passed without being marked, with **Done** and **Ignore** | Agent case files, `fixed`/`critical` tags                     |
| Chip with the next task when none is in progress                                               | Keyboard shortcut for the popover (can be added with GlazeWM) |

Prototype 03 (`03-tasks-module.html`) stays as an exploration of the wider scope. It is not the reference.

## 2. Behavior (validated in prototype 04)

**Block:** a task for today, not done, with a time (`dueWithTime`). It starts at `dueWithTime` and lasts `timeEstimate`. If the
task has no estimate, it lasts `defaultDurationMin` (setting, 30 by default).

| Rule                 | Definition                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current              | The last one that started (`start ≤ now`), until the next one starts. Going over the duration does not change it (it turns red). It stops being current 2 h after its end if nobody marks it. If the last one that started is already done, there is no current task (the bar shows the next one): an older unmarked task does not come back |
| Next                 | The first one with `start > now`                                                                                                                                                                                                                                                                                                             |
| Unmarked             | Not done, already started, and not the current one. **Only today's**, minus the ones ignored today                                                                                                                                                                                                                                           |
| Ignore               | Only hides it in axi; in SP it stays pending. Stored per day: the next day the list starts empty                                                                                                                                                                                                                                             |
| Chip color           | Normal; yellow in the last 5 min of its duration; red when over                                                                                                                                                                                                                                                                              |
| Seconds              | The countdown shows `m:ss` only in the last `secondsFrom` minutes (setting, 5 by default; 0 = never). Otherwise, minutes rounded up (never “0 min”)                                                                                                                                                                                          |
| Elapsed              | Always in minutes (`7 min`, `1 h 05`), so it is not mistaken for a wall-clock time                                                                                                                                                                                                                                                           |
| Chip with current    | Title · elapsed · → countdown to the next one (or to the end, if there is no next one). Setting `chipShows`: `both` (default), `elapsed` or `next`                                                                                                                                                                                           |
| Chip without current | → title of the next one · `in 19 min`. With nothing else today: `Nothing else today`                                                                                                                                                                                                                                                         |
| Chip badge           | Number of “Unmarked” (yellow)                                                                                                                                                                                                                                                                                                                |
| Postpone current     | +N extends its duration. If `end + N ≤ start of the one behind it`, it is applied. If it clashes, it offers “+X (what fits)” if X ≥ 5, “Move the following ones” (chained, only the ones that overlap) or “Cancel”                                                                                                                           |
| Postpone upcoming    | Clicking a row in “Next” shows +5 / +10 / +15. +N delays its start time (keeping the duration), with the same clash rule against the one behind it                                                                                                                                                                                           |
| Done                 | Marks the task as done in SP. The bar moves on to the next one                                                                                                                                                                                                                                                                               |

UI texts are in English (D15: all code and UI in English until there is i18n).

## 3. The Super Productivity API (verified in its code and documentation)

Read in the SP repository (`master` of 21 Nov 2026): `docs/wiki/3.01-API.md`, `electron/local-rest-api.ts` and
`src/app/features/tasks/local-rest-api-task-routes.service.ts`.

| Fact                                                                                                                                                                                                                             | Consequence                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local REST API at `http://127.0.0.1:3876`, desktop app only. Disabled by default (Settings → Misc), per machine and not synced                                                                                                   | Installation step. Today your SP has it turned off (`isLocalRestApiEnabled: false`)                                                                                         |
| `Authorization: Bearer <token>` on everything except `GET /health`. Token in Settings → Misc → Access Token; regenerating it invalidates the previous one                                                                        | Secret `sp-api-token` in Credential Manager, like the CPA key                                                                                                               |
| **Rejects with 403 `FORBIDDEN` any request with an `Origin` header** (CSRF protection). It also sends no CORS headers and does not answer the preflight (`OPTIONS`)                                                              | **`ctx.http` does not work as is:** Zebar's WebView always sends `Origin: http://127.0.0.1:6124`. See §3.1 and §4                                                           |
| `GET /tasks?tagId=TODAY` returns today's tasks, in full (`id`, `title`, `isDone`, `dueWithTime`, `dueDay`, `timeEstimate` in ms, `repeatCfgId`, `parentId`…)                                                                     | A single read per cycle. “Today” respects SP's next-day-start setting                                                                                                       |
| `GET /status` returns `todayStr` (SP's logical day, `YYYY-MM-DD`) in versions after 20.0.0; **your 20.0.0 does not have it** (S13)                                                                                               | Day key for “Ignore”. Without it, local date                                                                                                                                |
| `PATCH /tasks/:id` accepts `isDone`, `timeEstimate` and `dueWithTime`. When `dueWithTime` is moved, **SP's reminder moves with the task**                                                                                        | Done (`isDone`), postponing the current task (`timeEstimate`), postponing an upcoming one and chained moves (`dueWithTime`) are written to SP; its reminders keep lining up |
| The token is stored in the `local-rest-api-token` file in SP's data folder. With the Microsoft Store version, in `%LOCALAPPDATA%\Packages\53707johannesjo.SuperProductivity_ch45amy23cdv6\LocalCache\Roaming\superProductivity\` | The helper can read it from there, as other integrations do (§3.1). This way the token does not have to be copied or repeated if it is regenerated (D8)                     |
| `isDone: true` on an already done task is ignored                                                                                                                                                                                | Retrying “Done” is safe                                                                                                                                                     |
| Errors: `{ ok: false, error: { code } }` · `401 UNAUTHORIZED` · `503 API_DISABLED` · `503 APP_NOT_READY` · `404 TASK_NOT_FOUND` · 429 if there are more than 50 simultaneous requests                                            | Clear reasons in the chip (“Turn on SP's local API”, “Save the SP token”…)                                                                                                  |
| A routine copies the time from its configuration to each task it creates                                                                                                                                                         | **A routine only shows up if it has a time in SP.** Today none of your 6 has one and no open task has `dueWithTime`                                                         |
| MCP at `/mcp`: read-only and create in Inbox; it also rejects `Origin`                                                                                                                                                           | Not usable: it cannot mark done or move times                                                                                                                               |

### 3.1 Can it be configured to accept the bar? No

Reviewed on 21 Nov 2026:

- **SP has no setting to allow origins.** The `Origin` rejection is in the code with no option (`electron/local-rest-api.ts`);
  the only environment variables (`SP_FORCE_LOCAL_REST_API*`) are for development. When the token was added (PR #9155) the
  authors kept the rejection on purpose.
- **The only open proposal does not help us:** issue #10199 asks to accept only browser-extension origins
  (`chrome-extension://`…), never `http://`. It is still open and unimplemented.
- **Zebar offers no native HTTP:** its widget API only exposes providers and `shellExec`/`shellSpawn` (checked in
  `zebar@3.3.1`).
- **The browser cannot be bypassed:** tested with Chromium (WebView2's engine) against a server that imitates SP. A `GET`
  or a `PATCH` from `http://127.0.0.1:6124` carries `Origin` and fails; `no-cors` mode removes `Origin` but also the
  `Authorization` header, and the response cannot be read.

**How the open integrations do it:** none of them talks to SP from a browser without tricks. All of them use a native
process:

| Integration                                       | Type                              | How it reaches the API                                                                            |
| ------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------- |
| `Mintori09/super-productivity-plasma-widget`      | KDE panel widget (closest to axi) | Runs `curl` from the widget; reads the token from SP's file; sends nothing if SP is closed        |
| `Apsinghsa/super-productivity-omarchy-plugin`     | Bar panel (Quickshell)            | `curl` and `python3`                                                                              |
| `ademb2/gnome-shell-extension-super-productivity` | GNOME panel indicator             | GNOME Shell's native HTTP client; token in a file                                                 |
| `ypk46/sp-sundial`                                | Tauri app (like Zebar)            | The Rust backend makes the request, not the WebView                                               |
| `jloops412/ha-super-productivity`                 | Home Assistant                    | A Python proxy forwards the requests to `127.0.0.1:3876`                                          |
| `sravan-kb/super-productivity-browser-extension`  | Browser extension                 | Has to **strip the `Origin` header** with special extension permissions; Zebar does not have them |
| Obsidian (FlowTask), Parallel Code, CLIs, MCP     | Desktop and terminal apps         | Native HTTP client (Node, Go, Rust)                                                               |

Conclusion: the approach in §4.1 (a native process that makes the request) is the same one all of them use.

## 4. Architecture

### 4.1 How to talk to SP: a native helper for `ctx.http`

The browser cannot reach SP (§3), so the request has to come out of a process. We reuse what already exists: the
`bin/axi.ps1` helper, which already reads secrets from Credential Manager.

- **`axi.ps1 http <secret> <method> <url> [body-base64]`**: reads the secret itself, calls with `Invoke-WebRequest`
  with no proxy, no `Origin` and with a timeout, and returns `{ status, body }` on stdout. The token never enters the WebView nor
  appears on the command line. It is stricter than the current `ctx.http`.
- **The module's API does not change:** it keeps calling `ctx.http`. The manifest marks the origin as native and the core picks the
  path. Proposed shape (the ADR fixes it):

  ```json
  "permissions": {
    "http": [{ "origin": "http://127.0.0.1:3876", "via": "helper" }],
    "secrets": ["sp-api-token"]
  }
  ```

- **`ctx.http` gains `PATCH`** (today only `GET` and `POST`).
- **`axi.ps1 sync`** generates one exact rule per native origin: method from the list, URL anchored to the origin, declared secret and
  base64 body with a cap.
- **Why in the core and not in the module:** this is the first case, but not the last. Other local apps you may want to connect
  may block browsers the same way. This way, the next connector only declares its origin.

**Where the token comes from (D8):** the helper reads it from SP's file (§3), like the KDE widget. If it does not find it, it uses the
`sp-api-token` secret from Credential Manager. In no case does it go through the bar.

**Discarded alternatives:** direct `fetch` (403, no way out, §3.1); `curl.exe` with the token in the arguments (visible to
any process, breaks the M4 criterion; `curl -H @-` would need to write through stdin, which does not work in Zebar 3.3.1);
a local proxy like Home Assistant's (another resident process and another open port); reading SP's JSON backup (read-only and up to 5 min
behind).

### 4.2 Low resource usage

How often the open integrations query SP:

| Integration     | Query                                                                            | Cost per query                              |
| --------------- | -------------------------------------------------------------------------------- | ------------------------------------------- |
| Omarchy panel   | Every 30 s; local 1 s clock; re-reads after each action and when the panel opens | `curl`: very low                            |
| GNOME indicator | Every 3 s                                                                        | Native client inside the panel: almost none |
| KDE widget      | Every 1 s (follows a live Pomodoro); 2 s if SP does not respond                  | `curl`: very low                            |

axi resembles Omarchy (a task schedule, not a live timer) and each query costs it more (starting PowerShell), so it copies its
pattern: 30 s, local clock and a re-read on open and after each action.

| Measure                                                                                                                                                                                                              | Effect                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **The clock is local.** Timestamps are stored (`dueWithTime`, `timeEstimate`) and each window computes elapsed and countdown                                                                                         | SP is only queried to find out whether the schedule changed                     |
| **One read every `refreshSeconds`** (30 by default, 15–300; like the Omarchy panel) with the bar visible; none with the bar hidden. With SP closed or the API off, it waits longer between attempts (1, 2 and 5 min) | One short PowerShell process every 30 s in total; almost nothing with SP closed |
| **Shared cache** in `localStorage` with a `storage` event notice, like `cpamc-quota`: if another window read recently, this one does not read                                                                        | With several bars and the popover there is still a single read                  |
| Immediate read only when the popover opens (if the cache is older than 10 s) and after every write                                                                                                                   | What you see when you act is up to date                                         |
| 1 s tick only with the bar visible; the DOM is only touched if the text changes                                                                                                                                      | Almost no CPU between minutes                                                   |
| If `secret get` compiles C# on every start (~1 s), the spike measures whether it is worth leaving the type precompiled in the pack                                                                                   | Each read drops from ~1.3 s to ~0.3 s of CPU                                    |

### 4.3 Pieces

One module, **`sp-tasks`** (chip in the central island and popover), with the same split as `cpamc-quota`:

| File            | Contents                                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logic.ts`      | Pure logic: from SP tasks to blocks, `current`, `following`, `unmarked`, chip model, time formats and the “postpone” planner (which PATCH has to be sent) |
| `data.ts`       | SP client on top of `ctx.http`, shared cache and its watcher, list of ignored tasks by `todayStr`, failure reasons                                        |
| `index.ts`      | Chip                                                                                                                                                      |
| `panel.ts`      | “Now” popover: current card, postpone with clash, Done, “Unmarked” and “Next”                                                                             |
| `manifest.json` | Settings: `token` (`x-axi-secret`), `refreshSeconds`, `chipShows`, `secondsFrom`, `defaultDurationMin`                                                    |

The separate connector from PRD §4.7 (`sp-client`) is not needed yet: there is a single module that talks to SP. `data.ts` stays
ready to move there when the second one arrives.

**Writes:** the button is disabled while the request lasts, then SP is re-read and what SP says is drawn. There are no
optimistic changes to undo. “Move the following ones” sends one PATCH per task, in order. If one fails, it stops, re-reads and
shows how many were moved. Before postponing, if the cache is older than 10 s, it is re-read so the calculation is not based on a stale
schedule.

**SP closed or without API:** the chip becomes `muted` with the reason. If there is a cached list for today, the countdown keeps showing
with “SP offline” in the popover and the buttons disabled. It recovers by itself on the next cycle.

## 5. Implementation plan

Each PR meets the [plan](plan.md#2-definition-of-done-applies-to-every-pr-and-every-milestone)'s definition of done: ≤ 400 lines,
tests first on the pure logic, documentation and `CHANGELOG` in the same PR.

| PR   | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Depends on |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| SP-0 | **Done (S13, `docs/spikes.md`).** **Spike S13 on Windows** (recorded in `docs/spikes.md`). (1) Installed SP version (Microsoft Store) and that its API has a token and `todayStr`. (2) `GET /health` and `/tasks?tagId=TODAY` with a token. (3) From a Zebar widget, confirm the 403 caused by `Origin`. (4b) Real path of the token file in your installation. (4) Prototype of `axi.ps1 http`: latency and CPU cold and warm, with and without the precompiled C# type. (5) PATCH of `timeEstimate`, `dueWithTime` (SP's reminder moves) and `isDone`. (6) Responses with SP closed and with the API off | —          |
| SP-1 | **(in parallel from now)** `modules/sp-tasks/logic.ts` with table tests: blocks, current/next/unmarked, logical day, tasks without an estimate, overlaps, formats (`mins`, countdown with `secondsFrom`), chip model and the planner for postponing the current and upcoming tasks (fits, what fits, chain of moves). Fixtures with the real shape of `GET /tasks`                                                                                                                                                                                                                                         | —          |
| SP-2 | `axi.ps1 http` in `AxiBar.psm1` + Pester: allowed methods, URL anchored to the origin, base64 body with a cap, timeout, response size, no proxy and normalized errors. PSScriptAnalyzer clean                                                                                                                                                                                                                                                                                                                                                                                                              | SP-0       |
| SP-3 | Core: `permissions.http` with `{ origin, via: "helper" }` (schema, validator, types), `ctx.http` through the helper for those origins, `PATCH`, `sync` rules. New ADR (why a native helper) and PRD §5.2 and `docs/modules.md` up to date                                                                                                                                                                                                                                                                                                                                                                  | SP-2       |
| SP-4 | `data.ts`: client (`today`, `status`, `done`, `setEstimate`, `move`), shared cache with `CACHE_SHARE`, ignored tasks per day and failure reasons. Tests with a fake `ctx.http`                                                                                                                                                                                                                                                                                                                                                                                                                             | SP-1, SP-3 |
| SP-5 | Chip (`index.ts`), `manifest.json` and settings. SP e2e fixtures served by the e2e (like CPA) and a screenshot compared with artboard 04                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | SP-4       |
| SP-6 | Popover (`panel.ts`): postpone the current task with a clash, Done, “Unmarked” with Ignore and “Next” with per-row postpone. E2E for the prototype's flows and a11y                                                                                                                                                                                                                                                                                                                                                                                                                                        | SP-5       |
| SP-7 | `modules/sp-tasks/README.md` (enabling the API, saving the token, giving tasks and routines a time, what it requests and how often, privacy), `CHANGELOG` and status in `plan.md`. Manual acceptance on Windows                                                                                                                                                                                                                                                                                                                                                                                            | SP-6       |

**If the spike goes badly:** if the API is not in your SP version, wait for the Store update or install the GitHub
version. If `axi.ps1 http` is too slow even precompiled, plan B is a `stream` process that only
reads (one read per cycle, no new PowerShell each time) and leaves writes to `axi.ps1 http`.

### 5.1 Acceptance (Windows, with real SP)

- [ ] With timed tasks today in SP, the chip shows the current one, the elapsed time and the countdown, just like SP.
- [ ] Seconds only appear in the last `secondsFrom` minutes; with 0, never.
- [ ] With no task in progress, the chip shows the next one with its countdown.
- [ ] +10 without a clash raises the estimate in SP. With a clash, “Move the following ones” changes the time in SP and their reminders move.
- [ ] Postponing a task from “Next” changes its time in SP (and its reminder); if it clashes, it offers what fits or moving the following ones.
- [ ] “Done” marks the task in SP and the chip moves on to the next one.
- [ ] “Unmarked” lists only today's tasks; “Ignore” looks the same in all bars and in the popover, and empties the next day.
- [ ] With SP closed or the API off, the chip says why, the bar stays alive and recovers on its own.
- [ ] The token does not appear in `user/`, `localStorage`, logs or on the command line of any process (`Get-CimInstance Win32_Process`).
- [ ] With the bar visible and the popover closed: at most one `axi.ps1 http` process per `refreshSeconds` across all windows; none with the bar hidden. CPU measured and noted.
- [ ] E2E screenshot of the chip and the popover within the threshold against artboard 04.

## 6. Before using it: set up SP

1. **Enable the API:** Settings → Misc → Enable local REST API.
2. **Token:** nothing to do: it is read from SP's file (D8). Only if it is not found, save it with
   `powershell -NoProfile -File "$env:USERPROFILE\.glzr\zebar\axi-bar\bin\axi.ps1" secret set sp-api-token`.
3. **Give a time to what you want to see:** the schedule is today's tasks with a time. Today you have none, nor routines with a time.
   For routines (laundry, English, dinner…), set the time in their repeat configuration; the tasks they create will carry it from then on.
4. **Estimate:** without one, the task lasts `defaultDurationMin` (30 min) in the bar.

## 7. Decisions

| #   | Decision                                                                   | Status                                          |
| --- | -------------------------------------------------------------------------- | ----------------------------------------------- |
| D1  | MVP scope (§1)                                                             | **Closed** (prototype 04)                       |
| D2  | The bar follows the schedule and notifies in “Unmarked” (option 2)         | **Closed**                                      |
| D3  | “Unmarked” only with today's tasks                                         | **Closed**                                      |
| D4  | Configurable seconds, 5 min by default                                     | **Closed**                                      |
| D5  | Talk to SP through a native helper in the core (§4.1), not through `fetch` | **Closed**; SP-0 measures its cost              |
| D6  | Task without an estimate = 30 min (adjustable)                             | **Closed**                                      |
| D7  | Read SP every 30 s with the bar visible, like Omarchy (§4.2)               | **Closed**; revisited if SP-0 measures high CPU |
| D8  | Token read from SP's file; Credential Manager as a fallback                | **Closed**                                      |
| D9  | Also postpone the upcoming tasks, from their row in “Next”                 | **Closed** (prototype 04)                       |
