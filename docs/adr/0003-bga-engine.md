# ADR 0003 · A BGA engine with concepts declared once

27 Nov 2026 · **Accepted (phase 1).** Used by the [`bga`](../../modules/bga/README.md) module. Plan and evidence are in the internal design history.

## Context

The `bga` module grew as a prototype: a scene lived spread across five lists (`SCENES`, `PLAYABLE`, `PROFILES`,
`LOOKS`, `SCENE_SHADERS`) and a text-based `switch`; the post-processing was a single shader with switches (`uCrt`,
`uPixel`, `uTint`, `uWindowsOn`); transitions were only `cut` and `dissolve`, with their state spread between the
director, the stage and the renderer; and the core read the wall clock. None of that scales to more scenes, styles or
effects, nor can it be carried to another application (a future BGA generator and editor).

## Decision

- **Three layers.** A pure TypeScript core (analysis, director, transition engine, registries, seeded randomness), a
  WebGL2 backend (renderer, post chain, transition programs, scene shaders, texture pool) and the Axi host (`stage.ts`:
  providers, settings, bus, windows effect). The core imports neither GL nor the host (checked by `layering.test.ts`): a
  scene descriptor carries no GLSL (the id is resolved in `scene-shaders.ts`) and a transition is a `kind` in the core
  and a program in the backend. `Look` stays in the core as descriptor data. Only the host reads the wall clock and picks
  the seed: the same seed, the same frames and the same injected clock (or none, offline) give the same shots.
- **Declarative registries.** A scene is a `SceneDescriptor` (shader, profile, whether the director picks it, tags, look,
  `ParamDef[]`); a post effect is a `PostEffect`; a transition is a program with two inputs (`uFrom`, `uTo`,
  `uProgress`). Everything is validated on registration. `ParamDef {type, min, max, default, step, label}` exists from
  the start so an editor can generate its controls without migrating descriptors.
- **Post chain.** Ordered effects with their own passes (bloom and streak at quarter resolution) or fragments merged into
  a single final pass; a disabled effect costs no pass and is not compiled. Textures come from a pool.
- **Transitions.** `TransitionSpec {kind, beats, min, max, easing, params}`: the duration is in beats, clamped to
  seconds, or in seconds when there is no reliable tempo. `TransitionSpec` is the declarative input; the director
  resolves it (`resolveSpec`) into the `Transition` it emits. A `TransitionEngine` (`idle` / `transitioning`) is the sole
  owner of the state. Guard: while a transition runs, rhythm cuts wait; only the user, silence, a workspace change and
  entering drive interrupt, and then it cuts from the shot that was coming in (snap).

## Next phases (not included)

- **Collections and styles.** Scenes reusable across several collections (many to many). The scene defines the content;
  the `Style` (palette, grain, contrast, post, typography) is injected; the collection picks scenes, style, allowed
  transitions and pacing. Resolution: scene values → style → collection overrides → per-song user settings.
- **Retarget and `live` / `frozen` compositor.** Freeze the current mix into a texture to interrupt without a jump, and
  use the same snapshot as a low-power mode.
- **Modulation.** `param = base + Σ(source × amount)` with audio sources (bass, kick, beat phase, energy).
- **Portability.** Versioned JSON schema for descriptors, plugins, hot shader reload, offline rendering at fixed dt and
  separate packages.

## Consequences

- Adding a scene, an effect or a transition means registering a descriptor; the validator gives actionable errors.
- The look does not change in phase 1, apart from the new `glitch` transition. No test compares pixels: post parity was
  verified by comparing the GLSL and the uniforms against the previous shader.
- A scene id is still a literal union in TypeScript; external descriptors from future phases will need runtime validation
  instead.
