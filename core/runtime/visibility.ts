// `visible` store (ctx.visible). False while the document is hidden or any other source
// (fullscreen app, user toggle, ...) has asked to hide the bar.
import type { Readable } from '../sdk/types';
import { writable } from './store';

export interface Visibility {
  readonly visible: Readable<boolean>;
  get(): boolean;
  /** Hook for later sources (fullscreen detection, hidden bar). Visible again once every source released. */
  setHidden(source: string, hidden: boolean): void;
  dispose(): void;
}

export function createVisibility(doc: Document = document): Visibility {
  const store = writable(doc.visibilityState !== 'hidden');
  const hiddenBy = new Set<string>();

  const recompute = (): void => {
    const next = doc.visibilityState !== 'hidden' && hiddenBy.size === 0;
    if (next !== store.get()) store.set(next);
  };
  doc.addEventListener('visibilitychange', recompute);
  recompute();

  return {
    visible: { subscribe: (run) => store.subscribe(run) },
    get: () => store.get(),
    setHidden(source, hidden) {
      if (hidden) hiddenBy.add(source);
      else hiddenBy.delete(source);
      recompute();
    },
    dispose() {
      doc.removeEventListener('visibilitychange', recompute);
    },
  };
}
