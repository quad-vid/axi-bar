import { describe, expect, it } from 'vitest';
import { modulate } from './modulation';

describe('audio modulation', () => {
  const bindings = [
    { source: 'bass', amount: 0.5 },
    { source: 'kick', amount: -0.25 },
  ] as const;

  it('keeps the base without audio and combines signed contributions', () => {
    expect(modulate(1, bindings, { bass: 0, kick: 0 }, 0, 2)).toBe(1);
    expect(modulate(1, bindings, { bass: 1, kick: 1 }, 0, 2)).toBe(1.25);
  });

  it('clamps the result to the effect range', () => {
    expect(modulate(1, bindings, { bass: 1, kick: 0 }, 0, 1.2)).toBe(1.2);
    expect(modulate(0, bindings, { bass: 0, kick: 1 }, 0, 2)).toBe(0);
  });
});
