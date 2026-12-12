import { describe, expect, it } from 'vitest';
import {
  OVERLAY_TOPICS,
  isClosed,
  isHello,
  isOpened,
  isShow,
  isSidebarToggle,
  type OverlayClosed,
  type OverlayHello,
  type OverlayKind,
  type OverlayOpened,
  type OverlayShow,
} from './protocol';

describe('OVERLAY_TOPICS', () => {
  it('uses the reserved axi: namespace with the agreed names', () => {
    expect(OVERLAY_TOPICS).toEqual({
      hello: 'axi:overlay:hello',
      show: 'axi:overlay:show',
      opened: 'axi:overlay:opened',
      closed: 'axi:overlay:closed',
      panelClose: 'axi:panel:close',
      sidebarClose: 'axi:sidebar:close',
      settingsClose: 'axi:settings:close',
      settingsOpen: 'axi:settings:open',
      sidebarToggle: 'axi:sidebar:toggle',
    });
  });
});

describe("the 'settings' overlay kind (M3-5a)", () => {
  it('OverlayKind includes settings', () => {
    const kinds = ['panel', 'sidebar', 'settings'] satisfies OverlayKind[];
    expect(kinds).toHaveLength(3);
  });

  it('isHello accepts a settings hello', () => {
    expect(isHello({ kind: 'settings', instance: 'win-s' })).toBe(true);
  });

  it('isOpened accepts a settings opened', () => {
    expect(
      isOpened({ kind: 'settings', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'i1' }),
    ).toBe(true);
  });

  it('isClosed accepts a settings closed', () => {
    expect(isClosed({ kind: 'settings', instance: 'i1' })).toBe(true);
  });

  it('still rejects unknown kinds', () => {
    expect(isHello({ kind: 'settingz', instance: 'i1' })).toBe(false);
    expect(isClosed({ kind: 'Settings', instance: 'i1' })).toBe(false);
  });
});

describe('isHello', () => {
  it.each([
    [{ kind: 'panel', instance: 'i1' }],
    [{ kind: 'sidebar', instance: 'i1' }],
    [{ kind: 'panel', instance: 'i1', extra: true }],
  ])('accepts %j', (value) => {
    expect(isHello(value)).toBe(true);
  });

  it.each([
    [null],
    [undefined],
    ['hello'],
    [42],
    [[]],
    [{}],
    [{ kind: 'panel' }],
    [{ instance: 'i1' }],
    [{ kind: 'popover', instance: 'i1' }],
    [{ kind: 'panel', instance: 7 }],
    [{ kind: 'panel', instance: '' }],
  ])('rejects %j', (value) => {
    expect(isHello(value)).toBe(false);
  });

  it('the instance of a hello is the id the window generated itself', () => {
    const value: unknown = { kind: 'sidebar', instance: 'win-3f9a2c' };
    expect(isHello(value) && value.instance).toBe('win-3f9a2c');
  });

  it('narrows the type', () => {
    const value: unknown = { kind: 'panel', instance: 'i1' };
    if (isHello(value)) {
      const hello: OverlayHello = value;
      expect(hello.instance).toBe('i1');
    } else {
      expect.unreachable();
    }
  });
});

describe('isShow', () => {
  it.each([
    [{ instance: 'i1' }],
    [{ instance: 'i1', moduleId: 'quota' }],
    [{ instance: 'i1', moduleId: 'quota', payload: { a: 1 } }],
    [{ instance: 'i1', payload: null }],
    [{ instance: 'i1', sectionId: 'quota' }],
    [{ instance: 'i1', moduleId: 'quota', payload: [1, 2], sectionId: 's' }],
  ])('accepts %j', (value) => {
    expect(isShow(value)).toBe(true);
  });

  it.each([
    [null],
    [undefined],
    ['show'],
    [[]],
    [{}],
    [{ instance: 3 }],
    [{ instance: '' }],
    [{ moduleId: 'quota' }],
    [{ instance: 'i1', moduleId: 5 }],
    [{ instance: 'i1', sectionId: false }],
  ])('rejects %j', (value) => {
    expect(isShow(value)).toBe(false);
  });

  it('narrows the type', () => {
    const value: unknown = { instance: 'i1', sectionId: 's' };
    if (isShow(value)) {
      const show: OverlayShow = value;
      expect(show.sectionId).toBe('s');
    } else {
      expect.unreachable();
    }
  });
});

describe('isOpened', () => {
  const ok = { kind: 'panel', owner: 'bar-a', monitor: 'DISPLAY1', instance: 'i1' };

  it.each([[ok], [{ ...ok, kind: 'sidebar' }]])('accepts %j', (value) => {
    expect(isOpened(value)).toBe(true);
  });

  it.each([
    [null],
    [undefined],
    [[]],
    [{}],
    [{ ...ok, kind: 'toast' }],
    [{ ...ok, owner: 1 }],
    [{ ...ok, owner: '' }],
    [{ ...ok, monitor: null }],
    [{ ...ok, monitor: undefined }],
    [{ ...ok, instance: '' }],
    [{ kind: 'panel', owner: 'bar-a', monitor: 'DISPLAY1' }],
  ])('rejects %j', (value) => {
    expect(isOpened(value)).toBe(false);
  });

  it('narrows the type', () => {
    const value: unknown = ok;
    if (isOpened(value)) {
      const opened: OverlayOpened = value;
      expect(opened.owner).toBe('bar-a');
    } else {
      expect.unreachable();
    }
  });
});

describe('isClosed', () => {
  it.each([[{ kind: 'panel', instance: 'i1' }], [{ kind: 'sidebar', instance: 'i2' }]])(
    'accepts %j',
    (value) => {
      expect(isClosed(value)).toBe(true);
    },
  );

  it.each([
    [null],
    [undefined],
    [[]],
    [{}],
    [{ kind: 'panel' }],
    [{ kind: 'other', instance: 'i1' }],
    [{ kind: 'panel', instance: 1 }],
    [{ kind: 'panel', instance: '' }],
  ])('rejects %j', (value) => {
    expect(isClosed(value)).toBe(false);
  });

  it('narrows the type', () => {
    const value: unknown = { kind: 'sidebar', instance: 'i2' };
    if (isClosed(value)) {
      const closed: OverlayClosed = value;
      expect(closed.kind).toBe('sidebar');
    } else {
      expect.unreachable();
    }
  });
});

describe('isSidebarToggle', () => {
  it.each([[{}], [{ from: 'shortcut' }]])('accepts %j', (value) => {
    expect(isSidebarToggle(value)).toBe(true);
  });

  it.each([[null], [undefined], [[]], ['toggle'], [1], [true]])('rejects %j', (value) => {
    expect(isSidebarToggle(value)).toBe(false);
  });
});
