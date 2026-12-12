# hello: smoke-test script module

The smallest `script` module: a manifest and this README, no TypeScript. Use it to check that the bar runs
shell commands.

## What it shows

- **Chip** (right side): the text `Hello`.

## Settings

None.

## Permissions

- Shell programs: `cmd`.
- HTTP origins: none.
- Secrets: none.
- Toast: no.

## Data source

`cmd /d /c echo Hello`, run every 60 seconds. The output is mapped to the chip text.
