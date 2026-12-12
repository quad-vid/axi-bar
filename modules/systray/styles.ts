// Chip and panel styles (artboard 01: .m-tray). Tokens only; no backdrop-filter.
// One <style> per document.
export const STYLE_ID = 'axi-systray-styles';

export const CSS = `
.systray { color: var(--axi-text-dim); gap: 8px; }
.systray-stalled { color: var(--axi-state-warning); gap: 4px; cursor: help; }
.systray .tray-icon, .systray .tray-more, .tray-grid .tray-icon { font: inherit; border: 0; background: none; padding: 0; cursor: pointer; color: inherit; display: inline-flex; align-items: center; justify-content: center; }
.systray .tray-icon, .systray .tray-more { height: 100%; }
.systray .tray-icon:hover, .systray .tray-more:hover, .systray .tray-icon:focus-visible, .systray .tray-more:focus-visible { color: var(--axi-text); }
.tray-icon img { width: 16px; height: 16px; display: block; }

.tray-grid { display: grid; grid-template-columns: repeat(5, 32px); grid-auto-rows: 32px; gap: 4px; justify-content: center; }
.tray-grid .tray-icon { width: 32px; height: 32px; color: var(--axi-text-dim); border-radius: 7px; transition: background var(--axi-ease), color var(--axi-ease); }
.tray-grid .tray-icon:hover { background: var(--axi-hover); color: var(--axi-text); }
.tray-empty { color: var(--axi-text-dim); text-align: center; padding: 12px; }
@media (prefers-reduced-motion: reduce) {
  .tray-grid .tray-icon { transition: none; }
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
