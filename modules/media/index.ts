import type { ModuleContext } from '../../core/sdk';
import { callControl, readMedia, trackLabel, type MediaControl, type MediaSession } from './model';
import { ensureStyles } from './styles';

type MediaModuleContext = Pick<
  ModuleContext,
  'providers' | 'icons' | 'settings' | 'openPanel' | 'log'
>;

// Browsers may also fire `contextmenu` after the keydown that already opened the panel.
const KEY_DEDUPE_MS = 500;
const MARQUEE_SPEED = 30; // px per second
const MARQUEE_GAP = '  \u2022  ';

type ScrollMode = 'always' | 'system' | 'never';

/** `scrollTitle`: always | system | never; legacy booleans map to always/never, anything else to always. */
function scrollMode(value: unknown): ScrollMode {
  if (value === false || value === 'never') return 'never';
  return value === 'system' ? 'system' : 'always';
}

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: MediaModuleContext): void {
  unmount();
  const doc = el.ownerDocument;
  ensureStyles(doc);

  const chip = doc.createElement('span');
  chip.className = 'axi-chip media';

  function ctrl(className: string, label: string, icon: string, control: MediaControl) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = `ctrl ${className}`;
    button.setAttribute('aria-label', label);
    button.append(ctx.icons.render(icon));
    button.addEventListener('click', () => {
      if (current) callControl(output, control, current.sessionId, ctx.log);
    });
    return button;
  }

  const prev = ctrl('media-prev', 'Previous track', 'media_prev', 'previous');
  const next = ctrl('media-next', 'Next track', 'media_next', 'next');
  const status = doc.createElement('span');
  status.className = 'status';
  status.append(ctx.icons.render('media_music'));
  const track = doc.createElement('button');
  track.type = 'button';
  track.className = 'track';
  // The bar document may not load styles.ts, so the truncation is inline as well.
  track.style.maxWidth = '260px';
  track.style.overflow = 'hidden';
  track.style.textOverflow = 'ellipsis';
  track.style.whiteSpace = 'nowrap';
  track.style.color = 'var(--axi-text)';
  chip.append(prev, status, track, next);

  let output: unknown;
  let current: MediaSession | undefined;
  let settings = ctx.settings.get<Record<string, unknown> | null>();
  let lastKeyOpen = 0;

  track.addEventListener('click', () => {
    if (current) callControl(output, 'togglePlayPause', current.sessionId, ctx.log);
  });
  track.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      lastKeyOpen = Date.now();
      ctx.openPanel();
    }
  });
  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (Date.now() - lastKeyOpen < KEY_DEDUPE_MS) return;
    ctx.openPanel();
  };
  chip.addEventListener('contextmenu', onContextMenu);

  // Measured state: re-measure only when label/setting changes, or while a previous attempt
  // found no layout (hidden chip). Position-only emissions never touch the DOM text.
  let appliedKey: string | undefined;
  let measured = false;

  function unit(label: string, hidden: boolean): HTMLElement {
    const u = doc.createElement('span');
    u.className = 'mq-unit';
    u.style.display = 'inline-block';
    const text = doc.createElement('span');
    text.className = 'mq-text';
    text.textContent = label;
    const sep = doc.createElement('span');
    sep.className = 'mq-sep';
    sep.style.whiteSpace = 'pre';
    sep.textContent = MARQUEE_GAP;
    sep.setAttribute('aria-hidden', 'true');
    if (hidden) u.setAttribute('aria-hidden', 'true');
    u.append(text, sep);
    return u;
  }

  // Web Animations API: the core reduced-motion rule (`animation: none !important`) only
  // affects CSS animations, so "always" keeps scrolling. Exactly one live animation at a time.
  let anim: Animation | undefined;
  let hovered = false;
  let focused = false;

  function stopAnimation(): void {
    const old = anim;
    anim = undefined;
    old?.cancel();
  }

  const onEnter = (): void => {
    hovered = true;
    anim?.pause();
  };
  const onLeave = (): void => {
    hovered = false;
    if (!focused) anim?.play();
  };
  const onFocusIn = (): void => {
    focused = true;
    anim?.pause();
  };
  const onFocusOut = (event: FocusEvent): void => {
    const to = event.relatedTarget;
    focused = to instanceof Node && chip.contains(to);
    if (!focused && !hovered) anim?.play();
  };
  chip.addEventListener('mouseenter', onEnter);
  chip.addEventListener('mouseleave', onLeave);
  chip.addEventListener('focusin', onFocusIn);
  chip.addEventListener('focusout', onFocusOut);

  function applyLabel(label: string, mode: ScrollMode): void {
    stopAnimation();
    track.textContent = label;
    measured = true;
    if (mode === 'never') return;
    if (mode === 'system') {
      const reduced = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduced) return;
    }
    const box = track.clientWidth;
    if (box === 0) {
      measured = false; // not laid out yet; retry on the next emission
      return;
    }
    if (track.scrollWidth <= box) return;
    const inner = doc.createElement('span');
    inner.className = 'mq scrolling';
    inner.style.display = 'inline-block';
    inner.style.whiteSpace = 'nowrap';
    const first = unit(label, false);
    inner.append(first, unit(label, true));
    track.replaceChildren(inner);
    const shift = first.offsetWidth;
    if (shift <= 0) {
      track.textContent = label;
      measured = false;
      return;
    }
    if (typeof inner.animate !== 'function') {
      track.textContent = label; // no Web Animations support: keep the ellipsis
      return;
    }
    anim = inner.animate(
      [{ transform: 'translateX(0)' }, { transform: `translateX(-${shift}px)` }],
      { duration: (shift / MARQUEE_SPEED) * 1000, iterations: Infinity, easing: 'linear' },
    );
    if (hovered || focused) anim.pause();
  }

  function render(): void {
    current = readMedia(output).current;
    if (!current) {
      appliedKey = undefined;
      stopAnimation();
      chip.remove();
      return;
    }
    const label = trackLabel(current, settings?.showArtist !== false);
    chip.classList.toggle('playing', current.isPlaying);
    const mode = scrollMode(settings?.scrollTitle);
    const key = `${mode}|${label}`;
    if (chip.parentNode !== el) el.append(chip);
    if (key !== appliedKey || !measured) {
      appliedKey = key;
      applyLabel(label, mode);
    }
    track.title = `${label}\nRight-click or Shift+F10 for all sessions`;
    track.setAttribute(
      'aria-label',
      `${current.isPlaying ? 'Pause' : 'Play'}: ${label}. Right-click or press Shift+F10 for all sessions`,
    );
  }

  // "system" mode follows Windows live: re-apply when the preference flips.
  const motionQuery = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onMotionChange = (): void => {
    if (!current || scrollMode(settings?.scrollTitle) !== 'system') return;
    appliedKey = undefined;
    render();
  };
  motionQuery?.addEventListener?.('change', onMotionChange);

  const releases: (() => void)[] = [];
  cleanup = () => {
    try {
      for (const release of releases) release();
    } finally {
      motionQuery?.removeEventListener?.('change', onMotionChange);
      stopAnimation();
      chip.removeEventListener('mouseenter', onEnter);
      chip.removeEventListener('mouseleave', onLeave);
      chip.removeEventListener('focusin', onFocusIn);
      chip.removeEventListener('focusout', onFocusOut);
      chip.removeEventListener('contextmenu', onContextMenu);
      chip.remove();
      current = undefined;
      output = undefined;
    }
  };
  try {
    releases.push(
      ctx.providers.get('media').subscribe((value) => {
        output = value;
        render();
      }),
    );
    releases.push(
      ctx.settings.onChange((value) => {
        settings = value as Record<string, unknown> | null;
        render();
      }),
    );
  } catch (error) {
    unmount();
    throw error;
  }
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
