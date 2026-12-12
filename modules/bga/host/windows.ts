// The desktop as the stage sees it: the windows of the workspace shown on its monitor, as rects in the
// stage's uv space (origin bottom-left), and what changed between two GlazeWM snapshots. Pure.

export interface DesktopRect {
  id: string;
  /** uv, origin bottom-left. */
  x: number;
  y: number;
  w: number;
  h: number;
  focused: boolean;
  process: string;
}

export interface Desktop {
  workspace: string;
  rects: DesktopRect[];
  /** Share of the monitor the windows cover, 0..1 (tiled windows never overlap). */
  coverage: number;
  /** A fullscreen window (or the windows cover the whole monitor): the stage cannot be seen. */
  hidden: boolean;
}

export type DesktopEvent =
  | { type: 'workspace'; name: string }
  | { type: 'focus'; process: string; x: number; y: number }
  | { type: 'window'; x: number; y: number };

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function collect(container: Obj | undefined, out: Obj[], depth = 0): void {
  if (!container || depth > 12) return;
  const children = container.children;
  if (!Array.isArray(children)) return;
  for (const raw of children) {
    const child = obj(raw);
    if (!child) continue;
    if (child.type === 'window') out.push(child);
    else collect(child, out, depth + 1);
  }
}

/** Reads the GlazeWM provider output; null when it is missing or malformed. */
export function readDesktop(output: unknown): Desktop | null {
  const o = obj(output);
  const monitor = obj(o?.currentMonitor);
  const workspace = obj(o?.displayedWorkspace);
  const mx = num(monitor?.x);
  const my = num(monitor?.y);
  const mw = num(monitor?.width);
  const mh = num(monitor?.height);
  if (!workspace || mx === undefined || my === undefined || !mw || !mh) return null;
  const windows: Obj[] = [];
  collect(workspace, windows);
  const rects: DesktopRect[] = [];
  let area = 0;
  let fullscreen = false;
  for (const w of windows) {
    const state = obj(w.state)?.type;
    if (state === 'minimized' || w.displayState === 'hidden') continue;
    const x = num(w.x);
    const y = num(w.y);
    const width = num(w.width);
    const height = num(w.height);
    if (x === undefined || y === undefined || !width || !height) continue;
    if (state === 'fullscreen') fullscreen = true;
    const left = Math.max(0, (x - mx) / mw);
    const right = Math.min(1, (x + width - mx) / mw);
    const top = Math.max(0, (y - my) / mh);
    const bottom = Math.min(1, (y + height - my) / mh);
    if (right <= left || bottom <= top) continue;
    area += (right - left) * (bottom - top);
    rects.push({
      id: typeof w.id === 'string' ? w.id : String(rects.length),
      x: left,
      y: 1 - bottom,
      w: right - left,
      h: bottom - top,
      focused: w.hasFocus === true,
      process: typeof w.processName === 'string' ? w.processName : '',
    });
  }
  const coverage = Math.min(1, area);
  const name =
    typeof workspace.displayName === 'string' && workspace.displayName
      ? workspace.displayName
      : typeof workspace.name === 'string'
        ? workspace.name
        : '';
  return { workspace: name, rects, coverage, hidden: fullscreen || coverage > 0.985 };
}

const centre = (r: DesktopRect): { x: number; y: number } => ({
  x: r.x + r.w / 2,
  y: r.y + r.h / 2,
});

/** What changed: another workspace, focus moved to another window, a window appeared. */
export function diffDesktop(prev: Desktop | null, next: Desktop): DesktopEvent[] {
  if (!prev) return [];
  if (prev.workspace !== next.workspace) return [{ type: 'workspace', name: next.workspace }];
  const events: DesktopEvent[] = [];
  const before = new Set(prev.rects.map((r) => r.id));
  for (const r of next.rects) if (!before.has(r.id)) events.push({ type: 'window', ...centre(r) });
  const was = prev.rects.find((r) => r.focused)?.id;
  const now = next.rects.find((r) => r.focused);
  if (now && now.id !== was) events.push({ type: 'focus', process: now.process, ...centre(now) });
  return events;
}

/** Packs up to `max` rects into the uniform layout the post shader reads (x, y, w, h each). */
export function packRects(
  desktop: Desktop | null,
  max: number,
): { data: Float32Array; count: number; focused: number } {
  const data = new Float32Array(max * 4);
  if (!desktop) return { data, count: 0, focused: -1 };
  const rects = desktop.rects.slice(0, max);
  rects.forEach((r, i) => data.set([r.x, r.y, r.w, r.h], i * 4));
  return { data, count: rects.length, focused: rects.findIndex((r) => r.focused) };
}
