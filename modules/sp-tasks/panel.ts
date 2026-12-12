/**
 * "Now" popover of the Super Productivity tasks module (artboard 04-tasks-mvp): the current task
 * with elapsed time, countdown to the next and Postpone / Done; the unmarked tasks of today with
 * Done / Ignore; and the next tasks, each with Postpone. Every change is written to SP, then re-read.
 */
import type { PanelContext } from '../../core/sdk/types';
import {
  EMPTY,
  FAILURE_TEXT,
  FRESH_ON_OPEN_MS,
  createClient,
  dayOf,
  ignore,
  readCache,
  readIgnored,
  todaysTasks,
  watchCache,
  type CacheEntry,
} from './data';
import {
  LABELS,
  currentBlock,
  doneStarts,
  followingBlocks,
  formatClock,
  formatCountdown,
  formatElapsed,
  planResolve,
  planShift,
  resolveSettings,
  stateOf,
  toBlocks,
  unmarkedBlocks,
  type Block,
  type ShiftKind,
  type TaskPatch,
} from './model';
import { ensureStyles } from './styles';

export type TasksPanelContext = Pick<
  PanelContext,
  'http' | 'settings' | 'schedule' | 'icons' | 'log'
>;

const STEPS = [5, 10, 15] as const;
const NEXT_SHOWN = 6;

/** Labels (D15: English). */
export const TEXT = {
  now: 'Now',
  elapsed: 'Elapsed',
  nextIn: 'Next in',
  next: 'Next',
  nothing: 'Nothing else today',
  noCurrent: 'No task right now',
  nothingTimed: 'Nothing with a time today',
  routine: 'routine',
  postpone: 'Postpone',
  done: 'Done',
  ignore: 'Ignore',
  unmarked: 'Unmarked',
  stillOpen: 'still open in SP',
  upcoming: 'Next',
  moreInSp: (n: number) => `and ${String(n)} more in SP`,
  left: (left: string, total: number) => `${left} left of ${String(total)} min`,
  over: (over: string) => `over by ${over}`,
  postponed: (min: number) => ` · +${String(min)} postponed`,
  noEstimate: (min: number) => ` · ${String(min)} min (no estimate)`,
  overlaps: (delta: number, title: string, clock: string) =>
    `+${String(delta)} min overlaps «${title}» (${clock}).`,
  whatFits: (min: number) => `+${String(min)} (what fits)`,
  moveNext: 'Move the next ones',
  cancel: 'Cancel',
  saving: 'Saving to Super Productivity…',
  loading: 'Reading Super Productivity…',
  stale: (reason: string) => `${reason}. Showing the last data read; changes are off.`,
  writeFailed: (reason: string, applied: number, total: number) =>
    total > 1 && applied > 0
      ? `Updated ${String(applied)} of ${String(total)} tasks: ${reason}.`
      : `Could not update Super Productivity: ${reason}.`,
} as const;

interface Pending {
  kind: ShiftKind;
  id: string;
  delta: number;
  blockerId: string;
  fitsMin: number;
}

export function mountPanel(target: HTMLElement, ctx: TasksPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);
  let settings = resolveSettings(ctx.settings.get());
  let entry: CacheEntry = readCache() ?? EMPTY;
  let pending: Pending | null = null;
  let openRow: string | null = null;
  let busy = false;
  let loading = false;
  let error: string | null = null;
  let disposed = false;
  let structure = '';
  let lives: { el: HTMLElement; text: (now: number) => string }[] = [];
  /** Per-second updates other than text (state colours, bar width). */
  let effects: ((now: number) => void)[] = [];

  const client = createClient({
    http: ctx.http,
    log: ctx.log,
    refreshMs: () => settings.refreshSeconds * 1000,
  });

  const root = doc.createElement('div');
  root.className = 'sp-pop';
  target.append(root);

  // --- small DOM helpers ---------------------------------------------------
  const el = (tag: string, cls = '', text = ''): HTMLElement => {
    const node = doc.createElement(tag);
    if (cls !== '') node.className = cls;
    if (text !== '') node.textContent = text;
    return node;
  };
  const live = (cls: string, text: (now: number) => string): HTMLElement => {
    const node = el('span', cls);
    lives.push({ el: node, text });
    return node;
  };
  const button = (
    label: string,
    cls: string,
    act: string,
    onClick: () => void,
  ): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `sp-btn ${cls}`.trim();
    b.dataset.act = act;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  // --- state ---------------------------------------------------------------
  const offline = (): boolean => entry.failure !== null;
  const locked = (): boolean => busy || loading || offline();
  const blocksNow = (now: number): Block[] => toBlocks(todaysTasks(entry, now), settings);

  async function reload(force: boolean): Promise<void> {
    loading = true;
    render();
    try {
      entry = await client.refresh({ force });
    } finally {
      loading = false;
    }
    if (!disposed) render();
  }

  async function apply(patches: readonly TaskPatch[]): Promise<void> {
    if (patches.length === 0) return;
    busy = true;
    error = null;
    pending = null;
    render();
    try {
      const res = await client.patch(patches);
      if (res.failure !== null) {
        error = TEXT.writeFailed(FAILURE_TEXT[res.failure], res.applied, patches.length);
      }
      entry = await client.refresh({ force: true });
    } finally {
      busy = false;
    }
    if (!disposed) render();
  }

  async function shift(kind: ShiftKind, id: string, delta: number): Promise<void> {
    // Plan on fresh data: SP may have changed since the last read.
    if (Date.now() - entry.at > FRESH_ON_OPEN_MS) await reload(true);
    if (disposed || offline()) return;
    const blocks = blocksNow(Date.now());
    const plan = planShift(blocks, id, kind, delta);
    if (plan === null) return;
    if (plan.kind === 'fits') {
      openRow = null;
      await apply(plan.patches);
      return;
    }
    pending = { kind, id, delta, blockerId: plan.blockerId, fitsMin: plan.fitsMin };
    render();
  }

  async function resolve(choice: 'fits' | 'push'): Promise<void> {
    const p = pending;
    if (p === null) return;
    openRow = null;
    await apply(planResolve(blocksNow(Date.now()), p.id, p.kind, p.delta, choice));
  }

  const run = (work: Promise<void>): void => {
    work.catch((e: unknown) => {
      ctx.log.error(`sp-tasks: panel action crashed (${e instanceof Error ? e.name : 'error'})`);
    });
  };

  // --- pieces --------------------------------------------------------------
  function conflictBox(blocks: readonly Block[]): HTMLElement {
    const p = pending!;
    const blocker = blocks.find((b) => b.id === p.blockerId);
    const box = el(
      'div',
      'sp-conflict',
      blocker ? TEXT.overlaps(p.delta, blocker.title, formatClock(blocker.start)) : '',
    );
    box.setAttribute('role', 'alert');
    const row = el('div', 'sp-row');
    if (p.fitsMin >= 5) {
      row.append(button(TEXT.whatFits(p.fitsMin), 'sp-sm', 'fits', () => run(resolve('fits'))));
    }
    row.append(
      button(TEXT.moveNext, 'sp-sm', 'push', () => run(resolve('push'))),
      button(TEXT.cancel, 'sp-sm', 'cancel', () => {
        pending = null;
        render();
      }),
    );
    box.append(row);
    return box;
  }

  function steps(kind: ShiftKind, id: string): HTMLElement[] {
    return STEPS.map((d) => {
      const b = button(
        `+${String(d)}`,
        kind === 'delay' ? 'sp-sm' : '',
        `${kind}-${String(d)}`,
        () => run(shift(kind, id, d)),
      );
      b.disabled = locked();
      return b;
    });
  }

  function currentCard(cur: Block, next: Block | null, blocks: readonly Block[]): HTMLElement {
    const card = el('div', 'sp-card');
    card.dataset.card = 'current';
    const title = el('div', 'sp-title');
    if (cur.routine) title.append(ctx.icons.render('refresh'));
    title.append(el('span', '', cur.title));
    if (cur.routine) title.append(el('span', 'sp-tag', TEXT.routine));
    const extra = cur.hasEstimate ? '' : TEXT.noEstimate(settings.defaultDurationMin);
    const sub = el('div', 'sp-sub', `${formatClock(cur.start)}–${formatClock(cur.end)}${extra}`);

    const tiles = el('div', 'sp-tiles');
    const elapsedTile = el('div', 'sp-tile');
    const bigB = el('b');
    bigB.append(live('', (now) => formatElapsed(now - cur.start)));
    effects.push((now) => {
      const s = stateOf(cur, now);
      bigB.className = s === 'normal' ? '' : `axi-state-${s}`;
    });
    const small = el('small');
    small.append(
      live('', (now) => {
        const left = cur.end - now;
        return left >= 0
          ? TEXT.left(
              formatCountdown(left, settings.secondsFrom),
              Math.round(cur.durationMs / 60_000),
            )
          : TEXT.over(formatElapsed(-left));
      }),
    );
    elapsedTile.append(el('span', '', TEXT.elapsed), bigB, small);
    const nextTile = el('div', 'sp-tile');
    if (next !== null) {
      const b = el('b');
      b.append(live('', (now) => formatCountdown(next.start - now, settings.secondsFrom)));
      nextTile.append(
        el('span', '', TEXT.nextIn),
        b,
        el('small', '', `${formatClock(next.start)} · ${next.title}`),
      );
    } else {
      nextTile.append(
        el('span', '', TEXT.next),
        el('b', 'sp-dim', '—'),
        el('small', '', TEXT.nothing),
      );
    }
    tiles.append(elapsedTile, nextTile);

    const pbar = el('div', 'sp-pbar axi-state-active');
    const fill = el('span');
    pbar.append(fill);
    effects.push((now) => {
      const s = stateOf(cur, now);
      pbar.className = `sp-pbar axi-state-${s === 'normal' ? 'active' : s}`;
      fill.style.width = `${(Math.min(1, Math.max(0, (now - cur.start) / cur.durationMs)) * 100).toFixed(1)}%`;
    });

    const row = el('div', 'sp-row');
    const done = button(TEXT.done, 'sp-primary', 'done', () =>
      run(apply([{ id: cur.id, isDone: true }])),
    );
    done.prepend(ctx.icons.render('check'));
    done.disabled = locked();
    row.append(
      el('span', 'sp-dim', TEXT.postpone),
      ...steps('extend', cur.id),
      el('span', 'sp-grow'),
      done,
    );
    card.append(title, sub, tiles, pbar, row);
    if (pending !== null && pending.id === cur.id) card.append(conflictBox(blocks));
    return card;
  }

  function nextOnlyCard(next: Block | null): HTMLElement {
    const card = el('div', 'sp-card');
    card.dataset.card = 'next';
    if (next === null) {
      card.append(el('div', 'sp-title sp-dim', TEXT.nothingTimed));
      return card;
    }
    const tiles = el('div', 'sp-tiles sp-one');
    const tile = el('div', 'sp-tile');
    const b = el('b', 'axi-state-active');
    b.append(live('', (now) => formatCountdown(next.start - now, settings.secondsFrom)));
    tile.append(
      el('span', '', TEXT.nextIn),
      b,
      el('small', '', `${formatClock(next.start)} · ${next.title}`),
    );
    tiles.append(tile);
    card.append(el('div', 'sp-title sp-dim', TEXT.noCurrent), tiles);
    return card;
  }

  function unmarkedList(list: readonly Block[]): HTMLElement[] {
    const head = el('div', 'sp-h sp-warn');
    head.append(
      ctx.icons.render('warning_alert'),
      el('span', '', TEXT.unmarked),
      el('span', 'sp-r', TEXT.stillOpen),
    );
    const box = el('div', 'sp-list');
    box.dataset.list = 'unmarked';
    for (const b of list) {
      const row = el('div', 'sp-li');
      row.dataset.id = b.id;
      const tt = el('span', 'sp-tt');
      if (b.routine) tt.append(ctx.icons.render('refresh'));
      tt.append(el('span', '', b.title));
      const acts = el('span', 'sp-acts');
      const done = button(TEXT.done, 'sp-sm', 'done', () =>
        run(apply([{ id: b.id, isDone: true }])),
      );
      done.disabled = locked();
      const skip = button(TEXT.ignore, 'sp-sm', 'ignore', () => {
        ignore(dayOf(entry, Date.now()), b.id);
        render();
      });
      skip.title = 'Hide it here; it stays open in Super Productivity';
      acts.append(done, skip);
      row.append(el('span', 'sp-dim', formatClock(b.start)), tt, acts);
      box.append(row);
    }
    return [head, box];
  }

  function nextList(list: readonly Block[], blocks: readonly Block[]): HTMLElement[] {
    const head = el('div', 'sp-h');
    head.append(
      ctx.icons.render('chevron_right'),
      el('span', '', TEXT.upcoming),
      el('span', 'sp-r', list.length > 0 ? `${String(list.length)} today` : ''),
    );
    const box = el('div', 'sp-list');
    box.dataset.list = 'next';
    if (list.length === 0) box.append(el('div', 'sp-empty', TEXT.nothing));
    list.slice(0, NEXT_SHOWN).forEach((b, i) => {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = `sp-li${i === 0 ? ' sp-first' : ''}${openRow === b.id ? ' sp-open' : ''}`;
      row.dataset.id = b.id;
      row.title = TEXT.postpone;
      row.setAttribute('aria-expanded', String(openRow === b.id));
      const tt = el('span', 'sp-tt');
      if (b.routine) tt.append(ctx.icons.render('refresh'));
      tt.append(el('span', '', b.title));
      row.append(
        el('span', 'sp-dim', formatClock(b.start)),
        tt,
        live('sp-dim', (now) =>
          LABELS.inTime(formatCountdown(b.start - now, settings.secondsFrom)),
        ),
      );
      row.addEventListener('click', () => {
        openRow = openRow === b.id ? null : b.id;
        if (pending !== null && pending.id !== openRow) pending = null;
        render();
      });
      box.append(row);
      if (openRow === b.id) {
        const acts = el('div', 'sp-li-acts');
        acts.dataset.for = b.id;
        acts.append(el('span', 'sp-dim', TEXT.postpone), ...steps('delay', b.id));
        box.append(acts);
      }
      if (pending !== null && pending.id === b.id) box.append(conflictBox(blocks));
    });
    if (list.length > NEXT_SHOWN)
      box.append(el('div', 'sp-empty', TEXT.moreInSp(list.length - NEXT_SHOWN)));
    return [head, box];
  }

  // --- render --------------------------------------------------------------
  function shape(now: number): string {
    const blocks = blocksNow(now);
    const cur = currentBlock(blocks, now, doneStarts(todaysTasks(entry, now)));
    return JSON.stringify([
      cur?.id ?? null,
      cur ? stateOf(cur, now) === 'critical' : false,
      followingBlocks(blocks, now, cur).map((b) => b.id),
      unmarkedBlocks(blocks, now, cur, readIgnored(dayOf(entry, now))).map((b) => b.id),
    ]);
  }

  function render(): void {
    if (disposed) return;
    const now = Date.now();
    const focused =
      doc.activeElement instanceof HTMLElement && root.contains(doc.activeElement)
        ? [
            doc.activeElement.dataset.act,
            doc.activeElement.closest<HTMLElement>('[data-id]')?.dataset.id,
          ]
        : null;
    lives = [];
    effects = [];
    structure = shape(now);
    const blocks = blocksNow(now);
    const cur = currentBlock(blocks, now, doneStarts(todaysTasks(entry, now)));
    const following = followingBlocks(blocks, now, cur);
    const unmarked = unmarkedBlocks(blocks, now, cur, readIgnored(dayOf(entry, now)));

    const head = el('div', 'sp-h');
    head.append(
      ctx.icons.render('clock'),
      el('span', '', TEXT.now),
      live('sp-r', (t) => formatClock(t)),
    );
    const parts: HTMLElement[] = [head];
    if (entry.at === 0) {
      parts.push(
        el('div', 'sp-note', entry.failure === null ? TEXT.loading : FAILURE_TEXT[entry.failure]),
      );
    } else {
      if (entry.failure !== null)
        parts.push(el('div', 'sp-note', TEXT.stale(FAILURE_TEXT[entry.failure])));
      if (busy) parts.push(el('div', 'sp-note', TEXT.saving));
      if (error !== null) {
        const note = el('div', 'sp-note', error);
        note.setAttribute('role', 'alert');
        parts.push(note);
      }
      parts.push(
        cur !== null
          ? currentCard(cur, following[0] ?? null, blocks)
          : nextOnlyCard(following[0] ?? null),
      );
      if (unmarked.length > 0) parts.push(...unmarkedList(unmarked));
      parts.push(...nextList(following, blocks));
    }
    root.replaceChildren(...parts);
    tick(now);

    if (focused !== null) {
      const [act, id] = focused;
      const again = [...root.querySelectorAll<HTMLElement>('button')].find(
        (b) =>
          b.dataset.act === act &&
          (id === undefined ||
            b.closest<HTMLElement>('[data-id]')?.dataset.id === id ||
            b.dataset.id === id),
      );
      again?.focus();
    }
  }

  function tick(now = Date.now()): void {
    if (shape(now) !== structure) {
      render();
      return;
    }
    for (const { el: node, text } of lives) {
      const value = text(now);
      if (node.textContent !== value) node.textContent = value;
    }
    for (const effect of effects) effect(now);
  }

  const stopTick = ctx.schedule(1000, () => {
    tick();
  });
  const offWatch = watchCache(doc.defaultView, (next) => {
    if (next.at < entry.at && next.tried <= entry.tried) return;
    entry = next;
    render();
  });
  const offSettings = ctx.settings.onChange((value) => {
    settings = resolveSettings(value);
    render();
  });
  render();
  if (Date.now() - entry.at > FRESH_ON_OPEN_MS) run(reload(true));

  return () => {
    disposed = true;
    stopTick();
    offWatch();
    offSettings();
    root.remove();
  };
}
