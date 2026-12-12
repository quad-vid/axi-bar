# axi-bar

[![CI](https://github.com/quad-vid/axi-bar/actions/workflows/ci.yml/badge.svg)](https://github.com/quad-vid/axi-bar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A modular status bar for [Zebar](https://github.com/glzr-io/zebar) and [GlazeWM](https://github.com/glzr-io/glazewm)
on Windows, with the Aurora look (Catppuccin Mocha, accent `#8dbcff`). A Svelte 5 + strict TypeScript core mounts
modules in three islands (left, center, right) and provides a popover panel, a sidebar, a settings window and a
full-screen stage. Modules never import `zebar`: they receive a `ctx` from the core.

- **Write a module:** [module author guide](docs/modules.md) (layout, manifest, `ctx` API, permissions).
- **Background:** [product requirements](docs/prd.md), [roadmap](docs/plan.md) and
  [architecture decisions](docs/adr/).
- **Contribute:** [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Install on Windows

1. Install [GlazeWM](https://github.com/glzr-io/glazewm) and [Zebar](https://github.com/glzr-io/zebar) 3.x.
2. Download `axi-bar-vX.Y.Z.zip` from the [latest release](https://github.com/quad-vid/axi-bar/releases/latest)
   and extract it to `%USERPROFILE%\.glzr\zebar\axi-bar`.
3. Generate `zpack.json` (base config plus the shell rules of the installed modules):

   ```powershell
   powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.glzr\zebar\axi-bar\bin\axi.ps1" sync
   ```

4. Restart Zebar and start the `axi-bar` pack's `bar` widget from the Zebar tray menu.

To build from source instead, see "Develop" and "Deploy" below.

## Requirements

- Windows, WSL, Linux or macOS with Node 24 (`.nvmrc`) and pnpm 11.20.0 (`packageManager`; with Corepack: `corepack enable`).
- Docker, only if the local Chromium cannot start because of missing system libraries (see "Check").

## Install

```sh
nvm use
pnpm install --frozen-lockfile
pnpm exec lefthook install   # git hooks (pre-commit and commit-msg)
```

## Develop

```sh
pnpm dev       # Vite server; open /bar.html, /panel.html, /sidebar.html, /settings.html or /stage.html
pnpm build     # generates dist/ (widget files) and dist-modules/ (module seeds)
pnpm preview   # serves dist/
pnpm format    # Prettier
```

## Check

```sh
pnpm check
```

Runs, in order: `format:check`, `lint` (0 warnings), `typecheck` (`tsc` + `svelte-check`), `test:coverage`
(85 % threshold), `build`, `size` (`dist/` ≤ 400 KB excluding fonts), `lint:md` and `test:e2e` (Playwright + axe).
Each step can be run on its own with `pnpm <step>`.

`test:e2e` uses the local Chromium if it starts. If not (on WSL `libnspr4` is usually missing), it launches only the
official Playwright container of the same version; Docker is required.

PowerShell is checked separately with `pnpm check:ps` (see "PowerShell").

## PowerShell

`bin/` contains `axi.ps1` (a thin wrapper, compatible with Windows PowerShell 5.1 and pwsh 7), the `Axi*.psm1`
modules behind it (settings, secrets, HTTP, toasts, `sync`) and the C# sources of the native helpers. Run
`axi.ps1 help` for the subcommands.

```sh
pnpm check:ps
```

Runs PSScriptAnalyzer (0 findings, `PSScriptAnalyzerSettings.psd1`) and Pester 5 (`tests/ps/`). On WSL it uses the
Windows `powershell.exe` on the repo's UNC path; on native Windows it uses `pwsh` or `powershell.exe`. The first run
installs Pester 5.x and PSScriptAnalyzer in the user scope (`CurrentUser`), without administrator rights.

In CI, the Windows job only runs when `.ps1`, `.psm1` or `.psd1` files, `tests/ps/**`, `scripts/check-ps.*` or the
workflow itself change; `pnpm check` (Linux job) does not include `check:ps`.

## Deploy

From WSL, build and copy the pack to the Windows Zebar installation:

```bash
pnpm deploy:win
```

Deployment refreshes `dist/`, `bin/` and `zpack.json` in `~/.glzr/zebar/axi-bar/` (resolved from
`%USERPROFILE%` via `/mnt/c`). It seeds missing shipped module folders and appends missing shipped IDs
without reordering the installed index. Existing module folders and `user/` data are preserved.
For another target (or outside WSL) set `AXI_ZEBAR_DIR`:

```bash
AXI_ZEBAR_DIR=/path/to/axi-bar pnpm deploy:win
```

Reload the widget from the Zebar tray for module file changes. If `zpack.json` changed, fully quit and
restart Zebar. Deployment regenerates `zpack.json` from `zpack.base.json`; after deploying, check any
[manual shell privileges](docs/modules.md#grant-only-the-exact-shell-command). The pack declares the
`bar`, `panel`, `sidebar`, `toggle`, `settings` and `stage` widgets.

### Sidebar shortcut

The bar has a button that opens and closes the sidebar. axi-bar never edits your GlazeWM config, so a
keyboard shortcut is opt-in. Add this entry under `keybindings:` in `~/.glzr/glazewm/config.yaml`,
with any key that is free in your config:

```yaml
- commands:
    ['shell-exec zebar start-widget-preset --pack axi-bar --widget-name toggle --preset default']
  bindings: ['alt+shift+c']
```

Then reload GlazeWM (`glazewm command wm-reload-config`). The `toggle` widget is invisible: it asks
the bars to open or close the sidebar on the focused monitor and closes itself.

### CPA fixtures

`tests/fixtures/cpa-quota/` contains real responses from the cpa-quota-api-extension v0.3.0 plugin
(simulated host). To regenerate them: `bash scripts/gen-cpa-fixtures/regen.sh` (requires `git` and
`go`); see `scripts/gen-cpa-fixtures/README.md`. Timestamps change on every generation.

## Structure

```text
*.html            # Vite entries, one per Zebar widget: bar, panel, sidebar, settings, stage, toggle
core/
├── entries/      # TS entry point for each HTML page
├── sdk/          # module contract: types, manifest schemas and validation
├── registry/     # loads modules.json and the manifests, resolves dependencies
├── slots/        # mounts modules in the bar islands and builds their ctx
├── overlays/     # popover panel, sidebar, toggle and stage windows
├── runtime/      # Zebar, HTTP, shell and toast adapters (fakes for tests)
├── settings/     # settings document and file I/O; settings-ui/ is its window
├── secrets/      # secret storage bridge
├── bus/  icons/  styles/  ui/
modules/<id>/     # one folder per module; layout in docs/modules.md, enforced by tests/modules/structure.test.ts
bin/              # PowerShell bridge (axi.ps1, *.psm1) and native helpers (*.cs)
scripts/          # build-modules, deploy-win, check-size, check-ps, e2e, check-commit-msg, gen-cpa-fixtures
tests/            # cross-cutting tests: lint rules, scripts, module layout, ps/ (Pester), fixtures/
e2e/              # Playwright + axe
zpack.base.json   # template for the zpack.json generated by `axi.ps1 sync`
design/  docs/    # visual source and documentation
```

## License

[MIT](LICENSE) © 2026 quad-vid
