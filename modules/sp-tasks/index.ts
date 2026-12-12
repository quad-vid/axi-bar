/**
 * Bar chip of the Super Productivity tasks module: the current task with its elapsed time and the
 * countdown to the next one, or the next task when nothing is running (docs/tasks-design.md §2).
 * Reads SP through the shared client every `refreshSeconds`; the clock runs locally every second.
 */
import type { ModuleContext } from '../../core/sdk';
import {
  EMPTY,
  FAILURE_TEXT,
  createClient,
  dayOf,
  readCache,
  readIgnored,
  todaysTasks,
  watchCache,
  type CacheEntry,
} from './data';
import {
  chipModel,
  doneStarts,
  resolveSettings,
  toBlocks,
  type ChipModel,
  type SpTasksSettings,
} from './model';
import { ensureStyles } from './styles';

type TasksContext = Pick<
  ModuleContext,
  'http' | 'settings' | 'schedule' | 'openPanel' | 'icons' | 'log'
>;

const NAME = 'Tasks';
const TICK_MS = 1000;
const STATE_CLASS: Record<ChipModel['state'], string> = {
  normal: 'sp-normal',
  warning: 'axi-state-warning',
  critical: 'axi-state-critical',
  muted: 'axi-state-muted',
};

let cleanup: (() => void) | undefined;

/** What the chip shows; also used by tests. */
export function chipView(
  entry: CacheEntry,
  settings: SpTasksSettings,
  now: number,
): ChipModel | null {
  if (entry.at === 0) return null;
  const tasks = todaysTasks(entry, now);
  return chipModel(toBlocks(tasks, settings), {
    now,
    done: doneStarts(tasks),
    chipShows: settings.chipShows,
    secondsFrom: settings.secondsFrom,
    ignored: readIgnored(dayOf(entry, now)),
  });
}

export function mount(el: HTMLElement, ctx: TasksContext): void {
  unmount();
  const doc = el.ownerDocument;
  ensureStyles(doc);

  let settings = resolveSettings(ctx.settings.get());
  let entry: CacheEntry = readCache() ?? EMPTY;
  let painted = '';
  let disposed = false;
  const client = createClient({
    http: ctx.http,
    log: ctx.log,
    refreshMs: () => settings.refreshSeconds * 1000,
  });

  const chip = doc.createElement('button');
  chip.type = 'button';
  chip.className = 'axi-chip sp-chip axi-state-muted';
  el.append(chip);

  const text = (cls: string, value: string): HTMLElement => {
    const span = doc.createElement('span');
    if (cls !== '') span.className = cls;
    span.textContent = value;
    return span;
  };

  function paint(): void {
    const now = Date.now();
    const model = chipView(entry, settings, now);
    const failure = entry.failure === null ? null : FAILURE_TEXT[entry.failure];
    const key = JSON.stringify([model, failure]);
    if (key === painted) return;
    painted = key;

    if (model === null) {
      // Nothing read yet: an icon only, with the reason (or "loading") for hover and screen readers.
      const label = failure === null ? `${NAME}: loading` : `${NAME}: ${failure}`;
      chip.className = `axi-chip sp-chip ${failure === null ? 'axi-state-muted' : 'axi-state-failed'}`;
      chip.replaceChildren(ctx.icons.render(failure === null ? 'tasks' : 'warning_alert'));
      chip.title = label;
      chip.setAttribute('aria-label', label);
      return;
    }

    const icon = model.kind === 'next' ? 'chevron_right' : model.routine ? 'refresh' : 'clock';
    const parts: (HTMLElement | SVGElement)[] = [ctx.icons.render(icon), text('sp-t', model.title)];
    if (model.elapsed !== null) parts.push(text('', '·'), text('sp-el', model.elapsed));
    if (model.countdown !== null) {
      if (model.kind === 'current') {
        const nx = text('sp-nx', '');
        nx.append(ctx.icons.render('chevron_right'), text('', model.countdown));
        parts.push(nx);
      } else parts.push(text('', '·'), text('sp-cd', model.countdown));
    }
    if (model.progress !== null) {
      const meter = text('axi-meter', '');
      const bar = doc.createElement('span');
      bar.style.width = `${(model.progress * 100).toFixed(1)}%`;
      meter.append(bar);
      parts.push(meter);
    }
    if (model.unmarked > 0) {
      const badge = text('axi-badge', String(model.unmarked));
      badge.title = `${String(model.unmarked)} unmarked`;
      parts.push(badge);
    }
    chip.replaceChildren(...parts);
    chip.className = `axi-chip sp-chip ${STATE_CLASS[model.state]}${model.unmarked > 0 ? ' has-badge' : ''}`;
    const tooltip = failure === null ? model.tooltip : `${model.tooltip}\n${failure}`;
    chip.title = tooltip;
    chip.setAttribute(
      'aria-label',
      [NAME, model.title, model.elapsed, model.countdown, failure]
        .filter((x) => x !== null)
        .join(', '),
    );
  }

  async function cycle(): Promise<void> {
    try {
      const next = await client.refresh();
      if (disposed) return;
      entry = next;
      paint();
    } catch (error) {
      ctx.log.error(`sp-tasks: cycle crashed (${error instanceof Error ? error.name : 'error'})`);
    }
  }

  const onClick = (): void => {
    ctx.openPanel({});
  };
  chip.addEventListener('click', onClick);

  const stopTick = ctx.schedule(TICK_MS, paint);
  let stopPoll = ctx.schedule(settings.refreshSeconds * 1000, cycle);
  const offWatch = watchCache(doc.defaultView, (next) => {
    entry = next;
    paint();
  });
  const offSettings = ctx.settings.onChange((value) => {
    const next = resolveSettings(value);
    const rescheduled = next.refreshSeconds !== settings.refreshSeconds;
    settings = next;
    if (rescheduled) {
      stopPoll();
      stopPoll = ctx.schedule(settings.refreshSeconds * 1000, cycle);
    }
    painted = '';
    paint();
  });
  paint();

  cleanup = () => {
    disposed = true;
    stopTick();
    stopPoll();
    offWatch();
    offSettings();
    chip.removeEventListener('click', onClick);
    chip.remove();
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
