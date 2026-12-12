import { describe, expect, it, vi } from 'vitest';
import type { ExecOutput } from './shell';
import {
  createToaster,
  TOAST_STATE_PREFIX,
  toastTag,
  toBase64Utf8,
  type ToastStorage,
} from './toast';

function fakeStorage(): ToastStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

const PREFIX = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
const SCRIPT = 'C:\\fake\\axi-bar\\bin\\axi.ps1';
const TAG_RULE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');

function setup(storage: ToastStorage = fakeStorage(), clock?: { now: number }) {
  const time = clock ?? { now: 1_000_000 };
  const exec = vi.fn<
    (p: string, a?: readonly string[], o?: { timeoutMs?: number }) => Promise<ExecOutput>
  >(() => Promise.resolve({ code: 0, stdout: '', stderr: '' }));
  const log = { info: vi.fn<(m: string) => void>(), warn: vi.fn<(m: string) => void>() };
  const toaster = createToaster({
    shell: { exec },
    packDir: () => 'C:\\fake\\axi-bar',
    log,
    storage,
    timers: { now: () => time.now },
  });
  return { exec, log, toaster, storage, advance: (ms: number) => (time.now += ms) };
}

describe('toBase64Utf8 / toastTag', () => {
  it('encodes unicode as UTF-8 base64', () => {
    expect(toBase64Utf8('ñ ΛXI')).toBe(b64('ñ ΛXI'));
    expect(toBase64Utf8('ñ ΛXI')).toBe('w7EgzptYSQ==');
  });
  it('sanitizes to the tag rule and truncates to 64', () => {
    expect(toastTag('quota', undefined)).toBe('quota.quota');
    expect(toastTag('quota', 'a b/ñ')).toBe('quota.a-b--');
    const long = toastTag('quota', 'x'.repeat(200));
    expect(long).toHaveLength(64);
    expect(long).toMatch(TAG_RULE);
  });
});

describe('toaster', () => {
  it('sends the exact helper args (title, body, tag) with a 15000 ms timeout', async () => {
    const { exec, toaster } = setup();
    await toaster.send('quota', { title: '  ñ ΛXI ', body: ' cuerpo ', tag: 'low' });
    expect(exec).toHaveBeenCalledWith(
      'powershell',
      [
        ...PREFIX,
        SCRIPT,
        'toast',
        '-Title64',
        b64('ñ ΛXI'),
        '-Body64',
        b64('cuerpo'),
        '-Tag',
        'quota.low',
      ],
      { timeoutMs: 15000 },
    );
    const joined = (exec.mock.calls[0]![1] as string[]).join(' ');
    expect(joined).toMatch(
      /^-NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\\fake\\axi-bar\\bin\\axi\.ps1 toast -Title64 [A-Za-z0-9+/=]{4,8000}(?: -Body64 [A-Za-z0-9+/=]{4,8000})?(?: -Tag [A-Za-z0-9][A-Za-z0-9._:-]{0,63})?$/,
    );
  });

  it('default tag is the module id; empty body omits -Body64', async () => {
    const { exec, toaster } = setup();
    await toaster.send('quota', { title: 'T', body: '  ' });
    expect(exec.mock.calls[0]![1]).toEqual([
      ...PREFIX,
      SCRIPT,
      'toast',
      '-Title64',
      b64('T'),
      '-Tag',
      'quota.quota',
    ]);
  });

  it('caps title at 120 and body at 400 characters', async () => {
    const { exec, toaster } = setup();
    await toaster.send('quota', { title: 'a'.repeat(500), body: 'b'.repeat(900) });
    const args = exec.mock.calls[0]![1] as string[];
    expect(args[args.indexOf('-Title64') + 1]).toBe(b64('a'.repeat(120)));
    expect(args[args.indexOf('-Body64') + 1]).toBe(b64('b'.repeat(400)));
  });

  it('drops an empty title with a log line', async () => {
    const { exec, log, toaster } = setup();
    await toaster.send('quota', { title: '   ', body: 'x' });
    expect(exec).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('limits one per (module, tag) every 5 minutes', async () => {
    const { exec, log, toaster, advance } = setup();
    await toaster.send('quota', { title: 'a', body: '', tag: 't' });
    advance(4 * 60_000);
    await toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledTimes(1);
    await toaster.send('quota', { title: 'a', body: '', tag: 'other' });
    expect(exec).toHaveBeenCalledTimes(2);
    advance(60_000);
    await toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(exec).toHaveBeenCalledTimes(3);
    await toaster.send('other-mod', { title: 'a', body: '', tag: 't' });
    expect(exec).toHaveBeenCalledTimes(4);
  });

  it('limits 10 per module per rolling hour', async () => {
    const { exec, toaster, advance } = setup();
    for (let i = 0; i < 12; i++) {
      await toaster.send('quota', { title: 'a', body: '', tag: `t${String(i)}` });
    }
    expect(exec).toHaveBeenCalledTimes(10);
    await toaster.send('other', { title: 'a', body: '' });
    expect(exec).toHaveBeenCalledTimes(11);
    advance(60 * 60_000 + 1);
    await toaster.send('quota', { title: 'a', body: '', tag: 'later' });
    expect(exec).toHaveBeenCalledTimes(12);
  });

  it('swallows helper errors and timeouts, logging without details', async () => {
    const { exec, log, toaster } = setup();
    exec.mockResolvedValueOnce({ code: 2, stdout: '', stderr: 'bad' });
    await expect(
      toaster.send('quota', { title: 'a', body: '', tag: 'x' }),
    ).resolves.toBeUndefined();
    exec.mockRejectedValueOnce(new Error('powershell timed out'));
    await expect(
      toaster.send('quota', { title: 'a', body: '', tag: 'y' }),
    ).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledTimes(2);
  });
});

describe('toaster shared state (localStorage)', () => {
  it('two limiters sharing a storage drop the second toast with the same tag', async () => {
    const storage = fakeStorage();
    const clock = { now: 5_000_000 };
    const a = setup(storage, clock);
    const b = setup(storage, clock);
    await a.toaster.send('quota', { title: 'a', body: '', tag: 't' });
    await b.toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(a.exec).toHaveBeenCalledTimes(1);
    expect(b.exec).not.toHaveBeenCalled();
    expect(storage.data.has(`${TOAST_STATE_PREFIX}quota`)).toBe(true);
  });

  it('shares the hourly cap', async () => {
    const storage = fakeStorage();
    const clock = { now: 5_000_000 };
    const a = setup(storage, clock);
    const b = setup(storage, clock);
    for (let i = 0; i < 6; i++)
      await a.toaster.send('quota', { title: 'a', body: '', tag: `a${String(i)}` });
    for (let i = 0; i < 6; i++)
      await b.toaster.send('quota', { title: 'a', body: '', tag: `b${String(i)}` });
    expect(a.exec).toHaveBeenCalledTimes(6);
    expect(b.exec).toHaveBeenCalledTimes(4);
  });

  it('prunes old entries on every write (bounded)', async () => {
    const storage = fakeStorage();
    const { toaster, advance } = setup(storage);
    await toaster.send('quota', { title: 'a', body: '', tag: 'old' });
    advance(61 * 60_000);
    await toaster.send('quota', { title: 'a', body: '', tag: 'new' });
    const state = JSON.parse(storage.data.get(`${TOAST_STATE_PREFIX}quota`)!) as {
      lastByTag: Record<string, number>;
      sent: number[];
    };
    expect(Object.keys(state.lastByTag)).toEqual(['quota.new']);
    expect(state.sent).toHaveLength(1);
  });

  it('a backwards clock jump is allowed and resets the tag', async () => {
    const storage = fakeStorage();
    const clock = { now: 9_000_000 };
    const { exec, toaster } = setup(storage, clock);
    await toaster.send('quota', { title: 'a', body: '', tag: 't' });
    clock.now = 1_000;
    await toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('corrupted storage falls back to a clean state, and a throwing storage to memory', async () => {
    const storage = fakeStorage();
    storage.data.set(`${TOAST_STATE_PREFIX}quota`, '{nope');
    const a = setup(storage);
    await a.toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(a.exec).toHaveBeenCalledTimes(1);

    const broken: ToastStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const b = setup(broken);
    await b.toaster.send('quota', { title: 'a', body: '', tag: 't' });
    await b.toaster.send('quota', { title: 'a', body: '', tag: 't' });
    expect(b.exec).toHaveBeenCalledTimes(1);
  });

  it('non-string title/body/tag are dropped with a warning and never reject', async () => {
    const { exec, log, toaster } = setup();
    const bad = [
      { title: 1, body: 'x' },
      { title: 'a', body: null },
      { title: 'a', body: 'b', tag: 5 },
      null,
    ] as unknown as { title: string; body: string }[];
    for (const t of bad) await expect(toaster.send('quota', t)).resolves.toBeUndefined();
    expect(exec).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(4);
  });
});
