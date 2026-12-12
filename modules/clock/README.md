# clock: date and time

A display-only chip with the current date and time in the center of the bar.

## What it shows

- **Chip**: short weekday, day and month (for example `Sun 13 Dec`), a dot and the 24-hour time.
- Nothing is clickable.

## Settings

None.

## Permissions

- Shell programs: none.
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `date`.

## Data source

The Zebar `date` provider. The module formats its timestamp in local time.
