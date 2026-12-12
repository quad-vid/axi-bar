import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUS_CHANNEL, MAX_PAYLOAD_BYTES, createBus, type Bus, type ChannelLike } from './bus';
import { createChannelHub } from './channel.fake';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function makeLog() {
  return { warn: vi.fn<(m: string) => void>(), error: vi.fn<(m: string) => void>() };
}

const open: Bus[] = [];
function track(bus: Bus): Bus {
  open.push(bus);
  return bus;
}

afterEach(() => {
  for (const bus of open.splice(0)) bus.close();
  vi.unstubAllGlobals();
});

function setup() {
  const hub = createChannelHub();
  const logA = makeLog();
  const logB = makeLog();
  const a = track(createBus({ from: 'win-a', channelFactory: hub.factory, log: logA }));
  const b = track(createBus({ from: 'win-b', channelFactory: hub.factory, log: logB }));
  return { hub, a, b, logA, logB };
}

describe('createBus', () => {
  it('uses the documented channel name and payload limit', () => {
    expect(BUS_CHANNEL).toBe('axi-bus');
    expect(MAX_PAYLOAD_BYTES).toBe(64 * 1024);
  });

  it('delivers to subscribers in another window with meta.from', async () => {
    const { a, b } = setup();
    const cb = vi.fn();
    b.on('t', cb);
    a.emit('t', { n: 1 });
    expect(cb).not.toHaveBeenCalled();
    await flush();
    expect(cb.mock.calls).toEqual([[{ n: 1 }, { from: 'win-a' }]]);
  });

  it('posts the versioned envelope on the channel', () => {
    const { hub, a } = setup();
    a.emit('topic.x', [1, 2]);
    expect(hub.posted).toEqual([
      { v: 1, type: 'msg', topic: 'topic.x', data: [1, 2], from: 'win-a' },
    ]);
  });

  it('delivers locally in the same window synchronously, with own from', () => {
    const { a } = setup();
    const cb = vi.fn();
    a.on('t', cb);
    a.emit('t', 'hi');
    expect(cb.mock.calls).toEqual([['hi', { from: 'win-a' }]]);
  });

  it('does not deliver the same message twice to the sender', async () => {
    const { a, b } = setup();
    const cbA = vi.fn();
    const cbB = vi.fn();
    a.on('t', cbA);
    b.on('t', cbB);
    a.emit('t', 1);
    await flush();
    expect(cbA).toHaveBeenCalledTimes(1);
    expect(cbB).toHaveBeenCalledTimes(1);
  });

  it('only delivers to subscribers of the same topic', async () => {
    const { a, b } = setup();
    const other = vi.fn();
    const same = vi.fn();
    b.on('other', other);
    b.on('t', same);
    a.emit('t', 1);
    await flush();
    expect(other).not.toHaveBeenCalled();
    expect(same).toHaveBeenCalledTimes(1);
  });

  it('delivers to every subscriber of a topic', async () => {
    const { a, b } = setup();
    const one = vi.fn();
    const two = vi.fn();
    b.on('t', one);
    b.on('t', two);
    a.emit('t', 1);
    await flush();
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
  });

  it('unsubscribe stops local and remote delivery and is idempotent', async () => {
    const { a, b } = setup();
    const local = vi.fn();
    const remote = vi.fn();
    const offLocal = a.on('t', local);
    const offRemote = b.on('t', remote);
    offLocal();
    offRemote();
    offRemote();
    a.emit('t', 1);
    await flush();
    expect(local).not.toHaveBeenCalled();
    expect(remote).not.toHaveBeenCalled();
  });

  it('unsubscribing one subscriber keeps the others', async () => {
    const { a, b } = setup();
    const gone = vi.fn();
    const kept = vi.fn();
    const off = b.on('t', gone);
    b.on('t', kept);
    off();
    a.emit('t', 1);
    await flush();
    expect(gone).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it('a throwing local subscriber does not stop the others and is logged with the topic', () => {
    const { a, logA } = setup();
    const after = vi.fn();
    a.on('boom', () => {
      throw new Error('bad');
    });
    a.on('boom', after);
    expect(() => {
      a.emit('boom', 1);
    }).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(logA.error).toHaveBeenCalledTimes(1);
    expect(logA.error.mock.calls[0]?.[0]).toContain('boom');
  });

  it('a throwing remote subscriber does not stop the others and is logged with the topic', async () => {
    const { a, b, logB } = setup();
    const after = vi.fn();
    b.on('boom', () => {
      throw new Error('bad');
    });
    b.on('boom', after);
    a.emit('boom', 1);
    await flush();
    expect(after).toHaveBeenCalledTimes(1);
    expect(logB.error).toHaveBeenCalledTimes(1);
    expect(logB.error.mock.calls[0]?.[0]).toContain('boom');
  });

  it('a throwing local subscriber does not prevent the post to other windows', async () => {
    const { a, b } = setup();
    const remote = vi.fn();
    a.on('boom', () => {
      throw new Error('bad');
    });
    b.on('boom', remote);
    a.emit('boom', 1);
    await flush();
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it('delivers a payload exactly at the limit', async () => {
    const { a, b } = setup();
    const cb = vi.fn();
    b.on('t', cb);
    // JSON.stringify adds two quote characters around the string.
    const data = 'x'.repeat(MAX_PAYLOAD_BYTES - 2);
    a.emit('t', data);
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('drops payloads over the limit (no local delivery, no post) and warns', async () => {
    const { hub, a, b, logA } = setup();
    const local = vi.fn();
    const remote = vi.fn();
    a.on('big', local);
    b.on('big', remote);
    a.emit('big', 'x'.repeat(MAX_PAYLOAD_BYTES));
    await flush();
    expect(local).not.toHaveBeenCalled();
    expect(remote).not.toHaveBeenCalled();
    expect(hub.posted).toHaveLength(0);
    expect(logA.warn).toHaveBeenCalledTimes(1);
    expect(logA.warn.mock.calls[0]?.[0]).toContain('big');
    expect(logA.warn.mock.calls[0]?.[0]).toMatch(/\d/);
  });

  it('measures the limit in UTF-8 bytes, not characters', () => {
    const { hub, a, logA } = setup();
    // 3 bytes per character: well under the limit in characters, over it in bytes.
    a.emit('wide', '€'.repeat(Math.ceil(MAX_PAYLOAD_BYTES / 3)));
    expect(hub.posted).toHaveLength(0);
    expect(logA.warn).toHaveBeenCalledTimes(1);
  });

  it('drops cyclic payloads and warns', () => {
    const { hub, a, logA } = setup();
    const local = vi.fn();
    a.on('cyc', local);
    const data: Record<string, unknown> = {};
    data.self = data;
    expect(() => {
      a.emit('cyc', data);
    }).not.toThrow();
    expect(local).not.toHaveBeenCalled();
    expect(hub.posted).toHaveLength(0);
    expect(logA.warn).toHaveBeenCalledTimes(1);
    expect(logA.warn.mock.calls[0]?.[0]).toContain('cyc');
  });

  it('drops BigInt payloads and warns', () => {
    const { hub, a, logA } = setup();
    expect(() => {
      a.emit('big-int', 10n);
    }).not.toThrow();
    expect(hub.posted).toHaveLength(0);
    expect(logA.warn).toHaveBeenCalledTimes(1);
    expect(logA.warn.mock.calls[0]?.[0]).toContain('big-int');
  });

  it('ignores malformed envelopes silently', async () => {
    const hub = createChannelHub();
    const log = makeLog();
    const bus = track(createBus({ from: 'win-a', channelFactory: hub.factory, log }));
    const cb = vi.fn();
    bus.on('t', cb);
    const raw = hub.factory(BUS_CHANNEL);
    const malformed: unknown[] = [
      null,
      undefined,
      'string',
      42,
      [],
      {},
      { v: 2, type: 'msg', topic: 't', data: 1, from: 'x' },
      { v: 1, type: 'other', topic: 't', data: 1, from: 'x' },
      { v: 1, type: 'msg', topic: 5, data: 1, from: 'x' },
      { v: 1, type: 'msg', topic: 't', data: 1 },
      { v: 1, type: 'msg', topic: 't', data: 1, from: 7 },
    ];
    for (const m of malformed) raw.postMessage(m);
    await flush();
    expect(cb).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();

    raw.postMessage({ v: 1, type: 'msg', topic: 't', data: 'ok', from: 'raw' });
    await flush();
    expect(cb.mock.calls).toEqual([['ok', { from: 'raw' }]]);
    raw.close();
  });

  it('close stops emit and on, and closes the channel exactly once', async () => {
    const hub = createChannelHub();
    const closeSpy = vi.fn();
    const channels: ChannelLike[] = [];
    const factory = (name: string): ChannelLike => {
      const channel = hub.factory(name);
      const close = channel.close.bind(channel);
      channel.close = () => {
        closeSpy();
        close();
      };
      channels.push(channel);
      return channel;
    };
    const closing = createBus({ from: 'a', channelFactory: factory, log: makeLog() });
    const peer = track(createBus({ from: 'b', channelFactory: hub.factory, log: makeLog() }));
    const local = vi.fn();
    const remote = vi.fn();
    closing.on('t', local);
    peer.on('t', remote);

    closing.close();
    closing.close();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    closing.emit('t', 1);
    const late = vi.fn();
    const off = closing.on('t', late);
    expect(typeof off).toBe('function');
    expect(() => {
      off();
    }).not.toThrow();
    peer.emit('t', 2);
    await flush();
    expect(local).not.toHaveBeenCalled();
    expect(late).not.toHaveBeenCalled();
    // The peer still delivers locally (once, synchronously); the closed bus receives nothing.
    expect(remote.mock.calls).toEqual([[2, { from: 'b' }]]);
    expect(hub.posted).toEqual([{ v: 1, type: 'msg', topic: 't', data: 2, from: 'b' }]);
  });

  it('creates the channel with the BUS_CHANNEL name', () => {
    const names: string[] = [];
    const hub = createChannelHub();
    track(
      createBus({
        from: 'a',
        channelFactory: (name) => {
          names.push(name);
          return hub.factory(name);
        },
      }),
    );
    expect(names).toEqual([BUS_CHANNEL]);
  });

  it('defaults to a BroadcastChannel named axi-bus', () => {
    const instances: { name: string; posted: unknown[]; closed: boolean }[] = [];
    class FakeBroadcastChannel {
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      readonly state = { name: '', posted: [] as unknown[], closed: false };
      constructor(name: string) {
        this.state.name = name;
        instances.push(this.state);
      }
      postMessage(m: unknown): void {
        this.state.posted.push(m);
      }
      close(): void {
        this.state.closed = true;
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const bus = createBus({ from: 'win-a', log: makeLog() });
    expect(instances).toHaveLength(1);
    expect(instances[0]?.name).toBe('axi-bus');
    bus.emit('t', 1);
    expect(instances[0]?.posted).toEqual([
      { v: 1, type: 'msg', topic: 't', data: 1, from: 'win-a' },
    ]);
    bus.close();
    expect(instances[0]?.closed).toBe(true);
  });
});
