# gpu-temp: GPU temperature

A `script` module: a manifest and this README, no TypeScript.

## What it shows

- **Chip** (right side): a thermometer icon and the GPU temperature in °C, for example `61°`.
- Tooltip: `GPU 61 °C`.

## Settings

None.

## Permissions

- Shell programs: `nvidia-smi`.
- HTTP origins: none.
- Secrets: none.
- Toast: no.

## Data source

`nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader`, run every 10 seconds. It needs an NVIDIA
GPU and `nvidia-smi` on the `PATH`.
