import { describe, expect, it, vi } from 'vitest';
import { callIcon, maxIconsOf, readIcons, sanitizeTooltip } from './model';

describe('readIcons', () => {
  it('keeps provider order, drops icons without a string id and dedupes by id', () => {
    const out = {
      icons: [
        { id: 'a', iconUrl: 'blob:a', iconHash: 'h1', tooltip: 'A' },
        { id: 7, iconUrl: 'blob:x' },
        null,
        'x',
        { iconUrl: 'blob:y' },
        { id: '', iconUrl: 'blob:z' },
        { id: 'b', iconUrl: 'blob:b', tooltip: 'B' },
        { id: 'a', iconUrl: 'blob:dup', tooltip: 'dup' },
      ],
    };
    expect(readIcons(out).map((i) => i.id)).toEqual(['a', 'b']);
    expect(readIcons(out)[0]).toMatchObject({ url: 'blob:a', hash: 'h1', tooltip: 'A' });
  });

  it('degrades to an empty list for anything that is not a systray output', () => {
    for (const v of [undefined, null, 3, 'x', [], {}, { icons: 'no' }, { icons: {} }]) {
      expect(readIcons(v)).toEqual([]);
    }
  });
});

describe('sanitizeTooltip', () => {
  it('strips bidi and control characters, collapses whitespace', () => {
    expect(sanitizeTooltip('a\u202Eb\u2066c\u200F\u0007d')).toBe('abcd');
    expect(sanitizeTooltip('  Dropbox\n Up to date\t ')).toBe('Dropbox Up to date');
  });
  it('falls back to "Tray icon"', () => {
    expect(sanitizeTooltip('')).toBe('Tray icon');
    expect(sanitizeTooltip('\u202E\u0000  ')).toBe('Tray icon');
    expect(sanitizeTooltip(undefined)).toBe('Tray icon');
    expect(sanitizeTooltip(42)).toBe('Tray icon');
  });
});

describe('maxIconsOf', () => {
  it('defaults to 6 and clamps to 0..30 integers', () => {
    expect(maxIconsOf(undefined)).toBe(6);
    expect(maxIconsOf(null)).toBe(6);
    expect(maxIconsOf({})).toBe(6);
    expect(maxIconsOf({ maxIcons: 'x' })).toBe(6);
    expect(maxIconsOf({ maxIcons: NaN })).toBe(6);
    expect(maxIconsOf({ maxIcons: 0 })).toBe(0);
    expect(maxIconsOf({ maxIcons: -4 })).toBe(0);
    expect(maxIconsOf({ maxIcons: 99 })).toBe(30);
    expect(maxIconsOf({ maxIcons: 3.7 })).toBe(3);
  });
});

describe('callIcon', () => {
  const log = () => ({ warn: vi.fn<(...a: unknown[]) => void>() });

  it('calls the handler as a method with the icon id', () => {
    const out = {
      tag: 'me',
      onLeftClick(this: { tag: string }, id: string) {
        calls.push([this.tag, id]);
        return Promise.resolve();
      },
    };
    const calls: unknown[] = [];
    const l = log();
    callIcon(out, 'onLeftClick', 'i1', l);
    expect(calls).toEqual([['me', 'i1']]);
    expect(l.warn).not.toHaveBeenCalled();
  });

  it('warns with the icon id when the handler is missing, throws or rejects', async () => {
    const l = log();
    callIcon({}, 'onLeftClick', 'i1', l);
    callIcon(undefined, 'onLeftClick', 'i1', l);
    callIcon(
      {
        onRightClick() {
          throw new Error('boom');
        },
      },
      'onRightClick',
      'i2',
      l,
    );
    callIcon({ onMiddleClick: () => Promise.reject(new Error('nope')) }, 'onMiddleClick', 'i3', l);
    await Promise.resolve();
    await Promise.resolve();
    const text = l.warn.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(l.warn).toHaveBeenCalledTimes(4);
    for (const id of ['i1', 'i2', 'i3']) expect(text).toContain(id);
  });
});
