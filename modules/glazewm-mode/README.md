# glazewm-mode: active GlazeWM binding mode

Shows when GlazeWM is paused or in a custom binding mode, and lets you leave it with a click.

## What it shows

- **Chip** (right side): `PAUSED` when GlazeWM is paused, or the upper-cased name of the active binding mode.
- Click it to send the command that leaves the mode (disable the binding mode, or toggle pause).
- It hides when no mode is active.

## Settings

None.

## Permissions

- Shell programs: none (commands go through the GlazeWM IPC client in the Zebar provider).
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `glazewm`.

## Data source

The Zebar `glazewm` provider (`isPaused`, `bindingModes`). Commands go to `ctx.glazewm`.
