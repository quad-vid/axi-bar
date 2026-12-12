/**
 * Pure notification diffing for the quota module (PRD §10.5, D11).
 * Compares the previous cycle's snapshot with the current one and returns
 * events; the caller decides how to show them. No I/O, no timers.
 */
import {
  resolveSettings,
  shortEmail,
  type AccountCard,
  type HealthState,
  type QuotaSettingsInput,
  type QuotaViewModel,
} from './logic';

export type QuotaEventKind =
  'quotaCritical' | 'rateLimited' | 'unauthorized' | 'degraded' | 'recovery';

export interface QuotaEvent {
  kind: QuotaEventKind;
  authIndex: string;
  /** Stable toast tag: a newer toast with the same tag replaces the older one. */
  tag: string;
  title: string;
  body: string;
}

export interface SnapshotBar {
  id: string;
  label: string;
  remaining: number;
  resetAt: string | null;
}

export interface SnapshotAccount {
  authIndex: string;
  providerLabel: string;
  email: string;
  health: HealthState | null;
  retryAt: string | null;
  recentFailures: number;
  lastStatusCode: number | null;
  bars: SnapshotBar[];
  /** Keys (`authIndex|barId|resetAt`) of bars currently below criticalBelow. */
  criticalKeys: string[];
}

export interface Snapshot {
  accounts: Map<string, SnapshotAccount>;
  /**
   * Critical windows already seen (and so already notified or baselined).
   * Carried across cycles so a window notifies once per `reset_at`.
   */
  seenCritical: Set<string>;
}

const criticalKey = (authIndex: string, bar: SnapshotBar): string =>
  `${authIndex}|${bar.id}|${bar.resetAt ?? ''}`;

/**
 * Builds the snapshot of a cycle from its view model. `prev` carries the
 * already-seen critical windows forward; entries for windows that are no
 * longer critical and whose `reset_at` passed (or is unknown) are dropped,
 * so the next window notifies again.
 */
export function toSnapshot(
  vm: QuotaViewModel,
  criticalBelow: number,
  prev: Snapshot | null = null,
  now: number = Date.now(),
): Snapshot {
  const accounts = new Map<string, SnapshotAccount>();
  const current = new Set<string>();
  for (const card of vm.cards) {
    const bars = card.bars.map((b) => ({
      id: b.id,
      label: b.label,
      remaining: b.remaining,
      resetAt: b.resetAt,
    }));
    // Health problems take precedence over quota (same as the own state).
    const criticalKeys =
      card.state === 'critical'
        ? bars
            .filter((b) => b.remaining * 100 < criticalBelow)
            .map((b) => criticalKey(card.authIndex, b))
        : [];
    for (const k of criticalKeys) current.add(k);
    accounts.set(card.authIndex, snapshotAccount(card, bars, criticalKeys));
  }
  const seen = new Set(current);
  for (const key of prev?.seenCritical ?? []) {
    const reset = Date.parse(key.slice(key.lastIndexOf('|') + 1));
    if (!Number.isNaN(reset) && reset > now && accounts.has(key.slice(0, key.indexOf('|')))) {
      seen.add(key);
    }
  }
  return { accounts, seenCritical: seen };
}

function snapshotAccount(
  card: AccountCard,
  bars: SnapshotBar[],
  criticalKeys: string[],
): SnapshotAccount {
  return {
    authIndex: card.authIndex,
    providerLabel: card.providerLabel,
    email: card.email,
    health: card.health,
    retryAt: card.retryAt,
    recentFailures: card.context?.recentFailures ?? 0,
    lastStatusCode: card.context?.lastStatusCode ?? null,
    bars,
    criticalKeys,
  };
}

/** Formats an ISO timestamp as a clock time ("16:42"); injected for determinism. */
export type TimeFormatter = (iso: string) => string;

const defaultFormat: TimeFormatter = (iso) => {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const PROBLEMS: ReadonlySet<HealthState> = new Set([
  'rate_limited',
  'unauthorized',
  'forbidden',
  'unavailable',
  'degraded',
]);

/**
 * Events between two cycles. First cycle (`prev` null) only sets the
 * baseline. Accounts that appear get no events (baseline); accounts that
 * disappear are forgotten.
 */
export function diff(
  prev: Snapshot | null,
  next: Snapshot,
  settingsInput?: QuotaSettingsInput,
  format: TimeFormatter = defaultFormat,
): QuotaEvent[] {
  if (prev === null) return [];
  const { notify } = resolveSettings(settingsInput);
  const events: QuotaEvent[] = [];

  for (const account of next.accounts.values()) {
    const before = prev.accounts.get(account.authIndex);
    if (before === undefined) continue;
    const who = `${account.providerLabel} ${shortEmail(account.email)}`;
    const make = (kind: QuotaEventKind, title: string, body: string, tagExtra = ''): void => {
      events.push({
        kind,
        authIndex: account.authIndex,
        tag: `cpamc-quota:${account.authIndex}:${kind}${tagExtra}`,
        title,
        body,
      });
    };
    const entered = (state: HealthState): boolean =>
      account.health === state && before.health !== state;

    if (notify.quotaCritical) {
      for (const bar of account.bars) {
        const key = criticalKey(account.authIndex, bar);
        if (account.criticalKeys.includes(key) && !prev.seenCritical.has(key)) {
          const reset = bar.resetAt === null ? '' : `, resets ${format(bar.resetAt)}`;
          make(
            'quotaCritical',
            'AI quota low',
            `${who}: ${bar.label} at ${Math.round(bar.remaining * 100)} %${reset}`,
            `:${bar.id}`,
          );
        }
      }
    }
    if (notify.rateLimited && entered('rate_limited')) {
      const until = account.retryAt === null ? '' : ` until ${format(account.retryAt)}`;
      make('rateLimited', 'Account rate limited', `${who} rate limited${until}`);
    }
    if (notify.unauthorized && (entered('unauthorized') || entered('forbidden'))) {
      make(
        'unauthorized',
        'Account needs attention',
        account.health === 'forbidden'
          ? `${who} access denied: check the account in CPAMC`
          : `${who} unauthorized: sign in again in CPAMC`,
      );
    }
    if (notify.degraded && entered('degraded')) {
      const last = account.lastStatusCode === null ? '' : `, last ${account.lastStatusCode}`;
      make(
        'degraded',
        'Account degraded',
        `${who} degraded: ${account.recentFailures} recent failures${last}`,
      );
    }
    if (
      notify.recovery &&
      account.health === 'healthy' &&
      before.health !== null &&
      PROBLEMS.has(before.health)
    ) {
      make('recovery', 'Account recovered', `${who} is operational again`);
    }
  }
  return events;
}
