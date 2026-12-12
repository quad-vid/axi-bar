import { describe, expect, it } from 'vitest';
import { TransitionEngine } from './transition-engine';
import type { Transition } from '../content/transitions';

const dissolve = (seconds: number, easing: Transition['easing'] = 'linear'): Transition => ({
  kind: 'dissolve',
  seconds,
  easing,
  params: {},
});
const CUT: Transition = { kind: 'cut', seconds: 0, easing: 'linear', params: {} };

describe('TransitionEngine', () => {
  it('starts idle on a shot', () => {
    const te = new TransitionEngine<string>();
    expect(te.update(0)).toMatchObject({ state: 'idle', from: null, progress: 1 });
  });

  it('transitions with linear progress, then goes idle', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(2), 'A', 'B', 10);
    expect(te.update(10)).toMatchObject({
      state: 'transitioning',
      from: 'A',
      progress: 0,
      kind: 'dissolve',
    });
    expect(te.update(11)).toMatchObject({ state: 'transitioning', from: 'A', progress: 0.5 });
    expect(te.update(12)).toMatchObject({ state: 'idle', from: null, progress: 1 });
    expect(te.update(50).state).toBe('idle');
  });

  it('applies the easing to the progress', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(2, 'easeIn'), 'A', 'B', 0);
    expect(te.update(1).progress).toBeLessThan(0.5);
    expect(te.update(1).progress).toBeGreaterThan(0);
  });

  it('is a pure query of time: asking later does not end it for an earlier ask', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(2), 'A', 'B', 0);
    expect(te.update(5).state).toBe('idle');
    expect(te.update(1).state).toBe('transitioning');
  });

  it('never goes below 0 for a time before the start', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(2), 'A', 'B', 10);
    expect(te.update(9).progress).toBe(0);
  });

  it('a cut (or no outgoing shot) stays idle', () => {
    const te = new TransitionEngine<string>();
    te.start(CUT, 'A', 'B', 0);
    expect(te.update(0)).toMatchObject({ state: 'idle', from: null });
    te.start(dissolve(2), null, 'A', 0);
    expect(te.update(0.5).state).toBe('idle');
  });

  it('an unknown kind falls to a cut', () => {
    const te = new TransitionEngine<string>();
    te.start({ ...dissolve(2), kind: 'wormhole' }, 'A', 'B', 0);
    // The engine keeps the kind (the renderer falls back and warns); it still reports the transition.
    expect(te.update(1).kind).toBe('wormhole');
  });

  it('snaps on an interruption: the new one starts from the shot that was coming in', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(4), 'A', 'B', 0);
    expect(te.update(1).from).toBe('A');
    // Whoever calls may still name A as the outgoing shot; B is what was on its way in.
    te.start(dissolve(2), 'A', 'C', 1);
    expect(te.update(1)).toMatchObject({ state: 'transitioning', from: 'B', progress: 0 });
    expect(te.update(2).progress).toBe(0.5);
    expect(te.update(3).state).toBe('idle');
  });

  it('an interrupting cut ends the transition at once', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(4), 'A', 'B', 0);
    te.start(CUT, 'B', 'C', 1);
    expect(te.update(1)).toMatchObject({ state: 'idle', from: null });
  });

  it('reports busy only while transitioning', () => {
    const te = new TransitionEngine<string>();
    te.start(dissolve(1), 'A', 'B', 0);
    expect(te.busy(0.5)).toBe(true);
    expect(te.busy(1)).toBe(false);
  });
});
