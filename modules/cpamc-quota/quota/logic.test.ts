// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LABELS,
  buildViewModel,
  parseHealth,
  parseQuotas,
  parseStatus,
  providerLabel,
  resolveSettings,
  shortEmail,
  type QuotaViewModel,
} from './logic';

const dir = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'cpa-quota');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));

const NOW = Date.parse('2026-11-17T22:52:33Z'); // 30 min after generated_at

function fixtureVm(settings?: Parameters<typeof buildViewModel>[1]['settings']): QuotaViewModel {
  return buildViewModel(
    {
      quotas: parseQuotas(load('quotas.json')),
      health: parseHealth(load('health.json')),
    },
    { now: NOW, settings },
  );
}
const card = (vm: QuotaViewModel, id: string) => {
  const c = vm.cards.find((x) => x.authIndex === id);
  if (!c) throw new Error(`no card ${id}`);
  return c;
};

describe('parsers (defensive)', () => {
  it.each([null, undefined, 42, 'x', [], {}, { accounts: 'nope' }, { accounts: [1, null, {}] }])(
    'never throw on %j',
    (raw) => {
      expect(parseQuotas(raw).accounts).toEqual([]);
      expect(parseHealth(raw).accounts).toEqual([]);
      expect(parseStatus(raw)).toBeNull();
    },
  );

  it('parses /status', () => {
    expect(parseStatus(load('status.json'))).toEqual({
      pluginId: 'cpa-quota-api-extension',
      version: '0.3.0',
      cacheTtl: '30m0s',
      healthEnabled: true,
      hasSnapshot: true,
    });
    expect(parseStatus({ version: '1' })).toBeNull();
  });

  it('parses /quotas fixture: 8 accounts, error account and zero-time fetched_at', () => {
    const q = parseQuotas(load('quotas.json'));
    expect(q.accounts).toHaveLength(8);
    expect(q.cached).toBe(false);
    expect(q.generatedAt).toBe('2026-11-17T22:22:33.396805189Z');
    const ag5 = q.accounts.find((a) => a.authIndex === 'ag5');
    expect(ag5?.status).toBe('error');
    expect(ag5?.error).toEqual({
      code: 'quota_fetch_failed',
      message: 'upstream HTTP 401: Unauthorized',
      upstreamStatus: 401,
    });
  });

  it('derives remaining from used_percent, clamps, and skips buckets without data', () => {
    const q = parseQuotas({
      accounts: [
        {
          auth_index: 'x',
          provider: 'Claude',
          windows: [
            { id: 'five_hour', used_percent: 30 },
            { id: 'seven_day', remaining_percent: 140 },
            { id: 'broken' },
            { remaining_percent: 5 },
          ],
          models: [{ model: 'm', remaining_percent: -4, reset_at: 'garbage' }, { model: '' }],
        },
        { name: 'only-name.json' },
        { provider: 'x' },
      ],
    });
    expect(q.accounts.map((a) => a.authIndex)).toEqual(['x', 'only-name.json']);
    expect(q.accounts[0]?.provider).toBe('claude');
    expect(q.accounts[0]?.windows.map((w) => w.remainingPercent)).toEqual([70, 100]);
    expect(q.accounts[0]?.models).toEqual([{ model: 'm', remainingPercent: 0, resetAt: null }]);
    expect(q.accounts[1]?.provider).toBe('unknown');
  });

  it('parses /health: zero times become null, unknown states map to unknown', () => {
    const h = parseHealth(load('health.json'));
    const ag1 = h.accounts.find((a) => a.authIndex === 'ag1');
    expect(ag1?.lastFailureAt).toBeNull();
    expect(ag1?.state).toBe('healthy');
    const ag3 = h.accounts.find((a) => a.authIndex === 'ag3');
    expect(ag3?.lastStatusCode).toBe(503);
    expect(ag3?.recentFailures).toBe(3);
    expect(h.accounts.find((a) => a.authIndex === 'ag4')?.nextRetryAfter).toBe(
      '2026-11-18T15:10:00Z',
    );
    expect(
      parseHealth({ accounts: [{ auth_index: 'z', state: 'weird' }] }).accounts[0]?.state,
    ).toBe('unknown');
  });
});

describe('resolveSettings', () => {
  it('applies PRD defaults', () => {
    expect(resolveSettings(undefined)).toEqual({
      warnBelow: 25,
      criticalBelow: 10,
      hidden: [],
      notify: {
        quotaCritical: true,
        rateLimited: true,
        unauthorized: true,
        degraded: false,
        recovery: false,
      },
    });
  });

  it('keeps valid values, drops invalid ones and inconsistent thresholds', () => {
    const s = resolveSettings({
      warnBelow: 40,
      criticalBelow: 5,
      hidden: ['a', 3],
      notify: { degraded: true, recovery: 'yes' },
    });
    expect(s).toMatchObject({ warnBelow: 40, criticalBelow: 5, hidden: ['a'] });
    expect(s.notify.degraded).toBe(true);
    expect(s.notify.recovery).toBe(false);
    expect(resolveSettings({ warnBelow: 10, criticalBelow: 20 })).toMatchObject({
      warnBelow: 25,
      criticalBelow: 10,
    });
    expect(resolveSettings({ warnBelow: 'x' }).warnBelow).toBe(25);
  });
});

describe('shortEmail / providerLabel', () => {
  it('keeps the local part plus "@"', () => {
    expect(shortEmail('miguel@mail.com')).toBe('miguel@');
    expect(shortEmail('no-at')).toBe('no-at');
    expect(shortEmail('@odd.com')).toBe('@odd.com');
    expect(shortEmail('')).toBe('');
  });

  it('derives the label from the id: title-case, "-" and "_" become spaces', () => {
    expect(providerLabel('claude')).toBe('Claude');
    expect(providerLabel('gemini-cli')).toBe('Gemini Cli');
    expect(providerLabel('my_new-provider')).toBe('My New Provider');
    expect(providerLabel('unknown')).toBe('Unknown');
    expect(providerLabel('kimi')).toBe('Kimi');
  });
});

describe('view model from fixtures', () => {
  const vm = fixtureVm();

  it('has 8 cards joined with /health', () => {
    expect(vm.total).toBe(8);
    expect(vm.cards.every((c) => c.health !== null)).toBe(true);
  });

  it('Claude 5 h at 0 % marked available by the plugin is rate_limited (health) and attention-first', () => {
    const cl2 = card(vm, 'cl2');
    expect(cl2.bars.find((b) => b.id === 'five_hour')?.remaining).toBe(0);
    expect(cl2.state).toBe('rate_limited');
    expect(cl2.attention).toBe(true);
    expect(cl2.retryAt).toBe('2026-11-17T23:00:33.895714383Z');
    expect(vm.cards.slice(0, 4).map((c) => c.authIndex)).toContain('cl2');
  });

  it('the same account without /health comes out critical, not ok', () => {
    const noHealth = buildViewModel({ quotas: parseQuotas(load('quotas.json')) }, { now: NOW });
    const cl2 = card(noHealth, 'cl2');
    expect(cl2.state).toBe('critical');
    expect(cl2.attention).toBe(true);
    expect(noHealth.cards[0]?.authIndex).toBe('ag5');
    expect(noHealth.health).toBeNull();
    // Critical (0 %) sorts before every plain ok/warning card.
    const firstOk = noHealth.cards.findIndex((c) => c.state === 'ok' || c.state === 'warning');
    expect(noHealth.cards.findIndex((c) => c.authIndex === 'cl2')).toBeLessThan(firstOk);
  });

  it('Claude and Codex bars: labels, fractions, reset', () => {
    const cl1 = card(vm, 'cl1');
    expect(cl1.bars.map((b) => [b.label, b.remaining, b.resetAt])).toEqual([
      ['5 h', 0.62, '2026-11-18T16:42:00Z'],
      ['Weekly', 0.39, '2026-11-21T19:30:00Z'],
    ]);
    const cx1 = card(vm, 'cx1');
    expect(cx1.bars.map((b) => [b.label, b.remaining])).toEqual([
      ['5 h', 0.18],
      ['Weekly', 0.59],
    ]);
    expect(cx1.state).toBe('warning'); // 18 % < 25
    expect(cl1.state).toBe('ok');
    expect(cl1.attention).toBe(false);
  });

  it('models sharing a pool group into one bar per family set (min, model tooltip)', () => {
    const ag3 = card(vm, 'ag3');
    expect(ag3.bars.map((b) => [b.label, b.remaining])).toEqual([
      ['Claude · Gpt', 0.1],
      ['Gemini', 1],
      ['Gemini', 0.2],
    ]);
    expect(ag3.bars[1]?.models).toEqual(['gemini-3-flash']);
    expect(ag3.bars[2]?.models).toEqual(['gemini-3-pro-high']);
    expect(ag3.bars[0]?.models).toEqual([
      'claude-opus-4-6-thinking',
      'claude-sonnet-4-6',
      'gpt-oss-120b-medium',
    ]);
    expect(ag3.bars.find((b) => b.label === 'Gemini')?.resetAt).toBe('2026-11-18T19:10:00Z');
    expect(card(vm, 'ag1').state).toBe('ok');
    expect(card(vm, 'ag2').state).toBe('ok'); // min 40 %
  });

  it('keeps distinct model reset times as separate limits', () => {
    const vm2 = buildViewModel(
      {
        quotas: parseQuotas({
          accounts: [
            {
              auth_index: 'dynamic',
              provider: 'provider-x',
              email: 'x@example.test',
              models: [
                { model: 'family-one', remaining_percent: 80, reset_at: '2026-11-18T16:35:00Z' },
                { model: 'family-one', remaining_percent: 80, reset_at: '2026-11-19T16:35:00Z' },
              ],
            },
          ],
        }),
      },
      { now: NOW },
    );
    const bars = card(vm2, 'dynamic').bars;
    expect(bars).toHaveLength(2);
    expect(bars.map((bar) => bar.resetAt)).toEqual([
      '2026-11-18T16:35:00Z',
      '2026-11-19T16:35:00Z',
    ]);
  });

  it('health states take precedence over quota thresholds', () => {
    expect(card(vm, 'ag3').state).toBe('degraded'); // 10 % but degraded wins
    expect(card(vm, 'ag4').state).toBe('rate_limited');
    expect(card(vm, 'ag5').state).toBe('unauthorized');
  });

  it('error account carries code, upstream status and suggested action', () => {
    const ag5 = card(vm, 'ag5');
    expect(ag5.error).toMatchObject({ code: 'quota_fetch_failed', upstreamStatus: 401 });
    expect(ag5.error?.action).toBe(LABELS.actions.errorAuth);
    expect(ag5.bars).toEqual([]);
    expect(ag5.minRemaining).toBeNull();
  });

  it('orders attention first by severity, then lowest quota, then stable', () => {
    expect(vm.cards.map((c) => c.authIndex)).toEqual([
      'ag5', // unauthorized
      'ag4', // rate_limited, 0 %
      'cl2', // rate_limited, 0 %: ties by provider (antigravity < claude)
      'ag3', // degraded
      'cx1', // warning 18 %
      'cl1', // ok, 39 %
      'ag2', // ok, 40 %
      'ag1', // ok, 50 %
    ]);
  });

  it('summarizes providers (counts, worst per provider, display order)', () => {
    expect(vm.providers.map((p) => [p.provider, p.count, p.worst.authIndex])).toEqual([
      ['antigravity', 5, 'ag5'],
      ['claude', 2, 'cl2'],
      ['codex', 1, 'cx1'],
    ]);
    expect(vm.providers[0]?.label).toBe('Antigravity');
  });

  it('summarizes /health and cache age', () => {
    expect(vm.health).toEqual({
      total: 8,
      healthy: 4,
      degraded: 1,
      rateLimited: 2,
      unauthorized: 1,
      unavailable: 0,
      disabled: 0,
      unknown: 0,
    });
    expect(vm.cache.ageSeconds).toBe(1800);
    expect(vm.cache.cached).toBe(false);
  });

  it('cache age is null without generated_at and never negative', () => {
    const empty = buildViewModel({ quotas: parseQuotas({}) }, { now: NOW });
    expect(empty.cache.ageSeconds).toBeNull();
    const future = buildViewModel(
      { quotas: parseQuotas({ generated_at: '2030-01-01T00:00:00Z', accounts: [] }) },
      { now: NOW },
    );
    expect(future.cache.ageSeconds).toBe(0);
  });

  it('excludes hidden accounts everywhere', () => {
    const hidden = fixtureVm({ hidden: ['cl2', 'ag5'] });
    expect(hidden.total).toBe(6);
    expect(hidden.cards.map((c) => c.authIndex)).not.toContain('cl2');
    expect(hidden.providers.find((p) => p.provider === 'claude')?.count).toBe(1);
    expect(hidden.health?.total).toBe(6);
  });

  it('honours custom thresholds', () => {
    const strict = fixtureVm({ warnBelow: 60, criticalBelow: 20 });
    expect(card(strict, 'cx1').state).toBe('critical'); // 18 % < 20
    expect(card(strict, 'ag2').state).toBe('warning'); // 40 % < 60
    expect(card(strict, 'ag1').state).toBe('warning'); // 50 % < 60
  });
});

describe('edge cases', () => {
  const vmOf = (accounts: unknown[], health?: unknown) =>
    buildViewModel(
      {
        quotas: parseQuotas({ accounts }),
        ...(health === undefined ? {} : { health: parseHealth(health) }),
      },
      { now: NOW },
    );

  it('internal ids without a family never become bars or affect state', () => {
    const models = [
      { model: 'gemini-2.5-pro', remaining_percent: 80 },
      { model: 'claude-sonnet-4-5', remaining_percent: 60 },
      { model: 'chat_20706', remaining_percent: 0 },
      { model: 'chat_23310', remaining_percent: 0 },
      { model: 'tab_flash_lite_preview', remaining_percent: 0 },
      { model: 'tab_jump_flash_lite_preview', remaining_percent: 0 },
    ];
    const vm = vmOf([{ auth_index: 'a1', provider: 'antigravity', email: 'a@x.com', models }]);
    const c = vm.cards[0];
    expect(c?.bars.map((b) => b.label)).toEqual(['Claude', 'Gemini']);
    expect(c?.minRemaining).toBeCloseTo(0.6);
    expect(c?.state).toBe('ok');
    expect(c?.otherModels).toEqual([
      'chat_20706',
      'chat_23310',
      'tab_flash_lite_preview',
      'tab_jump_flash_lite_preview',
    ]);
  });

  it('an account with only family-less models has no bars and no quota state', () => {
    const vm = vmOf([
      {
        auth_index: 'a2',
        provider: 'antigravity',
        email: 'a@x.com',
        models: [{ model: 'chat_1', remaining_percent: 0 }],
      },
    ]);
    expect(vm.cards[0]?.bars).toEqual([]);
    expect(vm.cards[0]?.minRemaining).toBeNull();
    expect(vm.cards[0]?.state).toBe('ok');
  });

  it('unknown provider and windows get generic bars', () => {
    const vm = vmOf([
      {
        auth_index: 'g1',
        provider: 'gemini-cli',
        email: 'g@x.com',
        windows: [{ id: 'gemini-2.5-pro', remaining_percent: 70 }],
      },
      {
        auth_index: 'k1',
        provider: 'kimi',
        email: 'k@x.com',
        models: [
          { model: 'gemini-x', remaining_percent: 50 },
          { model: 'claude-y', remaining_percent: 20 },
        ],
      },
      { auth_index: 'n1', provider: '', email: 'n@x.com' },
    ]);
    expect(card(vm, 'g1').bars.map((b) => b.label)).toEqual(['gemini-2.5-pro']);
    expect(card(vm, 'g1').providerLabel).toBe('Gemini Cli');
    expect(card(vm, 'k1').bars.map((b) => b.label)).toEqual(['Claude', 'Gemini']);
    expect(card(vm, 'k1').providerLabel).toBe('Kimi');
    expect(card(vm, 'n1').providerLabel).toBe('Unknown');
    expect(card(vm, 'n1').state).toBe('ok');
  });

  it('models without a family are not bars (tooltip list)', () => {
    const vm = vmOf([
      {
        auth_index: 'a',
        provider: 'antigravity',
        models: [
          { model: 'other_1', remaining_percent: 33 },
          { model: 'gemini-a', remaining_percent: 90 },
        ],
      },
    ]);
    expect(card(vm, 'a').bars.map((b) => b.label)).toEqual(['Gemini']);
    expect(card(vm, 'a').otherModels).toEqual(['other_1']);
  });

  it('picks the earliest reset among the models at the group minimum', () => {
    const vm = vmOf([
      {
        auth_index: 'a',
        provider: 'antigravity',
        models: [
          { model: 'claude-a', remaining_percent: 10, reset_at: '2026-11-18T18:00:00Z' },
          { model: 'claude-b', remaining_percent: 10, reset_at: '2026-11-18T16:00:00Z' },
          { model: 'gpt-c', remaining_percent: 10 },
          { model: 'gpt-d', remaining_percent: 90, reset_at: '2026-11-18T10:00:00Z' },
        ],
      },
    ]);
    expect(card(vm, 'a').bars[0]?.resetAt).toBe('2026-11-18T10:00:00Z');
  });

  it('maps error actions by upstream status and code', () => {
    const mk = (code: string, status?: number) => ({
      auth_index: code + String(status),
      provider: 'claude',
      status: 'error',
      error: { code, message: 'm', ...(status === undefined ? {} : { upstream_status: status }) },
    });
    const vm = vmOf([
      mk('quota_fetch_failed', 403),
      mk('quota_fetch_failed', 429),
      mk('quota_fetch_failed', 503),
      mk('credential_incomplete'),
      mk('other'),
      { auth_index: 'noerr', provider: 'claude', status: 'error' },
    ]);
    const actions = vm.cards.map((c) => c.error?.action);
    expect(new Set(actions)).toEqual(
      new Set([
        LABELS.actions.errorAuth,
        LABELS.actions.errorRateLimited,
        LABELS.actions.errorUpstream,
        LABELS.actions.errorIncomplete,
        LABELS.actions.errorGeneric,
      ]),
    );
    expect(card(vm, 'noerr').error?.code).toBe('');
  });

  it('health problems on an error account win, plain error otherwise', () => {
    const acct = { auth_index: 'e', provider: 'codex', status: 'error', error: { code: 'x' } };
    expect(vmOf([acct]).cards[0]?.state).toBe('error');
    expect(
      vmOf([acct], { accounts: [{ auth_index: 'e', state: 'forbidden' }] }).cards[0]?.state,
    ).toBe('forbidden');
  });

  it('disabled accounts and unknown health do not need attention', () => {
    const vm = vmOf(
      [
        { auth_index: 'd', provider: 'codex', windows: [{ id: 'primary', remaining_percent: 50 }] },
        { auth_index: 'u', provider: 'codex', windows: [{ id: 'primary', remaining_percent: 50 }] },
      ],
      {
        accounts: [
          { auth_index: 'd', state: 'disabled' },
          { auth_index: 'u', state: 'unknown' },
        ],
      },
    );
    expect(card(vm, 'd')).toMatchObject({ state: 'disabled', attention: false });
    expect(card(vm, 'u')).toMatchObject({ state: 'ok', health: 'unknown' });
    expect(vm.health).toMatchObject({ disabled: 1, unknown: 1 });
  });

  it('counts unavailable and forbidden in the health summary', () => {
    const vm = vmOf([], {
      accounts: [
        { auth_index: 'a', state: 'unavailable' },
        { auth_index: 'b', state: 'forbidden' },
      ],
    });
    expect(vm.health).toMatchObject({ unavailable: 1, unauthorized: 1, total: 2 });
  });

  it('ties break by email then auth_index', () => {
    const vm = vmOf([
      { auth_index: '2', provider: 'codex', email: 'b@x' },
      { auth_index: '1', provider: 'codex', email: 'b@x' },
      { auth_index: '3', provider: 'codex', email: 'a@x' },
    ]);
    expect(vm.cards.map((c) => c.authIndex)).toEqual(['3', '1', '2']);
  });
});

describe('data-driven (nothing provider-specific)', () => {
  const vmOf = (accounts: unknown[], health?: unknown) =>
    buildViewModel(
      {
        quotas: parseQuotas({ accounts }),
        ...(health === undefined ? {} : { health: parseHealth(health) }),
      },
      { now: NOW },
    );

  it('window labels come from window_seconds, ordered by duration', () => {
    const vm = vmOf([
      {
        auth_index: 'z1',
        provider: 'acme-ai',
        email: 'z@x.com',
        windows: [
          { id: 'b', remaining_percent: 50, window_seconds: 604800 },
          { id: 'a', remaining_percent: 40, window_seconds: 5400 },
          { id: 'c', remaining_percent: 30, window_seconds: 172800 },
          { id: 'd', remaining_percent: 20, window_seconds: 2700 },
          { id: 'e', remaining_percent: 10, window_seconds: 86400 },
          { id: 'raw_id', remaining_percent: 60 },
        ],
      },
    ]);
    expect(card(vm, 'z1').bars.map((b) => b.label)).toEqual([
      '45 min',
      '1 h 30 min',
      '1 d',
      '2 d',
      'Weekly',
      'raw_id',
    ]);
    expect(card(vm, 'z1').providerLabel).toBe('Acme Ai');
  });

  it('ids like five_hour / seven_day are read generically when seconds are missing', () => {
    const vm = vmOf([
      {
        auth_index: 'z2',
        provider: 'p',
        windows: [
          { id: 'seven_day', remaining_percent: 50 },
          { id: 'five_hour', remaining_percent: 40 },
        ],
      },
    ]);
    expect(card(vm, 'z2').bars.map((b) => b.label)).toEqual(['5 h', 'Weekly']);
  });

  it('unknown provider with unknown model families: pool grouping, tooltip for the rest', () => {
    const reset = '2026-11-18T16:00:00Z';
    const vm = vmOf([
      {
        auth_index: 'u1',
        provider: 'zeta-labs',
        email: 'u@x.com',
        models: [
          { model: 'foo-1', remaining_percent: 30, reset_at: reset },
          { model: 'bar-2', remaining_percent: 30, reset_at: reset },
          { model: 'baz-3', remaining_percent: 70, reset_at: reset },
          { model: 'baz-4', remaining_percent: 90, reset_at: reset },
          { model: 'internal_9', remaining_percent: 0 },
        ],
      },
    ]);
    const c = card(vm, 'u1');
    expect(c.providerLabel).toBe('Zeta Labs');
    expect(c.bars.map((b) => [b.label, b.remaining])).toEqual([
      ['Bar · Foo', 0.3],
      ['Baz', 0.7],
      ['Baz', 0.9],
    ]);
    expect(c.bars[0]?.models).toEqual(['bar-2', 'foo-1']);
    expect(c.otherModels).toEqual(['internal_9']);
    expect(c.minRemaining).toBe(0.3);
  });

  it('renders normalized groups and every bucket without model heuristics', () => {
    const vm = buildViewModel(
      {
        quotas: parseQuotas({
          accounts: [
            {
              auth_index: 'normalized',
              provider: 'provider-x',
              groups: [
                {
                  displayName: 'Gemini models',
                  buckets: [
                    {
                      window: '5-hour limit',
                      remainingFraction: 0.8,
                      resetTime: '2026-11-19T01:00:00Z',
                    },
                    {
                      window: 'Weekly limit',
                      remaining_fraction: 0.6,
                      reset_time: '2026-11-25T01:00:00Z',
                    },
                  ],
                },
                {
                  display_name: 'Claude and GPT models',
                  buckets: [
                    { window: '5-hour limit', remainingFraction: 0.7 },
                    { window: 'Weekly limit', remainingFraction: 0.5, description: 'shared pool' },
                  ],
                },
              ],
              models: [{ model: 'ignored-model', remaining_percent: 1 }],
            },
          ],
        }),
      },
      { now: NOW },
    );
    const c = card(vm, 'normalized');
    expect(c.bars.map((bar) => [bar.groupLabel, bar.label, bar.remaining])).toEqual([
      ['Gemini models', '5-hour limit', 0.8],
      ['Gemini models', 'Weekly limit', 0.6],
      ['Claude and GPT models', '5-hour limit', 0.7],
      ['Claude and GPT models', 'Weekly limit', 0.5],
    ]);
    expect(c.bars[3]?.description).toBe('shared pool');
    expect(c.bars[0]?.models).toEqual([]);
  });

  it('providers are ordered by severity, then alphabetically (no fixed list)', () => {
    const vm = vmOf([
      { auth_index: 'a', provider: 'beta', windows: [{ id: 'x', remaining_percent: 80 }] },
      { auth_index: 'b', provider: 'alpha', windows: [{ id: 'x', remaining_percent: 80 }] },
      { auth_index: 'c', provider: 'gamma', windows: [{ id: 'x', remaining_percent: 2 }] },
    ]);
    expect(vm.providers.map((p) => p.provider)).toEqual(['gamma', 'alpha', 'beta']);
  });

  it('module sources name no provider (tests and README excluded)', () => {
    const root = join(import.meta.dirname, '..');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('__tests__/'));
    expect(files).toContain('quota/logic.ts');
    const found = files.filter((f) =>
      /claude|codex|antigravity|gemini|gpt/iu.test(readFileSync(join(root, f), 'utf8')),
    );
    expect(found).toEqual([]);
  });
});
