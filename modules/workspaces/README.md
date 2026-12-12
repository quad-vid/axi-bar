# workspaces: GlazeWM workspaces

Shows the GlazeWM workspaces of this monitor and switches between them.

## What it shows

- **Chip group** (left side): one button per workspace. The focused one is highlighted and the displayed one
  is marked.
- Click a workspace to focus it. Scroll the wheel over the group to move to the next or previous one.

## Settings

None.

## Permissions

- Shell programs: none (commands go through the GlazeWM IPC client in the Zebar provider).
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `glazewm`.

## Data source

The Zebar `glazewm` provider (`currentWorkspaces`). Focus commands go to `ctx.glazewm`.
