import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviders } from './providers';
import {
  AUDIO_HELPER_ARGS,
  AUDIO_HELPER_EXE,
  HEARTBEAT_MS,
  audioHelperPath,
  createSpectrumHandle,
  parseSpectrumLine,
  type SpectrumFrame,
} from './spectrum';
import { createZebarFake, type ZebarFake } from './zebar.fake';

const bands = (v: number): number[] => Array.from({ length: 48 }, () => v);
const line = (patch: Record<string, unknown> = {}): string =>
  JSON.stringify({ t: 100, sr: 48000, r: 51, p: 102, s: 0, b: bands(255), ...patch });

let fake: ZebarFake;
beforeEach(() => {
  vi.useFakeTimers();
  fake = createZebarFake();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('parseSpectrumLine', () => {
  it('scales the helper levels to 0..1', () => {
    expect(parseSpectrumLine(line())).toEqual({
      t: 100,
      sampleRate: 48000,
      rms: 0.2,
      peak: 0.4,
      silent: false,
      bands: bands(1),
    });
  });

  it('reads the silent flag and defaults the sample rate', () => {
    const frame = parseSpectrumLine(line({ s: 1, sr: undefined }));
    expect(frame?.silent).toBe(true);
    expect(frame?.sampleRate).toBe(48000);
  });

  it('clamps out-of-range levels', () => {
    expect(parseSpectrumLine(line({ r: 999, b: bands(-4) }))).toMatchObject({
      rms: 1,
      bands: bands(0),
    });
  });

  it.each([
    ['not json', '{'],
    ['an array', '[]'],
    ['no clock', line({ t: 'x' })],
    ['too few bands', line({ b: [1, 2] })],
    ['a band that is not a number', line({ b: [...bands(1).slice(1), 'x'] })],
    ['no rms', line({ r: null })],
  ])('rejects %s', (_name, text) => {
    expect(parseSpectrumLine(text)).toBeNull();
  });
});

describe('createSpectrumHandle', () => {
  it('spawns the helper from the pack bin folder and forwards frames', async () => {
    const handle = createSpectrumHandle({ port: fake });
    const seen = vi.fn<(output: unknown) => void>();
    handle.onOutput(seen);
    await vi.advanceTimersByTimeAsync(0);
    const proc = fake.spawned[0];
    expect(proc?.program).toBe('C:\\fake\\axi-bar\\bin\\axi-audio.exe');
    expect(proc?.args).toEqual(['capture', '60', 'watch']);
    proc?.emitStdout('garbage');
    proc?.emitStdout(line());
    expect(seen).toHaveBeenCalledTimes(1);
    expect((handle.output as SpectrumFrame).rms).toBeCloseTo(0.2);
    expect(handle.error).toBeNull();
  });

  it('writes a heartbeat every 2 s until stopped, then kills the helper', async () => {
    const handle = createSpectrumHandle({ port: fake });
    await vi.advanceTimersByTimeAsync(0);
    const proc = fake.spawned[0];
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(proc?.written).toEqual(['\n', '\n', '\n']);
    await handle.stop();
    expect(fake.killed).toEqual([proc?.pid]);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(proc?.written).toHaveLength(3);
  });

  it('reports an exit with the last stderr line, and restart spawns a new helper', async () => {
    const handle = createSpectrumHandle({ port: fake });
    const errors = vi.fn<(error: string) => void>();
    handle.onError(errors);
    await vi.advanceTimersByTimeAsync(0);
    fake.spawned[0]?.emitStderr('axi-audio: no playback device');
    fake.spawned[0]?.exit(3);
    expect(errors).toHaveBeenCalledWith('axi-audio exited (code 3): axi-audio: no playback device');
    expect(handle.output).toBeNull();
    await handle.restart();
    expect(fake.spawned).toHaveLength(2);
  });

  it('reports a spawn failure (helper not built or not allowed)', async () => {
    fake.queueSpawn({ error: 'program not allowed' });
    const handle = createSpectrumHandle({ port: fake });
    const errors = vi.fn<(error: string) => void>();
    handle.onError(errors);
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveBeenCalledWith('axi-audio could not start: program not allowed');
    expect(handle.error).toMatch(/could not start/);
  });

  it('kills a helper that finishes spawning after stop', async () => {
    const handle = createSpectrumHandle({ port: fake });
    await handle.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.killed).toEqual([fake.spawned[0]?.pid]);
  });

  it('is what createProviders uses for the spectrum provider', async () => {
    const providers = createProviders(fake);
    const seen = vi.fn<(output: unknown) => void>();
    const off = providers.get('spectrum').subscribe(seen);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.providers).toHaveLength(0);
    fake.spawned[0]?.emitStdout(line());
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ rms: 0.2 }));
    off();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.killed).toEqual([fake.spawned[0]?.pid]);
  });

  it('is hardcoded identically in bin/AxiBar.psm1 and bin/AxiAudio.cs', () => {
    const psm = readFileSync(join(process.cwd(), 'bin/AxiBar.psm1'), 'utf8');
    expect(psm).toContain(`$script:AudioHelperExe = '${AUDIO_HELPER_EXE}'`);
    expect(psm).toContain(`$script:AudioArgsRegex = '^${AUDIO_HELPER_ARGS.join(' ')}$'`);
    const cs = readFileSync(join(process.cwd(), 'bin/AxiAudio.cs'), 'utf8');
    expect(cs).toContain('const int Bands = 48;');
    expect(audioHelperPath('C:\\p')).toBe('C:\\p\\bin\\axi-audio.exe');
  });
});
