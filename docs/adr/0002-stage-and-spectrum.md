# ADR 0002 · A stage behind the windows and the audio spectrum through a native helper

24 Nov 2026 · **Accepted (experimental).** Used by the [`bga`](../../modules/bga/README.md) module.

## Context

The `bga` module needs two things the core did not have: a full-screen surface to draw on, and the sound that is
currently playing. Zebar providers only give the volume (`audio`) and the media session (`media`), not the signal. In the
WebView, `getDisplayMedia` with audio asks for permission every time with a picker, which does not work for a background
that starts on its own.

## Decision

- **Stage:** a `stage` widget in `zpack.base.json` (`zOrder: bottom_most`, no focus), one per monitor. A module declares
  `stage` in its manifest and exports `mountStage(target, ctx)` with `where === 'stage'`. `ctx.openStage()` starts it on
  the monitor of the calling window (`startWidget` with the monitor by name, like the panel); beforehand it asks that
  monitor over the bus (`axi:stage:ping` → `axi:stage:here`, both carrying `monitor`) and takes a 5 s lock per monitor in
  `localStorage`, so two windows on the same monitor do not open two stages. `ctx.closeStage()` closes only the stage of
  its own monitor. `ctx.monitor` gives the monitor name of each window.
- **Spectrum:** a `spectrum` provider that is not a Zebar one. `bin/AxiAudio.cs` captures the default output device in
  WASAPI loopback mode, runs the FFT and writes 48 bands per line to stdout. `axi.ps1 sync` compiles it like the AppBar
  helper and adds an exact rule (`^capture 60 watch$`) to the module widgets.
- Zebar does not kill the children of a window that reloads, so the helper runs in `watch` mode: the provider writes a
  line to its stdin every 2 s and the helper exits if 8 s pass without one.

## Consequences

- Every window that subscribes starts its own helper. The `bga` module only subscribes from the stage and sends an
  8-bar meter to its chip over the bus, twice per second.
- Every open stage renders and captures on its own: two monitors cost twice the GPU and two helpers. A stage covers the
  desktop icons of its monitor while it is open.
- Loopback capture hears everything that plays (notifications too); nothing is stored, only per-band levels come out.
- Without `axi-audio.exe` (it did not compile, or `sync` is missing), the provider reports the error and retries; the
  stage stays black.
