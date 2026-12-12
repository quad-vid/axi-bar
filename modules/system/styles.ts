// Section styles (artboard 01: .duo, .dim, .stat, .spark). Tokens only. One <style> per document.
export const STYLE_ID = 'axi-system-styles';

export const CSS = `
.sys-duo { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.sys-col { min-width: 0; }
.sys-dim { color: var(--axi-text-dim); }
.sys-stat { font-size: 20px; font-weight: 600; color: var(--axi-text); }
.sys-spark { width: 100%; height: 42px; display: block; margin: 8px 0 4px; }
.sys-spark path { fill: none; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.sys-cpu path { stroke: var(--axi-peach); }
.sys-ram path { stroke: var(--axi-mauve); }
`;

/** Injects the stylesheet once per document. */
export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}
