# media: now playing

Shows the current media session and lets you control it.

## What it shows

- **Chip** (center): previous and next buttons around the track title (and artist). Click the title to play or
  pause. Long titles scroll.
- **Popover** (right click, or the context-menu key on the title): every media session with its track and controls.

## Settings

| Setting       | Default  | What it does                                                       |
| ------------- | -------- | ------------------------------------------------------------------ |
| `showArtist`  | `true`   | Adds the artist to the title                                       |
| `scrollTitle` | `always` | Scrolls long titles: `always`, `system` (follows Windows), `never` |

## Permissions

- Shell programs: none.
- HTTP origins: none.
- Secrets: none.
- Toast: no.
- Zebar provider: `media`.

## Data source

The Zebar `media` provider. Playback controls are sent back through the same provider.
