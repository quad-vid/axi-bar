// The white flash as an envelope: a fast fade in, a short hold at full white, then a longer fade out, so
// neither the appearance nor the disappearance is a hard switch. Pure: times in, a 0..1 level out.

/** Fade in (s): fast enough to stay on the beat, slow enough not to be a hard switch. */
export const FLASH_ATTACK_S = 0.06;
/** Full white (s). */
export const FLASH_HOLD_S = 0.04;
/** Fade out (s), eased so it slows down as it disappears. */
export const FLASH_RELEASE_S = 0.32;

const smoothstep = (x: number): number => x * x * (3 - 2 * x);

export class FlashEnvelope {
  private start = -Infinity;
  /** Level when the current flash was triggered: a flash during a fade out rises from there, never drops. */
  private from = 0;

  trigger(now: number): void {
    this.from = this.level(now);
    this.start = now;
  }

  /** 0..1 at `now` (seconds, same clock as `trigger`). */
  level(now: number): number {
    const t = now - this.start;
    if (!(t >= 0)) return 0;
    if (t < FLASH_ATTACK_S) return this.from + (1 - this.from) * smoothstep(t / FLASH_ATTACK_S);
    if (t < FLASH_ATTACK_S + FLASH_HOLD_S) return 1;
    const r = (t - FLASH_ATTACK_S - FLASH_HOLD_S) / FLASH_RELEASE_S;
    if (r >= 1) return 0;
    return (1 - r) * (1 - r);
  }

  /** Seconds since the last trigger. */
  since(now: number): number {
    return now - this.start;
  }
}
