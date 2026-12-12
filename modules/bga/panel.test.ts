import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountPanel } from './panel';
import { fakeCtx, stubCanvas } from './__tests__/harness';

beforeEach(() => {
  stubCanvas();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('bga panel', () => {
  it('shows the stage state and sends commands', () => {
    const h = fakeCtx();
    const target = document.createElement('div');
    const dispose = mountPanel(target, h.ctx);
    const buttons = [...target.querySelectorAll<HTMLButtonElement>('button')];
    const toggle = buttons.find((b) => b.textContent === 'Open')!;
    toggle.click();
    expect(h.ctx.openStage).toHaveBeenCalledTimes(1);
    h.deliver('state', {
      running: true,
      scene: 'city',
      section: 'drive',
      bpm: 180,
      track: 'Chariot',
      meter: [0.4],
    });
    expect(target.textContent).toContain('180');
    expect(target.textContent).toContain('city');
    expect(target.textContent).toContain('Running · Chariot');
    h.deliver('state', { running: true, hidden: true });
    expect(target.textContent).toContain('hidden by a fullscreen window');
    buttons.find((b) => b.textContent === 'Next shot')!.click();
    buttons.find((b) => b.textContent === 'Flash')!.click();
    const select = target.querySelector('select')!;
    select.value = 'truss';
    select.dispatchEvent(new Event('change'));
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(h.emitted.filter((e) => e.topic === 'cmd').map((e) => e.data)).toEqual([
      { action: 'next' },
      { action: 'flash' },
      { action: 'lock', scene: 'truss' },
      { action: 'lock', scene: null },
    ]);
    toggle.click();
    expect(h.ctx.closeStage).toHaveBeenCalledTimes(1);
    expect(toggle.textContent).toBe('Open');
    dispose();
    expect(target.childElementCount).toBe(0);
  });

  it('drops a stage that stopped reporting', () => {
    vi.useFakeTimers();
    const h = fakeCtx();
    const target = document.createElement('div');
    mountPanel(target, h.ctx);
    h.deliver('state', { running: true });
    vi.advanceTimersByTime(2000);
    h.tick();
    expect(target.textContent).toContain('Off');
    vi.useRealTimers();
  });
});
