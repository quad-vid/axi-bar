import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import type { PanelContext } from '../../core/sdk/types';
import { mountPanel } from './panel';

type TestContext = Pick<PanelContext, 'providers' | 'icons' | 'log'>;

const session = (extra: Record<string, unknown> = {}) => ({
  sessionId: 's1',
  title: 'Aruarian Dance',
  artist: 'Nujabes',
  isPlaying: true,
  isCurrentSession: true,
  ...extra,
});

function harness() {
  const media = writable<unknown>(null);
  const release = vi.fn();
  const controls = {
    play: vi.fn(),
    pause: vi.fn(),
    togglePlayPause: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
  };
  const warn = vi.fn<(...a: unknown[]) => void>();
  const ctx = {
    providers: {
      get(name) {
        if (name !== 'media') throw new Error(`unexpected ${name}`);
        return {
          subscribe(run) {
            const off = media.subscribe(run);
            return () => {
              off();
              release();
            };
          },
        };
      },
    },
    icons: { render: renderIcon },
    log: { info: vi.fn(), warn, error: vi.fn() },
  } satisfies TestContext;
  const target = document.createElement('div');
  document.body.append(target);
  return { ctx, target, media, release, controls, warn };
}

afterEach(() => {
  document.body.replaceChildren();
});

const cards = (target: Element) => Array.from(target.querySelectorAll<HTMLElement>('.md-card'));

describe('media panel', () => {
  it('shows an empty state when nothing is playing', () => {
    const { ctx, target, media } = harness();
    mountPanel(target, ctx);
    expect(target.textContent).toContain('Nothing is playing');
    media.set({ currentSession: null, allSessions: [] });
    expect(cards(target)).toHaveLength(0);
    expect(target.textContent).toContain('Nothing is playing');
  });

  it('lists the current session first, marked, with title and artist', () => {
    const { ctx, target, media, controls } = harness();
    mountPanel(target, ctx);
    media.set({
      currentSession: session({ sessionId: 'b', title: 'Second', artist: 'Two' }),
      allSessions: [
        session({ sessionId: 'a', title: 'First', artist: null, isCurrentSession: false }),
        session({ sessionId: 'b', title: 'Second', artist: 'Two' }),
      ],
      ...controls,
    });
    const list = cards(target);
    expect(list.map((c) => c.dataset.session)).toEqual(['b', 'a']);
    expect(list[0]!.querySelector('.md-title')!.textContent).toBe('Second');
    expect(list[0]!.querySelector('.md-artist')!.textContent).toBe('Two');
    expect(list[0]!.querySelector('.md-now')).not.toBeNull();
    expect(list[1]!.querySelector('.md-now')).toBeNull();
    expect(list[1]!.querySelector('.md-title')!.textContent).toBe('First');
    expect(target.textContent).not.toContain('Nothing is playing');
  });

  it('acts on the session of the card whose button was pressed', () => {
    const { ctx, target, media, controls } = harness();
    mountPanel(target, ctx);
    media.set({
      currentSession: session({ sessionId: 'a' }),
      allSessions: [session({ sessionId: 'a' }), session({ sessionId: 'b', isPlaying: false })],
      ...controls,
    });
    const [first, second] = cards(target);
    first!.querySelector<HTMLElement>('[data-action="previous"]')!.click();
    second!.querySelector<HTMLElement>('[data-action="toggle"]')!.click();
    second!.querySelector<HTMLElement>('[data-action="next"]')!.click();
    expect(controls.previous).toHaveBeenCalledWith({ sessionId: 'a' });
    expect(controls.togglePlayPause).toHaveBeenCalledWith({ sessionId: 'b' });
    expect(controls.next).toHaveBeenCalledWith({ sessionId: 'b' });
  });

  it('has keyboard-reachable buttons with aria-labels naming the track and state', () => {
    const { ctx, target, media, controls } = harness();
    mountPanel(target, ctx);
    media.set({
      currentSession: session(),
      allSessions: [
        session(),
        session({ sessionId: 'b', isPlaying: false, title: 'Other', artist: null }),
      ],
      ...controls,
    });
    const labels = Array.from(target.querySelectorAll('button')).map((b) => {
      expect(b.type).toBe('button');
      expect(b.tabIndex).toBeGreaterThanOrEqual(0);
      return b.getAttribute('aria-label');
    });
    expect(labels).toEqual([
      'Previous track: Nujabes — Aruarian Dance',
      'Pause: Nujabes — Aruarian Dance',
      'Next track: Nujabes — Aruarian Dance',
      'Previous track: Other',
      'Play: Other',
      'Next track: Other',
    ]);
  });

  it('strips bidi controls and ignores malformed sessions', () => {
    const { ctx, target, media, controls } = harness();
    mountPanel(target, ctx);
    media.set({
      currentSession: session({ title: '\u202Eevil' }),
      allSessions: [session({ title: '\u202Eevil' }), { title: 'no id' }, null],
      ...controls,
    });
    expect(cards(target)).toHaveLength(1);
    expect(cards(target)[0]!.querySelector('.md-title')!.textContent).toBe('evil');
  });

  it('warns instead of throwing when a control is missing or throws', () => {
    const { ctx, target, media, warn } = harness();
    mountPanel(target, ctx);
    media.set({ currentSession: session(), allSessions: [session()] });
    target.querySelector<HTMLElement>('[data-action="toggle"]')!.click();
    media.set({
      currentSession: session(),
      allSessions: [session()],
      next: () => {
        throw new Error('boom');
      },
    });
    target.querySelector<HTMLElement>('[data-action="next"]')!.click();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('keeps the same card when only the position changes, and keeps focus on rebuild', () => {
    const { ctx, target, media, controls } = harness();
    mountPanel(target, ctx);
    media.set({ currentSession: session(), allSessions: [session()], ...controls });
    const toggle = target.querySelector<HTMLElement>('[data-action="toggle"]')!;
    toggle.focus();
    media.set({
      currentSession: session({ isPlaying: false }),
      allSessions: [session({ isPlaying: false })],
      ...controls,
    });
    expect(document.activeElement).toBe(target.querySelector('[data-action="toggle"]'));
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Play:/);
  });

  it('unsubscribes on cleanup, once', () => {
    const { ctx, target, media, release } = harness();
    const cleanup = mountPanel(target, ctx);
    cleanup();
    cleanup();
    expect(release).toHaveBeenCalledTimes(1);
    media.set({ currentSession: session(), allSessions: [session()] });
    expect(cards(target)).toHaveLength(0);
  });
});
