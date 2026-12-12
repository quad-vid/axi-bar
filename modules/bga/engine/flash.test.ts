import { describe, expect, it } from 'vitest';
import { FLASH_ATTACK_S, FLASH_HOLD_S, FLASH_RELEASE_S, FlashEnvelope } from './flash';

describe('FlashEnvelope', () => {
  it('fades in, holds full white, then fades out', () => {
    const f = new FlashEnvelope();
    expect(f.level(0)).toBe(0);
    f.trigger(10);
    expect(f.level(10)).toBe(0);
    const mid = f.level(10 + FLASH_ATTACK_S / 2);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(f.level(10 + FLASH_ATTACK_S + FLASH_HOLD_S / 2)).toBe(1);
    const fade = f.level(10 + FLASH_ATTACK_S + FLASH_HOLD_S + FLASH_RELEASE_S / 2);
    expect(fade).toBeCloseTo(0.25);
    expect(f.level(10 + FLASH_ATTACK_S + FLASH_HOLD_S + FLASH_RELEASE_S)).toBeCloseTo(0);
    expect(f.level(11)).toBe(0);
    expect(f.level(9)).toBe(0);
  });

  it('never drops when a flash comes during a fade out', () => {
    const f = new FlashEnvelope();
    f.trigger(0);
    const t = FLASH_ATTACK_S + FLASH_HOLD_S + FLASH_RELEASE_S * 0.2;
    const before = f.level(t);
    f.trigger(t);
    expect(f.level(t)).toBeCloseTo(before);
    expect(f.level(t + 0.01)).toBeGreaterThan(before);
    expect(f.since(t + 0.5)).toBeCloseTo(0.5);
  });

  it('changes smoothly frame to frame', () => {
    const f = new FlashEnvelope();
    f.trigger(0);
    let prev = 0;
    for (let t = 0; t < 0.5; t += 1 / 60) {
      const v = f.level(t);
      expect(Math.abs(v - prev)).toBeLessThan(0.5);
      prev = v;
    }
  });
});
