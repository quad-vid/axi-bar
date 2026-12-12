// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildViewModel, parseHealth, parseQuotas, type QuotaSettingsInput } from './logic';
import { diff, toSnapshot, type Snapshot, type TimeFormatter } from './notify';

const T0 = Date.parse('2026-11-18T10:00:00Z');
const RESET_1 = '2026-11-18T16:42:00Z';
const RESET_2 = '2026-11-18T21:42:00Z';
const fmt: TimeFormatter = (iso) => iso.slice(11, 16); // "16:42" (UTC, deterministic)

interface Spec {
  id?: string;
  email?: string;
  provider?: string;
  /** remaining percent of the 5 h window */
  five?: number;
  reset?: string;
  health?: string;
  retry?: string;
  failures?: number;
  code?: number;
}

function snap(specs: Spec[], prev: Snapshot | null = null, opts: { now?: number } = {}): Snapshot {
  const accounts = specs.map((s) => ({
    auth_index: s.id ?? 'a1',
    provider: s.provider ?? 'claude',
    email: s.email ?? 'miguel@mail.com',
    status: 'available',
    windows: [
      { id: 'five_hour', remaining_percent: s.five ?? 80, reset_at: s.reset ?? RESET_1 },
      { id: 'seven_day', remaining_percent: 90, reset_at: '2026-11-21T19:30:00Z' },
    ],
  }));
  const health = specs.map((s) => ({
    auth_index: s.id ?? 'a1',
    state: s.health ?? 'healthy',
    ...(s.retry ? { next_retry_after: s.retry } : {}),
    recent_failures: s.failures ?? 0,
    ...(s.code ? { last_status_code: s.code } : {}),
  }));
  const vm = buildViewModel(
    { quotas: parseQuotas({ accounts }), health: parseHealth({ accounts: health }) },
    { now: T0 },
  );
  return toSnapshot(vm, 10, prev, opts.now ?? T0);
}

const run = (prev: Snapshot | null, next: Snapshot, settings?: QuotaSettingsInput) =>
  diff(prev, next, settings, fmt);

describe('diff: first cycle and no-ops', () => {
  it('first cycle (prev null) emits nothing, even for bad accounts', () => {
    expect(run(null, snap([{ five: 2, health: 'unauthorized' }]))).toEqual([]);
  });

  it('identical cycles emit nothing', () => {
    const a = snap([{ five: 50 }]);
    expect(run(a, snap([{ five: 50 }], a))).toEqual([]);
  });

  it('an account that is already critical on the first cycle does not notify later', () => {
    const base = snap([{ five: 3 }]);
    expect(run(base, snap([{ five: 3 }], base))).toEqual([]);
  });
});

describe('diff: transitions (table)', () => {
  const cases: {
    name: string;
    before: Spec;
    after: Spec;
    kind: string;
    body: string;
    settings?: QuotaSettingsInput;
  }[] = [
    {
      name: 'quota drops below criticalBelow',
      before: { five: 40 },
      after: { five: 8 },
      kind: 'quotaCritical',
      body: 'Claude miguel@: 5 h at 8 %, resets 16:42',
    },
    {
      name: 'ok → rate_limited with retry time',
      before: {},
      after: { health: 'rate_limited', retry: '2026-11-18T15:10:00Z' },
      kind: 'rateLimited',
      body: 'Claude miguel@ rate limited until 15:10',
    },
    {
      name: 'rate_limited without retry time',
      before: {},
      after: { health: 'rate_limited' },
      kind: 'rateLimited',
      body: 'Claude miguel@ rate limited',
    },
    {
      name: '→ unauthorized',
      before: {},
      after: { health: 'unauthorized' },
      kind: 'unauthorized',
      body: 'Claude miguel@ unauthorized: sign in again in CPAMC',
    },
    {
      name: '→ forbidden',
      before: {},
      after: { health: 'forbidden' },
      kind: 'unauthorized',
      body: 'Claude miguel@ access denied: check the account in CPAMC',
    },
    {
      name: '→ degraded (toggle on)',
      before: {},
      after: { health: 'degraded', failures: 3, code: 503 },
      kind: 'degraded',
      body: 'Claude miguel@ degraded: 3 recent failures, last 503',
      settings: { notify: { degraded: true } },
    },
    {
      name: '→ degraded without status code',
      before: {},
      after: { health: 'degraded', failures: 2 },
      kind: 'degraded',
      body: 'Claude miguel@ degraded: 2 recent failures',
      settings: { notify: { degraded: true } },
    },
    {
      name: 'rate_limited → healthy (recovery on)',
      before: { health: 'rate_limited' },
      after: {},
      kind: 'recovery',
      body: 'Claude miguel@ is operational again',
      settings: { notify: { recovery: true } },
    },
    {
      name: 'unauthorized → healthy (recovery on)',
      before: { health: 'unauthorized' },
      after: {},
      kind: 'recovery',
      body: 'Claude miguel@ is operational again',
      settings: { notify: { recovery: true } },
    },
  ];

  it.each(cases)('$name', ({ before, after, kind, body, settings }) => {
    const prev = snap([before]);
    const events = run(prev, snap([after], prev), settings);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind, authIndex: 'a1', body });
    expect(events[0]?.title).not.toBe('');
    expect(events[0]?.tag).toContain('a1');
  });

  it('does not repeat while the state stays the same', () => {
    const p0 = snap([{}]);
    const p1 = snap([{ health: 'rate_limited' }], p0);
    expect(run(p0, p1)).toHaveLength(1);
    expect(run(p1, snap([{ health: 'rate_limited' }], p1))).toEqual([]);
  });

  it('rate_limited → unauthorized notifies unauthorized only; unauthorized → forbidden does too', () => {
    const a = snap([{ health: 'rate_limited' }]);
    expect(run(a, snap([{ health: 'unauthorized' }], a)).map((e) => e.kind)).toEqual([
      'unauthorized',
    ]);
    const b = snap([{ health: 'unauthorized' }]);
    expect(run(b, snap([{ health: 'forbidden' }], b)).map((e) => e.kind)).toEqual(['unauthorized']);
  });

  it('no recovery from unknown/disabled/null health or when already healthy', () => {
    const p = snap([{ health: 'disabled' }]);
    expect(run(p, snap([{}], p), { notify: { recovery: true } })).toEqual([]);
    const q = snap([{}]);
    expect(run(q, snap([{}], q), { notify: { recovery: true } })).toEqual([]);
  });

  it('a health problem hides quotaCritical (own-state precedence)', () => {
    const prev = snap([{ five: 50 }]);
    const next = snap([{ five: 2, health: 'rate_limited' }], prev);
    expect(run(prev, next).map((e) => e.kind)).toEqual(['rateLimited']);
  });
});

describe('diff: quotaCritical once per reset_at', () => {
  it('notifies once, stays silent across cycles, notifies again when reset_at changes', () => {
    const c0 = snap([{ five: 50 }]);
    const c1 = snap([{ five: 8 }], c0);
    expect(run(c0, c1)).toHaveLength(1);

    const c2 = snap([{ five: 6 }], c1);
    expect(run(c1, c2)).toEqual([]);
    const c3 = snap([{ five: 0 }], c2);
    expect(run(c2, c3)).toEqual([]);

    // Recovers above the threshold, then drops again in the same window: still silent.
    const c4 = snap([{ five: 70 }], c3);
    const c5 = snap([{ five: 5 }], c4);
    expect(run(c4, c5)).toEqual([]);

    // New window (reset_at changed): notifies again.
    const c6 = snap([{ five: 4, reset: RESET_2 }], c5);
    const events = run(c5, c6);
    expect(events).toHaveLength(1);
    expect(events[0]?.body).toBe('Claude miguel@: 5 h at 4 %, resets 21:42');
  });

  it('forgets windows whose reset_at is in the past so a repeated reset_at can notify', () => {
    const c0 = snap([{ five: 50 }]);
    const c1 = snap([{ five: 8 }], c0);
    const later = Date.parse('2026-11-18T17:00:00Z'); // after RESET_1
    const c2 = snap([{ five: 90 }], c1, { now: later });
    expect(c2.seenCritical.size).toBe(0);
  });

  it('notifies independently per window (5 h and weekly)', () => {
    const mk = (five: number, week: number, prev: Snapshot | null) => {
      const vm = buildViewModel(
        {
          quotas: parseQuotas({
            accounts: [
              {
                auth_index: 'a1',
                provider: 'claude',
                email: 'miguel@mail.com',
                windows: [
                  { id: 'five_hour', remaining_percent: five, reset_at: RESET_1 },
                  { id: 'seven_day', remaining_percent: week, reset_at: '2026-11-21T19:30:00Z' },
                ],
              },
            ],
          }),
        },
        { now: T0 },
      );
      return toSnapshot(vm, 10, prev, T0);
    };
    const a = mk(50, 50, null);
    const b = mk(5, 50, a);
    expect(run(a, b).map((e) => e.body)).toEqual(['Claude miguel@: 5 h at 5 %, resets 16:42']);
    const c = mk(5, 3, b);
    expect(run(b, c).map((e) => e.body)).toEqual(['Claude miguel@: Weekly at 3 %, resets 19:30']);
  });

  it('omits the reset clause when reset_at is unknown', () => {
    const mk = (five: number, prev: Snapshot | null) => {
      const vm = buildViewModel(
        {
          quotas: parseQuotas({
            accounts: [
              {
                auth_index: 'a1',
                provider: 'codex',
                email: 'x@y.com',
                windows: [{ id: 'primary', remaining_percent: five }],
              },
            ],
          }),
        },
        { now: T0 },
      );
      return toSnapshot(vm, 10, prev, T0);
    };
    const a = mk(50, null);
    expect(run(a, mk(7, a))[0]?.body).toBe('Codex x@: primary at 7 %');
  });

  it('respects criticalBelow passed to toSnapshot', () => {
    const vmOf = (five: number) =>
      buildViewModel(
        {
          quotas: parseQuotas({
            accounts: [
              {
                auth_index: 'a1',
                provider: 'claude',
                email: 'm@x',
                windows: [{ id: 'five_hour', remaining_percent: five, reset_at: RESET_1 }],
              },
            ],
          }),
        },
        { now: T0, settings: { warnBelow: 50, criticalBelow: 20 } },
      );
    const a = toSnapshot(vmOf(60), 20, null, T0);
    const b = toSnapshot(vmOf(15), 20, a, T0);
    expect(run(a, b)).toHaveLength(1);
  });
});

describe('diff: toggles', () => {
  const off = (key: string) => ({ notify: { [key]: false } as Record<string, boolean> });

  it.each([
    ['quotaCritical', { five: 50 }, { five: 5 }],
    ['rateLimited', {}, { health: 'rate_limited' }],
    ['unauthorized', {}, { health: 'unauthorized' }],
  ] as [string, Spec, Spec][])('%s off silences the event', (key, before, after) => {
    const prev = snap([before]);
    const next = snap([after], prev);
    expect(run(prev, next)).toHaveLength(1);
    expect(run(prev, next, off(key))).toEqual([]);
  });

  it('degraded and recovery are off by default', () => {
    const p = snap([{}]);
    expect(run(p, snap([{ health: 'degraded' }], p))).toEqual([]);
    const q = snap([{ health: 'rate_limited' }]);
    expect(run(q, snap([{}], q))).toEqual([]);
  });
});

describe('diff: accounts appearing and disappearing', () => {
  it('a new account gets no events on its first appearance (baseline)', () => {
    const prev = snap([{ id: 'a1' }]);
    const next = snap([{ id: 'a1' }, { id: 'a2', health: 'unauthorized', five: 1 }], prev);
    expect(run(prev, next)).toEqual([]);
  });

  it('a disappeared account is forgotten; if it returns it is a baseline again', () => {
    const c0 = snap([{ id: 'a1' }, { id: 'a2', five: 50 }]);
    const c1 = snap([{ id: 'a1' }], c0);
    expect(run(c0, c1)).toEqual([]);
    expect(c1.accounts.has('a2')).toBe(false);
    const c2 = snap([{ id: 'a1' }, { id: 'a2', five: 3 }], c1);
    expect(run(c1, c2)).toEqual([]);
  });

  it('events are per account with distinct tags', () => {
    const prev = snap([{ id: 'a1' }, { id: 'a2', email: 'dani@x.com', provider: 'antigravity' }]);
    const next = snap(
      [
        { id: 'a1', health: 'rate_limited' },
        { id: 'a2', email: 'dani@x.com', provider: 'antigravity', health: 'rate_limited' },
      ],
      prev,
    );
    const events = run(prev, next);
    expect(events.map((e) => e.authIndex).sort()).toEqual(['a1', 'a2']);
    expect(new Set(events.map((e) => e.tag)).size).toBe(2);
    expect(events.find((e) => e.authIndex === 'a2')?.body).toBe('Antigravity dani@ rate limited');
  });
});

describe('default time formatter', () => {
  it('formats HH:MM without an injected formatter', () => {
    const prev = snap([{}]);
    const next = snap([{ health: 'rate_limited', retry: '2026-11-18T15:10:00Z' }], prev);
    const [event] = diff(prev, next);
    expect(event?.body).toMatch(/^Claude miguel@ rate limited until \d{2}:\d{2}$/);
  });
});
