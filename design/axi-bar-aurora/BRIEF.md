# Brief v3: axi-bar with native Aurora style

Directions v1 (islands, rail, capsules) and v2 (MAGI, Aero, Onyx, Aero×Aurora) are discarded.
We keep **Aurora (sakyasumedh.aurora@1.0.0) as-is** and add what it lacks: popover, sidebar
and a settings window (layout and modules). The new surfaces use only the pieces Aurora already has.

## User decisions (18 Nov 2026)

- **Palette:** Aurora's, untouched (Catppuccin Mocha + `#8dbcff` accent). It will be changed later; for that reason,
  every color goes through `--axi-*` tokens mapped 1:1 to Aurora's variables.
- **Logo:** the axi one with a Greek letter, **ΛXI** (Λ instead of A). It takes the place of Aurora's Windows icon
  (26 px chip on the left). Only the logo carries the Greek; workspaces and labels stay as in Aurora (1 2 3 9).
- **Sidebar (PRD §4.3, D7):** right-hand, full-height, below the bar, and it **reserves its space** as a Windows AppBar; GlazeWM tiles windows in the remaining area and they are never left underneath. Inside the reserved strip the Aurora island is drawn with an 8 px margin. A single mode, toggled.
  It replaces the floating island that covered windows.

## Tokens (copied from Aurora `styles.css`)

```
--axi-bg: rgba(17 17 27 / .86);   --axi-hover: rgba(255 255 255 / .07);  --axi-pressed: rgba(255 255 255 / .12)
--axi-border: rgba(255 255 255 / .08); --axi-text: #cdd6f4; --axi-text-dim: #7f849c; --axi-on-accent: #11111b
--axi-accent: #8dbcff; --axi-accent-2: #b4befe; teal #94e2d5; green #a6e3a1; yellow #f9e2af; peach #fab387;
red #f38ba8; mauve #cba6f7; pink #f5c2e7; sky #89dceb
--axi-radius: 10px; --axi-chip-radius: 7px; --axi-font-size: 12px; --axi-icon-size: 13px; --axi-bar-height: 32px
states: active = accent, warning = yellow, critical = red, muted = text-dim
```

## The five pieces (everything new is built from them)

| Piece           | Aurora                                                                                                | Reused in                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Island          | bg background, 1 px border, radius 10, shadow `0 6px 18px rgba(0,0,0,.35)`, 1 px `::before` on top with a shine gradient | popover, sidebar, settings window                                                                               |
| Chip            | height 22, radius 7, padding 0 8px, gap 6, hover .07 / active .12                                     | rows, buttons, section headers                                                                                  |
| Focused workspace | `linear-gradient(135deg, accent, accent-2)`, on-accent text, glow `0 0 10px rgba(141 188 255/.35)`  | any selection or on state: active tab, ON switch, chosen enum option, checked checkbox, primary button         |
| Meter           | 2 px line under the chip, 600 ms width transition                                                     | progress, sliders, battery segments, CPU and RAM                                                                |
| Separator       | 1×14 px                                                                                               | dividers inside rows                                                                                            |

Two radii: 10 on surfaces, 7 for what is inside (checkbox 4). Font Segoe UI Variable Text 12 px weight 500,
`tabular-nums`. Motion 160 ms ease. No `backdrop-filter`.

## Artboard views (1920×1080, 4-tab switcher at the bottom left, inline JS)

1. **Bar + popover**
2. **Sidebar**
3. **Settings · Layout**
4. **Settings · Modules**

Same content as brief v2 (archived in lab04-axi-core, `design/axi-bar-v2/BRIEF.md`, sections "Bar content", "Popover detail",
"Contract states"), except for the Greek: workspaces 1 2 3 9 and section titles in plain text without Greek letters.

### 1. Bar

Exact Aurora layout: `1fr auto 1fr` grid, three islands, offsetY 4 px, height 32.

- **Left:** ΛXI logo, workspaces (1 focused, 2 and 3 with windows, 9 empty), separator and the focused window "WindowsTerminal · pi".
- **Center:** "Wed 18 Nov · 21:42" and media "Nujabes — Aruarian Dance" (prev and next on hover).
- **Right:** tasks 3 with badge 1 in warning, launcher, CPU 23 % and RAM 61 % with meter, volume 70 %, systray, power-net (wifi 3/4 + MiCasa-5G, battery 64 %) and weather-x in failed state.

States:

- **badge:** 14 px red pill at the top right of the chip, with on-accent text.
- **failed:** chip at 50 % opacity, 10 px red alert and tooltip.
- Icons colored per module as in Aurora (CPU peach, RAM mauve, battery green, volume sky).

### 2. Popover

- **Shape:** 360 px island 8 px below the power-net chip, aligned to its right edge, no arrow.
- **Cards:** two, with background `rgba(255,255,255,.04)` and radius 7.
  - **Battery:** 64 % in 28 px and a 5-segment bar in meter style.
  - **Network:** 1.5 px sparkline in accent with an 18 % to 0 % fill.
- **Buttons:** 28 px full-width chips.

### 3. Sidebar

- **Position:** right-hand, full height below the bar (from y = 36). Configurable width (`core.sidebar.width`, default 400, range 320–560) and it **reserves that strip** as an AppBar: the simulated desktop shrinks and GlazeWM tiles 2–3 windows only on the left, with the normal gaps (8 px) and nothing under the sidebar.
- **Look:** the reserved strip is subtle (almost transparent background and a dashed left border); the Aurora island (radius 10) sits inside it with an 8 px margin at the top, right and bottom, aligned with the bar's edges.
- **Toggle:** a single mode. It opens and closes with the same GlazeWM shortcut (for example `alt+shift+s`, example only), with a core button in the bar, or from an item. **It does not close on Esc, outside click or focus loss.**
- **Button in the bar:** 26 px chip with a sidebar glyph at the far right of the right island, after a separator. Off = normal chip; while the sidebar is open it uses the focused-workspace gradient (ON). It appears in every view with a bar, with its shortcut in the tooltip.
- **Monitor:** it opens on the monitor where it is invoked; only one at a time.
- **Click on an item:** with the sidebar open, an item that has a section goes to its section (expands it and highlights it briefly) instead of opening a popover. The popover keeps its behavior (Esc and outside click close it).
- **Header:** title "Control center", the shortcut as a hint and a close button.
- **Sections:** radius-7 cards with a 28 px header (colored icon, title and a chevron that rotates 90° in 160 ms):
  - **Power and network**
  - **System:** 20 px values and 5 min sparklines.
  - **Tasks:** 14 px checkbox, radius 4, checked with the gradient; the overdue one in red; dates in text-dim.
  - **Launcher:** 3×2 grid of 64 px blocks.
- **Footer:** "Settings" chip.
- **Entry:** island with a 12 px offset plus fade, and windows re-tile in 160 ms. With reduced-motion, no animation.

### 4. Settings · Layout

- **Window:** centered 1100×720 island.
- **Navigation (200 px):** Layout, Modules, Appearance and Diagnostics tabs as 30 px chips; the active one with the gradient and glow.
- **Preview:** the real bar at 60 %.
- **Columns:** Left, Center and Right as island outlines.
  - 36 px cards: ⠿ handle, icon, name and a 28×16 switch (ON with the gradient).
- **Drag:** a lifted card with island shadow and a dashed drop slot in accent at 40 %.
- **Buttons:** Undo, Export (primary, with the gradient) and Import.

### 5. Settings · Modules

**Module list:** each state is a pill in its color over the same tone at 15 %:

- active in green;
- failed in red, with "timeout 5000 ms · retry in 30 s" in mono;
- rejected in peach, with "settings uses oneOf, not supported";
- disabled in text-dim.

**power-net detail:**

- **Header:** name with v1.0.0 and api 1 chips.
- **Permissions:** chips in mono (shell: explorer, battery, network).
- **JSON Schema form:**
  - booleans (showPercent, showWifiName, hideBatteryIfNone) as switches;
  - sliders built from the meter, with a 12 px thumb and tabular value (lowThreshold 20, criticalThreshold 10);
  - enum panelMode as a row of workspace-style chips, with the chosen option in the gradient.

## Hard rules

From gentle-design:

- A self-contained HTML. No external URLs, remote fonts or images.
- Icons as inline SVG with a 1.5 stroke.
- Realistic English.
- Semantics (`header`, `nav`, `aside`, `section`, `button`, `dialog`).
- AA contrast, `:focus-visible` and `prefers-reduced-motion`.
- Motion only on interaction.
