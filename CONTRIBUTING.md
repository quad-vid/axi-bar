# Contributing to axi-bar

Thanks for your interest. This guide covers the setup, the checks and the conventions a pull request must follow.

## Setup

Requirements: Node.js (version in `.nvmrc`), pnpm (version in `package.json` `packageManager`). Running the bar
needs Windows with [Zebar](https://github.com/glzr-io/zebar) and [GlazeWM](https://github.com/glzr-io/glazewm);
development and tests run on Linux, macOS or WSL.

```sh
pnpm install          # also installs the git hooks (lefthook)
pnpm dev              # Vite dev server with fake host data
pnpm check            # everything CI runs on Linux
pnpm check:ps         # PowerShell analysis and Pester tests (Windows)
```

## Workflow

1. Open an issue first for anything larger than a small fix, so the approach can be agreed on.
2. Branch from `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>` or `chore/<topic>`.
3. Keep pull requests focused and reviewable (as a guideline, around 400 changed lines; not enforced by CI). Split larger work.
4. Add tests with the behavior change, and update the docs and `CHANGELOG.md` under `[Unreleased]`.

## Conventions

- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) (`feat(bga): ...`), checked by a
  commit-msg hook.
- **Language:** English for code, comments, docs, UI text and commit messages.
- **Formatting and lint:** Prettier and ESLint run on staged files before each commit; warnings fail.
- **Modules:** follow the layout and rules in [docs/modules.md](docs/modules.md). Modules talk to the host only
  through the SDK; ESLint blocks direct `fetch`, timers and `zebar` imports inside `modules/`.

## Releases

Maintainers tag `vX.Y.Z` on `main`; the release workflow builds the pack and attaches
`axi-bar-vX.Y.Z.zip` to the GitHub release.
