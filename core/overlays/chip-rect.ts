interface Rect {
  left: number;
  right: number;
  bottom: number;
}

/** The chip box plus the bar island it sits in (`data-island`), when known. */
export interface ChipRect extends Rect {
  island?: string;
}

/**
 * Bounding box of a module's chips in the bar window, in monitor-relative CSS px (the bar window
 * starts at the monitor's left edge). The `data-module-id` wrapper and the host are
 * `display: contents` (no box of their own), so this is the union of the outermost boxed
 * elements (or, for a wrapper without a box, of its boxed children). Descendants of a boxed
 * element are not measured: content that overflows a chip (a scrolling title clipped by
 * `overflow: hidden`, a tooltip, a badge) must not move the popover anchor. `display: none`
 * subtrees are skipped.
 */
export function chipRect(doc: Document, moduleId: string): ChipRect | null {
  const root = doc.querySelector(`[data-module-id="${CSS.escape(moduleId)}"]`);
  if (!root) return null;
  const view = doc.defaultView;
  let box: Rect | null = null;
  const visit = (parent: Element): void => {
    for (const el of parent.children) {
      const display = view?.getComputedStyle(el).display;
      if (display === 'none') continue;
      if (display === 'contents') {
        visit(el);
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        // A boxless wrapper: its children may still be the visible chip.
        visit(el);
        continue;
      }
      box = box
        ? {
            left: Math.min(box.left, rect.left),
            right: Math.max(box.right, rect.right),
            bottom: Math.max(box.bottom, rect.bottom),
          }
        : { left: rect.left, right: rect.right, bottom: rect.bottom };
    }
  };
  visit(root);
  if (!box) return null;
  const island = root.closest('[data-island]')?.getAttribute('data-island');
  return island ? { ...(box as Rect), island } : box;
}
