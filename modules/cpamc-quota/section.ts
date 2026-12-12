import type { SectionContext } from '../../core/sdk/types';
import {
  CACHE_SHARE,
  createClient,
  readCache,
  readConfig,
  watchCache,
  type CacheEntry,
  type Failure,
} from './data';
import { node } from './view/dom';
import { resolveSettings, type QuotaSettingsInput } from './quota/logic';
import { healthParts, summaryRows, toViewModel } from './model';
import { ensureStyles } from './styles';

export type QuotaSectionContext = Pick<SectionContext, 'http' | 'settings' | 'icons' | 'log'>;

/** Sidebar section: /health summary plus one compact row per account. */
export function mountSection(target: HTMLElement, ctx: QuotaSectionContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  const config = readConfig(ctx.settings.get());
  const client = createClient({ http: ctx.http, log: ctx.log }, () => config);
  let entry: CacheEntry | undefined = readCache() ?? undefined;
  let failure: Failure | undefined;
  let disposed = false;

  const root = node(doc, 'div');
  target.replaceChildren(root);

  function render(): void {
    root.replaceChildren();
    const vm =
      entry === undefined
        ? undefined
        : toViewModel(entry, ctx.settings.get<QuotaSettingsInput>(), Date.now());
    if (failure !== undefined && vm === undefined) {
      const box = node(doc, 'div', 'qt-fail');
      box.setAttribute('role', 'alert');
      box.append(ctx.icons.render('warning_alert'), node(doc, 'span', undefined, failure.reason));
      root.append(box);
      return;
    }
    if (vm === undefined) {
      root.append(node(doc, 'div', 'qt-empty', 'Loading…'));
      return;
    }
    const parts = healthParts(vm.health);
    if (parts.length > 0) {
      const pool = node(doc, 'div', 'qt-pool');
      parts.forEach((p, i) => {
        const span = node(doc, 'span');
        span.append(node(doc, 'b', p.tone, p.text));
        if (i < parts.length - 1) span.append(' ·');
        pool.append(span);
      });
      root.append(pool);
    }
    if (vm.cards.length === 0) root.append(node(doc, 'div', 'qt-empty', 'No accounts reported'));
    for (const row of summaryRows(vm, resolveSettings(ctx.settings.get()))) {
      const el = node(doc, 'div', `qt-srow ${row.level}`.trim());
      el.dataset.account = row.authIndex;
      el.dataset.provider = row.provider;
      const who = node(doc, 'span', 'qt-prov');
      who.style.setProperty('--c', row.color);
      who.append(node(doc, 'span', 'qt-who', row.who));
      el.append(who);
      if (row.pill) el.append(node(doc, 'span', `qt-pill ${row.pill.tone}`, row.pill.text));
      else el.append(node(doc, 'span'));
      el.append(node(doc, 'span', 'v', row.value));
      root.append(el);
    }
  }

  async function cycle(): Promise<void> {
    const result = await client.read({ maxAgeMs: config.refreshMs * CACHE_SHARE });
    if (disposed) return;
    if (result.ok) {
      entry = result.entry;
      failure = undefined;
    } else failure = result.failure;
    render();
  }

  render();
  const unwatch = watchCache(doc.defaultView, (next) => {
    entry = next;
    failure = undefined;
    render();
  });
  void cycle();
  const off = ctx.settings.onChange(() => {
    render();
  });
  return () => {
    disposed = true;
    unwatch();
    off();
  };
}
