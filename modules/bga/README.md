# bga: a live BGA behind your windows (experimental)

A full-screen music video in the style of a beatmania IIDX BGA, generated and cut live from whatever the default
playback device is playing (AIMP, Spotify, a browser…). It runs on the desktop layer, behind every window: you see it
in the gaps between tiled windows, and full screen on an empty workspace. It also reacts to the windows themselves.

- **Chip** (right island, palette icon): click to open or close the stage **on that monitor**; while it runs it
  shows a small meter. Each monitor has its own stage, reacting to its own windows; open them on as many as you like.
  Right-click for the popover.
- **Popover**: BPM, song section and current scene, **Next shot**, **Flash**, and a scene lock (**Only city**, …) over
  the scenes of the collection that is playing.
- **Stage**: the video. Nothing to click; it never takes focus.

## How it works

```text
default playback device ──WASAPI loopback──▶ bin\axi-audio.exe ──48 bands, 60/s──▶ `spectrum` provider
                                                                                     │
media provider (title, artist) ─────────────────────────────▶ Analyzer (engine/audio.ts) ───┤
glazewm provider (windows of the shown workspace) ──▶ host/windows.ts ──▶ stage.ts (host, events)
                                                       Engine (engine/engine.ts: Analyzer + Director + transitions)
                                                                                     │
                                              Renderer (WebGL2, render/renderer.ts) + Overlay (2D, overlay/overlay.ts)
```

| Piece    | What it does                                                                                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Helper   | `bin/AxiAudio.cs`, compiled by `axi.ps1 sync`. Captures in memory only, sends band levels, exits when the page stops sending heartbeats.                                                                                 |
| Analyzer | Auto-gain per band; kick / snare / hat onsets; tempo by autocorrelation of the onset signal with a 20 s memory; beat and 8th grid phase-locked to the music; bar position; section (silence, calm, build, drive, break). |
| Director | The editing grammar below. Seeded by the track, so a song gets its own sequence and words.                                                                                                                               |
| Renderer | 27 scenes in three collections (ray-marched or procedural), trails, bloom, anamorphic streak, one grading ramp per collection, CRT, mosaic, VHS tape and letterbox looks, white flashes, light from the desktop.         |
| Overlay  | Title cards, subtitles, the break word, ghost text, the HUD line, the end card and the speedometer, sized from the reference frames; chrome lettering in shipped fonts for S3RL Classic.                                 |
| Speakers | S3RL Classic only: two side speakers drawn on their own topmost canvas, woofers pumping on the kick.                                                                                                                     |

## Layout

Follows the [module layout](../../docs/modules.md#module-layout): the root holds only the role files, the rest is
grouped by concern.

| Path                               | What it holds                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `index.ts`, `panel.ts`, `stage.ts` | The chip, the popover and the full-screen stage (manifest `entry`, `panel`, `stage`).                           |
| `styles.ts`                        | The chip and popover CSS.                                                                                       |
| `engine/`                          | Audio analysis, director, transition engine, flash envelope, engine facade. Pure, seeded, no GL, no host.       |
| `content/`                         | What plays: scenes, collections, editing grammar, transitions, palettes and text (`theme.ts`), backrooms, S3RL. |
| `render/`                          | The WebGL2 backend: renderer, post chain, targets, effects, modulation, transition programs.                    |
| `shaders/`                         | GLSL sources and the scene to shader map.                                                                       |
| `overlay/`                         | The 2D layers: text overlay, speakers, and the font loader.                                                     |
| `host/`                            | Axi-side helpers: settings, bus messages and the media track (`shared.ts`), the desktop windows model.          |
| `fonts/`                           | Shipped woff2 files and their licences, loaded relative to `overlay/fonts.ts`.                                  |
| `__tests__/`                       | Shared test helpers (`harness.ts`); tests sit next to the file they cover.                                      |

## Engine

The module is built as an engine with its concepts declared once, so it can grow (more scenes, effects, transitions)
and later move to a separate generator and editor. Decisions and deferred phases:
[ADR 0003](../../docs/adr/0003-bga-engine.md).

| Layer      | Files                                                                                                                                                                                                                                                                       | Rule                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Core       | `engine/engine.ts`, `engine/audio.ts`, `engine/director.ts`, `content/editing.ts`, `engine/transition-engine.ts`, `content/transitions.ts`, `content/scenes.ts`, `content/collections.ts`, `content/backrooms.ts`, `content/s3rl.ts`, `content/theme.ts`, `engine/flash.ts` | Pure TypeScript, no GL, no host. Seed and time come from outside.                  |
| GL backend | `render/renderer.ts`, `render/post.ts`, `render/effects.ts`, `render/targets.ts`, `render/gl.ts`, `shaders/shaders.ts`, `shaders/backrooms-shaders.ts`, `shaders/scene-shaders.ts`, `render/transition-programs.ts`; `overlay/overlay.ts`, `overlay/speakers.ts` (2D)       | Takes a canvas, an `OffscreenCanvas` or a WebGL2 context (the 2D layers a 2D one). |
| Axi host   | `stage.ts`, `render/host-effects.ts`, `host/windows.ts`, `host/shared.ts`, `index.ts`, `panel.ts`, `styles.ts`, `overlay/fonts.ts`                                                                                                                                          | Providers, settings, bus, wall clock, the window effect, the chip and the popover. |

`engine/layering.test.ts` enforces the core rule: it parses the import statements of every core file and fails on a GL or
host module, and on `Date.now`, `performance.now`, `Math.random` or `requestAnimationFrame` outside comments.
`Look` (tint, CRT, mosaic, trails) stays in the core as descriptor data: plain numbers, no GL types.

**Concepts.**

- **Scene** (`SceneDescriptor` in `content/scenes.ts`): mood profile (`energy`, `bright`), whether the director picks it by
  itself, tags, look and its tunable `ParamDef`s (`type`, `min`, `max`, `default`, `step`, `label`). Every scene list
  (`SCENES`, `PLAYABLE`, `PROFILES`, `LOOKS`) derives from the registry, which is validated at load. Its GLSL lives in
  the GL backend, `SCENE_SHADERS` in `shaders/scene-shaders.ts`, typed `Record<SceneId, string>` so a scene without a shader
  does not compile; the renderer also checks it at construction.
- **Engine** (`engine/engine.ts`): audio frames in, directions out. The same seed, the same frames and the same injected
  clock (or none, offline) give the same shots.
- **Transition** (`content/transitions.ts`): `TransitionSpec` is the declarative input (what an editor writes): a kind, a
  length in beats clamped to seconds (`beats`, `min`, `max`; seconds when the tempo is not trusted), an easing and
  params. `resolveSpec` turns it into a `Transition`, which is what the director emits and the engine plays (the
  director builds its transitions from specs). The GL backend (`render/transition-programs.ts`) registers `cut` (no pass),
  `dissolve`, `glitch`, `mosaic`, `grid`, `crossfade` (a plain linear mix), `dip` (through a tone, `uTone`: black or
  white) and `stutter` (whole frames flicker between the two shots at `uRate`, 24 a second). Mix passes take `uFrom`, `uTo` and `uProgress`. An unknown kind is
  played as a cut (it never holds the Guard) and logs a warning once.
- **Transition engine** (`engine/transition-engine.ts`): idle or transitioning, with the eased progress. While a transition
  runs, rhythm cuts wait; the user (`next`, `lock`), silence, a workspace change and the drive interrupt it, starting
  from the shot that was coming in.
- **Post effect** (`PostEffect` in `render/post.ts`): its own passes into pooled targets (bloom, streak) or code fused into the
  one final pass (grading, CRT and mosaic, VHS tape and letterbox, the host's window light). A disabled or inactive effect costs no pass and
  is not compiled in. `params` are editor-facing metadata that nothing consumes yet. The renderer compiles the base
  composite (bloom and grading) at construction, so a broken one fails there; a later variant that fails is logged once
  and the frame draws black. Targets come from a `TargetPool` and return to it after each frame, also when a pass throws.

**Adding things.**

- A scene: write its shader in `shaders/shaders.ts`, map its id in `shaders/scene-shaders.ts` and add one descriptor in `content/scenes.ts`.
  If the director should pick it, set `playable` and a profile; the panel lock list follows.
- A transition: `registerTransition({ kind, shader, params })` in `render/transition-programs.ts` with a shader that reads
  `uFrom`, `uTo` and `uProgress`, then build a `TransitionSpec` of that kind in the director and resolve it with
  `resolveSpec`.
- A post effect: a `PostEffect` with hooks (fused) or a `pass` (own passes), added with `renderer.post.add(effect)`.
  Host-specific effects live with the host, like `windowsEffect()` in `render/host-effects.ts`.
- A collection: a `Collection` in `content/collections.ts` listed in `COLLECTIONS`, and its id in the manifest's `collection`
  enum (a test checks they match). Its scenes must be playable; `validateCollection` names whatever is wrong.

### Collections and styles

A **collection** (`content/collections.ts`) is what plays: an ordered pool of playable scenes, a style, and optionally its
own opening shot, breakdown scene, voice and editing grammar. A scene can be in more than one collection.
Validated at load (`validateCollection`): known and playable scenes, no duplicates, overrides only for pooled
scenes, a non-empty voice, a grammar with known transition kinds.

| Part         | Field                     | What it sets                                                                                                                                                                        | Default               |
| ------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Look         | `style.look`, `overrides` | Scene look → collection style → per-scene override. Shots outside the pool keep their default look.                                                                                 | none                  |
| Palette      | `style.palette`           | The grading ramp of every frame while the collection plays, sequence shots included (`Palette`: night, deep, key mid-tone, high mid-tones, second hue, accent, end card, high-key). | ultramarine           |
| Text colours | `style.text`              | Shadow of the title cards and colours of the end card (`TextTheme`).                                                                                                                | ultramarine           |
| Opening      | `opening`                 | The establishing shot between the first title cards.                                                                                                                                | `mech`                |
| Breakdown    | `breakdown`               | The scene a breakdown opens on, with the break word (the white card spells it; any other scene types it as a stuttering caption).                                                   | `whiteout`            |
| Voice        | `voice`                   | Title-card stanzas, subtitles and the one-line captions (`Voice`).                                                                                                                  | the ultramarine verse |
| Editing      | `editing`                 | The editing grammar (`Editing` in `content/editing.ts`), below.                                                                                                                     | `DEFAULT_EDITING`     |

The **editing grammar** says which transition each kind of change takes, as `Choice`s (a kind and a length in beats
clamped to seconds): `calm` and `mid` rotations (never the same kind twice in a row), the `phrase` leader (Grid on
every third phrase change by default), a `soft` change, the `rise` and `fall` of a song boundary, the `fade` and the
`respite`. A grammar may also set `hard` (the share of calm and mid changes cut hard), `calmHold` (the minimum hold of
calm shots, 6–14 s by default), `breakLines` (lines of the voice typed on black before the breakdown scene) and a
`loop` (see Backrooms). `DEFAULT_EDITING` writes the original rules as data: the default collection plays exactly as
before (every seeded director test is unchanged).

Axi plays the collection chosen in **Settings → Collection**. A change takes effect live: the new collection's
scenes compile one per frame, then the stage switches (palette, looks, text colours, pool, voice, grammar), drops a
lock and cuts. At start only the chosen collection's scenes and the sequence scenes compile.

## Style bible (reference: `sm7129478`)

The look was taken frame by frame from one BGA (127 s, 512×384, cut on a 180 BPM grid). What the module copies is the
grammar and the palette, not the footage: every image is generated.

**Palette.** Monochrome ultramarine: near-black navy, deep blue, electric ultramarine `#2929ff`, periwinkle, and
whites blown out by bloom. A hot pink-red only as an accent (gauge ring, blade tip, specks, the needle). Cyan for the
city and smoke shots, teal for the end card. Every scene writes luminance, accent and cyan; the post pass grades them all
through the same ramp, which is what keeps the palette strict.

| Scene      | Reference shot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mech`     | Blue-lit robot limb in close-up, glowing white petals drifting past                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `truss`    | Steel lattice tower from below against a blown-out sky, chain-link mesh, a thick blue beam                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `shards`   | Giant rotating plates and prisms, hard white and black faces, louvre stripes                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `gauge`    | Tilted speedometer (ticks, numbers, "VU", needle on the level) over horizontal light bars                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `streak`   | Anamorphic light bars, a white-hot core, a red arc slicing across                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `city`     | Cyan block city fly-through, mosaic, a segmented diagonal light beam                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `crt`      | Dark out-of-focus machinery, red specks, scanlines, the artist as large ghost text                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `blade`    | A white-hot blade with a pink tip crossing a black frame                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `rain`     | High-key falling light strands, sparkles, a crystal lens                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `circle`   | A faint magic circle (pentagram, glyph ring) in deep blue with scanlines                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `smoke`    | Fast cyan smoke, `Last mutation:<FOCUSED APP>-<CODE>` and the corner markers                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `title`    | Noisy ultramarine with faint rings, `<Word>:<n>` and a four-line stanza                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bloom`    | Not from the reference: a flower in close-up, built and lit like `mech`. Three rings of thin cupped petals (veined, creased, ruffled, notched, translucent against the light), stamens, pistil, sepals and stem; it opens with the bass and its petals flutter on kicks. Four shots: orbit, macro on the heart, low and backlit, from above                                                                                                                                                                                           |
| `chess`    | Not from the reference: a high-key chessboard between two turned armies (pale translucent pieces against glossy black ones); its middle ranks turn over like louvres in a diagonal wave, popping on kicks and striping the board's shadow on the white floor. About one shot in three throws the pieces: they fly up and apart in slow motion (the whole scene drops to a quarter of its speed), turn over and land back on their squares. Four shots: low dutch angle down the files, from above, close on the dark king, wide orbit |
| `whiteout` | Near-white frame, one word spelled out letter by letter                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `endcard`  | Posterised dark teal, `<First>  to  <Last>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Editing grammar.** The director follows a continuous **editing energy** (the music's intensity, see below) instead
of fixed sections:

- **Ordinary shots** hold 4–32 beats, longer at lower energy. Without a trusted grid they hold at least 2.4 seconds;
  below 0.4 energy a 6–14 second minimum applies at any tempo. Opening, break and end sequences keep their own timing.
- **Where cuts land:** on beats when loud, on downbeats in between, and usually on two-bar phrase starts when calm.
  A novelty boundary can interrupt the hold on a downbeat. **Next shot** and entering drive can still cut immediately.
- **Transitions:** hard cuts when loud and dissolves when calm. The director never picks the same non-cut kind
  twice in a row. At energy 0.4 to below 0.6, an ordinary cut already due on a trusted two-bar phrase start uses
  Grid on every third phrase change; other changes rotate Mosaic and dissolve (Mosaic and Grid last two beats,
  clamped to 0.5–1.25 seconds; a calm Mosaic or Grid takes 1.2–4 seconds). Grid keeps both shots sharp and reveals
  whole cells along diagonals, from top-left to bottom-right, in the existing mix pass. Falling novelty boundaries
  at energy 0.4–0.6 alternate Grid and dissolve when no sequence is queued (two beats, clamped to 1–3 seconds). Cut
  timing, intentional hard cuts, silence fades and rising glitches are unchanged (a rising glitch is a cut if the
  previous kind was a glitch). The Guard holds ordinary rhythm cuts until the running transition finishes.
- **Scene choice by mood:** each scene has an energy and a brightness (`PROFILES`); the director picks the one
  closest to the editing energy and the spectral brightness, never the same twice in a row. `selectionWeight`
  scales a scene's chance (default 1): bloom 1.5, blade 0.8.
- **Shot effects:** occasional post effects in the middle of a shot, never on a transition (`Direction.fx`,
  drawn by `shotFxEffect()` in `render/effects.ts`, fused into the composite: no render pass, not even compiled in while
  idle). Four kinds: a mirrored tiled **kaleidoscope** (2×1, 2×2 or 4×2 tiles, alternate tiles flipped), a shot
  **glitch** (RGB split plus displaced bands, a few frames on a strong hit, loud passages only), a copy **echo**
  (three fading ghosts, offset and zoomed) and **radial symmetry** (6 or 8 segments turning slowly). They need
  editing energy of 0.45 or more, start at least a second into an ordinary shot and 0.25 s after its transition
  ended, never while the Guard is busy, rest 5–12 s between effects and never repeat a kind back to back. Each
  is planned to end before its shot does, fades in and out, and is cleared by any cut. The kaleidoscope and radial
  symmetry are the exception: they only fade in, hold to the end of their shot and leave on a hard cut, never fading back to the
  plain image (the renderer also drops it
  from any frame that draws a transition). Their choices come from a separate seeded stream, so they never
  change the scenes a seed produces.
- **Respite:** sustained intensity builds fatigue; past about a minute of drive, the next 4-bar phrase starts 8 bars
  held calm whatever the music does (long shots, quiet scenes, dissolves), then the cutting comes back hard. The
  reference does exactly this at 100 s.
- **In-scene accents:** kicks and accented eighth notes ease the framing inward and off-center, then settle without
  changing the scene, variant, shot clock or text. White flashes remain occasional; framing accents and camera
  speed fall away in calm passages.
- A track still opens on black, a slow shot (faded in) and numbered title cards; a breakdown still opens on the white
  word card; a long play still ends on the end card.

**Flashes.** The reference cuts to pure white for about two frames. Here the white fades in over 60 ms, holds 40 ms and
fades out over 320 ms (eased), so it never switches on or off abruptly; the text fades with it, and a flash that comes
during a fade out rises from where it is instead of dropping first.

**Text per preset.** As in the reference, the words belong to the shots, each preset with its own kind. Most of
it cuts in whole with the shot; only machine text types itself in (the HUD line, the subtitles of `gauge` and
`streak`) and the break word fades in letter by letter. Typed text always finishes within the first half of its
shot (it speeds up on short shots), and on shots under 0.4 s it simply appears whole:

| Preset                                                | Text                                                                                                                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`                                               | `Word:N` card; the word types first, then the verse line by line                                                                                                                                |
| `mech`, `bloom`, `gauge`, `streak`, `blade`, `shards` | The three-line subtitle, typed with a cursor (more often when it is loud); `mech` may carry a small `Word:N` index, `bloom` the title spelled faintly                                           |
| `truss`                                               | The title as vertical lettering painted on the tower, letter by letter from the top                                                                                                             |
| `city`, `smoke`                                       | The HUD line with corner markers, turning through `Last mutation:<APP>-<CODE>`, `Tempo:<BPM>-LOCK-<%>`, `Section:<NAME>-<BAR>` and `Workspace:<NAME>-WINDOWS-<N>`; `city` may add a small index |
| `crt`                                                 | Artist or title as the big dim scanlined lettering, drifting; sometimes the subtitle                                                                                                            |
| `rain`                                                | The title spelled out letter by letter; sometimes the subtitle                                                                                                                                  |
| `circle`                                              | Sometimes a small `Word:N` index                                                                                                                                                                |
| `gauge`                                               | The dial also reads the real tempo (`174 BPM`)                                                                                                                                                  |
| `whiteout`, `endcard`                                 | The break word letter by letter; the end card typed                                                                                                                                             |

**Desktop.** A workspace switch cuts to a title card numbered with the workspace (`Chariot:3`). Focusing a window
sends a shockwave from its centre and names its app on the next HUD line; a new window flashes. Light halos the window
edges with the bass, and shafts of light come through the gaps between windows. A fullscreen window hides the stage,
which then drops to 2 frames per second; so does a stage showing black.

## Tuning (how the numbers were chosen)

The reference audio was run through the same analysis offline and compared with the reference's own cuts (scene
changes detected by ffmpeg):

- The tempo is 180 BPM: autocorrelation of the full-band onset signal peaks there, and the video's cut intervals are 5
  and 10 frames at 30 fps (8ths and beats at 180). The analyzer locks on 180 within 15 s and holds it to the end.
  Weighting the onset signal toward the lows was tried and rejected: it confused 180 with 147 and 91 on this mix.
- With a 25 ms lead on the grid, the reference's cuts cluster on the analyzer's 8th ticks (±10 % of an 8th).
- Sections match: the analyzer enters the break at 67 s; the reference cuts to its white word card at 66.5 s.
- The earlier rapid-cut director matched the reference's drive density (13–19 cuts per five seconds); the current
  director deliberately favors continuity over that density.

### Editing intelligence (how it was measured)

The analyzer reads **intensity** (relative loudness, bass and onset density, gated by absolute level; rises in ~1 s,
falls in ~2.5 s), its **trend**, spectral **brightness**, and **novelty** (cosine distance between the last 4 s and
the 8 s before; peaks are boundaries between song parts). On the reference it finds boundaries at 36.5, 67.6, 78.3
and 118.8 s: the dip, the breakdown, the return and the outro.

Before the continuity changes, the director was run over the reference audio and its cut density compared with the
reference's own cuts (flash frames excluded). Correlation: **0.72–0.76**, against **0.62** for the previous
section-table director. The respite and the breakdown land where the reference slows down (70 and 100 s); the
remaining differences are in the drive, where the reference varies its pace in ways the music does not show.

## Backrooms (reference: "Looping the Rooms (Larping the Rooms)" (Remix))

The second collection, `backrooms`, after the music video by The Larping Tombstone (YouTube `S6_pO9xj4iM`, 150 s,
160 BPM): the Backrooms' endless mono-yellow rooms, found footage and a collage of the loop. As with the first
reference, what is copied is the grammar and the palette, not the footage: every image is generated, the verse is
original and nothing of the song's lyrics or characters is used.

**How it was read.** The 77 frames of the video's storyboard (one every 2 s) for the vocabulary and the palette, then
every frame (3602 at 24 fps, two gaps of a few frames) captured in a headless browser and measured: frame-to-frame
difference for cuts, a linear-blend fit (each frame as a mix of the shots on either side) for crossfades and dips,
luma for flashes and fades, a best shift and zoom between frames for camera motion. The captures stay out of the
repository.

**Palette** (`BACKROOMS_PALETTE`), measured: the median colour of each luma band over the 77 frames gives the ramp
(near-black `#0b0d0a`, umber `#35301e`, ochre `#83753c`, pale cream `#b2af9f`); 84% of the saturated pixels sit at hue
40–50°. The second hue is the blue of the taped frames, the accent the sofa's dark red, the end card burnt orange, the
high-key white the fluorescent panels'. Title cards and the end card take warm text colours (`BACKROOMS_TEXT`).

| Scene     | Reference shot                                                                                                                                                                                                                                                                    | Text                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `rooms`   | Level 0: endless rooms of chevron wallpaper, damp carpet, a drop ceiling of fluorescent panels (one flickers on the hats, the hum lifts them with the bass). Hashed walls, doorways and pillars, the camera's path always open. Walking, panning, low over the carpet, looking up | A caption, cut in                                     |
| `hall`    | A narrow service corridor, most panels dead, recessed doors, a hot light at the end that swells with the bass; a pixelated figure standing in it with a four-point glare. Letterboxed                                                                                             | A caption, typed                                      |
| `wall`    | Strips of wallpaper panels in the dark with fluorescent tubes on top, tracking past                                                                                                                                                                                               | The big pixel lyric, typed                            |
| `static`  | A CRT left on in the dark: close on the static, far down a room with a pool of its light, or full frame. Rolling bar, snare tears                                                                                                                                                 | A caption, typed                                      |
| `tape`    | Camcorder footage of a dim room: arched windows, a round red table, chairs, a figure by the window. Handheld, refocusing; full VHS look                                                                                                                                           | The camcorder display (mode, SP, date, running clock) |
| `frames`  | The loop drawn: blue tape squares on the wallpaper nested forever (a Droste zoom, each level turned), rings and glyph tiles between them                                                                                                                                          | A caption, cut in                                     |
| `signs`   | The collage: marquee bands of hexagonal warning plates running opposite ways, halftone panels cut by zigzag shards, a ring with a four-point star, a sun flare                                                                                                                    | None                                                  |
| `shatter` | A block of the drop ceiling floating in black over a glowing ring, breaking into 27 tumbling pieces in slow motion                                                                                                                                                                | None                                                  |
| `dialogs` | Error dialogs cascading over white, falling into black, a grid of them popping on the kicks, one huge and shaking                                                                                                                                                                 | None                                                  |
| `doorway` | A door ajar in the dark, the gap of light widening through the shot, a wedge of it on the floor, dust, sometimes the halo ring. Letterboxed                                                                                                                                       | A caption, typed; the stuttering break word           |

Captions are centred one-liners in pixel lettering with a hard shadow (rendered small, thresholded and scaled up
without smoothing), from the collection's own verse. The flat scenes pull back slowly through their shot (5% a
second at full pace, about 2.5% when calm, as measured).

**Editing grammar** (`BACKROOMS_EDITING`), each rule from a measurement of the reference:

| Measured in the reference                                                                                                                                     | Rule                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loud passages cut exactly every 0.375 s, one beat at 160 BPM                                                                                                  | Unchanged: loud shots cut on the beat                                                                                                                                                                           |
| Each chorus (9.4, 57.4, 122.5 s) opens on four shots cut on the beat and replayed identically three times, then about 16 beats of different shots, one a beat | `loop`: on entering drive or a rising boundary (energy ≥ 0.6), 4 shots × 3 cycles, then a run of 16; at most one every 24 s (choruses come 48 and 65 s apart); rarely (8%) on a phrase start inside a loud part |
| Calm passages cut every 8 beats (3.0 s), about half hard and half on a transition; holds up to ~10 s                                                          | `hard: 0.5`, `calmHold: [3, 10]`                                                                                                                                                                                |
| Crossfades are plain linear mixes: long 1.17–1.67 s, short 0.33–0.75 s                                                                                        | `crossfade` of 4 beats (1.15–1.7 s) when calm, 1–2 beats (0.3–0.75 s) in between                                                                                                                                |
| Dips through black of 0.33–1.67 s                                                                                                                             | `dip` of 1–4 beats (0.33–1.7 s), alternating with the crossfade                                                                                                                                                 |
| Part changes break in on 2–5 single frames (0.08–0.21 s), 9 times                                                                                             | `stutter` (24 frames a second) of half a beat (0.08–0.21 s) on a rising boundary and in the mid rotation                                                                                                        |
| The breakdown (79–91 s) is lyric lines on black, faded through black, then a glowing doorway (92–94 s)                                                        | `breakLines: 6` typed on black through dips, then `doorway` with the break word typed and stuttering                                                                                                            |
| Slow pull-backs, about −0.025 log/s, when calm                                                                                                                | The flat scenes' pull-back                                                                                                                                                                                      |

**Check.** The real director, run over a song with the reference's structure (its choruses, breakdown and outro at
their measured times, 160 BPM, 20 seeds), against the reference's own cuts: cut density per 10 s correlates at
**0.88** (the ultramarine director reached 0.72–0.76 against its reference), 3 loops per run as in the reference,
and the same mix of changes (per run: 107 cuts, 10 crossfades, 8 dips, 6 stutters; the reference: 125, 12, 11, 9).
The differences are in the breakdown, where the reference fades each line in and out separately, and in fewer cuts
overall (131 against 163).

## S3RL Classic (references: "Tridactyl" and "Yeah Science")

The third collection, `s3rl`, after the recurring edit of S3RL's music videos: "Tridactyl - S3RL" (YouTube
`NOp4JoSAWW0`, 213 s, 2025) and "Yeah Science - S3RL" (`82iKEIcHVgk`, 209 s, 2015). Both were read frame by frame
(every 2 s) and in 25 fps bursts of the speakers with per-frame luma statistics. Full evidence:
the internal design notes (not published).

| In the references                                                                                                                             | Here                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The same speaker asset in both: dark grey cabinets cropped by the left and right edges, ≈0.22 of the width each, mirrored, one silver woofer  | `overlay/speakers.ts` draws it procedurally on its own canvas on top of every other layer (scene and text); drawn at 0.92 of the frame height, centred, in the reference's proportions on any aspect, each a 3D box seen in perspective so a wide bar does not double them; each seen turned toward its own side, its outer side face showing at the frame edge |
| Embossed "S3RL" / "EMFA music" labels; an LCD on the left cabinet cycling clips, a glitching logo and a dark screen every 2–6 s               | Same labels; the LCD cycles a live thumbnail of the scene, a glitching S3RL card and a blank screen                                                                                                                                                                                                                                                             |
| Cabinets never move; the woofer pumps on the beat (+14% luma, ≈120 ms) in the drops and is nearly still in calm passages, with a radial smear | Pump up to +12% (chrome surround and cone scale, a small drift, cone brightness), 0.12 s envelope, scaled by section and energy; the layer smears on a drop                                                                                                                                                                                                     |
| Speakers present ≈80–95% of the time; gone in the intro, the calm section and the outro; they leave and return on hard cuts                   | `speakersVisible` (`content/s3rl.ts`): absent the first 5 shots, in break / calm / silence and on sequence cards, plus 2–4 seeded cuts per 24; changes only on hard cuts (the seeded ones on a beat), holds through dissolves and glitches                                                                                                                      |
| Background art with a slow push-in, hard cuts every 2–6 s, a zoom warp and a white flash on drops                                             | Scenes reused from the other collections (streak, city, smoke, bloom, shards, blade, circle, crt; Backrooms' shatter and static without tape), deep blue/violet grading, 90% hard cuts, 2.5–6 s holds                                                                                                                                                           |
| Wide chrome caps ("SELF TITLED"): sky blue → bright horizon line → violet, navy outline; lowercase words in lilac with a blue glow flying in  | Orbitron 900 ("S3RL Chrome") with that gradient, outline and a flare; Audiowide ("S3RL Wide") lowercase words flying in from the right with a trail (0.3 s)                                                                                                                                                                                                     |
| Lyric lines: wide rounded caps, white with a crimson outline, centred between the speakers                                                    | Audiowide caps, white, crimson outline, kept inside the central 0.56 of the width                                                                                                                                                                                                                                                                               |

**Fonts.** The reference title face matches Ethnocentric, whose licence does not allow shipping it. Orbitron and
Audiowide (SIL OFL 1.1) were chosen from rendered specimens of six free faces. They ship as Latin-1 woff2 subsets in
`fonts/` with their licences (`OFL-*.txt`, 19 KB together); `build-modules.mjs` copies a module's `fonts/` folder.
`overlay/fonts.ts` loads them with `FontFace` only while S3RL Classic plays; until they arrive the text uses the system
faces and redraws once they do.

**Not yet.** No zoom-blur transition exists for the whole frame on drops (only the speaker layer smears), and the
regraded `shatter` and `static` were not checked on a real GPU.

## Settings

| Setting          | Default     | Notes                                                                                   |
| ---------------- | ----------- | --------------------------------------------------------------------------------------- |
| Collection       | Ultramarine | **Backrooms** (mono-yellow) or **S3RL Classic** (speakers, chrome type); switches live. |
| Quality          | medium      | Scene render scale 0.35 / 0.5 / 0.75; the post pass is always full size.                |
| Frame rate       | 60          | 30 halves the GPU cost.                                                                 |
| White flashes    | full        | **soft** or **off** if flashing light bothers you.                                      |
| Camera speed     | normal      | calm / normal / wild.                                                                   |
| React to windows | on          | Halos, light shafts, shockwaves, workspace cards.                                       |
| Open with bar    | off         | Opens the stage when the bar starts.                                                    |

## Requirements and limits

- WebGL2 in the Zebar webview (WebView2 has it). Measured at medium quality on a discrete GPU: about 19 % 3D use, and
  the helper uses no measurable CPU.
- `axi.ps1 sync` must compile `bin\axi-audio.exe` (it ships as C# source) and Zebar must be restarted once, for the
  new `stage` widget and its rule. Without the helper the stage stays black.
- Each open stage renders and captures on its own: two monitors cost twice the GPU and run two helpers. A stage covers
  the desktop icons of its monitor while it is open.
- Loopback capture hears everything the default device plays, notifications included. Nothing is recorded.

### Audio modulation

`render/modulation.ts` resolves a visual parameter as its base value plus signed audio contributions, clamped to its
range. The kick can raise bloom glow by up to 15% without adding a render pass or triggering a white flash.
Bindings are defined in code; the panel has no new controls.
