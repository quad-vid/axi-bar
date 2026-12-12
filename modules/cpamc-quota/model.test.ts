import { describe, expect, it } from 'vitest';
import { fixtures, NOW } from './__tests__/harness';
import {
  buildViewModel,
  parseHealth,
  parseQuotas,
  shortEmail,
  type AccountCard,
} from './quota/logic';
import {
  ageText,
  agoText,
  barLevel,
  barText,
  cardTone,
  chipSummary,
  chipTone,
  clockText,
  contextLine,
  durationText,
  filterCards,
  filters,
  healthParts,
  pillFor,
  providerColor,
  summaryRows,
  resetText,
  toViewModel,
} from './model';

const vm = buildViewModel(
  {
    quotas: parseQuotas(fixtures.quotas),
    health: parseHealth(fixtures.health),
  },
  { now: NOW },
);
const card = (id: string): AccountCard => {
  const found = vm.cards.find((c) => c.authIndex === id);
  if (!found) throw new Error(id);
  return found;
};
const local = (iso: string): string => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

describe('time text', () => {
  it('durationText', () => {
    expect(durationText(30_000)).toBe('1 min');
    expect(durationText(45 * 60_000)).toBe('45 min');
    expect(durationText(132 * 60_000)).toBe('2 h 12 min');
    expect(durationText(120 * 60_000)).toBe('2 h 00 min');
  });

  it('agoText', () => {
    expect(agoText(NOW - 20_000, NOW)).toBe('just now');
    expect(agoText(NOW - 12 * 60_000, NOW)).toBe('12 min ago');
    expect(agoText(NOW - 60 * 60_000, NOW)).toBe('1 h ago');
    expect(agoText(NOW - 3 * 86_400_000, NOW)).toBe('3 d ago');
    expect(agoText(NOW + 5 * 60_000, NOW)).toBe('just now');
  });

  it('ageText (plugin cache age in the popover header)', () => {
    expect(ageText(null)).toBeNull();
    expect(ageText(10)).toBe('cached just now');
    expect(ageText(12 * 60)).toBe('cached 12 min ago');
    expect(ageText(2 * 3600)).toBe('cached 2 h ago');
  });

  it('resetText: relative within a day, weekday and time after, nothing when unknown', () => {
    expect(resetText(null, NOW)).toBe('');
    expect(resetText(new Date(NOW + 132 * 60_000).toISOString(), NOW)).toBe('in 2 h 12 min');
    expect(resetText(new Date(NOW - 1000).toISOString(), NOW)).toBe('reset due');
    const far = new Date(NOW + 3 * 86_400_000).toISOString();
    expect(resetText(far, NOW)).toMatch(/^[A-Z][a-z]{2} \d\d:\d\d$/u);
  });

  it('clockText is HH:MM in local time', () => {
    expect(clockText('2026-11-18T16:42:00Z')).toBe(local('2026-11-18T16:42:00Z'));
    expect(clockText(null)).toBe('');
  });
});

describe('cards', () => {
  it('cardTone and pillFor follow the artboard', () => {
    expect(cardTone(card('ag4'))).toBe('crit');
    expect(cardTone(card('ag3'))).toBe('warn');
    expect(cardTone(card('ag5'))).toBe('err');
    expect(cardTone(card('ag1'))).toBe('');
    expect(pillFor(card('ag1'))).toBeNull();
    expect(pillFor(card('ag5'))).toEqual({ text: 'Unauthorized', tone: 'fail' });
    expect(pillFor(card('ag3'))).toEqual({ text: 'Degraded', tone: 'warn' });
    const limited = pillFor(card('cl2'));
    expect(limited?.tone).toBe('fail');
    expect(limited?.text.startsWith('Rate limited')).toBe(true);
  });

  it('rate limited pill shows when it is back', () => {
    const base = card('cl2');
    const withRetry = { ...base, retryAt: '2026-11-18T16:42:00Z' };
    expect(pillFor(withRetry)?.text).toBe(`Rate limited · back ${local('2026-11-18T16:42:00Z')}`);
    expect(pillFor({ ...base, retryAt: null })?.text).toBe('Rate limited');
  });

  it('barLevel and barText', () => {
    const s = { warnBelow: 25, criticalBelow: 10 };
    expect(barLevel(0.5, s)).toBe('');
    expect(barLevel(0.2, s)).toBe('lo');
    expect(barLevel(0.05, s)).toBe('crit');
    expect(barLevel(0, s)).toBe('crit');
    expect(barText(0)).toBe('Exhausted');
    expect(barText(0.004)).toBe('Exhausted');
    expect(barText(0.62)).toBe('62 % left');
  });

  it('contextLine from /health', () => {
    const c: AccountCard = {
      ...card('cl2'),
      context: {
        lastStatusCode: 429,
        lastFailureAt: new Date(NOW - 2 * 60_000).toISOString(),
        lastSuccessAt: new Date(NOW - 60 * 60_000).toISOString(),
        recentFailures: 1,
      },
    };
    expect(contextLine(c, NOW)).toBe('429 2 min ago · last success 1 h ago');
    expect(contextLine({ ...c, context: null }, NOW)).toBe('');
    expect(
      contextLine(
        {
          ...c,
          context: {
            ...c.context!,
            lastStatusCode: null,
            lastFailureAt: null,
            lastSuccessAt: null,
            recentFailures: 3,
          },
        },
        NOW,
      ),
    ).toBe('3 recent failures');
  });
});

describe('providerColor', () => {
  it('is deterministic and maps onto axi tokens', () => {
    expect(providerColor('some-provider')).toBe(providerColor('some-provider'));
    expect(providerColor('x')).toMatch(/^var\(--axi-[a-z]+\)$/u);
    const colours = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(providerColor));
    expect(colours.size).toBeGreaterThan(1);
  });
});

describe('filters', () => {
  it('lists All plus providers in order with real counts', () => {
    expect(filters(vm)).toEqual([
      { id: 'all', label: 'All', count: 8 },
      { id: 'antigravity', label: 'Antigravity', count: 5 },
      { id: 'claude', label: 'Claude', count: 2 },
      { id: 'codex', label: 'Codex', count: 1 },
    ]);
    expect(filterCards(vm, 'all')).toHaveLength(8);
    expect(filterCards(vm, 'antigravity')).toHaveLength(5);
    expect(filterCards(vm, 'gone')).toHaveLength(8);
  });
});

describe('health summary', () => {
  it('lists healthy first, then only non-zero problems', () => {
    expect(healthParts(vm.health)).toEqual([
      { text: '4 healthy', tone: 'g' },
      { text: '1 degraded', tone: 'y' },
      { text: '2 rate limited', tone: 'r' },
      { text: '1 unauthorized', tone: 'r' },
    ]);
    expect(healthParts(null)).toEqual([]);
  });
});

describe('chip', () => {
  it('tone comes from the worst account', () => {
    expect(chipTone(vm)).toBe('critical');
    const only = (id: string) => ({ ...vm, cards: [card(id)] });
    expect(chipTone(only('ag1'))).toBe('ok');
    expect(chipTone(only('ag3'))).toBe('warning');
    expect(chipTone(only('ag5'))).toBe('critical');
    expect(chipTone({ ...vm, cards: [] })).toBe('ok');
  });

  it('summary names the worst account (short email) and the total', () => {
    expect(chipSummary(vm)).toMatch(/^AI quotas: .+ — 8 accounts$/u);
    expect(chipSummary(vm)).not.toContain('gmail.com');
    expect(chipSummary({ ...vm, cards: [] })).toBe('AI quotas: no accounts');
    expect(chipSummary({ ...vm, cards: [card('ag1')], total: 1 })).toBe(
      'AI quotas: all 1 account OK',
    );
  });
});

describe('sidebar rows', () => {
  it('one row per account, in card order, with short email and no full address', () => {
    const rows = summaryRows(vm);
    expect(rows.map((r) => r.authIndex)).toEqual(vm.cards.map((c) => c.authIndex));
    expect(rows.every((r) => !r.who.includes('@') || r.who.endsWith('@'))).toBe(true);
    expect(rows.every((r) => r.who === shortEmail(card(r.authIndex).email))).toBe(true);
  });

  it('shows the lowest remaining with its window label', () => {
    const rows = summaryRows(vm);
    const row = (id: string) => rows.find((r) => r.authIndex === id);
    const bars = card('ag1').bars;
    const lowest = bars.reduce((a, b) => (b.remaining < a.remaining ? b : a));
    expect(row('ag1')?.value).toBe(
      `${lowest.label} ${String(Math.round(lowest.remaining * 100))} %`,
    );
    expect(row('ag4')?.level).toBe('crit');
  });

  it('keeps the pill, and an account without bars shows no value', () => {
    const rows = summaryRows(vm);
    expect(rows.find((r) => r.authIndex === 'ag5')?.pill).toEqual({
      text: 'Unauthorized',
      tone: 'fail',
    });
    expect(rows.find((r) => r.authIndex === 'ag1')?.pill).toBeNull();
    const noBars = summaryRows({ ...vm, cards: [{ ...card('ag1'), bars: [] }] });
    expect(noBars[0]?.value).toBe('');
  });
});

describe('toViewModel', () => {
  it('builds from a cache entry and tolerates garbage', () => {
    const built = toViewModel(
      { at: NOW, quotas: fixtures.quotas, health: fixtures.health },
      {},
      NOW,
    );
    expect(built.total).toBe(8);
    expect(toViewModel({ at: NOW, quotas: 'x', health: null }, {}, NOW).total).toBe(0);
  });
});
