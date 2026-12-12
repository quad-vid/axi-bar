// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ABANDON_MS,
  LABELS,
  addIgnored,
  chipModel,
  currentBlock,
  doneStarts,
  followingBlocks,
  formatCountdown,
  formatElapsed,
  ignoredFor,
  parseStatus,
  parseTasks,
  planResolve,
  planShift,
  resolveSettings,
  toBlocks,
  unmarkedBlocks,
  type Block,
  type SpTask,
} from './model';

const MIN = 60_000;
const dir = join(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'sp-tasks');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));

/** UTC times on the fixture day (21 Nov 2026). */
const at = (h: number, m: number, s = 0): number => Date.UTC(2026, 10, 21, h, m, s);

const task = (
  id: string,
  h: number,
  m: number,
  estimateMin: number,
  extra: Partial<SpTask> = {},
): SpTask => ({
  id,
  title: `Task ${id}`,
  isDone: false,
  dueWithTime: at(h, m),
  timeEstimate: estimateMin * MIN,
  repeatCfgId: null,
  parentId: null,
  ...extra,
});

/** The prototype's evening (design/axi-bar-aurora/04-tasks-mvp.html). */
const EVENING: SpTask[] = [
  task('report', 17, 30, 60),
  task('review', 18, 30, 20),
  task('washer', 19, 0, 10, { repeatCfgId: 'r1' }),
  task('cook', 19, 45, 30, { repeatCfgId: 'r2' }),
  task('dinner', 20, 15, 30, { repeatCfgId: 'r3' }),
  task('hang', 20, 50, 15, { repeatCfgId: 'r4' }),
];
const blocks = (tasks: SpTask[] = EVENING): Block[] => toBlocks(tasks, { defaultDurationMin: 30 });
const ids = (list: readonly Block[]): string[] => list.map((b) => b.id);

describe('parseTasks (defensive)', () => {
  it.each([
    null,
    undefined,
    42,
    'x',
    {},
    { ok: false, error: { code: 'UNAUTHORIZED' } },
    { ok: true, data: 'nope' },
  ])('returns [] for %j', (raw) => {
    expect(parseTasks(raw)).toEqual([]);
  });

  it('reads the real envelope and keeps only the fields it needs', () => {
    const tasks = parseTasks(load('today-tasks.json'));
    expect(tasks).toHaveLength(8);
    expect(tasks[0]).toEqual({
      id: 'lunchRoutineTask00001',
      title: 'Lunch',
      isDone: true,
      dueWithTime: at(13, 0),
      timeEstimate: 45 * MIN,
      repeatCfgId: 'repeatLunchCfg0000001',
      parentId: null,
    });
    expect(tasks.find((t) => t.id === 'groceriesTask0000001')?.dueWithTime).toBeNull();
    expect(tasks.find((t) => t.id === 'subTaskWithTime00001')?.parentId).toBe(
      'callTask000000000001',
    );
  });

  it('also accepts a bare array', () => {
    expect(parseTasks([{ id: 'a', title: 'A' }])).toHaveLength(1);
  });

  it('skips entries without a usable id and normalizes bad values', () => {
    const tasks = parseTasks([
      null,
      1,
      { title: 'no id' },
      { id: '', title: 'empty id' },
      {
        id: 'x',
        title: 7,
        isDone: 'yes',
        dueWithTime: 'soon',
        timeEstimate: -5,
        repeatCfgId: 3,
        parentId: '',
      },
      { id: 'y', dueWithTime: Number.NaN, timeEstimate: Number.POSITIVE_INFINITY },
    ]);
    expect(tasks).toEqual([
      {
        id: 'x',
        title: '',
        isDone: false,
        dueWithTime: null,
        timeEstimate: 0,
        repeatCfgId: null,
        parentId: null,
      },
      {
        id: 'y',
        title: '',
        isDone: false,
        dueWithTime: null,
        timeEstimate: 0,
        repeatCfgId: null,
        parentId: null,
      },
    ]);
  });
});

describe('parseStatus', () => {
  it('reads todayStr from the real envelope', () => {
    expect(parseStatus(load('status.json'))).toEqual({ todayStr: '2026-11-21' });
  });

  it.each([
    null,
    {},
    { ok: true, data: { todayStr: '21/11/2026' } },
    { ok: true, data: { todayStr: 20261121 } },
  ])('gives null todayStr for %j', (raw) => {
    expect(parseStatus(raw)).toEqual({ todayStr: null });
  });
});

describe('resolveSettings', () => {
  it('uses the defaults', () => {
    expect(resolveSettings(undefined)).toEqual({
      chipShows: 'both',
      secondsFrom: 5,
      defaultDurationMin: 30,
      refreshSeconds: 30,
    });
  });

  it('clamps numbers and rejects unknown values', () => {
    expect(
      resolveSettings({
        chipShows: 'all',
        secondsFrom: 99,
        defaultDurationMin: 1,
        refreshSeconds: 5,
      }),
    ).toEqual({ chipShows: 'both', secondsFrom: 60, defaultDurationMin: 5, refreshSeconds: 15 });
    expect(
      resolveSettings({
        chipShows: 'next',
        secondsFrom: 0,
        defaultDurationMin: 45.6,
        refreshSeconds: 999,
      }),
    ).toEqual({ chipShows: 'next', secondsFrom: 0, defaultDurationMin: 46, refreshSeconds: 300 });
    expect(resolveSettings({ secondsFrom: 'x', defaultDurationMin: Number.NaN })).toMatchObject({
      secondsFrom: 5,
      defaultDurationMin: 30,
    });
  });
});

describe('toBlocks', () => {
  it('keeps open tasks with a time, sorted, with a default duration when there is no estimate', () => {
    const list = toBlocks(parseTasks(load('today-tasks.json')), { defaultDurationMin: 30 });
    expect(ids(list)).toEqual([
      'reportTask0000000001',
      'reviewTask0000000001',
      'washerRoutineTask001',
      'cookRoutineTask00001',
      'callTask000000000001',
      'subTaskWithTime00001',
    ]);
    const call = list.find((b) => b.id === 'callTask000000000001');
    expect(call).toMatchObject({
      start: at(20, 30),
      durationMs: 30 * MIN,
      end: at(21, 0),
      hasEstimate: false,
    });
    expect(list.find((b) => b.id === 'washerRoutineTask001')?.routine).toBe(true);
    expect(list.find((b) => b.id === 'reportTask0000000001')?.routine).toBe(false);
  });

  it('orders equal start times by id so every window agrees', () => {
    const list = blocks([task('b', 9, 0, 10), task('a', 9, 0, 10)]);
    expect(ids(list)).toEqual(['a', 'b']);
  });
});

describe('current, following and unmarked', () => {
  const list = blocks();

  it('has no current task before the first one starts', () => {
    expect(currentBlock(list, at(17, 0))).toBeNull();
    expect(ids(followingBlocks(list, at(17, 0), null))[0]).toBe('report');
  });

  it('is the last task that started, until the next one starts', () => {
    expect(currentBlock(list, at(18, 20))?.id).toBe('report');
    expect(currentBlock(list, at(18, 29, 59))?.id).toBe('report');
    expect(currentBlock(list, at(18, 30))?.id).toBe('review');
  });

  it('stays current after its duration ends while nothing else has started', () => {
    // review ends 18:50, washer starts 19:00
    expect(currentBlock(list, at(18, 55))?.id).toBe('review');
  });

  it('stops being current two hours after its end', () => {
    const solo = blocks([task('solo', 9, 0, 30)]);
    expect(currentBlock(solo, at(9, 30) + ABANDON_MS - 1)?.id).toBe('solo');
    expect(currentBlock(solo, at(9, 30) + ABANDON_MS)).toBeNull();
  });

  it('lists the following tasks in order, without the current one', () => {
    const now = at(18, 20);
    expect(ids(followingBlocks(list, now, currentBlock(list, now)))).toEqual([
      'review',
      'washer',
      'cook',
      'dinner',
      'hang',
    ]);
  });

  it('lists started tasks that are not current as unmarked, minus the ignored ones', () => {
    const now = at(19, 5);
    const cur = currentBlock(list, now);
    expect(cur?.id).toBe('washer');
    expect(ids(unmarkedBlocks(list, now, cur, []))).toEqual(['report', 'review']);
    expect(ids(unmarkedBlocks(list, now, cur, ['review']))).toEqual(['report']);
  });

  it('follows the schedule: no current task when the last one that started is done', () => {
    // review (18:30) is done; report (17:30) is still open but must not come back as current.
    const open = blocks(EVENING.filter((t) => t.id !== 'review'));
    const done = doneStarts([{ ...EVENING[1]!, isDone: true }]);
    expect(done).toEqual([at(18, 30)]);
    expect(currentBlock(open, at(18, 40), done)).toBeNull();
    expect(ids(unmarkedBlocks(open, at(18, 40), null, []))).toEqual(['report']);
    // A done task that started before the open one does not end it.
    expect(currentBlock(open, at(18, 20), done)?.id).toBe('report');
    expect(
      chipModel(open, { now: at(18, 40), chipShows: 'both', secondsFrom: 5, ignored: [], done }),
    ).toMatchObject({ kind: 'next', title: 'Task washer', unmarked: 1 });
  });

  it('lists an abandoned task as unmarked', () => {
    const solo = blocks([task('solo', 9, 0, 30)]);
    expect(ids(unmarkedBlocks(solo, at(12, 0), null, []))).toEqual(['solo']);
  });
});

describe('formatting', () => {
  it.each([
    [0, '0 min'],
    [7 * MIN + 59_000, '7 min'],
    [59 * MIN, '59 min'],
    [65 * MIN, '1 h 05'],
    [-3 * MIN, '0 min'],
  ])('formatElapsed(%i) = %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text);
  });

  it.each([
    [10 * MIN, 5, '10 min'],
    [9 * MIN + 30_000, 5, '10 min'],
    [5 * MIN, 5, '5 min'],
    [5 * MIN - 1000, 5, '4:59'],
    [4 * MIN + 59_400, 5, '5:00'],
    [42_000, 5, '0:42'],
    [0, 5, '0:00'],
    [9 * MIN, 10, '9:00'],
    [30_000, 0, '1 min'],
    [61 * MIN, 5, '1 h 01'],
  ])('formatCountdown(%i, %i) = %s', (ms, secondsFrom, text) => {
    expect(formatCountdown(ms, secondsFrom)).toBe(text);
  });
});

describe('chipModel', () => {
  const opts = (now: number, extra: Partial<Parameters<typeof chipModel>[1]> = {}) => ({
    now,
    chipShows: 'both' as const,
    secondsFrom: 5,
    ignored: [] as string[],
    ...extra,
  });

  it('shows the current task with elapsed time and the countdown to the next', () => {
    const m = chipModel(blocks(), opts(at(18, 20)));
    expect(m).toMatchObject({
      kind: 'current',
      title: 'Task report',
      routine: false,
      state: 'normal',
      elapsed: '50 min',
      countdown: '10 min',
      unmarked: 0,
    });
    expect(m.progress).toBeCloseTo(50 / 60);
  });

  it('turns warning in the last 5 minutes and critical past the duration', () => {
    expect(chipModel(blocks(), opts(at(18, 26))).state).toBe('warning');
    const over = chipModel(blocks(), opts(at(18, 55)));
    expect(over).toMatchObject({
      title: 'Task review',
      state: 'critical',
      elapsed: '25 min',
      countdown: '5 min',
    });
    expect(over.progress).toBe(1);
  });

  it('honours chipShows', () => {
    expect(chipModel(blocks(), opts(at(18, 20), { chipShows: 'elapsed' }))).toMatchObject({
      elapsed: '50 min',
      countdown: null,
    });
    expect(chipModel(blocks(), opts(at(18, 20), { chipShows: 'next' }))).toMatchObject({
      elapsed: null,
      countdown: '10 min',
    });
  });

  it('counts down to the end, then up, when nothing follows', () => {
    const solo = blocks([task('solo', 9, 0, 30)]);
    expect(chipModel(solo, opts(at(9, 10))).countdown).toBe(LABELS.endsIn('20 min'));
    expect(chipModel(solo, opts(at(9, 40))).countdown).toBe(LABELS.overBy('10 min'));
  });

  it('shows the next task when nothing is running', () => {
    const list = blocks([task('later', 19, 0, 10)]);
    expect(chipModel(list, opts(at(18, 41)))).toMatchObject({
      kind: 'next',
      title: 'Task later',
      state: 'muted',
      elapsed: null,
      countdown: LABELS.inTime('19 min'),
      progress: null,
    });
  });

  it('says there is nothing else today', () => {
    expect(chipModel([], opts(at(18, 0)))).toMatchObject({
      kind: 'empty',
      title: LABELS.nothingToday,
      state: 'muted',
      countdown: null,
    });
  });

  it('counts unmarked tasks for the badge, minus the ignored ones', () => {
    expect(chipModel(blocks(), opts(at(19, 5))).unmarked).toBe(2);
    expect(chipModel(blocks(), opts(at(19, 5), { ignored: ['report'] })).unmarked).toBe(1);
  });

  it('describes the task in the tooltip', () => {
    expect(chipModel(blocks(), opts(at(18, 20))).tooltip).toContain('Task report');
    expect(chipModel(blocks(), opts(at(18, 20))).tooltip).toContain('Task review');
  });
});

describe('planShift and planResolve', () => {
  it('extends the current task when it fits before the next one', () => {
    // review 18:30–18:50, washer 19:00 → +10 fits
    expect(planShift(blocks(), 'review', 'extend', 10)).toEqual({
      kind: 'fits',
      patches: [{ id: 'review', timeEstimate: 30 * MIN }],
    });
  });

  it('reports a conflict with the largest step that fits', () => {
    expect(planShift(blocks(), 'review', 'extend', 15)).toEqual({
      kind: 'conflict',
      blockerId: 'washer',
      fitsMin: 10,
    });
    // report ends exactly when review starts: nothing fits
    expect(planShift(blocks(), 'report', 'extend', 5)).toMatchObject({
      kind: 'conflict',
      fitsMin: 0,
    });
  });

  it('delays a following task by moving its start and keeping its duration', () => {
    // washer 19:00–19:10, cook 19:45 → +15 fits
    expect(planShift(blocks(), 'washer', 'delay', 15)).toEqual({
      kind: 'fits',
      patches: [{ id: 'washer', dueWithTime: at(19, 15) }],
    });
    expect(planShift(blocks(), 'cook', 'delay', 10)).toEqual({
      kind: 'conflict',
      blockerId: 'dinner',
      fitsMin: 0,
    });
  });

  it('fits anything when the task is the last one', () => {
    expect(planShift(blocks(), 'hang', 'delay', 15)).toEqual({
      kind: 'fits',
      patches: [{ id: 'hang', dueWithTime: at(21, 5) }],
    });
  });

  it('pushes the following tasks in a chain, only while they overlap', () => {
    // cook +10 → 19:55–20:25; dinner 20:15 → 20:25–20:55; hang 20:50 → 20:55
    expect(planResolve(blocks(), 'cook', 'delay', 10, 'push')).toEqual([
      { id: 'cook', dueWithTime: at(19, 55) },
      { id: 'dinner', dueWithTime: at(20, 25) },
      { id: 'hang', dueWithTime: at(20, 55) },
    ]);
    // review +15 → ends 19:05; washer → 19:05–19:15; cook at 19:45 stays
    expect(planResolve(blocks(), 'review', 'extend', 15, 'push')).toEqual([
      { id: 'review', timeEstimate: 35 * MIN },
      { id: 'washer', dueWithTime: at(19, 5) },
    ]);
  });

  it('applies only what fits', () => {
    expect(planResolve(blocks(), 'review', 'extend', 15, 'fits')).toEqual([
      { id: 'review', timeEstimate: 30 * MIN },
    ]);
    expect(planResolve(blocks(), 'report', 'extend', 15, 'fits')).toEqual([]);
  });

  it('writes the default duration as the new estimate of a task without one', () => {
    const list = blocks([task('free', 9, 0, 0), task('next', 11, 0, 10)]);
    expect(planShift(list, 'free', 'extend', 5)).toEqual({
      kind: 'fits',
      patches: [{ id: 'free', timeEstimate: 35 * MIN }],
    });
  });

  it('ignores unknown tasks and invalid steps', () => {
    expect(planShift(blocks(), 'nope', 'extend', 5)).toBeNull();
    expect(planShift(blocks(), 'review', 'extend', 0)).toBeNull();
    expect(planShift(blocks(), 'review', 'extend', 2.5)).toBeNull();
    expect(planResolve(blocks(), 'nope', 'delay', 5, 'push')).toEqual([]);
  });
});

describe('ignored tasks per day', () => {
  it('only returns the ids stored for today', () => {
    const state = addIgnored(null, '2026-11-21', 'a');
    expect(ignoredFor(state, '2026-11-21')).toEqual(['a']);
    expect(ignoredFor(state, '2026-11-22')).toEqual([]);
  });

  it('starts a new list on a new day and does not repeat ids', () => {
    const today = addIgnored(addIgnored(null, '2026-11-21', 'a'), '2026-11-21', 'a');
    expect(today).toEqual({ day: '2026-11-21', ids: ['a'] });
    expect(addIgnored(today, '2026-11-22', 'b')).toEqual({ day: '2026-11-22', ids: ['b'] });
  });

  it.each([null, 'x', { day: 1, ids: [] }, { day: '2026-11-21', ids: 'a' }])(
    'reads %j as empty',
    (raw) => {
      expect(ignoredFor(raw, '2026-11-21')).toEqual([]);
    },
  );

  it('drops non-string ids', () => {
    expect(ignoredFor({ day: '2026-11-21', ids: ['a', 3, null] }, '2026-11-21')).toEqual(['a']);
  });
});
