import type { ModuleContext } from '../../core/sdk';
import {
  CACHE_SHARE,
  CACHE_KEY,
  createClient,
  readCache,
  readConfig,
  type CacheEntry,
  type Failure,
} from './data';
import { resolveSettings, type QuotaViewModel } from './quota/logic';
import { chipSummary, chipTone, toViewModel } from './model';
import { diff, toSnapshot, type Snapshot } from './quota/notify';

type QuotaContext = Pick<
  ModuleContext,
  'http' | 'settings' | 'schedule' | 'toast' | 'openPanel' | 'openSidebar' | 'on' | 'icons' | 'log'
>;

const BASE_LABEL = 'AI quotas';
/** Bus topic the popover uses to ask the bar that opened it to open the control center. */
export const OPEN_SIDEBAR_TOPIC = 'open-sidebar';

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: QuotaContext): void {
  unmount();
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  // One id per bar window: the popover payload carries it so only that bar opens the sidebar.
  const barId = `bar-${Math.random().toString(36).slice(2, 10)}`;

  let settings: unknown = ctx.settings.get();
  let config = readConfig(settings);
  let client = createClient({ http: ctx.http, log: ctx.log }, () => config);
  // Kept in memory only. Across bar windows the core toast limiter (shared through localStorage,
  // 1 per tag / 5 min) removes duplicates, so no cross-window election is needed.
  let previous: Snapshot | null = null;
  let lastEntry: CacheEntry | undefined;
  let vm: QuotaViewModel | undefined;
  let failure: Failure | undefined;
  let disposed = false;

  const chip = doc.createElement('button');
  chip.type = 'button';
  chip.className = 'axi-chip cpamc-quota-chip axi-state-active';
  chip.setAttribute('aria-label', BASE_LABEL);
  chip.title = BASE_LABEL;
  chip.append(ctx.icons.render('gauge_quota'));
  el.append(chip);

  const onClick = (): void => {
    ctx.openPanel({ bar: barId });
  };
  chip.addEventListener('click', onClick);

  function paint(): void {
    let label = BASE_LABEL;
    let tone = 'axi-state-active';
    let icon = 'gauge_quota';
    if (failure !== undefined) {
      label = `${BASE_LABEL}: ${failure.reason}`;
      tone = 'axi-state-failed';
      icon = 'warning_alert';
    } else if (vm !== undefined) {
      label = chipSummary(vm);
      const state = chipTone(vm);
      tone =
        state === 'critical'
          ? 'axi-state-critical'
          : state === 'warning'
            ? 'axi-state-warning'
            : 'axi-state-active';
    }
    chip.className = `axi-chip cpamc-quota-chip ${tone}`;
    // Icon only: no percent, meter or badge (BRIEF-quota decision).
    chip.replaceChildren(ctx.icons.render(icon));
    chip.setAttribute('aria-label', label);
    chip.title = label;
  }

  function apply(entry: CacheEntry): void {
    if (lastEntry !== undefined && entry.at < lastEntry.at) return;
    lastEntry = entry;
    const resolved = resolveSettings(settings);
    const now = Date.now();
    vm = toViewModel(entry, resolved, now);
    // First cycle (previous === null) only sets the baseline; diff returns no events for it.
    const next = toSnapshot(vm, resolved.criticalBelow, previous, now);
    const events = diff(previous, next, resolved);
    previous = next;
    failure = undefined;
    paint();
    for (const event of events) {
      void ctx.toast({ title: event.title, body: event.body, tag: event.tag });
    }
  }

  async function cycle(): Promise<void> {
    try {
      const result = await client.read({ maxAgeMs: config.refreshMs * CACHE_SHARE });
      if (disposed) return;
      if (result.ok) apply(result.entry);
      else {
        failure = result.failure;
        paint();
      }
    } catch (error) {
      // Never log the error object or any body: only its type.
      ctx.log.error(
        `cpamc-quota: cycle crashed (${error instanceof Error ? error.name : 'error'})`,
      );
    }
  }

  let stop = ctx.schedule(config.refreshMs, cycle);

  const onStorage = (event: StorageEvent): void => {
    if (event.key !== CACHE_KEY) return;
    const entry = readCache();
    if (entry) apply(entry);
  };
  win?.addEventListener('storage', onStorage);

  const offBus = ctx.on(OPEN_SIDEBAR_TOPIC, (data) => {
    const target =
      typeof data === 'object' && data !== null ? (data as { bar?: unknown }).bar : undefined;
    if (target === barId) ctx.openSidebar('cpamc-quota');
  });

  const offSettings = ctx.settings.onChange((value) => {
    settings = value;
    const next = readConfig(value);
    const rescheduled = next.refreshMs !== config.refreshMs;
    const rebased = next.base !== config.base;
    config = next;
    if (rebased) client = createClient({ http: ctx.http, log: ctx.log }, () => config);
    if (rescheduled) {
      stop();
      stop = ctx.schedule(config.refreshMs, cycle);
    }
    if (lastEntry !== undefined && failure === undefined) {
      // New thresholds repaint the chip; re-baseline so they do not fire toasts by themselves.
      const resolved = resolveSettings(settings);
      vm = toViewModel(lastEntry, resolved, Date.now());
      previous = toSnapshot(vm, resolved.criticalBelow, previous, Date.now());
      paint();
    }
  });

  cleanup = () => {
    disposed = true;
    try {
      stop();
      offBus();
      offSettings();
      win?.removeEventListener('storage', onStorage);
    } finally {
      chip.removeEventListener('click', onClick);
      chip.remove();
    }
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
