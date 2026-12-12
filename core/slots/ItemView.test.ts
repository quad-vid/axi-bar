import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { writable } from '../runtime/store';
import { initialView, type ItemView as ItemData } from './output';
import ItemView from './ItemView.svelte';

const data = (extra: Partial<ItemData> = {}): ItemData => ({
  text: '52°',
  state: 'normal',
  badge: 0,
  hidden: false,
  charging: false,
  data: {},
  ...extra,
});

function show(view: ItemData, props: { onaction?: () => void } = {}) {
  const store = writable(view);
  const result = render(ItemView, { view: store, ...props });
  return { ...result, store };
}

describe('ItemView', () => {
  it('renders text with the chip class and state class', () => {
    const { container } = show(data({ state: 'warning' }));
    const chip = container.querySelector('.axi-chip');
    expect(chip?.textContent).toContain('52°');
    expect(chip?.classList.contains('axi-state-warning')).toBe(true);
  });

  it.each(['normal', 'active', 'warning', 'critical', 'muted'] as const)(
    'applies axi-state-%s',
    (state) => {
      const { container } = show(data({ state }));
      expect(container.querySelector(`.axi-state-${state}`)).not.toBeNull();
    },
  );

  it('renders the icon through the core icon renderer, with level and charging', () => {
    const { container } = show(data({ icon: 'battery', level: 1, charging: true }));
    expect(container.querySelector('.axi-icon')?.getAttribute('data-icon')).toBe(
      'battery_charging_4',
    );
  });

  it('re-renders when the store changes', async () => {
    const { container, store } = show(data({ icon: 'bolt' }));
    store.set(data({ text: '60°', icon: 'thermometer' }));
    await Promise.resolve();
    expect(container.textContent).toContain('60°');
    expect(container.querySelectorAll('.axi-icon')).toHaveLength(1);
    expect(container.querySelector('.axi-icon')?.getAttribute('data-icon')).toBe('thermometer');
  });

  it('omits icon and text when absent', () => {
    const { container } = show(data({ text: '' }));
    expect(container.querySelector('.axi-icon')).toBeNull();
    expect(container.querySelector('.value')).toBeNull();
  });

  it('shows a badge only when > 0', async () => {
    const { container, store } = show(data({ badge: 3 }));
    expect(container.querySelector('.axi-badge')?.textContent).toBe('3');
    store.set(data({ badge: 0 }));
    await Promise.resolve();
    expect(container.querySelector('.axi-badge')).toBeNull();
  });

  it('draws the 2 px meter only when progress is defined, with the matching width', () => {
    const { container } = show(data({ progress: 0.4 }));
    const fill = container.querySelector<HTMLElement>('.axi-meter > span');
    expect(fill?.style.width).toBe('40%');
    const zero = show(data({ progress: 0 }));
    expect(zero.container.querySelector<HTMLElement>('.axi-meter > span')?.style.width).toBe('0%');
    const none = show(data());
    expect(none.container.querySelector('.axi-meter')).toBeNull();
  });

  it('is removed from the DOM when hidden', async () => {
    const { container, store } = show(data({ hidden: true }));
    expect(container.querySelector('.axi-chip')).toBeNull();
    store.set(data());
    await Promise.resolve();
    expect(container.querySelector('.axi-chip')).not.toBeNull();
  });

  it('tooltip becomes title and aria-label; falls back to text', () => {
    const withTip = show(data({ tooltip: 'GPU 52 °C' }));
    const chip = withTip.container.querySelector('.axi-chip');
    expect(chip?.getAttribute('title')).toBe('GPU 52 °C');
    expect(chip?.getAttribute('aria-label')).toBe('GPU 52 °C');
    const plain = show(data());
    expect(plain.container.querySelector('.axi-chip')?.getAttribute('aria-label')).toBe('52°');
    expect(plain.container.querySelector('.axi-chip')?.hasAttribute('title')).toBe(false);
  });

  it('is a span (not a button) without an action', () => {
    const { container } = show(data());
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('span.axi-chip')).not.toBeNull();
  });

  it('is a button with an action and fires it on click', async () => {
    const onaction = vi.fn();
    show(data({ tooltip: 'Do it' }), { onaction });
    await fireEvent.click(screen.getByRole('button', { name: 'Do it' }));
    expect(onaction).toHaveBeenCalledTimes(1);
  });

  it('renders the initial muted view (dash)', () => {
    const { container } = show(initialView());
    expect(container.textContent).toContain('—');
    expect(container.querySelector('.axi-state-muted')).not.toBeNull();
  });
});
