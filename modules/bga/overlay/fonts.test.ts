// Font loading (host code: FontFace + document.fonts) and the S3RL lettering files.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fontReady, loadFonts, resetFonts } from './fonts';
import { BACKROOMS_TEXT } from '../content/backrooms';
import { S3RL_LETTERING, S3RL_TEXT } from '../content/s3rl';
import { FONTS, ULTRAMARINE_TEXT } from '../content/theme';

afterEach(() => {
  resetFonts();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

/** Lets pending promise callbacks run. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

const file = { family: 'S3RL Test', file: 'audiowide.woff2', weight: 400 };

describe('fonts', () => {
  it('registers a face once, reports ready only after it loads, and calls back every waiter', async () => {
    const loads: (() => void)[] = [];
    const add = vi.fn();
    const made = vi.fn();
    vi.stubGlobal(
      'FontFace',
      class {
        constructor(...args: unknown[]) {
          made(...args);
        }
        load() {
          return new Promise((resolve) => loads.push(() => resolve(this)));
        }
      },
    );
    Object.defineProperty(document, 'fonts', { value: { add }, configurable: true });
    const a = vi.fn();
    const b = vi.fn();
    loadFonts([file], a);
    loadFonts([file], b);
    expect(made).toHaveBeenCalledTimes(1);
    expect(made.mock.calls[0]![0]).toBe('S3RL Test');
    expect(String(made.mock.calls[0]![1])).toMatch(/^url\(.*fonts\/audiowide\.woff2.*\)$/u);
    expect(made.mock.calls[0]![2]).toEqual({ weight: '400', display: 'swap' });
    expect(fontReady('S3RL Test')).toBe(false);
    loads[0]!();
    await flush();
    expect(fontReady('S3RL Test')).toBe(true);
    expect(add).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('stays on the fallback, quietly, when the font cannot load or there is no FontFace', async () => {
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          return Promise.reject(new Error('404'));
        }
      },
    );
    Object.defineProperty(document, 'fonts', { value: { add: vi.fn() }, configurable: true });
    const cb = vi.fn();
    loadFonts([file], cb);
    await flush();
    expect(fontReady('S3RL Test')).toBe(false);
    expect(cb).not.toHaveBeenCalled();
    resetFonts();
    vi.stubGlobal('FontFace', undefined);
    expect(() => loadFonts([file], cb)).not.toThrow();
    expect(fontReady('S3RL Test')).toBe(false);
  });
});

describe('S3RL lettering model', () => {
  it('names the two families and ships every file with its licence', () => {
    expect(S3RL_TEXT.lettering).toBe(S3RL_LETTERING);
    expect(S3RL_LETTERING.treatment).toBe('chrome');
    expect(S3RL_LETTERING.files.map((f) => [f.family, f.weight])).toEqual([
      ['S3RL Chrome', 900],
      ['S3RL Wide', 400],
    ]);
    for (const f of S3RL_LETTERING.files) {
      const path = join(import.meta.dirname, '..', 'fonts', f.file);
      expect(existsSync(path), f.file).toBe(true);
      // A real woff2 (magic "wOF2"), a subset far below the budget.
      const bytes = readFileSync(path);
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('wOF2');
      expect(bytes.length).toBeLessThan(30 * 1024);
    }
    for (const licence of ['OFL-Orbitron.txt', 'OFL-Audiowide.txt']) {
      expect(readFileSync(join(import.meta.dirname, '..', 'fonts', licence), 'utf8')).toMatch(
        /SIL OPEN FONT LICENSE/iu,
      );
    }
  });

  it('leaves the other collections without lettering and the system faces as they were', () => {
    expect(ULTRAMARINE_TEXT.lettering).toBeUndefined();
    expect(BACKROOMS_TEXT.lettering).toBeUndefined();
    expect(FONTS).toEqual({
      card: '"Helvetica Neue", Helvetica, Arial, sans-serif',
      hud: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    });
  });
});
