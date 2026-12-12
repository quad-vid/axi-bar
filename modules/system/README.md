# system: CPU, memory and volume

Three compact meters for the load of the PC and the output volume.

## What it shows

- **Chip** (right side): CPU %, RAM % and volume (or `Muted`), each with a small meter.
- **Sidebar section** "System": CPU and RAM with a five-minute sparkline.

## Settings

None.

## Permissions

- Shell programs: none.
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar providers: `cpu`, `memory`, `audio`.

## Data source

The Zebar `cpu`, `memory` and `audio` providers. The bar keeps the usage history and sends it to the sidebar
section over the module bus (`history-request` and `history`).
