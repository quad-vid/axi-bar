// Host code (FontFace, document.fonts): loads the fonts a collection ships next to the module, lazily and in the
// background. The first frame never waits for them: until a family is ready the overlay draws in the system faces,
// and the waiters passed to `loadFonts` are told to redraw once each family arrives.
import type { FontFile } from '../content/theme';

interface State {
  ready: boolean;
  failed: boolean;
  waiters: Set<() => void>;
}

const faces = new Map<string, State>();

/** Whether `family` finished loading and is registered. */
export function fontReady(family: string): boolean {
  return faces.get(family)?.ready === true;
}

/** Forgets every face (tests; a family already registered with the document stays registered). */
export function resetFonts(): void {
  faces.clear();
}

/**
 * Starts loading the files (once per family) and calls `onLoad` after each one of them arrives. Never throws: a
 * missing FontFace API or a failed load leaves the family on its fallback.
 */
export function loadFonts(files: readonly FontFile[], onLoad: () => void): void {
  for (const { family, file, weight } of files) {
    const known = faces.get(family);
    if (known) {
      if (!known.ready && !known.failed) known.waiters.add(onLoad);
      continue;
    }
    const state: State = { ready: false, failed: false, waiters: new Set([onLoad]) };
    faces.set(family, state);
    if (typeof globalThis.FontFace !== 'function') {
      state.failed = true;
      continue;
    }
    try {
      // Relative to this module: `fonts/` is shipped beside it (dist-modules/bga/fonts/).
      const url = new URL(`../fonts/${file}`, import.meta.url).href;
      const face = new FontFace(family, `url("${url}")`, {
        weight: String(weight),
        display: 'swap',
      });
      face.load().then(
        (loaded) => {
          if (faces.get(family) !== state) return;
          if (typeof document !== 'undefined') document.fonts?.add(loaded);
          state.ready = true;
          for (const wake of state.waiters) wake();
          state.waiters.clear();
        },
        () => {
          state.failed = true;
          state.waiters.clear();
        },
      );
    } catch {
      state.failed = true;
    }
  }
}
