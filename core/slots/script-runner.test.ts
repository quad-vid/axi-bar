import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScheduler, type Scheduler } from '../runtime/scheduler';
import { createShell } from '../runtime/shell';
import { writable } from '../runtime/store';
import { createZebarFake, type FakeProcess, type ZebarFake } from '../runtime/zebar.fake';
import { gpuTemp, minimal } from '../sdk/manifest.fixtures';
import type { Manifest } from '../sdk/types';
import type { ItemView } from './output';
import { createScriptRunner, type ScriptRunner } from './script-runner';

let fake: ZebarFake;
let scheduler: Scheduler;
let runners: ScriptRunner[];
const logs = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};

beforeEach(() => {
  vi.useFakeTimers();
  fake = createZebarFake();
  scheduler = createScheduler({ visible: writable(true) });
  runners = [];
  logs.info.mockClear();
  logs.warn.mockClear();
  logs.error.mockClear();
});

afterEach(() => {
  runners.forEach((r) => {
    r.stop();
  });
  scheduler.dispose();
  vi.useRealTimers();
});

function script(id: string, command: Partial<NonNullable<Manifest['command']>> = {}): Manifest {
  const base = minimal('script', id);
  return { ...base, command: { ...base.command!, interval: 1000, ...command } };
}

function start(manifest: Manifest): { runner: ScriptRunner; last: () => ItemView } {
  const runner = createScriptRunner({
    manifest,
    scheduler,
    shell: createShell(fake),
    log: logs,
  });
  runners.push(runner);
  let current!: ItemView;
  runner.view.subscribe((v) => (current = v));
  return { runner, last: () => current };
}

describe('createScriptRunner', () => {
  it('starts muted with the manifest icon, then shows the parsed result', async () => {
    const m = { ...script('hello'), icon: 'bolt' };
    fake.queueSpawn({ stdout: ['{"text":"hola"}\r\n'], code: 0 });
    const { last } = start(m);
    expect(last()).toMatchObject({ state: 'muted', icon: 'bolt' });
    await vi.advanceTimersByTimeAsync(10);
    expect(last()).toMatchObject({ text: 'hola', state: 'normal' });
    expect(fake.spawned[0]?.program).toBe(m.command!.program);
  });

  it('gpu-temp: text output + map shows "52°"', async () => {
    fake.queueSpawn({ stdout: ['52'], code: 0 });
    const { last } = start({ ...gpuTemp, command: { ...gpuTemp.command!, interval: 1000 } });
    await vi.advanceTimersByTimeAsync(10);
    expect(last()).toMatchObject({ text: '52°', icon: 'thermometer', tooltip: 'GPU 52 °C' });
  });

  it('runs again every interval', async () => {
    fake.queueSpawn({ stdout: ['{"text":"1"}'], code: 0 });
    fake.queueSpawn({ stdout: ['{"text":"2"}'], code: 0 });
    const { last } = start(script('tick'));
    await vi.advanceTimersByTimeAsync(10);
    expect(last().text).toBe('1');
    await vi.advanceTimersByTimeAsync(1100);
    expect(last().text).toBe('2');
  });

  it('non-zero exit code mutes the item, keeps the last state and logs', async () => {
    fake.queueSpawn({ stdout: ['{"text":"ok","state":"critical","badge":2}'], code: 0 });
    fake.queueSpawn({ stdout: ['{"text":"ignored"}'], stderr: ['boom'], code: 3 });
    const { last } = start(script('failing'));
    await vi.advanceTimersByTimeAsync(10);
    expect(last().state).toBe('critical');
    await vi.advanceTimersByTimeAsync(1100);
    expect(last()).toMatchObject({ text: 'ok', badge: 2, state: 'muted' });
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('failing'));
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('exit code 3'));
  });

  it('recovers on the next good run', async () => {
    fake.queueSpawn({ code: 1 });
    fake.queueSpawn({ stdout: ['{"text":"back"}'], code: 0 });
    const { last } = start(script('recover'));
    await vi.advanceTimersByTimeAsync(10);
    expect(last().state).toBe('muted');
    await vi.advanceTimersByTimeAsync(1100);
    expect(last()).toMatchObject({ text: 'back', state: 'normal' });
  });

  it('recovers on the next poll after exit 0 with empty stdout', async () => {
    fake.queueSpawn({ stdout: ['{"text":"before"}'], code: 0 });
    fake.queueSpawn({ code: 0 });
    fake.queueSpawn({ stdout: ['{"text":"back"}'], code: 0 });
    const { last } = start(script('empty-stdout'));

    await vi.advanceTimersByTimeAsync(10);
    expect(last()).toMatchObject({ text: 'before', state: 'normal' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(last()).toMatchObject({ text: 'before', state: 'muted' });
    expect(logs.error).toHaveBeenCalledWith('[empty-stdout] empty output');
    await vi.advanceTimersByTimeAsync(1000);
    expect(last()).toMatchObject({ text: 'back', state: 'normal' });
  });

  it('invalid JSON keeps the last valid state, muted, and logs the error', async () => {
    fake.queueSpawn({ stdout: ['{"text":"good"}'], code: 0 });
    fake.queueSpawn({ stdout: ['{nope'], code: 0 });
    const { last } = start(script('badjson'));
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(1100);
    expect(last()).toMatchObject({ text: 'good', state: 'muted' });
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('invalid JSON'));
  });

  it('a timeout kills the child, keeps the last state muted and logs', async () => {
    fake.queueSpawn({ stdout: ['{"text":"before"}'], code: 0 });
    fake.queueSpawn({}); // never exits
    const { last } = start(script('slow', { timeoutMs: 1500 }));
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(1100);
    expect(fake.spawned).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1600);
    expect(last()).toMatchObject({ text: 'before', state: 'muted' });
    expect(fake.killed).toContain(fake.spawned[1]?.pid);
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('timed out after 1500 ms'));
  });

  it('uses a default timeout of 5000 ms', async () => {
    fake.queueSpawn({});
    const { last } = start(script('default-timeout'));
    await vi.advanceTimersByTimeAsync(4900);
    expect(last().state).toBe('muted');
    expect(logs.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('timed out after 5000 ms'));
  });

  it('a spawn failure mutes the item and logs', async () => {
    fake.queueSpawn({ error: 'program not found' });
    const { last } = start(script('nospawn'));
    await vi.advanceTimersByTimeAsync(10);
    expect(last().state).toBe('muted');
    expect(logs.error).toHaveBeenCalledWith(expect.stringContaining('program not found'));
  });

  it('forwards cwd and warns about a missing map field without losing valid chip fields', async () => {
    fake.queueSpawn({ stdout: ['x'], code: 0 });
    const { last } = start(
      script('mapwarn', {
        output: 'text',
        cwd: 'C:\\w',
        map: { text: '{data.text}{data.gone}', tooltip: 'Value: {data.text}' },
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(last()).toMatchObject({ text: 'x', tooltip: 'Value: x', state: 'normal' });
    expect(fake.spawned[0]?.options).toEqual({ cwd: 'C:\\w' });
    expect(logs.warn).toHaveBeenCalledWith(expect.stringContaining('data.gone'));
  });

  it('stop() cancels the schedule', async () => {
    const { runner } = start(script('stoppable'));
    await vi.advanceTimersByTimeAsync(10);
    runner.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.spawned).toHaveLength(1);
  });

  it('rejects manifests that are not script modules with a command', () => {
    expect(() =>
      createScriptRunner({
        manifest: minimal('ui'),
        scheduler,
        shell: createShell(fake),
        log: logs,
      }),
    ).toThrow(/script/);
    const noCommand = { ...minimal('script'), command: undefined } as unknown as Manifest;
    expect(() =>
      createScriptRunner({ manifest: noCommand, scheduler, shell: createShell(fake), log: logs }),
    ).toThrow(/command/);
  });
});

describe('concurrency', () => {
  it('never runs 2 processes of the same module and never more than 2 globally', async () => {
    const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
    const perModule = new Map<string, number>();
    let active = 0;
    let peak = 0;
    let peakSame = 0;
    const real = fake.shellSpawn.bind(fake);
    fake.shellSpawn = async (program, args, options) => {
      const id = args?.[0] ?? '?';
      active += 1;
      perModule.set(id, (perModule.get(id) ?? 0) + 1);
      peak = Math.max(peak, active);
      peakSame = Math.max(peakSame, perModule.get(id) ?? 0);
      const proc = (await real(program, args, options)) as FakeProcess;
      // each process lives 1.5 s (longer than the 1 s interval)
      setTimeout(() => {
        active -= 1;
        perModule.set(id, (perModule.get(id) ?? 1) - 1);
        proc.exit(0);
      }, 1500);
      return proc;
    };
    for (const id of ids) {
      const m = script(id, { args: [id], output: 'text', timeoutMs: 5000 });
      start(m);
    }
    await vi.advanceTimersByTimeAsync(20_000);
    expect(peak).toBe(2);
    expect(peakSame).toBe(1);
    for (const id of ids) {
      expect(perModule.has(id)).toBe(true);
    }
    expect(fake.spawned.length).toBeGreaterThan(6);
  });
});
