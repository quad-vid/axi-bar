// Chip and panel styles. Tokens only; one <style> per document.
export const STYLE_ID = 'axi-bga-styles';

export const CSS = `
.bga { gap: 5px; padding: 0 6px; font: inherit; border: 0; background: none; cursor: pointer; color: var(--axi-text-dim); height: 100%; border-radius: var(--axi-chip-radius); display: inline-flex; align-items: center; }
.bga:hover { background: var(--axi-hover); color: var(--axi-text); }
.bga.on { color: var(--axi-accent); }
.bga .bga-meter { display: none; width: 22px; height: 14px; }
.bga.on .bga-meter { display: block; }
.bga-panel { display: flex; flex-direction: column; gap: 10px; }
.bga-head { display: flex; align-items: center; justify-content: space-between; }
.bga-title { color: var(--axi-text); font-weight: 600; }
.bga-sub { color: var(--axi-text-dim); font-size: 0.92em; }
.bga-meter-big { width: 100%; height: 44px; border-radius: var(--axi-chip-radius); background: var(--axi-tint); }
.bga-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.bga-stat { background: var(--axi-tint); border-radius: var(--axi-chip-radius); padding: 6px 8px; }
.bga-stat b { display: block; color: var(--axi-text); font-weight: 600; }
.bga-stat span { color: var(--axi-text-dim); font-size: 0.88em; }
.bga-row { display: flex; gap: 6px; flex-wrap: wrap; }
.bga-btn { font: inherit; border: 0; cursor: pointer; color: var(--axi-text); background: var(--axi-tint); border-radius: 7px; padding: 6px 10px; transition: background var(--axi-ease); }
.bga-btn:hover { background: var(--axi-hover); }
.bga-btn.primary { background: var(--axi-accent); color: var(--axi-base, #11111b); }
.bga-select { font: inherit; color: var(--axi-text); background: var(--axi-tint); border: 0; border-radius: 7px; padding: 6px 8px; flex: 1; }
.bga-note { color: var(--axi-text-dim); font-size: 0.88em; }
@media (prefers-reduced-motion: reduce) { .bga-btn { transition: none; } }
`;

export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.append(style);
}

/** Draws `levels` (0..1) as bars filling `canvas`. */
export function drawMeter(
  canvas: HTMLCanvasElement,
  levels: readonly number[],
  color: string,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  if (levels.length === 0) return;
  ctx.fillStyle = color;
  const gap = Math.max(1, Math.round(w / levels.length / 4));
  const bw = (w - gap * (levels.length - 1)) / levels.length;
  levels.forEach((v, i) => {
    const bh = Math.max(1, Math.round(Math.min(1, Math.max(0, v)) * h));
    ctx.fillRect(Math.round(i * (bw + gap)), h - bh, Math.max(1, Math.round(bw)), bh);
  });
}
