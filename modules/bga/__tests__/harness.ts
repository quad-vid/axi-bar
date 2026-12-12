// Test doubles for the BGA module: a module ctx with a local bus, and fake WebGL2 / 2D contexts.
import { vi } from 'vitest';
import { renderIcon } from '../../../core/icons/render';
import { writable, type Writable } from '../../../core/runtime/store';
import type { ModuleContext, ProviderName } from '../../../core/sdk';

export function fakeCtx(settings: Record<string, unknown> = {}, monitor: string | null = null) {
  const outputs = new Map<ProviderName, Writable<unknown>>();
  const output = (name: ProviderName): Writable<unknown> => {
    let store = outputs.get(name);
    if (!store) {
      store = writable<unknown>(null);
      outputs.set(name, store);
    }
    return store;
  };
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const emitted: { topic: string; data: unknown }[] = [];
  const tasks: (() => void | Promise<void>)[] = [];
  let settingsCb: ((v: unknown) => void) | undefined;
  const ctx = {
    monitor,
    providers: { get: (name: ProviderName) => output(name) },
    icons: { render: renderIcon },
    settings: {
      get: <T>() => settings as T,
      onChange: (cb: (v: unknown) => void) => {
        settingsCb = cb;
        return () => undefined;
      },
    },
    emit: vi.fn<ModuleContext['emit']>((topic, data) => {
      emitted.push({ topic, data });
      for (const cb of [...(listeners.get(topic) ?? [])]) cb(data);
    }),
    on: vi.fn<ModuleContext['on']>((topic, cb) => {
      const set = listeners.get(topic) ?? new Set();
      listeners.set(topic, set);
      set.add(cb);
      return () => set.delete(cb);
    }),
    schedule: vi.fn<ModuleContext['schedule']>((_ms, fn) => {
      tasks.push(fn);
      return () => undefined;
    }),
    openStage: vi.fn(),
    closeStage: vi.fn(),
    openPanel: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
  return {
    ctx,
    output,
    emitted,
    /** Delivers a bus message as if another window sent it. */
    deliver(topic: string, data: unknown) {
      for (const cb of [...(listeners.get(topic) ?? [])]) cb(data);
    },
    tick() {
      for (const task of tasks) void task();
    },
    changeSettings(value: unknown) {
      settingsCb?.(value);
    },
  };
}

/** A WebGL2 context that accepts everything: enough to drive the Renderer's control flow. */
export function fakeWebGl(options: { failCompile?: boolean } = {}): WebGL2RenderingContext {
  const calls: string[] = [];
  const handle = (): object => ({});
  const gl = new Proxy(
    {
      calls,
      getShaderParameter: () => !options.failCompile,
      getProgramParameter: (_p: unknown, pname: number) => (pname === 0x8b86 ? 2 : true),
      getActiveUniform: (_p: unknown, i: number) => ({ name: i === 0 ? 'uRes' : 'uWindows[0]' }),
      getUniformLocation: handle,
      getShaderInfoLog: () => 'ERROR: 0:1: broken',
      getProgramInfoLog: () => '',
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext: vi.fn() } : {},
      isContextLost: () => false,
      ACTIVE_UNIFORMS: 0x8b86,
    } satisfies Record<string, unknown>,
    {
      get(target: Record<string | symbol, unknown>, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string' && /^[A-Z0-9_]+$/u.test(prop)) return 1;
        return (...args: unknown[]) => {
          calls.push(String(prop));
          void args;
          return handle();
        };
      },
    },
  );
  return gl as unknown as WebGL2RenderingContext;
}

/** A 2D context recording what is drawn. */
export function fake2d(): CanvasRenderingContext2D & { texts: string[] } {
  const texts: string[] = [];
  const base: Record<string | symbol, unknown> = { texts };
  const ctx = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'fillText') return (text: string) => texts.push(text);
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 10 });
      return () => undefined;
    },
    set(target, prop, value: unknown) {
      target[prop] = value;
      return true;
    },
  });
  return ctx as unknown as CanvasRenderingContext2D & { texts: string[] };
}

/** Makes every canvas hand out the fake contexts. */
export function stubCanvas(gl: WebGL2RenderingContext | null = fakeWebGl()) {
  const contexts: ReturnType<typeof fake2d>[] = [];
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    if (kind === 'webgl2') return gl;
    if (kind === '2d') {
      const c = fake2d();
      contexts.push(c);
      return c;
    }
    return null;
  });
  return { spy, contexts };
}
