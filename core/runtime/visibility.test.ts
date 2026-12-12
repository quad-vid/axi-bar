import { describe, expect, it, vi } from 'vitest';
import { createVisibility } from './visibility';

function fakeDoc(state: 'visible' | 'hidden') {
  const target = new EventTarget();
  const doc = Object.assign(target, { visibilityState: state }) as unknown as Document;
  return {
    doc,
    set(next: 'visible' | 'hidden') {
      (doc as { visibilityState: string }).visibilityState = next;
      target.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

describe('createVisibility', () => {
  it('follows document.visibilityState', () => {
    const d = fakeDoc('visible');
    const v = createVisibility(d.doc);
    const seen = vi.fn();
    v.visible.subscribe(seen);
    d.set('hidden');
    d.set('visible');
    expect(seen.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('starts hidden when the document is hidden', () => {
    const v = createVisibility(fakeDoc('hidden').doc);
    expect(v.get()).toBe(false);
  });

  it('a forced-hidden source (fullscreen) hides the bar until every source releases', () => {
    const d = fakeDoc('visible');
    const v = createVisibility(d.doc);
    v.setHidden('fullscreen', true);
    v.setHidden('user', true);
    expect(v.get()).toBe(false);
    v.setHidden('fullscreen', false);
    expect(v.get()).toBe(false);
    v.setHidden('user', false);
    expect(v.get()).toBe(true);
  });

  it('does not notify when the combined value does not change', () => {
    const d = fakeDoc('visible');
    const v = createVisibility(d.doc);
    const seen = vi.fn();
    v.visible.subscribe(seen);
    v.setHidden('a', true);
    v.setHidden('b', true);
    v.setHidden('a', false);
    expect(seen.mock.calls).toEqual([[true], [false]]);
  });

  it('dispose stops listening to the document', () => {
    const d = fakeDoc('visible');
    const v = createVisibility(d.doc);
    v.dispose();
    d.set('hidden');
    expect(v.get()).toBe(true);
  });
});
