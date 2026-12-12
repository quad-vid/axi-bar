// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { SettingsDocument } from './document';
import { createSettingsFileIO, packDirFromHtmlPath, type SettingsFileIODeps } from './file-io';
import { ARGS_PREFIX, buildArgsRegex, CHUNK } from './script';

const PACK_DIR = 'C:\\Users\\someone\\.glzr\\zebar\\axi-bar';

type ExecResult = Awaited<ReturnType<SettingsFileIODeps['exec']>>;
type FetchResult = Awaited<ReturnType<SettingsFileIODeps['fetchText']>>;

interface Call {
  program: string;
  args: string[];
}

type LogFn = (message: string) => void;

function makeLog(): {
  info: Mock<LogFn>;
  warn: Mock<LogFn>;
  error: Mock<LogFn>;
} {
  return { info: vi.fn<LogFn>(), warn: vi.fn<LogFn>(), error: vi.fn<LogFn>() };
}

function makeIO(opts: { results?: ExecResult[]; fetchResult?: FetchResult } = {}) {
  const calls: Call[] = [];
  const results = [...(opts.results ?? [])];
  const urls: string[] = [];
  const log = makeLog();
  const deps = {
    exec: (program: string, args: string[]): Promise<ExecResult> => {
      calls.push({ program, args });
      return Promise.resolve(results.shift() ?? { code: 0, stderr: '' });
    },
    packDir: PACK_DIR,
    fetchText: (url: string): Promise<FetchResult> => {
      urls.push(url);
      return Promise.resolve(opts.fetchResult ?? { status: 404, text: '' });
    },
    log,
  } satisfies SettingsFileIODeps;
  return { io: createSettingsFileIO(deps), calls, urls, log };
}

const asDoc = (value: unknown): SettingsDocument => value as SettingsDocument;

function script(call: Call): string {
  const last = call.args[call.args.length - 1];
  if (last === undefined) throw new Error('no script arg');
  return last;
}

function slot(call: Call, name: string): string {
  const m = new RegExp(`\\$${name}='([^']*)'`).exec(script(call));
  if (!m?.[1]) throw new Error(`slot ${name} missing`);
  return m[1];
}

function decode(calls: Call[]): string {
  const b64 = calls.map((c) => slot(c, 'b')).join('');
  return Buffer.from(b64, 'base64').toString('utf8');
}

describe('packDirFromHtmlPath', () => {
  it('strips dist\\<file> (backslashes)', () => {
    expect(packDirFromHtmlPath(`${PACK_DIR}\\dist\\bar.html`)).toBe(PACK_DIR);
  });

  it('strips dist/<file> (forward slashes)', () => {
    expect(packDirFromHtmlPath('C:/Users/someone/.glzr/zebar/axi-bar/dist/bar.html')).toBe(
      'C:/Users/someone/.glzr/zebar/axi-bar',
    );
  });

  it('handles mixed separators', () => {
    expect(packDirFromHtmlPath('C:\\Users\\someone\\axi-bar/dist/sidebar.html')).toBe(
      'C:\\Users\\someone\\axi-bar',
    );
  });
});

describe('settings file I/O: readFile', () => {
  it('fetches ../user/settings.json with a cache-busting query', async () => {
    const { io, urls } = makeIO();
    await io.readFile();
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^\.\.\/user\/settings\.json\?t=/);
  });

  it('busts the cache on every read', async () => {
    let now = 1000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now++);
    try {
      const { io, urls } = makeIO();
      await io.readFile();
      await io.readFile();
      expect(urls[0]).not.toBe(urls[1]);
    } finally {
      spy.mockRestore();
    }
  });

  it('resolves null on 404', async () => {
    const { io } = makeIO({ fetchResult: { status: 404, text: 'nope' } });
    await expect(io.readFile()).resolves.toBeNull();
  });

  it('parses JSON on 200', async () => {
    const { io } = makeIO({ fetchResult: { status: 200, text: '{"schemaVersion":1,"a":[1]}' } });
    await expect(io.readFile()).resolves.toEqual({ schemaVersion: 1, a: [1] });
  });

  it('invalid JSON: warns and resolves {} so normalize repairs it', async () => {
    const { io, log } = makeIO({ fetchResult: { status: 200, text: '{not json' } });
    await expect(io.readFile()).resolves.toEqual({});
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it.each([500, 403])('rejects on status %i', async (status) => {
    const { io } = makeIO({ fetchResult: { status, text: 'boom' } });
    await expect(io.readFile()).rejects.toThrow();
  });
});

describe('settings file I/O: writeFile', () => {
  it('small doc: one powershell call, mode W, last, backup', async () => {
    const { io, calls } = makeIO();
    await io.writeFile(asDoc({ schemaVersion: 1 }));
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.program).toBe('powershell');
    expect(call?.args.slice(0, ARGS_PREFIX.length)).toEqual(ARGS_PREFIX);
    expect(call?.args).toHaveLength(ARGS_PREFIX.length + 1);
    if (!call) return;
    expect(slot(call, 'd')).toBe(`${PACK_DIR}\\user`);
    expect(slot(call, 'f')).toBe('settings.json');
    expect(slot(call, 'm')).toBe('W');
    expect(script(call)).toContain('$e=1');
    expect(script(call)).toContain('$k=1');
  });

  it('serializes as pretty JSON (2 spaces) with a trailing newline', async () => {
    const doc = { schemaVersion: 1, core: { theme: 'dark' } };
    const { io, calls } = makeIO();
    await io.writeFile(asDoc(doc));
    expect(decode(calls)).toBe(`${JSON.stringify(doc, null, 2)}\n`);
  });

  it('every call matches the pack argsRegex', async () => {
    const { io, calls } = makeIO();
    await io.writeFile(asDoc({ blob: 'x'.repeat(CHUNK * 2) }));
    const re = new RegExp(buildArgsRegex());
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) expect(re.test(c.args.join(' '))).toBe(true);
  });

  it('large doc: sequential chunks of at most CHUNK chars, W then A, last only on the final one', async () => {
    const doc = { blob: 'abcdefghij'.repeat(2500) };
    const { io, calls } = makeIO();
    await io.writeFile(asDoc(doc));
    const text = `${JSON.stringify(doc, null, 2)}\n`;
    const total = Buffer.from(text, 'utf8').toString('base64').length;
    const n = Math.ceil(total / CHUNK);
    expect(n).toBeGreaterThan(1);
    expect(calls).toHaveLength(n);
    calls.forEach((c, i) => {
      expect(slot(c, 'b').length).toBeLessThanOrEqual(CHUNK);
      expect(slot(c, 'm')).toBe(i === 0 ? 'W' : 'A');
      expect(script(c).includes('$e=1')).toBe(i === n - 1);
    });
    expect(decode(calls)).toBe(text);
  });

  it('runs chunks strictly one after another', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const log = makeLog();
    const io = createSettingsFileIO({
      exec: async (): Promise<ExecResult> => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Promise.resolve();
        await Promise.resolve();
        inFlight--;
        return { code: 0, stderr: '' };
      },
      packDir: PACK_DIR,
      fetchText: () => Promise.resolve({ status: 404, text: '' }),
      log,
    } satisfies SettingsFileIODeps);
    await io.writeFile(asDoc({ blob: 'z'.repeat(CHUNK * 3) }));
    expect(maxInFlight).toBe(1);
  });

  it('roundtrips non-ASCII text', async () => {
    const doc = { label: 'Energía ñandú 日本語 🔋' };
    const { io, calls } = makeIO();
    await io.writeFile(asDoc(doc));
    expect(JSON.parse(decode(calls))).toEqual(doc);
  });

  it('non-zero exit rejects with stderr (truncated to 200 chars) and sends no further chunks', async () => {
    const stderr = 'E'.repeat(500);
    const { io, calls } = makeIO({
      results: [
        { code: 0, stderr: '' },
        { code: 1, stderr },
      ],
    });
    const err = await io.writeFile(asDoc({ blob: 'y'.repeat(CHUNK * 3) })).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain('E'.repeat(200));
    expect(message).not.toContain('E'.repeat(201));
    expect(calls).toHaveLength(2);
  });

  it('rejects on a failing first chunk without further calls', async () => {
    const { io, calls } = makeIO({ results: [{ code: 5, stderr: 'access denied' }] });
    await expect(io.writeFile(asDoc({ blob: 'q'.repeat(CHUNK * 2) }))).rejects.toThrow(
      /access denied/,
    );
    expect(calls).toHaveLength(1);
  });
});
