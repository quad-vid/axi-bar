# sp-tasks: today's schedule from Super Productivity

Shows what you should be doing now according to the tasks you scheduled with a time in
[Super Productivity](https://super-productivity.com/) (SP), and how much time is left, for time blindness.
SP keeps doing the planning and the reminders; this module only makes the time visible.

- **Chip** (center island, right of the clock): the current task, the time elapsed since it started and the
  countdown to the next task. Yellow in the last 5 minutes of its duration, red past it. When nothing runs, the
  next task and how long until it starts. A yellow badge counts today's unmarked tasks.
- **Popover** (click the chip):
  - **Now**: elapsed time, countdown to the next task, **Postpone +5 / +10 / +15** and **Done**.
  - **Unmarked**: tasks of today that started, were not marked and are no longer current. **Done** marks them in SP;
    **Ignore** hides them here for today only (they stay open in SP).
  - **Next**: the following tasks with their countdown. Click one to postpone it by 5, 10 or 15 minutes.

## How the schedule is read

| Rule     | What it means                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schedule | Today's open tasks with a time (`dueWithTime`). Tasks with only a day are not shown                                                                                                                                                        |
| Duration | The task's estimate; without one, **Duration of a task without estimate** (30 min)                                                                                                                                                         |
| Current  | The last task that started, until the next one starts, even past its duration. None if that task is done. A task stops being current 2 h after its end                                                                                     |
| Postpone | Current task: its estimate grows. Next task: its start moves (SP moves its reminder too). If it overlaps the task after it, choose **what fits** or **Move the next ones** (moves the following tasks in a chain, only while they overlap) |
| Routines | Shown with a loop icon. A routine only appears if its repeat configuration has a start time in SP                                                                                                                                          |

## Requirements

| What               | Needs                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| Super Productivity | Desktop app 20.0.0 or later (tested with the Microsoft Store build), running                         |
| Local REST API     | **Settings → Misc → Enable local REST API**. It is off by default and set per computer               |
| Access token       | Nothing to do: read from SP's own token file (below)                                                 |
| Tasks with a time  | Schedule what you want to see with a time in SP; give routines a start time in their repeat settings |

## Why requests go through PowerShell

SP's local API rejects every request that carries a browser `Origin` header, and Zebar's webview always sends one.
So this module declares `permissions.httpNative`: each request runs `axi.ps1 http`, which calls SP from PowerShell
without proxy and reads the token itself ([ADR 0001](../../docs/adr/0001-native-http-helper.md)). After installing
or updating the module, run `axi.ps1 sync -Restart` so Zebar gets the rule.

The token is looked for, in order, in:

1. `%LOCALAPPDATA%\Packages\53707johannesjo.SuperProductivity_ch45amy23cdv6\LocalCache\Roaming\superProductivity\local-rest-api-token`
   (Microsoft Store build).
2. `%APPDATA%\superProductivity\local-rest-api-token` (installer build).
3. The Credential Manager entry `axi-bar:sp-api-token`, only needed if SP keeps its data elsewhere:
   `powershell -NoProfile -File "$env:USERPROFILE\.glzr\zebar\axi-bar\bin\axi.ps1" secret set sp-api-token`.

The token never reaches the bar's webview, `localStorage`, the logs or a command line.

## What it requests, and how often

| Request                  | When                                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /tasks?tagId=TODAY` | Every **Read Super Productivity every** (30 s, 15–300) while the bar is visible, shared by all windows; when the popover opens with data older than 10 s; after every change |
| `GET /status`            | Once an hour, for SP's logical day (newer SP versions)                                                                                                                       |
| `PATCH /tasks/:id`       | Only when you press Done or Postpone                                                                                                                                         |

Each request starts a short PowerShell process (about 0.5 s and 0.5 s of CPU on the author's laptop). The clock and
countdowns run in the bar; nothing is requested while the bar is hidden. While SP is closed or its API is off, the
module waits 1, 2 and then 5 minutes between attempts, keeps showing today's last schedule with the reason, and
disables the buttons.

## Settings

| Setting                                   | Default | Meaning                                                                |
| ----------------------------------------- | ------- | ---------------------------------------------------------------------- |
| The chip shows                            | `both`  | `both` (elapsed and countdown to the next), `elapsed` or `next`        |
| Show seconds in the last (min)            | 5       | Countdowns switch to `m:ss` in their last minutes; 0 = never           |
| Duration of a task without estimate (min) | 30      | Also the base when you postpone such a task (SP then gets an estimate) |
| Read Super Productivity every (s)         | 30      | 15–300                                                                 |

## Privacy

Task titles and times stay on this computer: they go from SP to the bar's `localStorage` (shared by the bar windows)
and nowhere else.
