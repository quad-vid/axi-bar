# systray: Windows tray icons

Shows the Windows notification-area icons in the bar.

## What it shows

- **Chip** (right side): the first `maxIcons` tray icons and an arrow for the rest. Left click, right click and
  hover reach the owning app.
- **Popover** (arrow): the hidden icons.
- If the provider emits nothing for 8 seconds, the chip says `Restart Zebar` (Zebar 3.3.1 cannot restart its
  systray provider after a page reload).

## Settings

| Setting    | Default | What it does                                              |
| ---------- | ------- | --------------------------------------------------------- |
| `maxIcons` | 6       | Icons shown in the bar (0-30); the rest go to the popover |

## Permissions

- Shell programs: none.
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `systray`.

## Data source

The Zebar `systray` provider. Icon actions go back through the same provider.
