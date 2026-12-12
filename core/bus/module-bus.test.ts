import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBus, type Bus } from './bus';
import { createChannelHub } from './channel.fake';
import { createModuleBus } from './module-bus';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const buses: Bus[] = [];
afterEach(() => {
  for (const bus of buses.splice(0)) bus.close();
});

function setup() {
  const hub = createChannelHub();
  const log = { warn: vi.fn<(m: string) => void>(), error: vi.fn<(m: string) => void>() };
  const core = createBus({ from: 'win-a', channelFactory: hub.factory, log });
  const observer = createBus({ from: 'win-b', channelFactory: hub.factory, log });
  buses.push(core, observer);
  return { hub, core, observer };
}

describe('createModuleBus emit', () => {
  it("prefixes own topics with the module id: emit('x') → 'power-net:x'", async () => {
    const { core, observer } = setup();
    const seen = vi.fn();
    observer.on('power-net:x', seen);
    const mod = createModuleBus(core, 'power-net');
    mod.emit('x', { a: 1 });
    await flush();
    expect(seen.mock.calls).toEqual([[{ a: 1 }, { from: 'win-a' }]]);
  });

  it('does not emit the unprefixed topic', async () => {
    const { core, observer } = setup();
    const seen = vi.fn();
    observer.on('x', seen);
    createModuleBus(core, 'power-net').emit('x', 1);
    await flush();
    expect(seen).not.toHaveBeenCalled();
  });

  it.each(['a', '0', 'a.b', 'a_b', 'a-b', 'a'.padEnd(64, 'b'), 'sidebar.close'])(
    'accepts valid own topic %s',
    (topic) => {
      const mod = createModuleBus(setup().core, 'power-net');
      expect(() => {
        mod.emit(topic, 1);
      }).not.toThrow();
    },
  );

  it.each([
    '',
    'A',
    'Upper',
    '.dot',
    '-dash',
    '_under',
    'a b',
    'a:b',
    'axi:sidebar:close',
    'a/b',
    'a'.padEnd(65, 'b'),
  ])('rejects invalid own topic %j with an error mentioning it', (topic) => {
    const { core, hub } = setup();
    const mod = createModuleBus(core, 'power-net');
    expect(() => {
      mod.emit(topic, 1);
    }).toThrow(topic === '' ? Error : new RegExp(topic.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
    expect(hub.posted).toHaveLength(0);
  });

  it('cannot emit reserved axi: topics', () => {
    const { core, hub } = setup();
    const mod = createModuleBus(core, 'power-net');
    expect(() => {
      mod.emit('axi:sidebar:close', 1);
    }).toThrow(/axi:sidebar:close/);
    expect(hub.posted).toHaveLength(0);
  });
});

describe('createModuleBus on', () => {
  it("on('x') subscribes to the module's own prefixed topic (cross-window)", async () => {
    const { core, observer } = setup();
    const mod = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    mod.on('x', cb);
    observer.emit('power-net:x', 'v');
    await flush();
    expect(cb.mock.calls).toEqual([['v']]);
  });

  it('receives its own emits locally, data only (no meta)', () => {
    const { core } = setup();
    const mod = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    mod.on('x', cb);
    mod.emit('x', 7);
    expect(cb.mock.calls).toEqual([[7]]);
  });

  it("on('other-mod:x') subscribes to another module's topic", async () => {
    const { core, observer } = setup();
    const mod = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    mod.on('quota:updated', cb);
    observer.emit('quota:updated', { pct: 5 });
    observer.emit('power-net:updated', 'not-this');
    await flush();
    expect(cb.mock.calls).toEqual([[{ pct: 5 }]]);
  });

  it('can listen to a peer module bus end to end', async () => {
    const { core, observer } = setup();
    const quota = createModuleBus(observer, 'quota');
    const power = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    power.on('quota:low', cb);
    quota.emit('low', true);
    await flush();
    expect(cb.mock.calls).toEqual([[true]]);
  });

  it('on returns an unsubscribe', async () => {
    const { core, observer } = setup();
    const mod = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    const off = mod.on('x', cb);
    off();
    observer.emit('power-net:x', 1);
    await flush();
    expect(cb).not.toHaveBeenCalled();
  });

  it.each([
    '',
    'A',
    'a:b:c',
    ':x',
    'quota:',
    'Quota:x',
    '1quota:x',
    'quota:X',
    'quota:.x',
    'quota:a b',
    'a'.padEnd(33, 'b') + ':x',
    'quota:' + 'a'.padEnd(65, 'b'),
  ])('rejects invalid subscription topic %j', (topic) => {
    const mod = createModuleBus(setup().core, 'power-net');
    expect(() => mod.on(topic, vi.fn())).toThrow(Error);
  });

  it('error for an invalid topic mentions it', () => {
    const mod = createModuleBus(setup().core, 'power-net');
    expect(() => mod.on('quota:A B', vi.fn())).toThrow(/quota:A B/);
  });

  it('rejects listening to reserved axi: topics', () => {
    const { core } = setup();
    const mod = createModuleBus(core, 'power-net');
    expect(() => mod.on('axi:sidebar:close', vi.fn())).toThrow(/axi/);
    expect(() => mod.on('axi:x', vi.fn())).toThrow(/axi/);
  });

  it('does not deliver core axi: messages to module subscribers', async () => {
    const { core, observer } = setup();
    const mod = createModuleBus(core, 'power-net');
    const cb = vi.fn();
    mod.on('x', cb);
    observer.emit('axi:sidebar:close', 1);
    await flush();
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('createModuleBus with module id axi', () => {
  it('cannot be used to emit into the reserved namespace', () => {
    const { core, hub } = setup();
    const mod = createModuleBus(core, 'axi');
    expect(() => {
      mod.emit('sidebar', 1);
    }).toThrow(/axi/);
    expect(hub.posted).toHaveLength(0);
  });
});

describe('createModuleBus dispose', () => {
  it('unsubscribes everything registered through it', async () => {
    const { core, observer } = setup();
    const mod = createModuleBus(core, 'power-net');
    const own = vi.fn();
    const foreign = vi.fn();
    mod.on('x', own);
    mod.on('quota:y', foreign);
    mod.dispose();
    observer.emit('power-net:x', 1);
    observer.emit('quota:y', 1);
    core.emit('power-net:x', 1);
    await flush();
    expect(own).not.toHaveBeenCalled();
    expect(foreign).not.toHaveBeenCalled();
  });

  it('does not affect subscriptions of other module buses on the same bus', async () => {
    const { core, observer } = setup();
    const a = createModuleBus(core, 'power-net');
    const b = createModuleBus(core, 'quota');
    const cbA = vi.fn();
    const cbB = vi.fn();
    a.on('x', cbA);
    b.on('power-net:x', cbB);
    a.dispose();
    observer.emit('power-net:x', 1);
    await flush();
    expect(cbA).not.toHaveBeenCalled();
    expect(cbB).toHaveBeenCalledTimes(1);
  });

  it('later emit and on are no-ops (no throw, nothing delivered)', async () => {
    const { core, hub } = setup();
    const mod = createModuleBus(core, 'power-net');
    mod.dispose();
    const cb = vi.fn();
    expect(() => {
      mod.emit('x', 1);
    }).not.toThrow();
    const off = mod.on('x', cb);
    expect(typeof off).toBe('function');
    expect(() => {
      off();
    }).not.toThrow();
    core.emit('power-net:x', 1);
    await flush();
    expect(cb).not.toHaveBeenCalled();
    expect(hub.posted).toEqual([
      { v: 1, type: 'msg', topic: 'power-net:x', data: 1, from: 'win-a' },
    ]);
  });

  it('dispose is idempotent and unsubscribing after dispose is safe', () => {
    const { core } = setup();
    const mod = createModuleBus(core, 'power-net');
    const off = mod.on('x', vi.fn());
    mod.dispose();
    expect(() => {
      mod.dispose();
      off();
    }).not.toThrow();
  });
});
