/**
 * Pure logic of the Super Productivity tasks module (docs/tasks-design.md §2): defensive parsing
 * of the Local REST API, today's schedule (current, following, unmarked), time formats, the chip
 * view model and the plans for postponing a task. No I/O, no timers, no zebar.
 */

const MIN = 60_000;

/** A task stops being "current" this long after its end if nobody marks it. */
export const ABANDON_MS = 120 * MIN;
/** The chip turns `warning` this long before the end of the current task. */
export const WARN_MS = 5 * MIN;

// ---------------------------------------------------------------------------
// User-facing strings (D15: English). Single place to translate/adjust.
// ---------------------------------------------------------------------------

export const LABELS = {
  nothingToday: 'Nothing else today',
  inTime: (time: string) => `in ${time}`,
  endsIn: (time: string) => `ends in ${time}`,
  overBy: (time: string) => `over by ${time}`,
  next: (title: string, clock: string) => `Next: ${title} at ${clock}`,
} as const;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** The fields of a Super Productivity task this module uses. */
export interface SpTask {
  id: string;
  title: string;
  isDone: boolean;
  /** Scheduled start (Unix ms), or null for tasks without a time. */
  dueWithTime: number | null;
  /** Estimate in ms; 0 when there is none. */
  timeEstimate: number;
  repeatCfgId: string | null;
  parentId: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const positive = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

/** The `data` of a `{ ok: true, data }` envelope, or the value itself. */
function unwrap(raw: unknown): unknown {
  if (isRecord(raw) && 'ok' in raw) return raw.ok === true ? raw.data : undefined;
  return raw;
}

/** `GET /tasks` (envelope or bare array). Never throws; skips entries without an id. */
export function parseTasks(raw: unknown): SpTask[] {
  const list = unwrap(raw);
  if (!Array.isArray(list)) return [];
  const out: SpTask[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = nonEmpty(item.id);
    if (id === null) continue;
    out.push({
      id,
      title: typeof item.title === 'string' ? item.title : '',
      isDone: item.isDone === true,
      dueWithTime: positive(item.dueWithTime),
      timeEstimate: positive(item.timeEstimate) ?? 0,
      repeatCfgId: nonEmpty(item.repeatCfgId),
      parentId: nonEmpty(item.parentId),
    });
  }
  return out;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** `GET /status`: only the app's logical day (`todayStr`) matters here. */
export function parseStatus(raw: unknown): { todayStr: string | null } {
  const data = unwrap(raw);
  const day = isRecord(data) ? data.todayStr : undefined;
  return { todayStr: typeof day === 'string' && DAY_RE.test(day) ? day : null };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type ChipShows = 'both' | 'elapsed' | 'next';

export interface SpTasksSettings {
  chipShows: ChipShows;
  /** Countdowns show `m:ss` in their last N minutes (0 = never). */
  secondsFrom: number;
  /** Duration of a task without an estimate. */
  defaultDurationMin: number;
  refreshSeconds: number;
}

const CHIP_SHOWS: readonly ChipShows[] = ['both', 'elapsed', 'next'];

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
}

/** Settings with defaults and bounds; never throws. */
export function resolveSettings(raw: unknown): SpTasksSettings {
  const src = isRecord(raw) ? raw : {};
  const shows = CHIP_SHOWS.find((s) => s === src.chipShows);
  return {
    chipShows: shows ?? 'both',
    secondsFrom: clampInt(src.secondsFrom, 0, 60, 5),
    defaultDurationMin: clampInt(src.defaultDurationMin, 5, 240, 30),
    refreshSeconds: clampInt(src.refreshSeconds, 15, 300, 30),
  };
}

// ---------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------

/** An open task with a time: what the bar shows. */
export interface Block {
  id: string;
  title: string;
  start: number;
  durationMs: number;
  end: number;
  hasEstimate: boolean;
  routine: boolean;
}

/** Today's open tasks with a time, sorted by start (then id, so every window agrees). */
export function toBlocks(tasks: readonly SpTask[], opts: { defaultDurationMin: number }): Block[] {
  const out: Block[] = [];
  for (const t of tasks) {
    if (t.isDone || t.dueWithTime === null) continue;
    const hasEstimate = t.timeEstimate > 0;
    const durationMs = hasEstimate ? t.timeEstimate : opts.defaultDurationMin * MIN;
    out.push({
      id: t.id,
      title: t.title,
      start: t.dueWithTime,
      durationMs,
      end: t.dueWithTime + durationMs,
      hasEstimate,
      routine: t.repeatCfgId !== null,
    });
  }
  return out.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Start times of today's tasks with a time that are already done. */
export function doneStarts(tasks: readonly SpTask[]): number[] {
  return tasks.filter((t) => t.isDone && t.dueWithTime !== null).map((t) => t.dueWithTime!);
}

/**
 * The last task that started; it stays current past its end until another starts (or it is
 * abandoned). The bar follows the schedule: when the last task that started is already done
 * (`done` holds the start times of done tasks), nothing is current, even if an older one is open.
 */
export function currentBlock(
  blocks: readonly Block[],
  now: number,
  done: readonly number[] = [],
): Block | null {
  let last: Block | null = null;
  for (const b of blocks) if (b.start <= now) last = b;
  if (last === null || now - last.end >= ABANDON_MS) return null;
  const start = last.start;
  return done.some((d) => d > start && d <= now) ? null : last;
}

export function followingBlocks(
  blocks: readonly Block[],
  now: number,
  current: Block | null,
): Block[] {
  return blocks.filter((b) => b !== current && b.start > now);
}

/** Started, not done, not current and not ignored today. */
export function unmarkedBlocks(
  blocks: readonly Block[],
  now: number,
  current: Block | null,
  ignored: readonly string[],
): Block[] {
  return blocks.filter((b) => b !== current && b.start <= now && !ignored.includes(b.id));
}

// ---------------------------------------------------------------------------
// Time formats
// ---------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0');

function minutesText(m: number): string {
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`;
}

/** Elapsed time, whole minutes only (`7 min`, `1 h 05`), so it never reads like a clock time. */
export function formatElapsed(ms: number): string {
  return minutesText(Math.max(0, Math.floor(ms / MIN)));
}

/** Countdown: `m:ss` in the last `secondsFrom` minutes, else minutes rounded up (never "0 min"). */
export function formatCountdown(ms: number, secondsFrom: number): string {
  const left = Math.max(0, ms);
  if (left < secondsFrom * MIN) {
    const s = Math.ceil(left / 1000);
    return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  }
  return minutesText(Math.ceil(left / MIN));
}

/** Local wall-clock time `HH:MM`. */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Chip view model
// ---------------------------------------------------------------------------

export type ChipState = 'normal' | 'warning' | 'critical' | 'muted';

export interface ChipModel {
  kind: 'current' | 'next' | 'empty';
  title: string;
  routine: boolean;
  state: ChipState;
  /** Elapsed time of the current task, when shown. */
  elapsed: string | null;
  /** Countdown text, when shown. */
  countdown: string | null;
  /** Share of the current task's duration already spent (0–1). */
  progress: number | null;
  /** Unmarked tasks, for the badge. */
  unmarked: number;
  tooltip: string;
}

export interface ChipOptions {
  now: number;
  /** Start times of done tasks ({@link doneStarts}). */
  done?: readonly number[];
  chipShows: ChipShows;
  secondsFrom: number;
  ignored: readonly string[];
}

export function stateOf(block: Block, now: number): ChipState {
  const left = block.end - now;
  if (left < 0) return 'critical';
  return left <= WARN_MS ? 'warning' : 'normal';
}

const span = (b: Block): string => `${formatClock(b.start)}–${formatClock(b.end)}`;

export function chipModel(blocks: readonly Block[], opts: ChipOptions): ChipModel {
  const { now } = opts;
  const current = currentBlock(blocks, now, opts.done);
  const next = followingBlocks(blocks, now, current)[0] ?? null;
  const unmarked = unmarkedBlocks(blocks, now, current, opts.ignored).length;

  if (current !== null) {
    const left = current.end - now;
    let countdown: string;
    if (next !== null) countdown = formatCountdown(next.start - now, opts.secondsFrom);
    else if (left >= 0) countdown = LABELS.endsIn(formatCountdown(left, opts.secondsFrom));
    else countdown = LABELS.overBy(formatElapsed(-left));
    const tooltip = [
      `${current.title} · ${span(current)}`,
      next !== null ? LABELS.next(next.title, formatClock(next.start)) : null,
    ]
      .filter((x) => x !== null)
      .join('\n');
    return {
      kind: 'current',
      title: current.title,
      routine: current.routine,
      state: stateOf(current, now),
      elapsed: opts.chipShows === 'next' ? null : formatElapsed(now - current.start),
      countdown: opts.chipShows === 'elapsed' ? null : countdown,
      progress: Math.min(1, (now - current.start) / current.durationMs),
      unmarked,
      tooltip,
    };
  }

  if (next !== null) {
    return {
      kind: 'next',
      title: next.title,
      routine: next.routine,
      state: 'muted',
      elapsed: null,
      countdown: LABELS.inTime(formatCountdown(next.start - now, opts.secondsFrom)),
      progress: null,
      unmarked,
      tooltip: LABELS.next(next.title, formatClock(next.start)),
    };
  }

  return {
    kind: 'empty',
    title: LABELS.nothingToday,
    routine: false,
    state: 'muted',
    elapsed: null,
    countdown: null,
    progress: null,
    unmarked,
    tooltip: LABELS.nothingToday,
  };
}

// ---------------------------------------------------------------------------
// Postponing (D9): extend the current task or delay a following one
// ---------------------------------------------------------------------------

/** `extend` lengthens a task (SP `timeEstimate`); `delay` moves its start (SP `dueWithTime`). */
export type ShiftKind = 'extend' | 'delay';

/** One `PATCH /tasks/:id` body, with the task id. */
export interface TaskPatch {
  id: string;
  timeEstimate?: number;
  dueWithTime?: number;
  isDone?: true;
}

export type ShiftPlan =
  | { kind: 'fits'; patches: TaskPatch[] }
  /** `fitsMin`: the largest multiple of 5 minutes that fits (may be 0). */
  | { kind: 'conflict'; blockerId: string; fitsMin: number };

function shifted(
  block: Block,
  kind: ShiftKind,
  deltaMin: number,
): { patch: TaskPatch; end: number } {
  const delta = deltaMin * MIN;
  const patch: TaskPatch =
    kind === 'extend'
      ? { id: block.id, timeEstimate: block.durationMs + delta }
      : { id: block.id, dueWithTime: block.start + delta };
  return { patch, end: block.end + delta };
}

/** The task that comes right after `block` in the schedule. */
function blockerOf(blocks: readonly Block[], block: Block): Block | null {
  const i = blocks.indexOf(block);
  return blocks.slice(i + 1).find((b) => b.start >= block.start) ?? null;
}

const validStep = (deltaMin: number): boolean => Number.isInteger(deltaMin) && deltaMin > 0;

/** What +N on a task means: it fits, or it collides with the task after it. */
export function planShift(
  blocks: readonly Block[],
  id: string,
  kind: ShiftKind,
  deltaMin: number,
): ShiftPlan | null {
  const block = blocks.find((b) => b.id === id);
  if (block === undefined || !validStep(deltaMin)) return null;
  const { patch, end } = shifted(block, kind, deltaMin);
  const blocker = blockerOf(blocks, block);
  if (blocker === null || end <= blocker.start) return { kind: 'fits', patches: [patch] };
  const fitsMin = Math.max(0, Math.floor((blocker.start - block.end) / MIN / 5) * 5);
  return { kind: 'conflict', blockerId: blocker.id, fitsMin };
}

/**
 * The patches for a conflict choice: `fits` applies the largest step that fits (nothing if it is
 * under 5 min); `push` applies the full step and moves the following tasks in a chain, only while
 * they overlap. Patches are in the order they must be sent.
 */
export function planResolve(
  blocks: readonly Block[],
  id: string,
  kind: ShiftKind,
  deltaMin: number,
  choice: 'fits' | 'push',
): TaskPatch[] {
  const block = blocks.find((b) => b.id === id);
  if (block === undefined || !validStep(deltaMin)) return [];
  const plan = planShift(blocks, id, kind, deltaMin);
  if (plan === null) return [];
  if (plan.kind === 'fits') return plan.patches;
  if (choice === 'fits') return plan.fitsMin >= 5 ? [shifted(block, kind, plan.fitsMin).patch] : [];

  const first = shifted(block, kind, deltaMin);
  const patches = [first.patch];
  let prevEnd = first.end;
  for (const b of blocks.slice(blocks.indexOf(block) + 1)) {
    if (b.start >= prevEnd) break;
    patches.push({ id: b.id, dueWithTime: prevEnd });
    prevEnd += b.durationMs;
  }
  return patches;
}

// ---------------------------------------------------------------------------
// Ignored unmarked tasks (D3: today only)
// ---------------------------------------------------------------------------

export interface IgnoredState {
  day: string;
  ids: string[];
}

/** The ids ignored on `todayStr`; anything stored for another day is dropped. */
export function ignoredFor(state: unknown, todayStr: string): string[] {
  if (!isRecord(state) || state.day !== todayStr || !Array.isArray(state.ids)) return [];
  return state.ids.filter((x): x is string => typeof x === 'string');
}

export function addIgnored(state: unknown, todayStr: string, id: string): IgnoredState {
  const ids = ignoredFor(state, todayStr);
  return { day: todayStr, ids: ids.includes(id) ? ids : [...ids, id] };
}
