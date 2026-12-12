import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POWERSHELL_UTF8_PREFIX,
  ShellTimeoutError,
  createShell,
  installUnloadHook,
  withPowerShellUtf8,
} from './shell';
import type { SpawnedProcess } from './zebar';
import { createZebarFake } from './zebar.fake';

afterEach(() => {
  vi.useRealTimers();
});

describe('withPowerShellUtf8', () => {
  it('prefixes the -Command argument of powershell and pwsh', () => {
    for (const program of ['powershell', 'powershell.exe', 'PWSH', 'C:\\x\\pwsh.exe']) {
      const out = withPowerShellUtf8(program, ['-NoProfile', '-Command', 'Get-Date']);
      expect(out).toEqual(['-NoProfile', '-Command', `${POWERSHELL_UTF8_PREFIX}Get-Date`]);
    }
    expect(withPowerShellUtf8('pwsh', ['-c', 'x'])).toEqual(['-c', `${POWERSHELL_UTF8_PREFIX}x`]);
  });

  it('is idempotent and leaves other programs and -File invocations alone', () => {
    const once = withPowerShellUtf8('pwsh', ['-Command', 'x']);
    expect(withPowerShellUtf8('pwsh', once)).toEqual(once);
    expect(withPowerShellUtf8('cmd', ['/c', 'echo'])).toEqual(['/c', 'echo']);
    expect(withPowerShellUtf8('pwsh', ['-File', 'a.ps1'])).toEqual(['-File', 'a.ps1']);
    expect(withPowerShellUtf8('pwsh', ['-Command'])).toEqual(['-Command']);
  });
});

describe('shell.exec', () => {
  it('strips trailing \\r\\n per line and reports the exit code', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ stdout: ['one\r\n', 'two\r\n', 'three\n'], stderr: ['warn\r\n'], code: 3 });
    const shell = createShell(fake);
    await expect(shell.exec('cmd', ['/c', 'x'])).resolves.toEqual({
      stdout: 'one\ntwo\nthree',
      stderr: 'warn',
      code: 3,
    });
    expect(shell.tracked()).toEqual([]);
  });

  it('reproduces a possible transport failure mode: stdout is lost before registration (not GPU cause evidence)', async () => {
    const execWithStdout = (when: 'before' | 'after') => {
      const fake = createZebarFake();
      const shell = createShell({
        ...fake,
        shellSpawn(): Promise<SpawnedProcess> {
          let stdoutCallback: ((line: string) => void) | undefined;
          const emitStdout = () => stdoutCallback?.('sentinel\r\n');
          // Unlike the shared fake, this port drops events with no registered callback.
          if (when === 'before') emitStdout();
          return Promise.resolve({
            pid: 123,
            onStdout: (cb) => {
              stdoutCallback = cb;
            },
            onStderr: () => undefined,
            onExit: (cb) => {
              // Both cases exit only after callback registration has completed.
              queueMicrotask(() => {
                if (when === 'after') emitStdout();
                cb({ code: 0, signal: null });
              });
            },
          });
        },
      });
      return shell.exec('x');
    };

    await expect(execWithStdout('before')).resolves.toEqual({ stdout: '', stderr: '', code: 0 });
    await expect(execWithStdout('after')).resolves.toEqual({
      stdout: 'sentinel',
      stderr: '',
      code: 0,
    });
  });

  it('reports -1 when the child dies without an exit code', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ code: null });
    const result = await createShell(fake).exec('x');
    expect(result.code).toBe(-1);
  });

  it('applies the PowerShell UTF-8 prefix', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ code: 0 });
    await createShell(fake).exec('pwsh', ['-Command', 'echo ñ']);
    expect(fake.spawned[0]?.args).toEqual(['-Command', `${POWERSHELL_UTF8_PREFIX}echo ñ`]);
  });

  it('passes cwd through', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ code: 0 });
    await createShell(fake).exec('x', [], { cwd: 'C:\\w' });
    expect(fake.spawned[0]?.options).toEqual({ cwd: 'C:\\w' });
  });

  it('times out after 5000 ms by default, kills the child and rejects', async () => {
    vi.useFakeTimers();
    const fake = createZebarFake();
    const shell = createShell(fake);
    const result = shell.exec('ping', ['-t', 'x']);
    const assertion = expect(result).rejects.toBeInstanceOf(ShellTimeoutError);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.killed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(fake.killed).toEqual([fake.spawned[0]?.pid]);
    expect(shell.tracked()).toEqual([]);
  });

  it('honours a custom timeout', async () => {
    vi.useFakeTimers();
    const fake = createZebarFake();
    const result = createShell(fake).exec('x', [], { timeoutMs: 100 });
    const assertion = expect(result).rejects.toThrow(/100 ms/);
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
  });

  it('does not kill when the child finishes in time', async () => {
    vi.useFakeTimers();
    const fake = createZebarFake();
    fake.queueSpawn({ stdout: ['ok'], code: 0 });
    await createShell(fake).exec('x');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.killed).toEqual([]);
  });

  it('propagates spawn failures (e.g. missing privileges)', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ error: "No shell privileges found for program 'x'" });
    await expect(createShell(fake).exec('x')).rejects.toThrow(/No shell privileges/);
  });
});

describe('shell.spawn', () => {
  it('delivers lines without \\r\\n, stderr and the exit code', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const lines: string[] = [];
    const errs: string[] = [];
    const exits: (number | null)[] = [];
    const proc = await shell.spawn('x', [], {
      onLine: (l) => lines.push(l),
      onStderr: (l) => errs.push(l),
      onExit: (code) => exits.push(code),
    });
    expect(shell.tracked()).toEqual([proc.pid]);
    fake.spawned[0]?.emitStdout('a\r\n');
    fake.spawned[0]?.emitStdout('\r\n');
    fake.spawned[0]?.emitStderr('e\r\n');
    fake.spawned[0]?.exit(7);
    expect(lines).toEqual(['a', '']);
    expect(errs).toEqual(['e']);
    expect(exits).toEqual([7]);
    expect(shell.tracked()).toEqual([]);
  });

  it('works without optional handlers', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    await shell.spawn('x', [], { onLine: () => undefined });
    fake.spawned[0]?.emitStderr('x');
    fake.spawned[0]?.exit(null);
    expect(shell.tracked()).toEqual([]);
  });

  it('kill() uses the raw port kill with the pid and untracks', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const proc = await shell.spawn('x', [], { onLine: () => undefined });
    await expect(proc.kill()).resolves.toBe(true);
    expect(fake.killed).toEqual([proc.pid]);
    expect(shell.tracked()).toEqual([]);
  });

  it('kill() resolves false when the IPC fails', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const proc = await shell.spawn('x', [], { onLine: () => undefined });
    fake.failKill(true);
    await expect(proc.kill()).resolves.toBe(false);
  });

  it('write() goes through the raw port', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const proc = await shell.spawn('x', [], { onLine: () => undefined });
    await proc.write('hi\r\n');
    expect(fake.spawned[0]?.written).toEqual(['hi\r\n']);
  });

  it('rejects when the spawn fails and tracks nothing', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ error: 'boom' });
    const shell = createShell(fake);
    await expect(shell.spawn('x', [], { onLine: () => undefined })).rejects.toThrow('boom');
    expect(shell.tracked()).toEqual([]);
  });
});

describe('killAll and the unload hook', () => {
  it('killAll kills every tracked pid, even when some kills fail', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const a = await shell.spawn('a', [], { onLine: () => undefined });
    const b = await shell.spawn('b', [], { onLine: () => undefined });
    const c = await shell.spawn('c', [], { onLine: () => undefined });
    fake.failKill(true);
    await shell.killAll();
    expect(fake.killed).toEqual([a.pid, b.pid, c.pid]);
    expect(shell.tracked()).toEqual([]);
  });

  it('killAll with nothing tracked is a no-op', async () => {
    const fake = createZebarFake();
    await createShell(fake).killAll();
    expect(fake.killed).toEqual([]);
  });

  it('installUnloadHook kills on pagehide and beforeunload, and can be removed', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const target = new EventTarget();
    const remove = installUnloadHook(shell, target);
    const a = await shell.spawn('a', [], { onLine: () => undefined });
    target.dispatchEvent(new Event('pagehide'));
    expect(fake.killed).toEqual([a.pid]);
    const b = await shell.spawn('b', [], { onLine: () => undefined });
    target.dispatchEvent(new Event('beforeunload'));
    expect(fake.killed).toEqual([a.pid, b.pid]);
    remove();
    await shell.spawn('c', [], { onLine: () => undefined });
    target.dispatchEvent(new Event('pagehide'));
    expect(fake.killed).toHaveLength(2);
  });

  it('installUnloadHook defaults to window', async () => {
    const fake = createZebarFake();
    const shell = createShell(fake);
    const remove = installUnloadHook(shell);
    const a = await shell.spawn('a', [], { onLine: () => undefined });
    window.dispatchEvent(new Event('pagehide'));
    expect(fake.killed).toEqual([a.pid]);
    remove();
  });
});
