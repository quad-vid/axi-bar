import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegistryEntry } from '../registry/registry';
import { minimal } from '../sdk/manifest.fixtures';
import type { ModuleContext, UiModule } from '../sdk/types';
import { HOST_RETRY_DELAYS_MS, MOUNT_TIMEOUT_MS, createModuleHost, type HostState } from './host';

const entry: RegistryEntry = {
  id: 'sample',
  manifest: minimal('ui', 'sample'),
  status: 'resolved',
  baseUrl: '../modules/sample/',
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const fakeCtx = {} as ModuleContext;

beforeEach(() => {
  vi.useFakeTimers();
  Object.values(log).forEach((f) => f.mockClear());
});
afterEach(() => {
  vi.useRealTimers();
});

interface Harness {
  el: HTMLElement;
  states: HostState[];
  dispose: ReturnType<typeof vi.fn>;
  host: ReturnType<typeof createModuleHost>;
  load: ReturnType<typeof vi.fn<() => Promise<UiModule>>>;
}

function harness(loads: (() => Promise<UiModule>)[] | (() => Promise<UiModule>)): Harness {
  const queue = Array.isArray(loads) ? [...loads] : null;
  const load = vi.fn((): Promise<UiModule> => {
    if (!queue) return (loads as () => Promise<UiModule>)();
    const next = queue.shift() ?? queue[0];
    return next ? next() : Promise.reject(new Error('no more'));
  });
  const dispose = vi.fn();
  const host = createModuleHost({
    entry,
    load,
    createContext: () => ({ ctx: fakeCtx, dispose, settings: undefined as never }),
    log,
  });
  const states: HostState[] = [];
  host.state.subscribe((s) => states.push(s));
  return { el: document.createElement('div'), states, dispose, host, load };
}

const ok =
  (mount: UiModule['mount'] = () => undefined, unmount?: () => void) =>
  () =>
    Promise.resolve<UiModule>({ mount, ...(unmount ? { unmount } : {}) });

describe('createModuleHost', () => {
  it('starts loading, mounts with el and ctx, then becomes active', async () => {
    const mount = vi.fn();
    const h = harness(ok(mount));
    expect(h.states.at(-1)?.status).toBe('loading');
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(mount).toHaveBeenCalledWith(h.el, fakeCtx);
    expect(h.states.at(-1)).toMatchObject({ status: 'active' });
  });

  it('supports async mount', async () => {
    const h = harness(ok(() => new Promise((r) => setTimeout(r, 500))));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.states.at(-1)?.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(500);
    expect(h.states.at(-1)?.status).toBe('active');
  });

  it('a mount that throws → failed, with reason, tooltip and a log line', async () => {
    const h = harness(
      ok(() => {
        throw new Error('kaboom');
      }),
    );
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    const state = h.states.at(-1)!;
    expect(state.status).toBe('failed');
    expect(state.reason).toBe('kaboom');
    expect(state.tooltip).toBe('sample failed · kaboom · retry in 5 s');
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('kaboom'));
    expect(h.dispose).toHaveBeenCalledTimes(1);
  });

  it('a mount rejecting asynchronously also fails', async () => {
    const h = harness(ok(() => Promise.reject(new Error('late'))));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.states.at(-1)).toMatchObject({ status: 'failed', reason: 'late' });
  });

  it('a non-Error throw is stringified', async () => {
    const h = harness(
      ok(() => {
        throw 'plain' as unknown as Error;
      }),
    );
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.states.at(-1)?.reason).toBe('plain');
  });

  it('an import failure fails the module', async () => {
    const h = harness(() => Promise.reject(new Error('cannot import')));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.states.at(-1)).toMatchObject({ status: 'failed', reason: 'cannot import' });
  });

  it('a mount slower than 2 s fails with a timeout', async () => {
    const h = harness(ok(() => new Promise(() => undefined)));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(MOUNT_TIMEOUT_MS - 10);
    expect(h.states.at(-1)?.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(20);
    expect(h.states.at(-1)).toMatchObject({
      status: 'failed',
      reason: `mount timed out after ${String(MOUNT_TIMEOUT_MS)} ms`,
    });
  });

  it('a late mount resolution after the timeout is discarded and unmounted', async () => {
    const unmount = vi.fn();
    let finish!: () => void;
    const h = harness(ok(() => new Promise<void>((r) => (finish = r)), unmount));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(MOUNT_TIMEOUT_MS + 10);
    expect(h.states.at(-1)?.status).toBe('failed');
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.states.at(-1)?.status).toBe('failed');
    expect(unmount).toHaveBeenCalled();
  });

  it('retries with backoff 5 s, 30 s, 2 min, then every 2 min; success resets', async () => {
    expect(HOST_RETRY_DELAYS_MS).toEqual([5000, 30_000, 120_000]);
    const fail = () => Promise.reject(new Error('nope'));
    const h = harness([fail, fail, fail, fail, ok()]);
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(h.load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.load).toHaveBeenCalledTimes(2);
    expect(h.states.at(-1)?.tooltip).toContain('retry in 30 s');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.load).toHaveBeenCalledTimes(3);
    expect(h.states.at(-1)?.tooltip).toContain('retry in 120 s');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.load).toHaveBeenCalledTimes(4);
    expect(h.states.at(-1)?.tooltip).toContain('retry in 120 s');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.load).toHaveBeenCalledTimes(5);
    expect(h.states.at(-1)?.status).toBe('active');
    expect(h.dispose).toHaveBeenCalledTimes(4);
  });

  it('clears the element before retrying', async () => {
    const h = harness([
      ok((el) => {
        el.append(document.createElement('i'));
        throw new Error('x');
      }),
      ok(),
    ]);
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.el.childElementCount).toBe(0);
  });

  it('destroy unmounts, disposes the context and cancels pending retries', async () => {
    const unmount = vi.fn();
    const h = harness(ok(undefined, unmount));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    h.host.destroy();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(h.dispose).toHaveBeenCalledTimes(1);
    h.host.destroy();
    expect(unmount).toHaveBeenCalledTimes(1);

    const failing = harness(() => Promise.reject(new Error('x')));
    failing.host.start(failing.el);
    await vi.advanceTimersByTimeAsync(0);
    failing.host.destroy();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(failing.load).toHaveBeenCalledTimes(1);
  });

  it('destroy during loading discards the pending mount result', async () => {
    const unmount = vi.fn();
    let finish!: () => void;
    const h = harness(ok(() => new Promise<void>((r) => (finish = r)), unmount));
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    h.host.destroy();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.states.at(-1)?.status).not.toBe('active');
    expect(unmount).toHaveBeenCalled();
  });

  it('an unmount that throws does not break destroy', async () => {
    const h = harness(
      ok(undefined, () => {
        throw new Error('bad unmount');
      }),
    );
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(() => h.host.destroy()).not.toThrow();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('bad unmount'));
  });

  it('start is idempotent', async () => {
    const h = harness(ok());
    h.host.start(h.el);
    h.host.start(h.el);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.load).toHaveBeenCalledTimes(1);
  });
});
