import type { PanelContext } from '../../core/sdk/types';
import {
  CACHE_SHARE,
  cooldownRemainingMs,
  createClient,
  readCache,
  readConfig,
  watchCache,
  type CacheEntry,
  type Failure,
} from './data';
import { node } from './view/dom';
import {
  resolveSettings,
  shortEmail,
  type AccountCard,
  type QuotaSettingsInput,
  type QuotaViewModel,
} from './quota/logic';
import {
  ageText,
  barLevel,
  barText,
  cardTone,
  contextLine,
  filterCards,
  filters,
  healthParts,
  pillFor,
  providerColor,
  resetText,
  toViewModel,
} from './model';
import { ensureStyles } from './styles';

export type QuotaPanelContext = Pick<
  PanelContext,
  'http' | 'settings' | 'schedule' | 'icons' | 'log' | 'payload' | 'emit' | 'close'
>;

/** Bus topic handled by the bar window that opened this popover. */
const OPEN_SIDEBAR_TOPIC = 'open-sidebar';

export function mountPanel(target: HTMLElement, ctx: QuotaPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);

  const config = readConfig(ctx.settings.get());
  const client = createClient({ http: ctx.http, log: ctx.log }, () => config);
  let entry: CacheEntry | undefined;
  let failure: Failure | undefined;
  let filter = 'all';
  let loading = false;
  let disposed = false;
  const barId =
    typeof ctx.payload === 'object' && ctx.payload !== null
      ? (ctx.payload as { bar?: unknown }).bar
      : undefined;

  const head = node(doc, 'div', 'qt-head');
  const pool = node(doc, 'div', 'qt-pool');
  const filterRow = node(doc, 'div', 'qt-filters');
  filterRow.setAttribute('role', 'group');
  filterRow.setAttribute('aria-label', 'Provider filter');
  const body = node(doc, 'div', 'qt-body');
  const foot = node(doc, 'div', 'qt-foot');
  const checkBtn = node(doc, 'button', 'qt-btn');
  checkBtn.type = 'button';
  const sidebarBtn = node(doc, 'button', 'qt-btn');
  sidebarBtn.type = 'button';
  sidebarBtn.append(
    ctx.icons.render('chevron_right'),
    node(doc, 'span', undefined, 'Open in control center'),
  );
  foot.append(checkBtn, sidebarBtn);
  target.replaceChildren(head, pool, filterRow, body, foot);

  const viewModel = (): QuotaViewModel | undefined =>
    entry === undefined
      ? undefined
      : toViewModel(entry, ctx.settings.get<QuotaSettingsInput>(), Date.now());

  function renderCard(card: AccountCard, vm: QuotaViewModel, now: number): HTMLElement {
    const settings = resolveSettings(ctx.settings.get());
    const el = node(doc, 'article', `qt-card ${cardTone(card)}`.trim());
    el.style.setProperty('--c', providerColor(card.provider));
    el.dataset.account = card.authIndex;
    if (card.otherModels.length > 0) el.title = card.otherModels.join(', ');
    const h = node(doc, 'div', 'qt-h');
    h.append(node(doc, 'span', 'qt-prov', card.providerLabel));
    const pill = pillFor(card);
    if (pill) h.append(node(doc, 'span', `qt-pill ${pill.tone}`, pill.text));
    else h.append(node(doc, 'span', 'qt-ok', '●'));
    el.append(h, node(doc, 'div', 'qt-mail', shortEmail(card.email)));
    if (card.bars.length === 0 && card.error === null) {
      el.append(node(doc, 'div', 'qt-hl', 'No quota data'));
    }
    const quotaBody = node(doc, 'div', 'qt-quota-body');
    let modelHeading = '';
    card.bars.forEach((bar, i) => {
      const headingLabel = bar.groupLabel || (bar.models.length > 0 ? `${bar.label} models` : '');
      if (headingLabel !== '' && headingLabel !== modelHeading) {
        modelHeading = headingLabel;
        const heading = node(doc, 'div', 'qt-model-heading', headingLabel);
        if (bar.models.length > 0) heading.setAttribute('title', bar.models.join(', '));
        quotaBody.append(heading);
      }
      const row = node(doc, 'div', `qt-bar ${barLevel(bar.remaining, settings)}`.trim());
      if (i > 0 && bar.models.length > 0) row.classList.add('qt-grp');
      if (bar.models.length > 0) row.title = bar.models.join(', ');
      if (bar.description !== '') row.setAttribute('aria-label', bar.description);
      const meter = node(doc, 'div', 'qt-meter');
      const fill = node(doc, 'span');
      fill.style.width = `${String(Math.round(bar.remaining * 100))}%`;
      meter.append(fill);
      const details = node(doc, 'div', 'qt-bar-details');
      details.append(
        node(doc, 'span', 'w', bar.label),
        node(doc, 'span', 'r', barText(bar.remaining)),
        node(doc, 'span', 't', resetText(bar.resetAt, now)),
      );
      row.append(details, meter);
      quotaBody.append(row);
    });
    if (card.bars.length > 0) el.append(quotaBody);
    const context = contextLine(card, now);
    if (context !== '') {
      const meta = node(doc, 'div', 'qt-meta');
      meta.append(node(doc, 'span', undefined, context));
      el.append(meta);
    }
    if (card.error !== null || card.action !== null) {
      const note = node(doc, 'div', 'qt-note');
      note.append(ctx.icons.render('info'));
      note.append(node(doc, 'span', undefined, card.action ?? card.error?.message ?? ''));
      el.append(note);
    }
    void vm;
    return el;
  }

  function renderCheck(): void {
    const left = cooldownRemainingMs();
    const label =
      left > 0
        ? `Check now (${String(Math.ceil(left / 1000))} s)`
        : loading
          ? 'Checking…'
          : 'Check now';
    checkBtn.replaceChildren(ctx.icons.render('refresh'), node(doc, 'span', undefined, label));
    checkBtn.disabled = left > 0 || loading;
    checkBtn.setAttribute('aria-label', label);
  }

  function render(): void {
    const now = Date.now();
    renderCheck();
    const vm = viewModel();
    head.replaceChildren();
    const title = node(doc, 'span', 'qt-title');
    title.append(ctx.icons.render('gauge_quota'), node(doc, 'span', undefined, 'AI quotas'));
    head.append(title);
    if (vm) {
      const age = ageText(vm.cache.ageSeconds);
      if (age !== null) head.append(node(doc, 'span', 'qt-age', age));
    }
    pool.replaceChildren(
      ...healthParts(vm?.health ?? null).map((p, i, all) => {
        const span = node(doc, 'span');
        span.append(node(doc, 'b', p.tone, p.text));
        if (i < all.length - 1) span.append(' ·');
        return span;
      }),
    );
    pool.hidden = pool.childElementCount === 0;

    filterRow.replaceChildren();
    const options = vm ? filters(vm) : [];
    if (!options.some((o) => o.id === filter)) filter = 'all';
    for (const option of options) {
      const btn = node(doc, 'button', `axi-workspace${option.id === filter ? ' focused' : ''}`);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(option.id === filter));
      btn.textContent = `${option.label} ${String(option.count)}`;
      btn.addEventListener('click', () => {
        filter = option.id;
        render();
      });
      filterRow.append(btn);
    }
    filterRow.hidden = options.length <= 2;

    body.replaceChildren();
    if (failure !== undefined && vm === undefined) {
      const box = node(doc, 'div', 'qt-fail');
      box.setAttribute('role', 'alert');
      box.append(ctx.icons.render('warning_alert'), node(doc, 'span', undefined, failure.reason));
      body.append(box);
    } else if (vm === undefined) {
      body.append(node(doc, 'div', 'qt-empty', 'Loading…'));
    } else {
      if (failure !== undefined) {
        const box = node(doc, 'div', 'qt-fail');
        box.setAttribute('role', 'alert');
        box.append(
          ctx.icons.render('warning_alert'),
          node(doc, 'span', undefined, `${failure.reason} (showing the last data)`),
        );
        body.append(box);
      }
      if (vm.cards.length === 0)
        body.append(node(doc, 'div', 'qt-empty', 'No accounts reported by CPA'));
      for (const card of filterCards(vm, filter)) body.append(renderCard(card, vm, now));
    }
  }

  async function load(): Promise<void> {
    if (disposed || loading) return;
    loading = true;
    try {
      const result = await client.read({ maxAgeMs: config.refreshMs * CACHE_SHARE });
      if (disposed) return;
      if (result.ok) {
        entry = result.entry;
        failure = undefined;
      } else failure = result.failure;
    } finally {
      loading = false;
    }
    if (!disposed) render();
  }

  checkBtn.addEventListener('click', () => {
    if (loading || cooldownRemainingMs() > 0) return;
    loading = true;
    render();
    void client.checkNow().then((result) => {
      loading = false;
      if (disposed) return;
      if (result.ok) {
        entry = result.entry;
        failure = undefined;
      } else if (result.failure !== undefined) failure = result.failure;
      render();
    });
  });

  sidebarBtn.addEventListener('click', () => {
    if (typeof barId === 'string') ctx.emit(OPEN_SIDEBAR_TOPIC, { bar: barId });
    ctx.close();
  });

  // Cache first (written by the bar), then a request only when it is missing or stale.
  const cached = readCache();
  if (cached !== undefined && cached !== null) entry = cached;
  render();
  const unwatch = watchCache(doc.defaultView, (next) => {
    entry = next;
    failure = undefined;
    render();
  });
  void load();

  // Keeps the cooldown countdown and relative times alive while open.
  const stopTick = ctx.schedule(1000, () => {
    if (!disposed) render();
  });

  return () => {
    disposed = true;
    unwatch();
    stopTick();
  };
}
