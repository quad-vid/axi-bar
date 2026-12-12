import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';
import { mount, unmount } from './index';
import manifest from './manifest.json';

const labels = ['CPU', 'RAM', 'Volume'] as const;
type Label = (typeof labels)[number];

function harness() {
  const outputs = {
    cpu: writable<unknown>(null),
    memory: writable<unknown>(null),
    audio: writable<unknown>(null),
  };
  const release = vi.fn();
  const get = vi.fn<ModuleContext['providers']['get']>((name) => {
    if (name !== 'cpu' && name !== 'memory' && name !== 'audio') {
      throw new Error(`Unexpected provider: ${name}`);
    }
    return {
      subscribe(run) {
        const off = outputs[name].subscribe(run);
        return () => {
          off();
          release(name);
        };
      },
    };
  });
  // Mirrors core/bus/bus.ts: `emit` also delivers synchronously to listeners in the same window.
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const emitted: { topic: string; data: unknown }[] = [];
  const subscribed: string[] = [];
  const deliver = (topic: string, data: unknown): void => {
    for (const cb of [...(listeners.get(topic) ?? [])]) cb(data);
  };
  const emit = vi.fn<ModuleContext['emit']>((topic, data) => {
    emitted.push({ topic, data });
    deliver(topic, data);
  });
  const on = vi.fn<ModuleContext['on']>((topic, cb) => {
    subscribed.push(topic);
    const set = listeners.get(topic) ?? new Set();
    listeners.set(topic, set);
    set.add(cb);
    return () => set.delete(cb);
  });
  const ctx = { providers: { get }, icons: { render: renderIcon }, emit, on } satisfies Pick<
    ModuleContext,
    'providers' | 'icons' | 'emit' | 'on'
  >;
  const el = document.createElement('div');
  const chip = (label: Label) => el.querySelector<HTMLElement>(`.axi-chip[title="${label}"]`);
  const value = (label: Label) => chip(label)?.querySelector('.value')?.textContent;
  const meter = (label: Label) => chip(label)?.querySelector<HTMLElement>('.axi-meter');
  const fill = (label: Label) => meter(label)?.querySelector<HTMLElement>('span')?.style.width;
  const icon = (label: Label) => chip(label)?.querySelector<HTMLElement>('.axi-icon')?.dataset.icon;
  const replies = () => emitted.filter((e) => e.topic === 'history');
  return {
    el,
    ctx,
    outputs,
    get,
    release,
    chip,
    value,
    meter,
    fill,
    icon,
    emit,
    deliver,
    subscribed,
    listeners,
    replies,
  };
}

afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe('Aurora System', () => {
  it('declares a right-slot UI module with a shipped JS entry and only its three providers', () => {
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: {
        id: 'system',
        name: 'System',
        apiVersion: 1,
        kind: 'ui',
        slot: 'right',
        entry: 'index.js',
        sidebarSection: { entry: 'section.js', title: 'System', order: 20 },
      },
    });
    const permissions = result.ok && result.manifest.permissions;
    expect(permissions && permissions.providers?.toSorted()).toEqual(['audio', 'cpu', 'memory']);
  });

  it('renders provider percentages with existing icons and fills the shared Aurora meters', () => {
    const { el, ctx, outputs, get, value, fill, icon, meter } = harness();
    outputs.cpu.set({ usage: 22.8 });
    outputs.memory.set({ usage: 61 });
    outputs.audio.set({ defaultPlaybackDevice: { volume: 70, isMuted: false } });
    mount(el, ctx);

    expect(get).toHaveBeenCalledTimes(3);
    for (const name of ['cpu', 'memory', 'audio']) expect(get).toHaveBeenCalledWith(name);
    expect(labels.map(value)).toEqual(['23%', '61%', '70%']);
    expect(labels.map(fill)).toEqual(['23%', '61%', '70%']);
    expect(labels.map(icon)).toEqual(['cpu', 'memory', 'volume_3']);
    for (const label of labels) expect(meter(label)?.getAttribute('aria-hidden')).toBe('true');
  });

  it('distinguishes missing data, real zero, and mute when providers update independently', () => {
    const { el, ctx, outputs, chip, value, fill, icon, meter } = harness();
    mount(el, ctx);

    expect(labels.map(value)).toEqual(['—', '—', '—']);
    for (const label of labels) expect(meter(label)?.hidden ?? true).toBe(true);
    const volumeChip = chip('Volume');
    outputs.cpu.set({ usage: 0 });
    outputs.memory.set({ usage: Number.NaN });
    outputs.audio.set({ defaultPlaybackDevice: { volume: 70, isMuted: true } });
    expect(labels.map(value)).toEqual(['0%', '—', 'Muted']);
    expect(fill('CPU')).toBe('0%');
    expect(meter('CPU')?.hidden).toBe(false);
    expect(fill('Volume')).toBe('0%');
    expect(icon('Volume')).toBe('volume_0');

    outputs.audio.set({ defaultPlaybackDevice: null });
    expect(chip('Volume')).toBe(volumeChip);
    expect(labels.map(value)).toEqual(['0%', '—', '—']);
    expect(meter('Volume')?.hidden ?? true).toBe(true);
  });

  it('releases all subscriptions once and removes only its own DOM', () => {
    const { el, ctx, outputs, release, chip } = harness();
    const sibling = el.appendChild(document.createElement('span'));
    outputs.cpu.set({ usage: 23 });
    mount(el, ctx);
    const cpuChip = chip('CPU');

    unmount();
    unmount();
    outputs.cpu.set({ usage: 90 });

    expect(release).toHaveBeenCalledTimes(3);
    for (const name of ['cpu', 'memory', 'audio']) expect(release).toHaveBeenCalledWith(name);
    expect(Array.from(el.children)).toEqual([sibling]);
    expect(cpuChip?.querySelector('.value')?.textContent).toBe('23%');
  });
  describe('5-minute history for the sidebar', () => {
    const T0 = Date.UTC(2026, 0, 1);
    const feed = (h: ReturnType<typeof harness>, cpu: number, ram: number) => {
      h.outputs.cpu.set({ usage: cpu });
      h.outputs.memory.set({ usage: ram });
    };
    const request = (h: ReturnType<typeof harness>) => {
      h.deliver('history-request', {});
      return h.replies().at(-1)?.data as { samples: { t: number; cpu: number; ram: number }[] };
    };

    it('records rounded samples and answers history-request with a fresh copy', () => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      const h = harness();
      mount(h.el, h.ctx);
      feed(h, 22.8, 61);
      vi.setSystemTime(T0 + 5_000);
      feed(h, 30, 62);

      const first = request(h);
      expect(first.samples).toEqual([
        { t: T0, cpu: 23, ram: 61 },
        { t: T0 + 5_000, cpu: 30, ram: 62 },
      ]);
      first.samples[0]!.cpu = 99;
      first.samples.pop();
      expect(request(h).samples).toHaveLength(2);
      expect(request(h).samples[0]?.cpu).toBe(23);
    });

    it('needs both values, and merges cpu/memory emissions that arrive together', () => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      const h = harness();
      mount(h.el, h.ctx);
      h.outputs.cpu.set({ usage: 10 });
      expect(request(h).samples).toEqual([]);
      h.outputs.memory.set({ usage: 50 });
      vi.setSystemTime(T0 + 100);
      h.outputs.cpu.set({ usage: 12 });
      expect(request(h).samples).toEqual([{ t: T0, cpu: 12, ram: 50 }]);
    });

    it('prunes by age and caps the length', () => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      const h = harness();
      mount(h.el, h.ctx);
      feed(h, 10, 10);
      vi.setSystemTime(T0 + 6 * 60_000);
      feed(h, 20, 20);
      expect(request(h).samples).toEqual([{ t: T0 + 6 * 60_000, cpu: 20, ram: 20 }]);

      for (let i = 1; i <= 300; i++) {
        vi.setSystemTime(T0 + 6 * 60_000 + i * 2_500);
        feed(h, i % 100, 5);
      }
      const { samples } = request(h);
      expect(samples.length).toBeLessThanOrEqual(120);
      expect(samples.at(-1)?.t).toBe(T0 + 6 * 60_000 + 300 * 2_500);
    });

    it('ignores its own history replies and only listens to history-request', () => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      const h = harness();
      mount(h.el, h.ctx);
      feed(h, 10, 10);
      expect(h.subscribed).toEqual(['history-request']);
      request(h);
      const emits = h.emit.mock.calls.length;
      h.deliver('history', { samples: [{ t: T0, cpu: 1, ram: 1 }] });
      expect(h.emit.mock.calls.length).toBe(emits);
      expect(request(h).samples).toEqual([{ t: T0, cpu: 10, ram: 10 }]);
      // One request produces exactly one reply, even though emit delivers locally.
      const before = h.replies().length;
      h.deliver('history-request', {});
      expect(h.replies().length).toBe(before + 1);
    });

    it('clears the history and stops answering on unmount', () => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      const h = harness();
      mount(h.el, h.ctx);
      feed(h, 10, 10);
      unmount();
      expect(h.listeners.get('history-request')?.size ?? 0).toBe(0);
      const before = h.replies().length;
      h.deliver('history-request', {});
      expect(h.replies().length).toBe(before);
      h.outputs.cpu.set(null);
      h.outputs.memory.set(null);
      mount(h.el, h.ctx);
      expect(request(h).samples).toEqual([]);
    });
  });
});
