# focused-window: the window you are working in

Shows which window has focus in GlazeWM.

## What it shows

- **Chip** (left side): a terminal icon, the process name and the window title (truncated to 220 px).
- It hides when the focused container is not a window.

## Settings

None.

## Permissions

- Shell programs: none.
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `glazewm`.

## Data source

The Zebar `glazewm` provider (`focusedContainer`). The module reads only the process name and the title.
