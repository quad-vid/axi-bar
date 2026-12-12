import { describe, expect, it, vi } from 'vitest';
import { createShell, type ExecOutput } from '../runtime/shell';
import { createZebarFake } from '../runtime/zebar.fake';
import { createSecretStore } from './store';

const PREFIX = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
const SCRIPT = 'C:\\fake\\axi-bar\\bin\\axi.ps1';
const out = (code: number, stdout = ''): ExecOutput => ({ code, stdout, stderr: '' });

function setup() {
  const exec =
    vi.fn<
      (program: string, args?: readonly string[], o?: { timeoutMs?: number }) => Promise<ExecOutput>
    >();
  const log = { warn: vi.fn<(m: string) => void>() };
  const store = createSecretStore({ shell: { exec }, packDir: () => 'C:\\fake\\axi-bar', log });
  return { exec, log, store };
}

describe('secret store', () => {
  it('sends the exact `secret get` args with a long timeout and passes -File untouched by the shell', async () => {
    const fake = createZebarFake();
    fake.queueSpawn({ stdout: [' k ey'], code: 0 });
    const store = createSecretStore({
      shell: createShell(fake),
      packDir: () => fake.packDir(),
      log: { warn: vi.fn() },
    });
    await expect(store.get('cpa-management-key')).resolves.toEqual({ ok: true, value: ' k ey' });
    const spawned = fake.spawned[0];
    expect(spawned?.program).toBe('powershell');
    expect(spawned?.args).toEqual([...PREFIX, SCRIPT, 'secret', 'get', 'cpa-management-key']);
  });

  it('uses a 15000 ms timeout', async () => {
    const { exec, store } = setup();
    exec.mockResolvedValue(out(0, 'v'));
    await store.get('a');
    expect(exec).toHaveBeenCalledWith('powershell', [...PREFIX, SCRIPT, 'secret', 'get', 'a'], {
      timeoutMs: 15000,
    });
  });

  it('caches after the first read', async () => {
    const { exec, store } = setup();
    exec.mockResolvedValue(out(0, 'v1'));
    await store.get('a');
    await expect(store.get('a')).resolves.toEqual({ ok: true, value: 'v1' });
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight read between concurrent callers', async () => {
    const { exec, store } = setup();
    let resolve!: (o: ExecOutput) => void;
    exec.mockReturnValue(new Promise((r) => (resolve = r)));
    const [p1, p2] = [store.get('a'), store.get('a')];
    resolve(out(0, 'v'));
    expect(await p1).toEqual(await p2);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('exit 3 is a typed secret_missing result and is not cached', async () => {
    const { exec, store } = setup();
    exec.mockResolvedValueOnce(out(3)).mockResolvedValueOnce(out(0, 'now'));
    await expect(store.get('a')).resolves.toEqual({ ok: false, error: 'secret_missing' });
    await expect(store.get('a')).resolves.toEqual({ ok: true, value: 'now' });
  });

  it('runtime failures and timeouts become secret_unavailable, without leaking output', async () => {
    const { exec, store, log } = setup();
    exec.mockResolvedValueOnce({ code: 1, stdout: 'TOPSECRET', stderr: 'TOPSECRET' });
    await expect(store.get('a')).resolves.toEqual({ ok: false, error: 'secret_unavailable' });
    exec.mockRejectedValueOnce(new Error('powershell timed out after 15000 ms'));
    await expect(store.get('a')).resolves.toEqual({ ok: false, error: 'secret_unavailable' });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('TOPSECRET');
  });

  it('invalidate forces a re-read, and a read that started before it cannot repopulate the cache', async () => {
    const { exec, store } = setup();
    exec.mockResolvedValueOnce(out(0, 'old')).mockResolvedValueOnce(out(0, 'new'));
    await store.get('a');
    store.invalidate('a');
    await expect(store.get('a')).resolves.toEqual({ ok: true, value: 'new' });

    let resolveStale!: (o: ExecOutput) => void;
    exec.mockReturnValueOnce(new Promise((r) => (resolveStale = r)));
    store.invalidate('b');
    const stale = store.get('b');
    store.invalidate('b');
    resolveStale(out(0, 'stale'));
    await stale;
    exec.mockResolvedValueOnce(out(0, 'fresh'));
    await expect(store.get('b')).resolves.toEqual({ ok: true, value: 'fresh' });
  });

  it('status sends the exact args, never caches and never returns the value', async () => {
    const { exec, store } = setup();
    exec.mockResolvedValue(out(0, 'present\n'));
    await expect(store.status('a')).resolves.toBe('present');
    expect(exec.mock.calls[0]?.[1]).toEqual([...PREFIX, SCRIPT, 'secret', 'status', 'a']);
    exec.mockResolvedValueOnce(out(0, 'absent\n'));
    await expect(store.status('a')).resolves.toBe('absent');
    exec.mockResolvedValueOnce(out(1));
    await expect(store.status('a')).resolves.toBe('unavailable');
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('rejects names that break the helper contract without running anything', async () => {
    const { exec, store } = setup();
    await expect(store.get('A b; x')).resolves.toEqual({ ok: false, error: 'secret_missing' });
    await expect(store.status('../x')).resolves.toBe('absent');
    expect(exec).not.toHaveBeenCalled();
  });
});
