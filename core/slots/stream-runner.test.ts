import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShell } from '../runtime/shell';
import { createZebarFake, type ZebarFake } from '../runtime/zebar.fake';
import type { Manifest } from '../sdk/types';
import type { ItemView } from './output';
import { createStreamRunner, MAX_LINE_LENGTH, type StreamRunner } from './stream-runner';

let fake: ZebarFake;
let logs: { warn: string[]; error: string[]; info: string[] };
let views: ItemView[];
let runner: StreamRunner | null;

const log = {
  info: (m: string) => logs.info.push(m),
  warn: (m: string) => logs.warn.push(m),
  error: (m: string) => logs.error.push(m),
};

const manifest = (command: Record<string, unknown> = {}): Manifest => ({
  id: 'tick',
  name: 'Tick',
  version: '0.1.0',
  apiVersion: 1,
  kind: 'stream',
  slot: 'right',
  command: { program: 'tool', args: ['--watch'], ...command },
});

function start(m: Manifest = manifest()): StreamRunner {
  runner = createStreamRunner({ manifest: m, shell: createShell(fake), log });
  runner.view.subscribe((v) => views.push(v));
  return runner;
}

const current = (): ItemView => views[views.length - 1]!;
const proc = (i = 0) => fake.spawned[i]!;
/** Lets the pending `shell.spawn` promise settle. */
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  fake = createZebarFake();
  logs = { warn: [], error: [], info: [] };
  views = [];
  runner = null;
});

afterEach(() => {
  runner?.stop();
  vi.useRealTimers();
});

describe('createStreamRunner', () => {
  it('throws for other kinds and for a missing command', () => {
    const deps = { shell: createShell(fake), log };
    expect(() =>
      createStreamRunner({ ...deps, manifest: { ...manifest(), kind: 'script' } }),
    ).toThrow('needs kind "stream"');
    const noCommand = { ...manifest(), command: undefined } as unknown as Manifest;
    expect(() => createStreamRunner({ ...deps, manifest: noCommand })).toThrow('without command');
  });

  it('spawns once with program, args and cwd', async () => {
    start(manifest({ cwd: 'C:/x' }));
    await flush();
    expect(fake.spawned).toHaveLength(1);
    expect(proc().program).toBe('tool');
    expect(proc().args).toEqual(['--watch']);
    expect(proc().options).toEqual({ cwd: 'C:/x' });
  });

  it('turns every JSON line into a view update', async () => {
    start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}\r\n');
    expect(current()).toMatchObject({ text: '1', icon: 'clock', state: 'normal' });
    proc().emitStdout('{"text":"2","icon":"clock"}');
    expect(current().text).toBe('2');
  });

  it('applies output: text and map per line', async () => {
    start(manifest({ output: 'text', map: { text: '{data.text}°', icon: 'thermometer' } }));
    await flush();
    proc().emitStdout('57');
    expect(current()).toMatchObject({ text: '57°', icon: 'thermometer' });
    proc().emitStdout('58');
    expect(current().text).toBe('58°');
  });

  it('ignores empty lines as heartbeats', async () => {
    start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}');
    const count = views.length;
    proc().emitStdout('');
    proc().emitStdout('   ');
    expect(views).toHaveLength(count);
    expect(current().state).toBe('normal');
    expect(logs.error).toEqual([]);
  });

  it('mutes on an invalid line keeping the last view, then recovers', async () => {
    start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}');
    proc().emitStdout('not json');
    expect(current()).toMatchObject({ text: '1', state: 'muted' });
    expect(logs.error).toHaveLength(1);
    expect(logs.error[0]).toContain('[tick]');
    proc().emitStdout('{"text":"3","icon":"clock"}');
    expect(current()).toMatchObject({ text: '3', state: 'normal' });
  });

  it('drops lines longer than 64 KB with an error and mutes', async () => {
    start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}');
    proc().emitStdout(`{"text":"${'a'.repeat(MAX_LINE_LENGTH)}"}`);
    expect(current()).toMatchObject({ text: '1', state: 'muted' });
    expect(logs.error.some((m) => m.includes('65536'))).toBe(true);
    proc().emitStdout(`${'x'.repeat(MAX_LINE_LENGTH)}`);
    expect(logs.error).toHaveLength(2);
    proc().emitStdout('{"text":"2","icon":"clock"}');
    expect(current()).toMatchObject({ text: '2', state: 'normal' });
  });

  it('logs stderr lines as warnings', async () => {
    start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}');
    const count = views.length;
    proc().emitStderr('careful\r\n');
    expect(logs.warn).toEqual(['[tick] stderr: careful']);
    expect(views).toHaveLength(count);
    expect(current().state).toBe('normal');
  });

  it('mutes on exit and relaunches after 1 s, 5 s, 30 s, 120 s, 120 s', async () => {
    start();
    await flush();
    proc(0).emitStdout('{"text":"1","icon":"clock"}');
    const delays = [1000, 5000, 30000, 120000, 120000];
    for (const [i, delay] of delays.entries()) {
      proc(i).exit(i === 0 ? 0 : 1);
      expect(current()).toMatchObject({ text: '1', state: 'muted' });
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(fake.spawned).toHaveLength(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.spawned).toHaveLength(i + 2);
    }
    expect(logs.error.length).toBeGreaterThanOrEqual(5);
    proc(5).emitStdout('{"text":"9","icon":"clock"}');
    expect(current()).toMatchObject({ text: '9', state: 'normal' });
  });

  it('backs off after a spawn rejection too', async () => {
    fake.queueSpawn({ error: 'no such file' });
    fake.queueSpawn({ error: 'still no' });
    start();
    await flush();
    expect(current().state).toBe('muted');
    expect(logs.error[0]).toContain('no such file');
    expect(fake.spawned).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(logs.error).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.spawned).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.spawned).toHaveLength(1);
  });

  it('resets the backoff after 60 s alive with a valid line', async () => {
    start();
    await flush();
    proc(0).exit(1);
    await vi.advanceTimersByTimeAsync(1000);
    proc(1).exit(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.spawned).toHaveLength(3);
    proc(2).emitStdout('{"text":"1","icon":"clock"}');
    await vi.advanceTimersByTimeAsync(60_000);
    proc(2).exit(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fake.spawned).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.spawned).toHaveLength(4);
  });

  it('does not reset the backoff when the process only lived 60 s without a valid line', async () => {
    start();
    await flush();
    proc(0).exit(1);
    await vi.advanceTimersByTimeAsync(1000);
    proc(1).emitStdout('garbage');
    await vi.advanceTimersByTimeAsync(120_000);
    proc(1).exit(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.spawned).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.spawned).toHaveLength(3);
  });

  it('does not reset the backoff when the process dies before 60 s', async () => {
    start();
    await flush();
    proc(0).exit(1);
    await vi.advanceTimersByTimeAsync(1000);
    proc(1).emitStdout('{"text":"1","icon":"clock"}');
    await vi.advanceTimersByTimeAsync(59_999);
    proc(1).exit(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.spawned).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.spawned).toHaveLength(3);
  });

  it('stop kills the child and cancels a pending relaunch', async () => {
    const r = start();
    await flush();
    r.stop();
    expect(fake.killed).toEqual([proc(0).pid]);
    proc(0).exit(0);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fake.spawned).toHaveLength(1);

    runner = null;
    const second = start();
    await flush();
    proc(1).exit(1);
    second.stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fake.spawned).toHaveLength(2);
  });

  it('ignores lines and exits that arrive after stop', async () => {
    const r = start();
    await flush();
    proc().emitStdout('{"text":"1","icon":"clock"}');
    r.stop();
    const count = views.length;
    const errors = logs.error.length;
    proc().emitStdout('{"text":"2","icon":"clock"}');
    proc().exit(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(views).toHaveLength(count);
    expect(logs.error).toHaveLength(errors);
    expect(fake.spawned).toHaveLength(1);
  });

  it('kills a child whose spawn resolves after stop', async () => {
    const r = start();
    r.stop();
    await flush();
    expect(fake.spawned).toHaveLength(1);
    expect(fake.killed).toEqual([proc().pid]);
    proc().exit(0);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fake.spawned).toHaveLength(1);
  });
});
