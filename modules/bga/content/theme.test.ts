import { describe, expect, it } from 'vitest';
import {
  PALETTE,
  cardStanza,
  css,
  hash,
  hudLine,
  hudReading,
  pick,
  prng,
  spaced,
  subtitleStanza,
  trackText,
} from './theme';

describe('style', () => {
  it('derives the card, break, ghost and end words from the track', () => {
    expect(trackText('Insanity to Chariot', 'Blue Cort')).toMatchObject({
      cardWord: 'Chariot',
      breakWord: 'Insanity',
      ghost: 'Blue Cort',
      end: 'Insanity  to  Chariot',
    });
  });

  it('falls back when there is no track or only short words', () => {
    const none = trackText(undefined, undefined);
    expect(none.cardWord).toBe('Axis');
    expect(none.breakWord).toBe('Insanity');
    expect(none.ghost).toBe('Blue Signal');
    expect(none.end).toBe('Light  to  Iron');
    expect(trackText('Go', 'DJ Ab').cardWord).toBe('Axis');
    expect(trackText('Starlight', '').end).toBe('Starlight');
  });

  it('keeps a stable HUD code per track', () => {
    const a = trackText('Song', 'Band').code;
    expect(a).toMatch(/^[A-Z]{4}-\d{3}$/);
    expect(trackText('Song', 'Band').code).toBe(a);
    expect(trackText('Other', 'Band').code).not.toBe(a);
  });

  it('formats the HUD line from the focused process', () => {
    expect(hudLine('Code.exe', 'SIRD-643')).toBe('Last mutation:CODE-SIRD-643');
    expect(hudLine(undefined, 'SIRD-643')).toBe('Last mutation:FIRST-SIRD-643');
    expect(hudLine('a very-long_process name.exe', 'X')).toBe('Last mutation:AVERYLONGP-X');
  });

  it('spaces a word letter by letter', () => {
    expect(spaced('Insanity')).toBe('I n s a n i t y');
  });

  it('has seeded randomness and stanza banks', () => {
    const a = prng(42);
    const b = prng(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(hash('x')).not.toBe(hash('y'));
    expect(pick([1, 2, 3], () => 0.99)).toBe(3);
    expect(cardStanza(prng(1))).toHaveLength(4);
    expect(subtitleStanza(prng(1))).toHaveLength(3);
  });

  it('formats palette colours for CSS', () => {
    expect(css(PALETTE.accent)).toBe('rgba(255,48,97,1)');
    expect(css([2, -1, 0.5], 0.5)).toBe('rgba(255,0,128,0.5)');
  });

  it('reads music and desktop into HUD lines', () => {
    const d = {
      process: 'chrome.exe',
      code: 'SIRD-643',
      bpm: 174.4,
      confidence: 0.92,
      section: 'drive',
      bar: 42,
      desk: { workspace: 'web', windows: 1 },
    };
    expect(hudReading('focus', d)).toBe('Last mutation:CHROME-SIRD-643');
    expect(hudReading('tempo', d)).toBe('Tempo:174-LOCK-92');
    expect(hudReading('section', d)).toBe('Section:DRIVE-0042');
    expect(hudReading('desk', d)).toBe('Workspace:WEB-WINDOWS-1');
    const none = { ...d, process: undefined, bpm: 0, desk: null };
    expect([
      hudReading('focus', none),
      hudReading('tempo', none),
      hudReading('desk', none),
    ]).toEqual([null, null, null]);
  });
});
