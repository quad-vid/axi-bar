// Panel and section styles (artboard 02: .qp-head, .pool, .filters, .qcard, .qb, .srow, .inc,
// .qp-foot). Tokens only; radii 10/7/4; no backdrop-filter. One <style> per document.
// The bar chip needs none: it uses the core `axi-chip` and `axi-state-*` classes.
export const STYLE_ID = 'axi-quota-styles';

export const CSS = `
.qt-head { display: flex; align-items: center; gap: 10px; padding: 0 2px 8px; }
.qt-title { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--axi-text); }
.qt-title .axi-icon { color: var(--axi-accent); font-size: 14px; }
.qt-age { margin-left: auto; font-size: 11px; color: var(--axi-text-dim); }
.qt-pool { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 0 2px 8px; font-size: 11px; color: var(--axi-text-dim); }
.qt-pool b { font-weight: 600; }
.qt-pool b.g { color: var(--axi-green); }
.qt-pool b.y { color: var(--axi-state-warning); }
.qt-pool b.r { color: var(--axi-state-critical); }
.qt-pool b.d { color: var(--axi-text-dim); }
.qt-filters { display: flex; flex-wrap: wrap; gap: 3px; margin-bottom: 8px; }
.qt-filters .axi-workspace { padding: 0 9px; }
.qt-body { display: flex; flex-direction: column; gap: 8px; padding-right: 2px; max-height: 372px; overflow: auto; }
.qt-card { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 10px 12px; }
.qt-h { display: flex; align-items: center; gap: 8px; }
.qt-prov { color: var(--c, var(--axi-text-dim)); font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
.qt-prov::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--c, var(--axi-text-dim)); }
.qt-pill { margin-left: auto; height: 18px; padding: 0 7px; border-radius: var(--axi-radius); font-size: 10.5px; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
.qt-pill::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.qt-pill.fail { color: var(--axi-red); background: rgba(243 139 168 / 0.15); }
.qt-pill.warn { color: var(--axi-state-warning); background: rgba(249 226 175 / 0.15); }
.qt-pill.off { color: var(--axi-text-dim); background: rgba(143 148 173 / 0.15); }
.qt-ok { margin-left: auto; font-size: 10px; color: var(--axi-green); }
.qt-mail { color: var(--axi-text-dim); font-size: 11px; margin: 4px 0 8px; font-family: var(--axi-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qt-hl { margin: 6px 0 0; font-size: 11px; color: var(--axi-text-dim); }
.qt-note { display: flex; align-items: flex-start; gap: 6px; margin: 8px 0 0; font-size: 11px; color: var(--axi-red); line-height: 1.35; }
.qt-quota-body { display: flex; flex-direction: column; gap: 5px; }
.qt-model-heading { margin-top: 7px; padding-top: 7px; border-top: 1px solid var(--axi-border); color: var(--axi-text-dim); font-size: 10px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qt-bar { display: flex; flex-direction: column; gap: 5px; min-width: 0; padding: 3px 0 5px; }
.qt-bar-details { display: grid; grid-template-columns: minmax(0, 1fr) max-content minmax(0, max-content); align-items: baseline; gap: 8px; min-width: 0; }
.qt-bar .w { color: var(--axi-text-dim); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qt-bar .r { font-weight: 600; color: var(--axi-text); white-space: nowrap; }
.qt-bar .t { color: var(--axi-text-dim); text-align: right; font-size: 11px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qt-meter { width: 100%; height: 4px; border-radius: 4px; background: rgba(255 255 255 / 0.08); overflow: hidden; color: var(--axi-green); }
.qt-meter > span { display: block; height: 100%; border-radius: 4px; background: currentColor; transition: width 600ms ease; }
.qt-meta { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--axi-border); color: var(--axi-text-dim); font-size: 11px; line-height: 1.35; overflow-wrap: anywhere; }
.qt-bar.lo .qt-meter, .qt-srow.lo .qt-meter { color: var(--axi-state-warning); }
.qt-bar.lo .r, .qt-srow.lo .v { color: var(--axi-state-warning); }
.qt-bar.crit .qt-meter, .qt-srow.crit .qt-meter { color: var(--axi-state-critical); }
.qt-bar.crit .r, .qt-srow.crit .v { color: var(--axi-state-critical); }
.qt-fail { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: var(--axi-chip-radius); background: var(--axi-tint); color: var(--axi-red); font-size: 11px; }
.qt-empty { padding: 10px 12px; color: var(--axi-text-dim); }
.qt-foot { display: flex; gap: 6px; padding-top: 8px; }
.qt-btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: var(--axi-chip-radius); background: var(--axi-tint); color: var(--axi-text); font: inherit; border: 0; cursor: pointer; transition: background var(--axi-ease); }
.qt-btn:hover:not(:disabled) { background: var(--axi-hover); }
.qt-btn:active:not(:disabled) { background: var(--axi-pressed); }
.qt-btn:disabled { color: var(--axi-text-dim); cursor: default; }
.qt-btn:focus-visible, .qt-filters .axi-workspace:focus-visible { outline: 2px solid var(--axi-accent); outline-offset: 2px; }
.qt-foot-note { padding-top: 8px; font-size: 11px; color: var(--axi-text-dim); }
.qt-srow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 8px; height: 28px; }
.qt-srow .qt-who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--axi-text); font-weight: 500; }
.qt-srow .v { text-align: right; font-weight: 600; color: var(--axi-green); white-space: nowrap; }
`;

/** Injects the stylesheet once per document. */
export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  (doc.head ?? doc.documentElement).append(style);
}
