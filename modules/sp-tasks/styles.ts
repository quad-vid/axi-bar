// Chip and popover styles (artboard 04-tasks-mvp: chip, .card, .tiles, .pbar, .li, .conflict).
// Tokens only; radii 10/7/4; no backdrop-filter. One <style> per document.
export const STYLE_ID = 'axi-sp-tasks-styles';

export const CSS = `
.sp-chip { max-width: 420px; }
.sp-chip.has-badge { padding-right: 16px; }
.sp-chip .sp-t { overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
.sp-chip .sp-nx { display: inline-flex; align-items: center; gap: 2px; color: var(--axi-text-dim); }
.sp-chip .axi-badge { background: var(--axi-yellow); }
.sp-chip.sp-normal { color: var(--axi-text); }

.sp-pop { display: flex; flex-direction: column; gap: 10px; font-size: 12px; color: var(--axi-text); }
.sp-h { display: flex; align-items: center; gap: 6px; margin: 2px 2px 0; font-size: 11px; letter-spacing: .06em;
  text-transform: uppercase; color: var(--axi-text-dim); }
.sp-h .sp-r { margin-left: auto; text-transform: none; letter-spacing: 0; }
.sp-h.sp-warn { color: var(--axi-yellow); }
.sp-note { padding: 6px 10px; border-radius: var(--axi-chip-radius); background: rgba(249 226 175 / .08);
  color: var(--axi-yellow); }
.sp-card { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 10px 12px; }
.sp-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.sp-sub { color: var(--axi-text-dim); margin-top: 2px; }
.sp-dim { color: var(--axi-text-dim); }
.sp-tag { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--axi-tint); color: var(--axi-mauve); }
.sp-tag.sp-moved { color: var(--axi-sky); }
.sp-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 10px; }
.sp-tiles.sp-one { grid-template-columns: 1fr; }
.sp-tile { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 7px 10px; min-width: 0; }
.sp-tile > span { display: block; color: var(--axi-text-dim); font-size: 11px; }
.sp-tile b { display: block; font-size: 22px; font-weight: 600; letter-spacing: -.01em; margin-top: 1px; }
.sp-tile small { display: block; color: var(--axi-text-dim); font-size: 11px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.sp-pbar { height: 4px; border-radius: 2px; background: rgba(255 255 255 / .08); overflow: hidden; margin: 10px 0 4px; }
.sp-pbar > span { display: block; height: 100%; background: currentColor; border-radius: 2px; transition: width 600ms ease; }
.sp-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.sp-grow { flex: 1; }
.sp-btn { height: 26px; padding: 0 10px; border-radius: var(--axi-chip-radius); background: var(--axi-tint);
  display: inline-flex; align-items: center; gap: 5px; transition: background var(--axi-ease); }
.sp-btn:hover:not(:disabled) { background: var(--axi-hover); }
.sp-btn:active:not(:disabled) { background: var(--axi-pressed); }
.sp-btn:disabled { opacity: .45; cursor: default; }
.sp-btn.sp-primary { color: var(--axi-on-accent); background: var(--axi-focused); font-weight: 600; }
.sp-btn.sp-sm { height: 22px; padding: 0 7px; font-size: 11px; }
.sp-conflict { margin-top: 10px; padding: 8px 10px; border-radius: var(--axi-chip-radius);
  background: rgba(249 226 175 / .08); color: var(--axi-yellow); }
.sp-conflict .sp-row { margin-top: 6px; }
.sp-list { display: flex; flex-direction: column; gap: 2px; }
.sp-li { display: grid; grid-template-columns: 42px 1fr auto; align-items: center; gap: 8px; min-height: 26px;
  padding: 2px 8px; border-radius: var(--axi-chip-radius); text-align: left; width: 100%; }
button.sp-li:hover, .sp-li.sp-open { background: var(--axi-hover); }
.sp-li.sp-first { background: rgba(141 188 255 / .08); }
.sp-li .sp-tt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 5px; }
.sp-li .sp-acts { display: inline-flex; gap: 4px; }
.sp-li-acts { display: flex; align-items: center; gap: 6px; padding: 4px 8px 8px 58px; }
.sp-list .sp-conflict { margin: 0 8px 8px 58px; }
.sp-empty { color: var(--axi-text-dim); padding: 4px 8px; }
.sp-pop .axi-icon { font-size: 13px; }
`;

/** Injects the stylesheet once per document. */
export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.append(style);
}
