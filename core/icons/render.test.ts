import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import glyphsJson from './glyphs.json';
import { GLYPHS } from './glyphs.generated';
import { batteryGlyph, renderIcon, resolveIcon, volumeGlyph, wifiGlyph } from './render';

describe('batteryGlyph', () => {
  it.each([
    [0, false, 'battery_0'],
    [0.1, false, 'battery_0'],
    [0.11, false, 'battery_1'],
    [0.3, false, 'battery_1'],
    [0.31, false, 'battery_2'],
    [0.6, false, 'battery_2'],
    [0.61, false, 'battery_3'],
    [0.85, false, 'battery_3'],
    [0.86, false, 'battery_4'],
    [1, false, 'battery_4'],
    [0.05, true, 'battery_charging_0'],
    [0.5, true, 'battery_charging_2'],
    [1, true, 'battery_charging_4'],
    [-3, false, 'battery_0'],
    [7, false, 'battery_4'],
  ] as const)('level %s charging %s → %s', (level, charging, expected) => {
    expect(batteryGlyph(level, charging)).toBe(expected);
  });

  it('falls back when level is unknown', () => {
    expect(batteryGlyph(undefined, false)).toBe('battery_alert');
    expect(batteryGlyph(NaN, true)).toBe('battery_charging');
  });
});

describe('wifiGlyph', () => {
  it.each([
    [0, 'wifi_0'],
    [0.12, 'wifi_0'],
    [0.13, 'wifi_1'],
    [0.5, 'wifi_2'],
    [0.75, 'wifi_3'],
    [1, 'wifi_4'],
    [9, 'wifi_4'],
    [undefined, 'wifi_0'],
  ] as const)('level %s → %s', (level, expected) => {
    expect(wifiGlyph(level)).toBe(expected);
  });

  it('off wins over level', () => {
    expect(wifiGlyph(1, true)).toBe('wifi_disconnected');
  });
});

describe('volumeGlyph', () => {
  it.each([
    [0, false, 'volume_0'],
    [0.2, false, 'volume_1'],
    [0.34, false, 'volume_2'],
    [0.66, false, 'volume_2'],
    [0.67, false, 'volume_3'],
    [1, false, 'volume_3'],
    [0.8, true, 'volume_0'],
    [undefined, false, 'volume_0'],
  ] as const)('level %s muted %s → %s', (level, muted, expected) => {
    expect(volumeGlyph(level, muted)).toBe(expected);
  });
});

describe('resolveIcon', () => {
  it('maps stateful families', () => {
    expect(resolveIcon('battery', { level: 0.5, charging: true })).toBe('battery_charging_2');
    expect(resolveIcon('wifi', { level: 1 })).toBe('wifi_4');
    expect(resolveIcon('volume', { level: 0.5, off: true })).toBe('volume_0');
    expect(resolveIcon('ethernet')).toBe('ethernet');
    expect(resolveIcon('ethernet', { off: true })).toBe('ethernet_off');
    expect(resolveIcon('bluetooth', { off: true })).toBe('bluetooth_off');
    expect(resolveIcon('bluetooth')).toBe('bluetooth');
  });

  it('normalizes dashes and case', () => {
    expect(resolveIcon('Chevron-Up')).toBe('chevron_up');
  });

  it.each(['nope', '', 'constructor', '__proto__', 'toString'])('unknown %j → question', (n) => {
    expect(resolveIcon(n)).toBe('question');
  });
});

describe('renderIcon', () => {
  it('returns an aria-hidden axi-icon span with the glyph', () => {
    const el = renderIcon('bolt');
    expect(el.tagName).toBe('SPAN');
    expect(el.className).toBe('axi-icon');
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.textContent).toBe(GLYPHS.bolt);
  });

  it('never throws on unknown names', () => {
    expect(renderIcon('???').textContent).toBe(GLYPHS.question);
    expect(renderIcon(undefined as unknown as string).textContent).toBe(GLYPHS.question);
  });

  it('applies level variants', () => {
    expect(renderIcon('battery', { level: 1, charging: true }).dataset.icon).toBe(
      'battery_charging_4',
    );
  });
});

describe('glyph inventory', () => {
  it('every concept in glyphs.json exists in glyphs.generated.ts', () => {
    const concepts = Object.keys(glyphsJson).sort();
    expect(Object.keys(GLYPHS).sort()).toEqual(concepts);
    for (const [concept, g] of Object.entries(glyphsJson)) {
      expect(GLYPHS[concept as keyof typeof GLYPHS]).toBe(
        String.fromCodePoint(parseInt(g.codepoint.slice(2), 16)),
      );
    }
  });

  it('has the glyphs every stateful family needs', () => {
    for (const step of [0, 1, 2, 3, 4]) {
      expect(GLYPHS).toHaveProperty(`battery_${step}`);
      expect(GLYPHS).toHaveProperty(`battery_charging_${step}`);
      expect(GLYPHS).toHaveProperty(`wifi_${step}`);
    }
    for (const k of ['thermometer', 'gpu', 'question', 'ethernet', 'wifi_disconnected']) {
      expect(GLYPHS).toHaveProperty(k);
    }
  });

  it('woff2 is within the 60 KB budget', () => {
    const { size } = statSync(resolve(process.cwd(), 'core/icons/axi-icons.woff2'));
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(60 * 1024);
  });
});
