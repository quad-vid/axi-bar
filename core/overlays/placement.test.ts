import { describe, expect, it } from 'vitest';
import type { MonitorInfo } from '../runtime/zebar';
import {
  POPOVER_MAX_HEIGHT,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  popoverPlacement,
  settingsPlacement,
  sidebarPlacement,
} from './placement';

const NAME = '\\\\.\\DISPLAY1';

function monitor(overrides: Partial<MonitorInfo> = {}): MonitorInfo {
  return {
    name: NAME,
    position: { x: 0, y: 0 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1.25,
    workArea: { x: 0, y: 50, width: 1920, height: 1030 },
    ...overrides,
  };
}

describe('popoverPlacement', () => {
  it('right-aligns the popover to the chip and sits 8px below it', () => {
    expect(
      popoverPlacement({ monitor: monitor(), chip: { left: 900, right: 1000, bottom: 40 } }),
    ).toEqual({
      anchor: 'top_left',
      offsetX: '640px',
      offsetY: '48px',
      width: '360px',
      height: `${POPOVER_MAX_HEIGHT}px`,
      monitorSelection: { type: 'name', match: NAME },
      dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
    });
  });

  it('left-aligns a left-island chip and centres a centre-island chip', () => {
    const chip = { left: 900, right: 1000, bottom: 40 };
    expect(
      popoverPlacement({ monitor: monitor(), chip: { ...chip, island: 'left' } }).offsetX,
    ).toBe('900px');
    // centre of the chip (950) minus half the popover (180)
    expect(
      popoverPlacement({ monitor: monitor(), chip: { ...chip, island: 'center' } }).offsetX,
    ).toBe('770px');
    expect(
      popoverPlacement({ monitor: monitor(), chip: { ...chip, island: 'right' } }).offsetX,
    ).toBe('640px');
  });

  it('keeps an aligned popover on screen', () => {
    expect(
      popoverPlacement({
        monitor: monitor(),
        chip: { left: 10, right: 60, bottom: 40, island: 'center' },
      }).offsetX,
    ).toBe('8px');
  });

  it('exports a 560px max height', () => {
    expect(POPOVER_MAX_HEIGHT).toBe(560);
  });

  it('honours a custom width', () => {
    const placement = popoverPlacement({
      monitor: monitor(),
      chip: { left: 900, right: 1000, bottom: 40 },
      width: 200,
    });
    expect(placement.width).toBe('200px');
    expect(placement.offsetX).toBe('800px');
  });

  it('clamps to the left margin of 8px', () => {
    const placement = popoverPlacement({
      monitor: monitor(),
      chip: { left: 0, right: 100, bottom: 40 },
    });
    expect(placement.offsetX).toBe('8px');
  });

  it('clamps to the right margin using the monitor width in CSS px (1920 / 1.25 = 1536)', () => {
    const placement = popoverPlacement({
      monitor: monitor(),
      chip: { left: 1400, right: 1530, bottom: 40 },
    });
    expect(placement.offsetX).toBe(`${1536 - 360 - 8}px`);
  });

  it('uses scaleFactor 1 as-is', () => {
    const placement = popoverPlacement({
      monitor: monitor({ scaleFactor: 1 }),
      chip: { left: 1800, right: 1915, bottom: 40 },
    });
    expect(placement.offsetX).toBe(`${1920 - 360 - 8}px`);
  });

  it('rounds fractional values to whole px', () => {
    const placement = popoverPlacement({
      monitor: monitor(),
      chip: { left: 900, right: 1000.4, bottom: 39.6 },
    });
    expect(placement.offsetX).toBe('640px');
    expect(placement.offsetY).toBe('48px');
  });

  it('targets the monitor by its name', () => {
    const placement = popoverPlacement({
      monitor: monitor({ name: 'OTHER' }),
      chip: { left: 900, right: 1000, bottom: 40 },
    });
    expect(placement.monitorSelection).toEqual({ type: 'name', match: 'OTHER' });
  });
});

describe('sidebarPlacement', () => {
  it('docks a default-width sidebar to the right edge below the bar', () => {
    expect(sidebarPlacement({ monitor: monitor() })).toEqual({
      anchor: 'top_right',
      offsetX: '0px',
      offsetY: '40px',
      width: `${SIDEBAR_DEFAULT}px`,
      height: 'calc(100% - 40px)',
      monitorSelection: { type: 'name', match: NAME },
      dockToEdge: { enabled: true, edge: 'right', windowMargin: '0px' },
    });
  });

  it('exports 320 / 400 / 560 bounds', () => {
    expect([SIDEBAR_MIN, SIDEBAR_DEFAULT, SIDEBAR_MAX]).toEqual([320, 400, 560]);
  });

  it('keeps an in-range width', () => {
    expect(sidebarPlacement({ monitor: monitor(), width: 450 }).width).toBe('450px');
  });

  it('clamps width to the minimum and maximum', () => {
    expect(sidebarPlacement({ monitor: monitor(), width: 100 }).width).toBe('320px');
    expect(sidebarPlacement({ monitor: monitor(), width: 9000 }).width).toBe('560px');
  });

  it('falls back to the default for a non-finite width', () => {
    for (const width of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(sidebarPlacement({ monitor: monitor(), width }).width).toBe('400px');
    }
  });

  it('follows barHeight in offset and height', () => {
    const placement = sidebarPlacement({ monitor: monitor(), barHeight: 32 });
    expect(placement.offsetY).toBe('32px');
    expect(placement.height).toBe('calc(100% - 32px)');
  });

  it('targets the monitor by its name', () => {
    expect(sidebarPlacement({ monitor: monitor({ name: 'OTHER' }) }).monitorSelection).toEqual({
      type: 'name',
      match: 'OTHER',
    });
  });
});

describe('settingsPlacement', () => {
  it('centres a 1100x720 window on the work area (CSS px, relative to the monitor)', () => {
    // work area 1920x1030 at y=50, scale 1.25 -> 1536x824 CSS px at (0, 40)
    expect(settingsPlacement(monitor())).toEqual({
      anchor: 'top_left',
      offsetX: '218px',
      offsetY: '92px',
      width: '1100px',
      height: '720px',
      monitorSelection: { type: 'name', match: NAME },
      dockToEdge: { enabled: false, edge: null, windowMargin: '0px' },
    });
  });

  it('with scale 1 it is centred in the work area', () => {
    const p = settingsPlacement(
      monitor({ scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    );
    expect([p.offsetX, p.offsetY]).toEqual(['410px', '160px']);
  });

  it('clamps to a work area smaller than 1100x720', () => {
    const p = settingsPlacement(
      monitor({ scaleFactor: 1, workArea: { x: 0, y: 40, width: 1000, height: 600 } }),
    );
    expect([p.width, p.height, p.offsetX, p.offsetY]).toEqual(['1000px', '600px', '0px', '40px']);
  });

  it('offsets are relative to the monitor, not the virtual desktop', () => {
    const p = settingsPlacement(
      monitor({
        scaleFactor: 1,
        position: { x: 1920, y: 0 },
        workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
      }),
    );
    expect([p.offsetX, p.offsetY]).toEqual(['410px', '160px']);
  });

  it('targets the monitor by name ("" when unnamed)', () => {
    expect(settingsPlacement(monitor({ name: 'OTHER' })).monitorSelection).toEqual({
      type: 'name',
      match: 'OTHER',
    });
    expect(settingsPlacement(monitor({ name: null })).monitorSelection).toEqual({
      type: 'name',
      match: '',
    });
  });
});
