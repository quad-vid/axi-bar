# demo-stream: example stream module

A development example of a `stream` module. It is not built or seeded by deploy; install it by hand to try
the stream protocol.

## What it shows

- **Chip**: a counter that grows every second, with a clock icon and a `demo-stream tick N` tooltip.
- Every fifth tick it also sends an empty line, to show that blank lines are ignored.

## Settings

None.

## Permissions

- Shell programs: `powershell`.
- HTTP origins: none.
- Secrets: none.
- Toast: no.

## Data source

A long-running PowerShell command declared in `manifest.json`. It prints one compact JSON object per line
(`text`, `icon`, `tooltip`) and the host maps each line to the chip.
