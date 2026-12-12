import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from '../bus/bus';
import { createChannelHub, type ChannelHub } from '../bus/channel.fake';
import type { Manifest } from '../sdk/types';
import { CORE_DEFAULTS, normalizeDocument } from './document';
import { createSettingsService } from './service';

type M = Pick<Manifest, 'id' | 'version' | 'settings'>;

const MIRROR_KEY = 'axi-bar:settings';
const TOPIC = 'axi:settings:changed';

const quota: M = {
  id: 'quota',
  version: '0.2.0',
  settings: {
    type: 'object',
    properties: {
      baseUrl: { type: 'string', default: 'http://127.0.0.1:8317' },
      refreshSeconds: { type: 'integer', minimum: 10, maximum: 600, default: 120 },
    },
  },
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const freshDoc = (manifests: M[] = [quota]): unknown => normalizeDocument(null, manifests).doc;

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (e: Error) => void;
}
function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMirror(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(MIRROR_KEY, initial);
  return {
    data,
    storage: {
      getItem: (k: string): string | null => data.get(k) ?? null,
      setItem: (k: string, v: string): void => {
        data.set(k, v);
      },
    } satisfies Pick<Storage, 'getItem' | 'setItem'>,
  };
}

const open: Bus[] = [];
const services: { dispose(): void }[] = [];

afterEach(() => {
  for (const s of services.splice(0)) s.dispose();
  for (const b of open.splice(0)) b.close();
});

function makeBus(hub: ChannelHub, from: string): Bus {
  const bus = createBus({ from, channelFactory: hub.factory });
  open.push(bus);
  return bus;
}

interface EnvOptions {
  hub?: ChannelHub;
  from?: string;
  file?: { current: unknown };
  mirror?: string;
  manifests?: M[];
  lock?: (name: string, fn: () => Promise<void>) => Promise<void>;
  gateWrites?: boolean;
}

function setup(opts: EnvOptions = {}) {
  const hub = opts.hub ?? createChannelHub();
  const bus = makeBus(hub, opts.from ?? 'win-a');
  const file = opts.file ?? { current: null as unknown };
  const mirror = makeMirror(opts.mirror);
  const log = {
    info: vi.fn<(m: string) => void>(),
    warn: vi.fn<(m: string) => void>(),
    error: vi.fn<(m: string) => void>(),
  };
  const readFile = vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve(file.current === null ? null : structuredClone(file.current)),
  );
  const writes: unknown[] = [];
  const gates: Deferred[] = [];
  const writeFile = vi.fn<(doc: unknown) => Promise<void>>(async (doc) => {
    writes.push(structuredClone(doc));
    if (opts.gateWrites) {
      const gate = deferred();
      gates.push(gate);
      await gate.promise;
    }
    file.current = structuredClone(doc);
  });
  const service = createSettingsService({
    manifests: opts.manifests ?? [quota],
    readFile,
    writeFile: (doc) => writeFile(doc),
    mirror: mirror.storage,
    bus,
    ...(opts.lock ? { lock: opts.lock } : {}),
    log,
  });
  services.push(service);
  return { hub, bus, file, mirror, log, readFile, writeFile, writes, gates, service };
}

describe('createSettingsService: startup from mirror', () => {
  it('serves defaults synchronously when there is no mirror', () => {
    const { service } = setup();
    expect(service.core()).toEqual(CORE_DEFAULTS);
    expect(service.module('quota').get()).toEqual({
      baseUrl: 'http://127.0.0.1:8317',
      refreshSeconds: 120,
    });
  });

  it('reads the mirror synchronously, before load()', () => {
    const doc = normalizeDocument(
      {
        schemaVersion: 1,
        core: { ...CORE_DEFAULTS, theme: 'dark', height: 40 },
        modules: { quota: { _version: '0.2.0', baseUrl: 'http://mirror' } },
      },
      [quota],
    ).doc;
    const { service, readFile } = setup({ mirror: JSON.stringify(doc) });
    expect(service.core().theme).toBe('dark');
    expect(service.core().height).toBe(40);
    expect(service.module('quota').get<{ baseUrl: string }>().baseUrl).toBe('http://mirror');
    expect(readFile).not.toHaveBeenCalled();
  });

  it.each(['not json{', '42', 'null', '{"schemaVersion":7}'])(
    'falls back to defaults for junk mirror %s without throwing',
    (junk) => {
      const { service } = setup({ mirror: junk });
      expect(service.core()).toEqual(CORE_DEFAULTS);
    },
  );

  it('normalizes the mirror content', () => {
    const { service } = setup({
      mirror: JSON.stringify({
        schemaVersion: 1,
        core: { ...CORE_DEFAULTS, height: 'x', sidebar: { width: 9999 } },
        modules: {},
      }),
    });
    expect(service.core().height).toBe(32);
    expect(service.core().sidebar.width).toBe(560);
  });
});

describe('createSettingsService: load()', () => {
  it('writes defaults once when the file is missing', async () => {
    const { service, writeFile, writes, mirror } = setup();
    await service.load();
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writes[0]).toEqual(freshDoc());
    expect(service.core()).toEqual(CORE_DEFAULTS);
    expect(JSON.parse(mirror.data.get(MIRROR_KEY) ?? 'null')).toEqual(freshDoc());
  });

  it('does not write a clean, current file', async () => {
    const file = { current: freshDoc() };
    const { service, writeFile, log } = setup({ file });
    await service.load();
    expect(writeFile).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('adopts file contents and refreshes the mirror', async () => {
    const file = {
      current: normalizeDocument(
        { schemaVersion: 1, core: { ...CORE_DEFAULTS, theme: 'light' }, modules: {} },
        [quota],
      ).doc,
    };
    const { service, mirror, writeFile } = setup({ file });
    await service.load();
    expect(service.core().theme).toBe('light');
    expect(
      (JSON.parse(mirror.data.get(MIRROR_KEY) ?? 'null') as { core: { theme: string } }).core.theme,
    ).toBe('light');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('writes the normalized doc once and logs migrated ids when versions differ', async () => {
    const file = {
      current: {
        schemaVersion: 1,
        core: CORE_DEFAULTS,
        modules: { quota: { _version: '0.1.0', baseUrl: 'http://old', gone: 1 } },
      },
    };
    const { service, writeFile, writes, log } = setup({ file });
    await service.load();
    expect(writeFile).toHaveBeenCalledTimes(1);
    const written = writes[0] as { modules: { quota: Record<string, unknown> } };
    expect(written.modules.quota).toEqual({
      _version: '0.2.0',
      baseUrl: 'http://old',
      refreshSeconds: 120,
    });
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]?.[0]).toContain('quota');
    expect(service.module('quota').get()).toEqual({
      baseUrl: 'http://old',
      refreshSeconds: 120,
    });
  });

  it('writes the repaired doc once when the file had invalid values', async () => {
    const file = {
      current: { schemaVersion: 1, core: { ...CORE_DEFAULTS, height: 'x' }, modules: {} },
    };
    const { service, writeFile, writes } = setup({ file, manifests: [] });
    await service.load();
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect((writes[0] as { core: { height: number } }).core.height).toBe(32);
    expect(service.core().height).toBe(32);
  });

  it('notifies listeners only if values changed', async () => {
    const file = { current: freshDoc() };
    const { service } = setup({ file });
    const onCore = vi.fn<(c: unknown) => void>();
    const onModule = vi.fn<(v: unknown) => void>();
    service.onCoreChange(onCore);
    service.module('quota').onChange(onModule);
    await service.load();
    expect(onCore).not.toHaveBeenCalled();
    expect(onModule).not.toHaveBeenCalled();

    file.current = normalizeDocument(
      {
        schemaVersion: 1,
        core: { ...CORE_DEFAULTS, theme: 'light' },
        modules: { quota: { _version: '0.2.0', refreshSeconds: 200 } },
      },
      [quota],
    ).doc;
    await service.load();
    expect(onCore).toHaveBeenCalledTimes(1);
    expect(onModule).toHaveBeenCalledTimes(1);
    expect((onCore.mock.calls[0]?.[0] as { theme: string }).theme).toBe('light');
  });
});

describe('createSettingsService: updateCore', () => {
  it('applies the mutation, persists, updates mirror and notifies', async () => {
    const { service, writes, mirror } = setup();
    await service.load();
    const onCore = vi.fn<(c: unknown) => void>();
    service.onCoreChange(onCore);
    writes.length = 0;

    await service.updateCore((c) => {
      c.theme = 'dark';
      c.sidebar.sections.hidden.push('quota');
    });

    expect(service.core().theme).toBe('dark');
    expect(service.core().sidebar.sections.hidden).toEqual(['quota']);
    expect(writes).toHaveLength(1);
    expect((writes[0] as { core: { theme: string } }).core.theme).toBe('dark');
    expect(
      (JSON.parse(mirror.data.get(MIRROR_KEY) ?? 'null') as { core: { theme: string } }).core.theme,
    ).toBe('dark');
    expect(onCore).toHaveBeenCalled();
    expect((onCore.mock.calls.at(-1)?.[0] as { theme: string }).theme).toBe('dark');
  });

  it('normalizes the mutated core before persisting', async () => {
    const { service, writes } = setup();
    await service.load();
    writes.length = 0;
    await service.updateCore((c) => {
      c.sidebar.width = 9999;
    });
    expect(service.core().sidebar.width).toBe(560);
    expect((writes[0] as { core: { sidebar: { width: number } } }).core.sidebar.width).toBe(560);
  });

  it('unsubscribes onCoreChange listeners', async () => {
    const { service } = setup();
    await service.load();
    const cb = vi.fn<(c: unknown) => void>();
    const off = service.onCoreChange(cb);
    off();
    await service.updateCore((c) => {
      c.theme = 'dark';
    });
    expect(cb).not.toHaveBeenCalled();
  });

  it('core() returns deep copies', async () => {
    const { service } = setup();
    await service.load();
    const copy = service.core();
    copy.theme = 'hacked';
    copy.sidebar.sections.order.push('x');
    expect(service.core().theme).toBe('aurora');
    expect(service.core().sidebar.sections.order).toEqual([]);
  });

  it('serializes concurrent updates: two writes in call order, the second with both changes', async () => {
    const { service, writes, gates } = setup({ gateWrites: true });
    const loading = service.load();
    await vi.waitFor(() => {
      expect(gates).toHaveLength(1);
    });
    gates[0]?.resolve();
    await loading;
    writes.length = 0;
    gates.length = 0;

    const p1 = service.updateCore((c) => {
      c.theme = 'dark';
    });
    const p2 = service.updateCore((c) => {
      c.height = 48;
    });

    await vi.waitFor(() => {
      expect(gates).toHaveLength(1);
    });
    await flush();
    // second write must not start while the first is in flight
    expect(writes).toHaveLength(1);
    gates[0]?.resolve();
    await vi.waitFor(() => {
      expect(gates).toHaveLength(2);
    });
    gates[1]?.resolve();
    await Promise.all([p1, p2]);

    expect(writes).toHaveLength(2);
    const [first, second] = writes as { core: { theme: string; height: number } }[];
    expect(first?.core.theme).toBe('dark');
    expect(second?.core).toMatchObject({ theme: 'dark', height: 48 });
  });

  it('runs every write through lock("axi-bar-settings", fn)', async () => {
    const lock = vi.fn<(name: string, fn: () => Promise<void>) => Promise<void>>((_name, fn) =>
      fn(),
    );
    const { service, writes } = setup({ lock });
    await service.load();
    lock.mockClear();
    writes.length = 0;
    await service.updateCore((c) => {
      c.theme = 'dark';
    });
    expect(lock).toHaveBeenCalledTimes(1);
    expect(lock.mock.calls[0]?.[0]).toBe('axi-bar-settings');
    expect(writes).toHaveLength(1);
  });

  it('works without a lock dependency', async () => {
    const { service, writes } = setup();
    await service.load();
    writes.length = 0;
    await service.updateCore((c) => {
      c.theme = 'dark';
    });
    expect(writes).toHaveLength(1);
  });

  it('posts axi:settings:changed with an incrementing rev after each write', async () => {
    const { service, hub } = setup();
    const other = makeBus(hub, 'win-b');
    const seen: unknown[] = [];
    other.on(TOPIC, (data) => seen.push(data));

    await service.updateCore((c) => {
      c.theme = 'dark';
    });
    await service.updateCore((c) => {
      c.theme = 'light';
    });
    await flush();

    expect(seen).toHaveLength(2);
    const [r1, r2] = seen as { rev: number }[];
    expect(typeof r1?.rev).toBe('number');
    expect(r2?.rev).toBe((r1?.rev ?? 0) + 1);
  });

  it('does not post when the write fails', async () => {
    const { service, hub, writeFile } = setup();
    const other = makeBus(hub, 'win-b');
    const seen: unknown[] = [];
    other.on(TOPIC, (data) => seen.push(data));
    writeFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(
      service.updateCore((c) => {
        c.theme = 'dark';
      }),
    ).rejects.toThrow('disk full');
    await flush();
    expect(seen).toEqual([]);
  });

  it('on write failure: logs, rolls back to last persisted, notifies and rejects', async () => {
    const { service, writeFile, log, mirror } = setup();
    await service.load();
    const before = mirror.data.get(MIRROR_KEY);
    const cb = vi.fn<(c: unknown) => void>();
    service.onCoreChange(cb);
    writeFile.mockRejectedValueOnce(new Error('disk full'));

    await expect(
      service.updateCore((c) => {
        c.theme = 'dark';
      }),
    ).rejects.toThrow('disk full');

    expect(log.error).toHaveBeenCalled();
    expect(service.core().theme).toBe('aurora');
    expect(cb).toHaveBeenCalled();
    expect((cb.mock.calls.at(-1)?.[0] as { theme: string }).theme).toBe('aurora');
    expect(mirror.data.get(MIRROR_KEY)).toBe(before);
  });
});

describe('createSettingsService: module(id)', () => {
  it('get() returns deep copies', async () => {
    const { service } = setup();
    await service.load();
    const store = service.module('quota');
    const copy = store.get<Record<string, unknown>>();
    copy.baseUrl = 'hacked';
    expect(store.get<Record<string, unknown>>().baseUrl).toBe('http://127.0.0.1:8317');
  });

  it('set() normalizes against the schema, persists and notifies', async () => {
    const { service, writes } = setup();
    await service.load();
    writes.length = 0;
    const store = service.module('quota');
    const cb = vi.fn<(v: unknown) => void>();
    store.onChange(cb);

    store.set({ baseUrl: 'http://new', refreshSeconds: 'bad', extra: 1 });

    expect(store.get()).toEqual({ baseUrl: 'http://new', refreshSeconds: 120 });
    expect(cb).toHaveBeenCalledWith({ baseUrl: 'http://new', refreshSeconds: 120 });
    await vi.waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect((writes[0] as { modules: { quota: unknown } }).modules.quota).toEqual({
      _version: '0.2.0',
      baseUrl: 'http://new',
      refreshSeconds: 120,
    });
  });

  it('set() keeps other modules and core intact', async () => {
    const file = {
      current: {
        schemaVersion: 1,
        core: { ...CORE_DEFAULTS, theme: 'light' },
        modules: { quota: { _version: '0.2.0' }, orphan: { _version: '1.0.0', k: 1 } },
      },
    };
    const { service, writes } = setup({ file });
    await service.load();
    writes.length = 0;
    service.module('quota').set({ refreshSeconds: 30 });
    await vi.waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    const doc = writes[0] as { core: { theme: string }; modules: Record<string, unknown> };
    expect(doc.core.theme).toBe('light');
    expect(doc.modules.orphan).toEqual({ _version: '1.0.0', k: 1 });
  });

  it('onChange unsubscribes', async () => {
    const { service } = setup();
    await service.load();
    const store = service.module('quota');
    const cb = vi.fn<(v: unknown) => void>();
    const off = store.onChange(cb);
    off();
    store.set({ refreshSeconds: 30 });
    expect(cb).not.toHaveBeenCalled();
  });

  it('on write failure rolls back, logs and does not leave an unhandled rejection', async () => {
    const { service, writeFile, log } = setup();
    await service.load();
    const store = service.module('quota');
    const cb = vi.fn<(v: unknown) => void>();
    store.onChange(cb);
    writeFile.mockRejectedValueOnce(new Error('disk full'));

    store.set({ refreshSeconds: 30 });
    await vi.waitFor(() => {
      expect(log.error).toHaveBeenCalled();
    });
    await flush();

    expect(store.get<{ refreshSeconds: number }>().refreshSeconds).toBe(120);
    expect((cb.mock.calls.at(-1)?.[0] as { refreshSeconds: number }).refreshSeconds).toBe(120);
  });

  it('shares the write queue with updateCore (ordered writes)', async () => {
    const { service, writes } = setup();
    await service.load();
    writes.length = 0;
    service.module('quota').set({ refreshSeconds: 30 });
    await service.updateCore((c) => {
      c.theme = 'dark';
    });
    expect(writes).toHaveLength(2);
    const last = writes[1] as {
      core: { theme: string };
      modules: { quota: { refreshSeconds: number } };
    };
    expect(last.core.theme).toBe('dark');
    expect(last.modules.quota.refreshSeconds).toBe(30);
  });
});

describe('createSettingsService: cross-window sync', () => {
  function twoWindows() {
    const hub = createChannelHub();
    const file = { current: null as unknown };
    const a = setup({ hub, from: 'win-a', file });
    const b = setup({ hub, from: 'win-b', file });
    return { hub, file, a, b };
  }

  it('re-reads the file and notifies listeners when another window changes settings', async () => {
    const { a, b } = twoWindows();
    await a.service.load();
    await b.service.load();
    const onCore = vi.fn<(c: unknown) => void>();
    const onModule = vi.fn<(v: unknown) => void>();
    b.service.onCoreChange(onCore);
    b.service.module('quota').onChange(onModule);
    b.readFile.mockClear();

    await a.service.updateCore((c) => {
      c.theme = 'dark';
    });
    await flush();
    await vi.waitFor(() => {
      expect(b.service.core().theme).toBe('dark');
    });

    expect(b.readFile).toHaveBeenCalledTimes(1);
    expect(onCore).toHaveBeenCalledTimes(1);
    expect((onCore.mock.calls[0]?.[0] as { theme: string }).theme).toBe('dark');
    // module values did not change → module listener untouched
    expect(onModule).not.toHaveBeenCalled();
  });

  it('notifies module listeners when a module value changed elsewhere', async () => {
    const { a, b } = twoWindows();
    await a.service.load();
    await b.service.load();
    const onModule = vi.fn<(v: unknown) => void>();
    b.service.module('quota').onChange(onModule);

    a.service.module('quota').set({ refreshSeconds: 45 });
    await vi.waitFor(() => {
      expect(onModule).toHaveBeenCalledTimes(1);
    });
    expect(b.service.module('quota').get<{ refreshSeconds: number }>().refreshSeconds).toBe(45);
  });

  it('refreshes the mirror after a remote change', async () => {
    const { a, b } = twoWindows();
    await a.service.load();
    await b.service.load();
    await a.service.updateCore((c) => {
      c.theme = 'dark';
    });
    await vi.waitFor(() => {
      expect(
        (JSON.parse(b.mirror.data.get(MIRROR_KEY) ?? 'null') as { core: { theme: string } }).core
          .theme,
      ).toBe('dark');
    });
  });

  it('does not notify when the re-read values are identical', async () => {
    const { hub, a } = twoWindows();
    await a.service.load();
    const cb = vi.fn<(c: unknown) => void>();
    a.service.onCoreChange(cb);
    const other = makeBus(hub, 'win-c');
    a.readFile.mockClear();
    other.emit(TOPIC, { rev: 99 });
    await flush();
    await vi.waitFor(() => {
      expect(a.readFile).toHaveBeenCalledTimes(1);
    });
    expect(cb).not.toHaveBeenCalled();
  });

  it('does not re-read on its own posts', async () => {
    const { a } = twoWindows();
    await a.service.load();
    a.readFile.mockClear();
    await a.service.updateCore((c) => {
      c.theme = 'dark';
    });
    await flush();
    expect(a.readFile).not.toHaveBeenCalled();
  });

  it('stops reacting to the bus after dispose()', async () => {
    const { hub, b } = twoWindows();
    await b.service.load();
    const cb = vi.fn<(c: unknown) => void>();
    b.service.onCoreChange(cb);
    b.service.dispose();
    b.readFile.mockClear();
    const other = makeBus(hub, 'win-c');
    other.emit(TOPIC, { rev: 1 });
    await flush();
    expect(b.readFile).not.toHaveBeenCalled();
    expect(cb).not.toHaveBeenCalled();
  });
});
