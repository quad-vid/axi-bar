import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from './index';
import { fakeCtx, stubCanvas } from './__tests__/harness';

beforeEach(() => {
  stubCanvas();
});
afterEach(() => {
  unmount();
  vi.restoreAllMocks();
});

describe('bga chip', () => {
  it('opens the stage when it is off, closes it when it reports running', () => {
    const h = fakeCtx();
    const el = document.createElement('div');
    mount(el, h.ctx);
    const chip = el.querySelector<HTMLButtonElement>('.bga')!;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    chip.click();
    expect(h.ctx.openStage).toHaveBeenCalledTimes(1);
    h.deliver('state', { running: true, section: 'drive', bpm: 174, meter: [0.2, 0.9] });
    expect(chip.classList.contains('on')).toBe(true);
    expect(chip.title).toMatch(/drive, 174 BPM/);
    chip.click();
    expect(h.ctx.closeStage).toHaveBeenCalledTimes(1);
    expect(chip.classList.contains('on')).toBe(false);
  });

  it('forgets a stage that stopped reporting', () => {
    vi.useFakeTimers();
    const h = fakeCtx();
    const el = document.createElement('div');
    mount(el, h.ctx);
    h.deliver('state', { running: true });
    vi.advanceTimersByTime(2000);
    h.tick();
    expect(el.querySelector('.bga')!.classList.contains('on')).toBe(false);
    vi.useRealTimers();
  });

  it('right-click opens the panel; autostart opens the stage on mount', () => {
    const h = fakeCtx({ autostart: true });
    const el = document.createElement('div');
    mount(el, h.ctx);
    expect(h.ctx.openStage).toHaveBeenCalledTimes(1);
    el.querySelector('.bga')!.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }));
    expect(h.ctx.openPanel).toHaveBeenCalledTimes(1);
    unmount();
    expect(el.querySelector('.bga')).toBeNull();
  });

  it('follows only the stage on its own monitor', () => {
    const h = fakeCtx({}, 'B');
    const el = document.createElement('div');
    mount(el, h.ctx);
    const chip = el.querySelector('.bga')!;
    h.deliver('state', { running: true, monitor: 'A' });
    expect(chip.classList.contains('on')).toBe(false);
    h.deliver('state', { running: true, monitor: 'B' });
    expect(chip.classList.contains('on')).toBe(true);
    h.deliver('state', { running: false, monitor: 'A' });
    expect(chip.classList.contains('on')).toBe(true);
    h.deliver('state', { running: false, monitor: 'B' });
    expect(chip.classList.contains('on')).toBe(false);
  });
});
