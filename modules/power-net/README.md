# power-net: battery and network

Shows the battery level and the network connection in one chip.

## What it shows

- **Chip** (right side): battery icon and percentage, and a Wi-Fi or Ethernet icon with the network name.
  Low and critical batteries change the colour.
- **Popover** (click): battery status, network name and IP, live download and upload rates with a sparkline,
  and buttons to open the Windows power and network settings.
- **Sidebar section** "Power and network".

## Settings

| Setting             | Default | What it does                           |
| ------------------- | ------- | -------------------------------------- |
| `lowThreshold`      | 20      | Battery % that turns the chip yellow   |
| `criticalThreshold` | 10      | Battery % that turns the chip red      |
| `hideBatteryIfNone` | `true`  | Hides the battery when the PC has none |
| `showSsid`          | `true`  | Shows the network name                 |
| `showPercent`       | `true`  | Shows the battery percentage           |

## Permissions

- Shell programs: `explorer` (opens `ms-settings:` pages for power, Wi-Fi and network status).
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar providers: `battery`, `network`.

## Data source

The Zebar `battery` and `network` providers. The bar keeps the traffic history and hands it to the popover.
