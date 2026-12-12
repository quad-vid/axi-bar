/**
 * In-memory stand-in for BroadcastChannel used by bus tests. Messages are structuredClone-d and
 * delivered asynchronously (microtask) to every OTHER open channel with the same name, never to
 * the sender. Closed channels neither send nor receive.
 */
import type { ChannelLike } from './bus';

export interface ChannelHub {
  factory: (name: string) => ChannelLike;
  /** Every message passed to postMessage by any channel, in order (as posted, not cloned). */
  posted: unknown[];
}

export function createChannelHub(): ChannelHub {
  const open = new Map<string, Set<ChannelLike>>();
  const posted: unknown[] = [];

  const factory = (name: string): ChannelLike => {
    let closed = false;
    const peers = open.get(name) ?? new Set<ChannelLike>();
    open.set(name, peers);

    const channel: ChannelLike = {
      onmessage: null,
      postMessage(message) {
        if (closed) return;
        posted.push(message);
        for (const peer of [...peers]) {
          if (peer === channel) continue;
          const data = structuredClone(message);
          queueMicrotask(() => {
            if (!peers.has(peer)) return;
            peer.onmessage?.({ data });
          });
        }
      },
      close() {
        closed = true;
        peers.delete(channel);
      },
    };
    peers.add(channel);
    return channel;
  };

  return { factory, posted };
}
