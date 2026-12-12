// Chip and panel styles (artboard 01: .media, .ctrl, .status, pulse). Tokens only; no
// backdrop-filter. One <style> per document.
export const STYLE_ID = 'axi-media-styles';

export const CSS = `
.media { color: var(--axi-pink); gap: 4px; padding: 0 4px; }
.media .status { display: inline-flex; align-items: center; padding: 0 2px; }
.media .track, .media .ctrl, .md-btn { font: inherit; border: 0; background: none; cursor: pointer; }
.media .track { color: var(--axi-text); padding: 0 4px; height: 100%; border-radius: var(--axi-chip-radius); }
.media .track:hover { background: var(--axi-hover); }
.media .ctrl { display: none; color: var(--axi-text-dim); width: 16px; height: 100%; padding: 0; justify-content: center; align-items: center; }
.media:hover .ctrl, .media:focus-within .ctrl { display: inline-flex; }
.media .ctrl:hover { color: var(--axi-text); }
.media.playing .status { animation: axi-media-pulse 1.6s ease-in-out infinite; }
@keyframes axi-media-pulse { 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) {
  .media.playing .status { animation: none; }
}

.md-card { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 10px 12px; display: flex; align-items: center; gap: 10px; }
.md-card + .md-card, .md-empty + .md-card { margin-top: 8px; }
.md-info { min-width: 0; flex: 1; }
.md-title { display: flex; align-items: center; gap: 6px; color: var(--axi-text); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.md-title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.md-now { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--axi-accent); }
.md-artist { color: var(--axi-text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.md-btns { display: flex; gap: 2px; flex: none; }
.md-btn { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; color: var(--axi-text); border-radius: 7px; transition: background var(--axi-ease); }
.md-btn:hover { background: var(--axi-hover); }
.md-empty { color: var(--axi-text-dim); text-align: center; padding: 12px; }
@media (prefers-reduced-motion: reduce) {
  .md-btn { transition: none; }
}
`;

/** Injects the stylesheet once per document. */
export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}
