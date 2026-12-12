# ADR 0004 · BGA collections with style, voice and grammar

29 Nov 2026 · **Accepted.** Used by the [`bga`](../../modules/bga/README.md) module. Plan and evidence are in the internal design history.
Follows [ADR 0003](0003-bga-engine.md), which left collections as a next phase.

## Context

A collection could only pick scenes and override their `Look`. The second collection (Backrooms, taken from a reference
video) needs a different palette across the whole frame, different texts, a different opening and a different breakdown,
and above all a different way of editing: the frame-by-frame analysis of the reference showed linear fades, fades to
black, bursts of single frames and a loop of identical shots that the ultramarine grammar does not have.

## Decision

- **The collection carries style, voice and grammar.** `Style` gains `palette` (the grading ramp, by roles) and `text`
  (label colors); `Collection` gains `opening`, `breakdown`, `voice` and `editing`. Everything is optional: the default
  collection defines none of them and behaves exactly as before.
- **The palette affects the whole frame**, including sequence shots (title, black, end card): the collection is what you
  hear. The `Look` of shots outside the group is still not overridden.
- **The grammar is data** (`Editing` in `editing.ts`, core): `calm` and `mid` rotations, phrase leader, soft change,
  boundary rise and fall, fade, breather, hard cuts (`hard`), minimum hold in calm (`calmHold`), lines before the
  breakdown (`breakLines`) and the loop (`loop`). `DEFAULT_EDITING` writes the previous rules as data; the director's
  seeded tests keep passing unchanged.
- **Three new transitions as built-in kinds** (`crossfade`, `dip`, `stutter`), declared in the core so a collection can be
  validated without the GL backend.
- **Live switching.** The `collection` setting changes the collection without reopening the stage: its scenes are
  compiled (one per frame), then it switches and cuts. On startup only the scenes of the chosen collection and the
  sequence scenes are compiled.
- **VHS tape and letterbox looks** are optional `Look` fields and a merged post effect (`tape`), which is not compiled
  for looks that do not use them.

## Consequences

- A new collection is data plus scenes: `validateCollection` and `validateEditing` give actionable errors, and a test
  checks that the setting's enum matches `COLLECTIONS`.
- The editing decisions of a new collection can be checked against its reference: the director runs offline with the
  song's structure and the cut density is compared (0.88 for Backrooms).
- What ADR 0003 left out is still pending: per-song settings, a versioned JSON schema and an editor.
