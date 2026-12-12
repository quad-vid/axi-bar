// Panel and section styles (artboard 01: .card, .card-h, .big, .row, .segs, .spark, .stat,
// .btn-wide, .chip.tint). Tokens only; no backdrop-filter. One <style> per document.
export const STYLE_ID = 'axi-power-net-styles';

export const CSS = `
.pn-card { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 12px; }
.pn-card + .pn-card { margin-top: 8px; }
.pn-card-h { display: flex; align-items: center; gap: 8px; color: var(--axi-text-dim); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 10px; }
.pn-card-h .axi-icon { font-size: 14px; }
.pn-big { font-size: 28px; font-weight: 600; line-height: 1; color: var(--axi-text); }
.pn-big small { font-size: 16px; font-weight: 600; }
.pn-stat { font-size: 20px; font-weight: 600; color: var(--axi-text); }
.pn-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
.pn-row + .pn-row { margin-top: 4px; }
.pn-left { display: inline-flex; align-items: baseline; gap: 4px; }
.pn-title { font-size: 15px; font-weight: 600; max-width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pn-dim { color: var(--axi-text-dim); }
.pn-mono { font-family: var(--axi-mono); }
.pn-segs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px; margin: 12px 0 8px; }
.pn-segs i { height: 4px; border-radius: 2px; background: rgba(255 255 255 / 0.08); transition: background var(--axi-ease); }
.pn-segs i.f { background: var(--axi-green); }
.pn-spark { width: 100%; height: 42px; display: block; margin: 8px 0 4px; }
.pn-down { color: var(--axi-teal); }
.pn-up { color: var(--axi-mauve); }
.pn-icon-line { display: inline-flex; align-items: center; gap: 6px; color: var(--axi-teal); }
.pn-icon-line .pn-text { color: var(--axi-text); max-width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pn-btn { display: flex; width: 100%; height: 28px; justify-content: center; margin-top: 10px; color: var(--axi-text); background: var(--axi-tint); }
.pn-btn:hover { background: var(--axi-hover); }
`;

/** Injects the stylesheet once per document. */
export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}
