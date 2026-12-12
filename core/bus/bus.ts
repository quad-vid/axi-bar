/**
 * Cross-window message bus over BroadcastChannel. BroadcastChannel never echoes to the sender, so
 * `emit` also delivers synchronously to local subscribers (same window) before posting.
 */

export const BUS_CHANNEL = 'axi-bus';
export const MAX_PAYLOAD_BYTES = 64 * 1024;

export interface ChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  close(): void;
}

export interface BusMeta {
  from: string;
}

export interface BusLog {
  warn(message: string): void;
  error(message: string): void;
}

export interface Bus {
  emit(topic: string, data: unknown): void;
  on(topic: string, cb: (data: unknown, meta: BusMeta) => void): () => void;
  close(): void;
}

export interface BusOptions {
  from: string;
  channelFactory?: (name: string) => ChannelLike;
  log?: BusLog;
}

interface Envelope {
  v: 1;
  type: 'msg';
  topic: string;
  data: unknown;
  from: string;
}

type Callback = (data: unknown, meta: BusMeta) => void;

const noop = (): void => undefined;

function parseEnvelope(raw: unknown): Envelope | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (e.v !== 1 || e.type !== 'msg') return null;
  if (typeof e.topic !== 'string' || typeof e.from !== 'string') return null;
  return { v: 1, type: 'msg', topic: e.topic, data: e.data, from: e.from };
}

export function createBus(opts: BusOptions): Bus {
  const { from } = opts;
  const log: BusLog = opts.log ?? { warn: noop, error: noop };
  const factory =
    opts.channelFactory ??
    ((name: string): ChannelLike => new BroadcastChannel(name) as unknown as ChannelLike);
  const channel = factory(BUS_CHANNEL);
  const subscribers = new Map<string, Set<{ cb: Callback }>>();
  let closed = false;

  const deliver = (topic: string, data: unknown, meta: BusMeta): void => {
    const set = subscribers.get(topic);
    if (!set) return;
    for (const sub of [...set]) {
      if (!set.has(sub)) continue;
      try {
        sub.cb(data, meta);
      } catch (error) {
        log.error(
          `bus: subscriber for "${topic}" threw: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  };

  channel.onmessage = (ev) => {
    if (closed) return;
    const envelope = parseEnvelope(ev.data);
    if (!envelope) return;
    deliver(envelope.topic, envelope.data, { from: envelope.from });
  };

  return {
    emit(topic, data) {
      if (closed) return;
      let json: string | undefined;
      try {
        json = JSON.stringify(data);
      } catch (error) {
        log.warn(
          `bus: dropped "${topic}": payload is not JSON-serializable (${error instanceof Error ? error.message : String(error)})`,
        );
        return;
      }
      const size = json === undefined ? 0 : new TextEncoder().encode(json).length;
      if (size > MAX_PAYLOAD_BYTES) {
        log.warn(
          `bus: dropped "${topic}": payload is ${String(size)} bytes, over the ${String(MAX_PAYLOAD_BYTES)} byte limit`,
        );
        return;
      }
      deliver(topic, data, { from });
      const envelope: Envelope = { v: 1, type: 'msg', topic, data, from };
      try {
        channel.postMessage(envelope);
      } catch (error) {
        log.warn(
          `bus: could not post "${topic}": ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },

    on(topic, cb) {
      if (closed) return noop;
      const sub = { cb };
      let set = subscribers.get(topic);
      if (!set) {
        set = new Set();
        subscribers.set(topic, set);
      }
      set.add(sub);
      return () => {
        const current = subscribers.get(topic);
        if (!current) return;
        current.delete(sub);
        if (current.size === 0) subscribers.delete(topic);
      };
    },

    close() {
      if (closed) return;
      closed = true;
      subscribers.clear();
      channel.onmessage = null;
      channel.close();
    },
  };
}
