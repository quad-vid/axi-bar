import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderIcon } from '../../core/icons/render';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';
import { mount, unmount } from './index';
import { CSS } from './styles';
import manifest from './manifest.json';

type TestContext = Pick<ModuleContext, 'providers' | 'icons' | 'settings' | 'openPanel' | 'log'>;

const session = (extra: Record<string, unknown> = {}) => ({
  sessionId: 's1',
  title: 'Aruarian Dance',
  artist: 'Nujabes',
  isPlaying: true,
  isCurrentSession: true,
  ...extra,
});

function harness(initial: Record<string, unknown> = {}) {
  let settings = initial;
  const listeners = new Set<(value: unknown) => void>();
  const setSettings = (next: Record<string, unknown>) => {
    settings = next;
    for (const run of listeners) run(next);
  };
  const media = writable<unknown>(null);
  const release = vi.fn();
  const controls = {
    play: vi.fn(),
    pause: vi.fn(),
    togglePlayPause: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
  };
  const output = (current: unknown, all: unknown[] = [current], extra: object = controls) => ({
    currentSession: current,
    allSessions: all,
    ...extra,
  });
  const openPanel = vi.fn<ModuleContext['openPanel']>();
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
    settings: {
      get: <T = unknown>() => settings as T,
      onChange: (run: (value: unknown) => void) => {
        listeners.add(run);
        return () => void listeners.delete(run);
      },
    },
    openPanel,
    log: { info: vi.fn(), warn, error: vi.fn() },
  } satisfies TestContext;
  const el = document.createElement('div');
  document.body.append(el);
  return { ctx, el, media, release, controls, output, openPanel, warn, setSettings };
}

afterEach(() => {
  unmount();
  document.body.replaceChildren();
});

const q = <T extends HTMLElement = HTMLElement>(el: Element, selector: string) =>
  el.querySelector<T>(selector);

describe('media chip', () => {
  it('ships a center UI manifest after the clock with only the media provider', () => {
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: { id: 'media', kind: 'ui', slot: 'center', entry: 'index.js', panel: 'panel.js' },
    });
    expect(result.ok && result.manifest.permissions).toEqual({ providers: ['media'] });
    // The clock uses the default priority (50); ascending order puts a higher number after it.
    expect(manifest.priority).toBeGreaterThan(50);
  });

  it('takes no space without a current session', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    expect(q(el, '.media')).toBeNull();
    media.set(output(null, []));
    expect(q(el, '.media')).toBeNull();
    media.set(output(session(), []));
    expect(q(el, '.media')).toBeNull();
    media.set(output(session()));
    expect(q(el, '.media')).not.toBeNull();
    media.set(output(null, []));
    expect(q(el, '.media')).toBeNull();
  });

  it('shows "Artist — Title" with the full text in title and a Pause label while playing', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    media.set(output(session()));
    const track = q(el, '.track')!;
    expect(track.tagName).toBe('BUTTON');
    expect(track.textContent).toBe('Nujabes — Aruarian Dance');
    expect(track.title).toContain('Nujabes — Aruarian Dance');
    expect(track.style.textOverflow).toBe('ellipsis');
    expect(track.style.maxWidth).toBe('260px');
    expect(track.getAttribute('aria-label')).toMatch(/^Pause: Nujabes — Aruarian Dance/);
    expect(q(el, '.media')!.classList.contains('playing')).toBe(true);
    expect(q(el, '[data-icon="media_music"]')).not.toBeNull();
    expect(q(el, '.media-prev')!.getAttribute('aria-label')).toBe('Previous track');
    expect(q(el, '.media-next')!.getAttribute('aria-label')).toBe('Next track');
  });

  it('labels Play when paused, and shows only the title without an artist', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    media.set(output(session({ isPlaying: false, artist: null })));
    const track = q(el, '.track')!;
    expect(track.textContent).toBe('Aruarian Dance');
    expect(track.getAttribute('aria-label')).toMatch(/^Play: Aruarian Dance/);
    expect(q(el, '.media')!.classList.contains('playing')).toBe(false);
  });

  it('mentions right-click and the keyboard in the track label so the panel is discoverable', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    media.set(output(session()));
    const label = q(el, '.track')!.getAttribute('aria-label')!;
    expect(label).toMatch(/right-click/i);
    expect(label).toMatch(/Shift\+F10/);
    expect(q(el, '.track')!.title).toMatch(/right-click/i);
  });

  it('honours showArtist=false', () => {
    const { ctx, el, media, output } = harness({ showArtist: false });
    mount(el, ctx);
    media.set(output(session()));
    expect(q(el, '.track')!.textContent).toBe('Aruarian Dance');
  });

  it('strips bidi controls from the title and artist', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    media.set(output(session({ title: '\u202Eevil', artist: '\u2066Art\u2069' })));
    expect(q(el, '.track')!.textContent).toBe('Art — evil');
    expect(q(el, '.track')!.getAttribute('aria-label')).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
  });

  it('toggles play/pause, previous and next on the current session id', () => {
    const { ctx, el, media, output, controls } = harness();
    mount(el, ctx);
    media.set(output(session({ sessionId: 'abc' }), [session({ sessionId: 'abc' })]));
    q(el, '.track')!.click();
    q(el, '.media-prev')!.click();
    q(el, '.media-next')!.click();
    expect(controls.togglePlayPause).toHaveBeenCalledWith({ sessionId: 'abc' });
    expect(controls.previous).toHaveBeenCalledWith({ sessionId: 'abc' });
    expect(controls.next).toHaveBeenCalledWith({ sessionId: 'abc' });
  });

  it('uses the latest output (and its controls) after an update', () => {
    const { ctx, el, media, output, controls } = harness();
    mount(el, ctx);
    const other = { ...controls, togglePlayPause: vi.fn() };
    media.set(output(session()));
    media.set(output(session({ sessionId: 'z' }), [session({ sessionId: 'z' })], other));
    q(el, '.track')!.click();
    expect(other.togglePlayPause).toHaveBeenCalledWith({ sessionId: 'z' });
    expect(controls.togglePlayPause).not.toHaveBeenCalled();
  });

  it('keeps the same button nodes across updates so focus survives position ticks', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    media.set(output(session()));
    const track = q(el, '.track');
    media.set(output(session({ position: 5 })));
    expect(q(el, '.track')).toBe(track);
  });

  it('opens the panel on contextmenu and prevents the default menu', () => {
    const { ctx, el, media, output, openPanel } = harness();
    mount(el, ctx);
    media.set(output(session()));
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    q(el, '.media')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(openPanel).toHaveBeenCalledTimes(1);
  });

  it('opens the panel with ContextMenu or Shift+F10 on the track button only', () => {
    const { ctx, el, media, output, openPanel } = harness();
    mount(el, ctx);
    media.set(output(session()));
    const track = q(el, '.track')!;
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      track.dispatchEvent(event);
      return event;
    };
    expect(press({ key: 'ContextMenu' }).defaultPrevented).toBe(true);
    expect(press({ key: 'F10', shiftKey: true }).defaultPrevented).toBe(true);
    expect(openPanel).toHaveBeenCalledTimes(2);
    expect(press({ key: 'F10' }).defaultPrevented).toBe(false);
    expect(press({ key: 'Enter' }).defaultPrevented).toBe(false);
    expect(openPanel).toHaveBeenCalledTimes(2);
  });

  it('does not crash and warns when controls are missing, throw or reject', async () => {
    const { ctx, el, media, output, warn } = harness();
    mount(el, ctx);
    media.set(output(session(), [session()], {}));
    q(el, '.track')!.click();
    expect(warn).toHaveBeenCalledTimes(1);
    media.set(
      output(session(), [session()], {
        previous: () => {
          throw new Error('boom');
        },
        next: () => Promise.reject(new Error('later')),
        togglePlayPause: 'nope',
      }),
    );
    q(el, '.media-prev')!.click();
    q(el, '.media-next')!.click();
    q(el, '.track')!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('survives junk provider output', () => {
    const { ctx, el, media } = harness();
    mount(el, ctx);
    for (const value of [3, 'x', [], { currentSession: 5, allSessions: 'no' }]) {
      media.set(value);
      expect(q(el, '.media')).toBeNull();
    }
  });

  it('releases the subscription and removes the chip on unmount', () => {
    const { ctx, el, media, output, release } = harness();
    mount(el, ctx);
    media.set(output(session()));
    unmount();
    expect(release).toHaveBeenCalledTimes(1);
    expect(q(el, '.media')).toBeNull();
    media.set(output(session()));
    expect(q(el, '.media')).toBeNull();
  });

  it('injects a stylesheet once with a pulse disabled under reduced motion', () => {
    const { ctx, el, media, output } = harness();
    mount(el, ctx);
    mount(el, ctx);
    media.set(output(session()));
    const styles = document.querySelectorAll('style#axi-media-styles');
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toMatch(/prefers-reduced-motion/);
  });

  it('ships scrollTitle (always | system | never, default always) in the manifest', () => {
    const props = manifest.settings.properties as Record<string, Record<string, unknown>>;
    expect(props.scrollTitle).toEqual({
      type: 'string',
      enum: ['always', 'system', 'never'],
      default: 'always',
      title: 'Scroll long titles',
      description: 'system follows the Windows animation setting.',
    });
  });

  it('no longer drives the marquee with CSS (Web Animations API instead)', () => {
    expect(CSS).not.toMatch(/@keyframes axi-media-marquee/);
    expect(CSS).not.toMatch(/\.mq\b/);
    expect(CSS).toMatch(/@keyframes axi-media-pulse/);
  });
});

describe('media chip title scrolling', () => {
  let widths = { scroll: 0, client: 0 };
  let reads = 0;
  const realScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth');
  const realOffset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const realClient = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
  const realAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
  interface FakeAnim {
    keyframes: unknown;
    options: Record<string, unknown>;
    pause: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  }
  let anims: FakeAnim[] = [];
  const installAnimate = (): void => {
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value(keyframes: unknown, options: Record<string, unknown>) {
        const anim: FakeAnim = {
          keyframes,
          options,
          pause: vi.fn(),
          play: vi.fn(),
          cancel: vi.fn(),
        };
        anims.push(anim);
        return anim;
      },
    });
  };
  const live = (): FakeAnim[] => anims.filter((a) => a.cancel.mock.calls.length === 0);

  beforeEach(() => {
    widths = { scroll: 520, client: 260 };
    reads = 0;
    anims = [];
    installAnimate();
    Object.defineProperty(Element.prototype, 'scrollWidth', {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('track') ? widths.scroll : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('mq-unit') ? widths.scroll : 0;
      },
    });
    Object.defineProperty(Element.prototype, 'clientWidth', {
      configurable: true,
      get(this: Element) {
        if (!this.classList.contains('track')) return 0;
        reads += 1;
        return widths.client;
      },
    });
  });
  afterEach(() => {
    if (realScroll) Object.defineProperty(Element.prototype, 'scrollWidth', realScroll);
    if (realOffset) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realOffset);
    if (realClient) Object.defineProperty(Element.prototype, 'clientWidth', realClient);
    if (realAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', realAnimate);
    else delete (HTMLElement.prototype as { animate?: unknown }).animate;
    vi.unstubAllGlobals();
  });

  const start = (settings: Record<string, unknown> = {}) => {
    const h = harness(settings);
    mount(h.el, h.ctx);
    h.media.set(h.output(session()));
    return h;
  };
  const full = 'Nujabes — Aruarian Dance';

  it('builds a seamless marquee when the text overflows (default setting)', () => {
    const { el } = start();
    const track = q(el, '.track')!;
    const inner = q(track, '.mq')!;
    expect(inner.classList.contains('scrolling')).toBe(true);
    const texts = track.querySelectorAll('.mq-text');
    expect(texts).toHaveLength(2);
    expect(texts[0]!.textContent).toBe(full);
    expect(texts[1]!.textContent).toBe(full);
    expect(texts[0]!.closest('[aria-hidden]')).toBeNull();
    expect(texts[1]!.closest('[aria-hidden="true"]')).not.toBeNull();
    const seps = track.querySelectorAll('.mq-sep');
    expect(seps.length).toBeGreaterThan(0);
    for (const sep of seps) {
      expect(sep.textContent).toBe('  •  ');
      expect(sep.closest('[aria-hidden="true"]')).not.toBeNull();
    }
    // One unit (text + gap) of 520 px at ~30 px/s.
    expect(anims).toHaveLength(1);
    expect(anims[0]!.keyframes).toEqual([
      { transform: 'translateX(0)' },
      { transform: 'translateX(-520px)' },
    ]);
    expect(anims[0]!.options.duration).toBeCloseTo((520 / 30) * 1000, 2);
    expect(anims[0]!.options.iterations).toBe(Infinity);
    expect(anims[0]!.options.easing).toBe('linear');
    expect(track.getAttribute('aria-label')).toMatch(new RegExp(`^Pause: ${full}\\.`));
    expect(track.title).toContain(full);
  });

  it('stays a single still text when it fits', () => {
    widths = { scroll: 200, client: 200 };
    const { el } = start();
    const track = q(el, '.track')!;
    expect(q(track, '.mq')).toBeNull();
    expect(track.textContent).toBe(full);
    expect(track.style.textOverflow).toBe('ellipsis');
  });

  it('keeps the ellipsis behaviour when scrollTitle is never', () => {
    const { el } = start({ scrollTitle: 'never' });
    const track = q(el, '.track')!;
    expect(q(track, '.mq')).toBeNull();
    expect(track.textContent).toBe(full);
    expect(track.style.textOverflow).toBe('ellipsis');
    expect(track.style.overflow).toBe('hidden');
  });

  it('switches at runtime when the setting changes', () => {
    const { el, setSettings } = start();
    expect(q(el, '.mq')).not.toBeNull();
    setSettings({ scrollTitle: 'never' });
    expect(q(el, '.mq')).toBeNull();
    expect(q(el, '.track')!.textContent).toBe(full);
    setSettings({ scrollTitle: 'always' });
    expect(q(el, '.mq')).not.toBeNull();
  });

  it('does not re-measure or rebuild when the label is unchanged', () => {
    const { el, media, output } = start();
    const inner = q(el, '.mq');
    const before = reads;
    media.set(output(session({ position: 5 })));
    media.set(output(session({ position: 6, isPlaying: false })));
    expect(reads).toBe(before);
    expect(q(el, '.mq')).toBe(inner);
  });

  it('re-measures when the label changes', () => {
    const { el, media, output } = start();
    widths = { scroll: 100, client: 100 };
    media.set(output(session({ title: 'Short', artist: null })));
    expect(q(el, '.mq')).toBeNull();
    expect(q(el, '.track')!.textContent).toBe('Short');
  });

  it('skips an unlaid-out chip and measures once it becomes visible', () => {
    widths = { scroll: 0, client: 0 };
    const { el, media, output } = start();
    expect(q(el, '.mq')).toBeNull();
    expect(q(el, '.track')!.textContent).toBe(full);
    widths = { scroll: 520, client: 260 };
    media.set(output(session({ position: 1 })));
    expect(q(el, '.mq')).not.toBeNull();
  });

  it('re-measures when the chip comes back after the session ended', () => {
    const { el, media, output } = start();
    media.set(output(null, []));
    widths = { scroll: 100, client: 100 };
    media.set(output(session()));
    expect(q(el, '.mq')).toBeNull();
  });

  const reduceMotion = (): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  };

  it('animates in always mode even when Windows reduces motion', () => {
    reduceMotion();
    const { el } = start();
    expect(q(el, '.mq')).not.toBeNull();
    expect(live()).toHaveLength(1);
  });

  it('does not scroll in system mode under prefers-reduced-motion', () => {
    reduceMotion();
    const { el } = start({ scrollTitle: 'system' });
    expect(q(el, '.mq')).toBeNull();
    expect(q(el, '.track')!.textContent).toBe(full);
    expect(anims).toHaveLength(0);
  });

  it('cancels the previous animation when the label changes', () => {
    const { media, output } = start();
    const first = anims[0]!;
    media.set(output(session({ title: 'Another very long title' })));
    expect(first.cancel).toHaveBeenCalled();
    expect(anims).toHaveLength(2);
    expect(live()).toHaveLength(1);
  });

  it('cancels the animation when the session ends', () => {
    const { media, output } = start();
    media.set(output(null, []));
    expect(anims[0]!.cancel).toHaveBeenCalled();
    expect(live()).toHaveLength(0);
  });

  it('cancels the animation when the setting turns scrolling off', () => {
    const { setSettings } = start();
    setSettings({ scrollTitle: 'never' });
    expect(live()).toHaveLength(0);
  });

  it('cancels the animation and listeners on unmount', () => {
    const { el } = start();
    const chip = q(el, '.media')!;
    unmount();
    expect(anims[0]!.cancel).toHaveBeenCalled();
    chip.dispatchEvent(new MouseEvent('mouseenter'));
    expect(anims[0]!.pause).not.toHaveBeenCalled();
  });

  it('pauses on mouseenter and plays on mouseleave', () => {
    const { el } = start();
    const chip = q(el, '.media')!;
    chip.dispatchEvent(new MouseEvent('mouseenter'));
    expect(anims[0]!.pause).toHaveBeenCalledTimes(1);
    chip.dispatchEvent(new MouseEvent('mouseleave'));
    expect(anims[0]!.play).toHaveBeenCalledTimes(1);
  });

  it('pauses on focusin and resumes on focusout only when focus leaves the chip', () => {
    const { el } = start();
    const chip = q(el, '.media')!;
    const track = q(el, '.track')!;
    chip.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(anims[0]!.pause).toHaveBeenCalledTimes(1);
    // Focus moving inside the chip keeps it paused.
    chip.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: track }));
    expect(anims[0]!.play).not.toHaveBeenCalled();
    chip.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(anims[0]!.play).toHaveBeenCalledTimes(1);
  });

  it('does not resume on focusout while the pointer is still over the chip', () => {
    const { el } = start();
    const chip = q(el, '.media')!;
    chip.dispatchEvent(new MouseEvent('mouseenter'));
    chip.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(anims[0]!.play).not.toHaveBeenCalled();
  });

  it('falls back to plain text when animate is unsupported', () => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    const { el } = start();
    const track = q(el, '.track')!;
    expect(q(el, '.mq')).toBeNull();
    expect(track.textContent).toBe(full);
  });

  it('system mode re-applies the label when the media query changes', () => {
    let reduced = false;
    let handler: (() => void) | undefined;
    const removed = vi.fn();
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return reduced;
      },
      addEventListener: (_: string, fn: () => void) => {
        handler = fn;
      },
      removeEventListener: removed,
    }));
    const { el } = start({ scrollTitle: 'system' });
    expect(q(el, '.mq')).not.toBeNull();
    reduced = true;
    handler!();
    expect(q(el, '.mq')).toBeNull();
    expect(live()).toHaveLength(0);
    reduced = false;
    handler!();
    expect(q(el, '.mq')).not.toBeNull();
    expect(live()).toHaveLength(1);
    unmount();
    expect(removed).toHaveBeenCalled();
  });

  it('treats legacy booleans and unknown values safely', () => {
    const { el, setSettings } = start({ scrollTitle: true });
    expect(q(el, '.mq')).not.toBeNull();
    setSettings({ scrollTitle: false });
    expect(q(el, '.mq')).toBeNull();
    setSettings({ scrollTitle: 'bogus' });
    expect(q(el, '.mq')).not.toBeNull();
  });
});
