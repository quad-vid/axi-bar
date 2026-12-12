import { describe, expect, it } from 'vitest';
import { diffDesktop, packRects, readDesktop } from './windows';

const win = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  extra: object = {},
) => ({
  id,
  type: 'window',
  x,
  y,
  width,
  height,
  hasFocus: false,
  processName: `${id}.exe`,
  state: { type: 'tiling' },
  ...extra,
});

function output(workspace: string, children: unknown[]) {
  return {
    currentMonitor: { x: 1920, y: 0, width: 1920, height: 1080 },
    displayedWorkspace: { name: workspace, displayName: workspace, children },
  };
}

describe('readDesktop', () => {
  it('maps the windows of the displayed workspace to uv rects, origin bottom-left', () => {
    const d = readDesktop(
      output('1', [
        win('a', 1920, 40, 960, 1040, { hasFocus: true }),
        { type: 'split', children: [win('b', 2880, 40, 960, 520), win('c', 2880, 560, 960, 520)] },
      ]),
    )!;
    expect(d.workspace).toBe('1');
    expect(d.rects).toHaveLength(3);
    expect(d.rects[0]).toMatchObject({ id: 'a', x: 0, w: 0.5, focused: true, process: 'a.exe' });
    expect(d.rects[0]!.y).toBeCloseTo(0);
    expect(d.rects[0]!.h).toBeCloseTo(1040 / 1080);
    expect(d.rects[1]).toMatchObject({ id: 'b', x: 0.5 });
    expect(d.rects[1]!.y).toBeCloseTo(1 - 560 / 1080);
    expect(d.coverage).toBeCloseTo(1040 / 1080);
    expect(d.hidden).toBe(false);
  });

  it('skips minimised, hidden and off-monitor windows', () => {
    const d = readDesktop(
      output('2', [
        win('min', 1920, 0, 100, 100, { state: { type: 'minimized' } }),
        win('hid', 1920, 0, 100, 100, { displayState: 'hidden' }),
        win('off', 0, 0, 100, 100),
        win('bad', 1920, 0, 0, 100),
      ]),
    )!;
    expect(d.rects).toEqual([]);
    expect(d.coverage).toBe(0);
  });

  it('is hidden behind a fullscreen window or full coverage', () => {
    expect(
      readDesktop(output('1', [win('f', 1920, 0, 300, 300, { state: { type: 'fullscreen' } })]))!
        .hidden,
    ).toBe(true);
    expect(readDesktop(output('1', [win('m', 1920, 0, 1920, 1080)]))!.hidden).toBe(true);
  });

  it('rejects malformed output', () => {
    expect(readDesktop(null)).toBeNull();
    expect(
      readDesktop({ currentMonitor: { x: 0, y: 0, width: 0, height: 10 }, displayedWorkspace: {} }),
    ).toBeNull();
    expect(readDesktop({ currentMonitor: { x: 0, y: 0, width: 10, height: 10 } })).toBeNull();
  });
});

describe('diffDesktop', () => {
  const one = readDesktop(output('1', [win('a', 1920, 0, 960, 1080, { hasFocus: true })]))!;

  it('reports nothing on the first snapshot', () => {
    expect(diffDesktop(null, one)).toEqual([]);
  });

  it('reports a workspace switch alone', () => {
    const two = readDesktop(output('2', [win('z', 1920, 0, 960, 1080, { hasFocus: true })]))!;
    expect(diffDesktop(one, two)).toEqual([{ type: 'workspace', name: '2' }]);
  });

  it('reports new windows and focus moves with their centres', () => {
    const next = readDesktop(
      output('1', [win('a', 1920, 0, 960, 1080), win('b', 2880, 0, 960, 1080, { hasFocus: true })]),
    )!;
    expect(diffDesktop(one, next)).toEqual([
      { type: 'window', x: 0.75, y: 0.5 },
      { type: 'focus', process: 'b.exe', x: 0.75, y: 0.5 },
    ]);
  });
});

describe('packRects', () => {
  it('packs x, y, w, h per window and the focused index', () => {
    const d = readDesktop(
      output('1', [win('a', 1920, 0, 960, 1080), win('b', 2880, 0, 960, 1080, { hasFocus: true })]),
    )!;
    const packed = packRects(d, 1);
    expect(packed.count).toBe(1);
    expect(Array.from(packed.data)).toEqual([0, 0, 0.5, 1]);
    expect(packed.focused).toBe(-1);
    expect(packRects(d, 4).focused).toBe(1);
    expect(packRects(null, 2)).toMatchObject({ count: 0, focused: -1 });
  });
});
