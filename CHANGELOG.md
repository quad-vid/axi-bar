# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioned with
[SemVer](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-13

First public release: MIT license, community files, release workflow, English docs and a
test-enforced module layout. The entries below summarize the work up to this release.

### Changed

- CI actions bumped to Node 24 majors (`checkout@v7`, `setup-node@v7`, `pnpm/action-setup@v6`, `paths-filter@v4`).
- Sidebar polish (artboard 01): the island keeps an 8 px gap above, right and below; fixed head with a close
  button, scrolling list of tinted section cards, foot with "Settings" (bus topic `axi:settings:open`) and the
  section count. It slides in once it sits below the bar, so the jump from y = 0 is no longer visible.
- Faster sidebar open: the frame and a skeleton of the last layout (`localStorage`) paint before Zebar loads, and
  the registry, settings and sections load in parallel with the hello/show round trip instead of after it. The
  panel and sidebar cache the hashed `dist/assets/*` files for a week (everything else stays uncached).
- The sidebar's AppBar reservation goes through `bin\axi-appbar.exe` (C# in `bin/AxiAppBar.cs`, compiled once by
  `axi.ps1 sync` and allowed only for the sidebar with `^reserve <packId>$`): ~30 ms instead of ~0.6 s of PowerShell +
  `Add-Type` per open. It also checks that the work area shrank (exit 6). Without the helper the PowerShell script
  still runs; `deploy:win` never removes the compiled exe as stale.

### Added

- `bga` 0.3.0: **S3RL Classic** collection (`s3rl`), after the recurring edit of S3RL's "Tridactyl" and "Yeah
  Science" videos. Two side speakers on their own canvas (woofers pump on the kick, scaled by section; they leave in
  the opening, the calm sections and on sequence cards and return on a beat cut), scenes reused from the other
  collections in a deep blue/violet grade, and chrome lettering in shipped OFL fonts (Orbitron 900, Audiowide) loaded
  lazily with `FontFace`. Module builds now copy a module's `fonts/` folder.
  The speakers (0.3.1) follow the reference measured at 1080p: rounded cabinets lit from the top, a chrome woofer
  surround lit from below in a dark rubber gap and bevel ring, embossed metal labels and a framed LCD with its knob;
  only the woofer pumps (+12%, with a small drift). 0.3.2: the LCD leans with the cabinet's inner edge, and the
  cabinets show their inner side face behind a lit crease. 0.3.3: each whole speaker (labels and LCD included) is
  turned ≈2.5°, and the side face is lit like the reference. 0.3.4: the turn goes the other way (left clockwise,
  right counter-clockwise) and the speakers are the topmost layer, over the scenes and the text. 0.3.5: the cabinets
  are no longer rolled; each is seen turned on its vertical axis, its outer side face showing at the frame edge.
  0.3.6: each speaker is wider (0.24 of the width) so its whole front fits beside the side face, nothing cut.
  0.3.7: the speakers are sized by the frame height (0.92 of it, centred), so they keep their shape on 16:10 and
  other aspects. 0.3.8: each cabinet is drawn flat and warped into one 3D perspective, so the logos, the LCD and the
  woofer turn with it, and the reference's proportions are back.
- `bga` collections: a **Collection** setting picks what plays and switches live. A collection now carries its own
  grading palette, text colours, opening shot, breakdown scene, verse and editing grammar (`editing.ts`; the original
  rules written as data, unchanged). New **Backrooms** collection after the music video "Looping the Rooms (Larping
  the Rooms)" (Remix): ten generated scenes (Level 0 rooms, a service corridor, wallpaper strips, a CRT on static,
  camcorder footage, a Droste tunnel of taped frames, a warning-sign collage, a shattering ceiling block, error
  dialogs, a doorway of light) graded through a mono-yellow palette measured on the video, captions in pixel
  lettering and a camcorder display, VHS tape and letterbox looks, three transitions (`crossfade`, `dip`,
  `stutter`) and an editing grammar measured frame by frame on the reference, including its loop (four shots on the
  beat replayed identically at each chorus) ([ADR 0004](docs/adr/0004-bga-collections.md)).
- Experimental `bga` module: a full-screen BGA in the style of a beatmania IIDX video, generated and cut live from the
  music, behind the windows. 16 WebGL2 scenes graded through one ultramarine ramp, an editing grammar that follows the
  song (tempo, beat grid, sections), title cards and HUD text from the playing track, and the desktop as part of the
  show (halos and light shafts around windows, focus shockwaves, workspace title cards). Chip, popover controls and
  settings (quality, frame rate, flash strength). The `bloom` scene is a ray-marched flower in close-up, lit like the
  rest. Each preset carries its own text, typed in (cards, subtitles, vertical lettering, the
  HUD line with music and desktop readings, the tempo on the gauge). Editing follows a continuous intensity (loudness, bass,
  onset density), structural boundaries and an editor's fatigue model: shot length, cut points, dissolves, scene
  mood, flashes and camera speed all scale with it, and calm passages hold for seconds and dissolve. It is built as an
  engine: scenes, transitions and post effects are declared once in registries (`SceneDescriptor`, `TransitionSpec`,
  `PostEffect`) with tunable `ParamDef`s, a seeded core with no wall clock and no GL, a post chain that leaves out
  disabled effects, and a transition engine where rhythm cuts wait for a running transition, with a new `glitch`
  transition (one beat of sliced displacement) on a rising song boundary at mid energy
  ([ADR 0003](docs/adr/0003-bga-engine.md)). See [`modules/bga/README.md`](modules/bga/README.md).
- Stage surface: a `stage` widget (full screen, `bottom_most`, one per monitor), the manifest field `stage`,
  `mountStage(target, ctx)`, `ctx.openStage()` / `ctx.closeStage()` for the calling window's monitor (a bus handshake
  per monitor so a stage never starts twice) and `ctx.monitor`.
- `spectrum` provider: band levels of the default playback device from `bin\axi-audio.exe` (WASAPI loopback, C# in
  `bin/AxiAudio.cs`), compiled by `axi.ps1 sync` and allowed for the bar, panel, sidebar and stage with
  `^capture 60 watch$`. The helper exits when the page stops writing heartbeats to its stdin.

- M0-1: `package.json` with pinned pnpm, `.nvmrc`, `.editorconfig`, `.gitignore`, README, CHANGELOG and provisional license.
- M0-2: Vite + Svelte 5 + strict TypeScript, four HTML entries (`bar`, `panel`, `sidebar`, `settings`),
  `--axi-*` tokens and the five Aurora pieces as base CSS, minimal `Bar` component.
- M0-3: flat ESLint (type-checked, Svelte and rules for `modules/`), Prettier, `svelte-check`, markdownlint and lefthook.
- M0-4: Vitest with coverage, Testing Library, Playwright + axe (`bar.html` smoke test), `zebar.fake.ts`
  and `pnpm size` (400 KB limit).
- M0-5: `bin/axi.ps1` skeleton (`version`, `help`), PSScriptAnalyzer + Pester 5 (`pnpm check:ps`) and GitHub Actions CI
  (Linux job always; Windows job only when PowerShell changes).
- M0-6: `pnpm deploy:win` copies `dist/`, `bin/` and the generated `zpack.json` (`zpack.base.json`) to
  `~/.glzr/zebar/axi-bar/` without touching `modules/` or `user/`.
- M0-7: CPA fixtures (plugin v0.3.0) in `tests/fixtures/cpa-quota/` and `scripts/gen-cpa-fixtures` to regenerate them.
- Hardening: `deploy:win` rejects non-empty targets that are not an `axi-bar` pack (`AXI_ZEBAR_DIR` can no longer delete unrelated folders), the `modules/` lint blocks dynamic `import('zebar')` and `lint:md` checks relative Markdown links.
- `pnpm test:e2e` uses the local Chromium or, if it cannot start (WSL), the official Playwright container.
- SP-1: pure logic of the Super Productivity tasks module (`modules/sp-tasks/logic.ts`): today's schedule (current,
  following, unmarked), time formats, chip view model and postpone plans, with fixtures in `tests/fixtures/sp-tasks/`.
- SP-2: `axi.ps1 http`, HTTP requests made from PowerShell for apps that refuse browser requests (no proxy, redirects
  or `Origin`; token from a declared file or the Credential Manager), with one exact `sync` rule per module.
- SP-3: `permissions.httpNative` and `permissions.secretFiles` in the manifest; `ctx.http` sends those origins through
  `axi.ps1 http` and accepts `PATCH` ([ADR 0001](docs/adr/0001-native-http-helper.md)).
- SP-4: data layer of `sp-tasks`: Super Productivity client (today's tasks, status, patches), cache shared between
  windows, back-off of 1, 2 and 5 minutes while SP is down, and the per-day ignore list.
- SP-5/SP-6: `sp-tasks` module in the center island: chip with the current task, elapsed time, countdown to the next
  (seconds only in the last minutes) and an unmarked badge; "Now" popover with Postpone +5/+10/+15 for the current and
  the next tasks (conflict: what fits or move the next ones), Done, Unmarked with Ignore, and the next tasks. E2e against
  an in-memory Super Productivity behind the fake `axi.ps1 http`.

[Unreleased]: https://github.com/quad-vid/axi-bar/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/quad-vid/axi-bar/releases/tag/v0.1.0
