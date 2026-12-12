import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviders } from '../runtime/providers';
import { createScheduler } from '../runtime/scheduler';
import { createShell } from '../runtime/shell';
import { writable } from '../runtime/store';
import { createZebarFake } from '../runtime/zebar.fake';
import { powerNet } from '../sdk/manifest.fixtures';
import type { SectionContext } from '../sdk/types';
import { createModuleContext } from '../slots/context';
import { arrangeSections, mountSections, type SectionOverlays } from './sections';

type Item = Parameters<typeof arrangeSections>[0][number];
type Prefs = Parameters<typeof arrangeSections>[1];

const item = (id: string, order = 10, title = `Title ${id}`): Item => ({
  id,
  title,
  order,
  entry: `${id}/section.js`,
});

const idsOf = (list: readonly { id: string }[]): string[] => list.map((s) => s.id);

describe('arrangeSections', () => {
  it('sorts by manifest order ascending, then id', () => {
    const out = arrangeSections([item('c', 2), item('b', 2), item('a', 9), item('z', 1)], {});
    expect(idsOf(out)).toEqual(['z', 'b', 'c', 'a']);
  });

  it('returns id, title, entry and collapsed only', () => {
    const out = arrangeSections([item('a', 1, 'Alpha')], { collapsed: ['a'] });
    expect(out).toEqual([{ id: 'a', title: 'Alpha', entry: 'a/section.js', collapsed: true }]);
  });

  it('puts prefs.order first, then the rest by order and id', () => {
    const out = arrangeSections([item('a', 1), item('b', 2), item('c', 3), item('d', 4)], {
      order: ['c', 'a'],
    });
    expect(idsOf(out)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('skips unknown ids and repeated ids in prefs.order', () => {
    const out = arrangeSections([item('a', 1), item('b', 2)], {
      order: ['ghost', 'b', 'b', 'a', 'ghost'],
    });
    expect(idsOf(out)).toEqual(['b', 'a']);
  });

  it('removes hidden sections, even ones listed in order', () => {
    const out = arrangeSections([item('a', 1), item('b', 2), item('c', 3)], {
      order: ['b'],
      hidden: ['b', 'c'],
    });
    expect(idsOf(out)).toEqual(['a']);
  });

  it('sets the collapsed flag only for listed ids', () => {
    const out = arrangeSections([item('a', 1), item('b', 2)], { collapsed: ['b', 'ghost'] });
    expect(out.map((s) => s.collapsed)).toEqual([false, true]);
  });

  it('works with undefined prefs', () => {
    expect(idsOf(arrangeSections([item('b', 2), item('a', 1)], undefined))).toEqual(['a', 'b']);
  });

  it('ignores junk: non-array fields and non-string members', () => {
    const junk = {
      order: 'a',
      hidden: { 0: 'a' },
      collapsed: [1, null, 'b'],
    } as unknown as Prefs;
    const out = arrangeSections([item('a', 1), item('b', 2)], junk);
    expect(out.map((s) => [s.id, s.collapsed])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    const mixed = { order: [3, 'b', {}], hidden: [false, 'a'] } as unknown as Prefs;
    expect(idsOf(arrangeSections([item('a', 1), item('b', 2), item('c', 3)], mixed))).toEqual([
      'b',
      'c',
    ]);
  });

  it.each([null, 5, 'x', []])('tolerates non-object prefs %j', (prefs) => {
    expect(idsOf(arrangeSections([item('a', 1)], prefs as unknown as Prefs))).toEqual(['a']);
  });

  it('returns an empty list for no items', () => {
    expect(arrangeSections([], { order: ['a'] })).toEqual([]);
  });
});

// ------------------------------------------------------------------ mountSections

type Options = Parameters<typeof mountSections>[0];
type Section = Options['sections'][number];
type MountSection = (
  body: HTMLElement,
  ctx: SectionContext,
) => void | (() => void) | Promise<void | (() => void)>;

const section = (id: string, collapsed = false): Section => ({
  id,
  title: `Title ${id}`,
  entry: `${id}/section.js`,
  collapsed,
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let target: HTMLElement;
const log = {
  info: vi.fn<(m: string) => void>(),
  warn: vi.fn<(m: string) => void>(),
  error: vi.fn<(m: string) => void>(),
};
let onCollapsedChange: ReturnType<typeof vi.fn<(id: string, collapsed: boolean) => void>>;
let mounts: Record<string, ReturnType<typeof vi.fn<MountSection>>>;
let handles: Record<string, { dispose: ReturnType<typeof vi.fn<() => void>> }>;
let overlaysOf: Record<string, SectionOverlays>;
let scheduler: ReturnType<typeof createScheduler>;

/** The real ctx factory, as the sidebar window builds it, with a spy on dispose. */
const createContext: Options['createContext'] = (id, overlays) => {
  const fake = createZebarFake();
  const real = createModuleContext({
    entry: {
      id,
      status: 'resolved',
      baseUrl: `../modules/${id}/`,
      manifest: { ...powerNet, id },
    },
    where: 'sidebar',
    providers: createProviders(fake),
    shell: createShell(fake),
    scheduler,
    visible: writable(true),
    log: { info: vi.fn<(m: string) => void>(), warn: log.warn, error: log.error },
    overlays,
  });
  const dispose = vi.fn<() => void>(() => {
    real.dispose();
  });
  handles[id] = { dispose };
  overlaysOf[id] = overlays;
  return { ctx: real.ctx, dispose };
};

/** An importSection fake: every id gets a module whose mountSection writes "body:<id>". */
function makeImport(overrides: Record<string, () => Promise<unknown>> = {}) {
  return vi.fn<(entry: string, id: string) => Promise<unknown>>((_entry, id) => {
    const override = overrides[id];
    if (override) return override();
    const mountSection = vi.fn<MountSection>((body) => {
      body.textContent = `body:${id}`;
    });
    mounts[id] = mountSection;
    return Promise.resolve({ mountSection });
  });
}

function start(
  sections: Section[],
  importSection: ReturnType<typeof makeImport>,
): ReturnType<typeof mountSections> {
  return mountSections({
    target,
    sections,
    importSection,
    log,
    onCollapsedChange,
    createContext,
  });
}

const sectionEl = (id: string): HTMLElement => {
  const el = target.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
  if (!el) throw new Error(`no section ${id}`);
  return el;
};
const head = (id: string): HTMLButtonElement => {
  const el = sectionEl(id).querySelector<HTMLButtonElement>('button.axi-section-head');
  if (!el) throw new Error(`no head ${id}`);
  return el;
};
const body = (id: string): HTMLElement => {
  const el = sectionEl(id).querySelector<HTMLElement>('.axi-section-body');
  if (!el) throw new Error(`no body ${id}`);
  return el;
};

beforeEach(() => {
  document.body.replaceChildren();
  target = document.createElement('div');
  document.body.append(target);
  log.info.mockReset();
  log.warn.mockReset();
  log.error.mockReset();
  onCollapsedChange = vi.fn<(id: string, collapsed: boolean) => void>();
  mounts = {};
  handles = {};
  overlaysOf = {};
  scheduler = createScheduler({ visible: writable(true) });
});

afterEach(() => {
  scheduler.dispose();
});

describe('mountSections: structure', () => {
  it('renders one <section> per item in input order with id and data attribute', async () => {
    start([section('b'), section('a'), section('c')], makeImport());
    await flush();
    const sections = [...target.querySelectorAll('section')];
    expect(sections.map((s) => s.dataset.sectionId)).toEqual(['b', 'a', 'c']);
    expect(sections.map((s) => s.id)).toEqual(['section-b', 'section-a', 'section-c']);
  });

  it('renders a head button with the title and aria wiring, and a region body', async () => {
    start([section('a')], makeImport());
    await flush();
    const h = head('a');
    expect(h.textContent).toContain('Title a');
    expect(h.getAttribute('aria-expanded')).toBe('true');
    const b = body('a');
    expect(b.getAttribute('role')).toBe('region');
    expect(b.id).not.toBe('');
    expect(h.getAttribute('aria-controls')).toBe(b.id);
    expect(b.hidden).toBe(false);
  });

  it('renders a collapsed section with aria-expanded=false and a hidden body', async () => {
    start([section('a', true)], makeImport());
    await flush();
    expect(head('a').getAttribute('aria-expanded')).toBe('false');
    expect(body('a').hidden).toBe(true);
  });
});

describe('mountSections: mounting', () => {
  it('imports each expanded section with (entry, id) and mounts into its body', async () => {
    const importSection = makeImport();
    start([section('a'), section('b')], importSection);
    await flush();
    expect(importSection).toHaveBeenCalledTimes(2);
    expect(importSection).toHaveBeenCalledWith('a/section.js', 'a');
    expect(importSection).toHaveBeenCalledWith('b/section.js', 'b');
    expect(body('a').textContent).toBe('body:a');
    expect(body('b').textContent).toBe('body:b');
  });

  it('calls mountSection(body, ctx) with the full sidebar ctx', async () => {
    start([section('a')], makeImport());
    await flush();
    const mountSection = mounts.a;
    expect(mountSection).toHaveBeenCalledTimes(1);
    const [bodyArg, ctx] = mountSection?.mock.calls[0] ?? [];
    expect(bodyArg).toBe(body('a'));
    expect(ctx?.where).toBe('sidebar');
    expect(ctx?.module.id).toBe('a');
    expect(ctx?.settings.get()).toMatchObject({ showPercent: true });
    expect(typeof ctx?.providers.get('battery').subscribe).toBe('function');
    expect(() => ctx?.providers.get('cpu')).toThrow(/not declared/);
  });

  it('builds one ctx per section', async () => {
    start([section('a'), section('b')], makeImport());
    await flush();
    expect(Object.keys(handles).sort()).toEqual(['a', 'b']);
    expect(mounts.a?.mock.calls[0]?.[1]).not.toBe(mounts.b?.mock.calls[0]?.[1]);
  });

  it('does not import or mount collapsed sections until expanded', async () => {
    const importSection = makeImport();
    start([section('a'), section('b', true)], importSection);
    await flush();
    expect(importSection).toHaveBeenCalledTimes(1);
    expect(importSection).not.toHaveBeenCalledWith('b/section.js', 'b');
    expect(body('b').textContent).toBe('');
  });

  it('clicking a collapsed head imports and mounts it once, however often it is toggled', async () => {
    const importSection = makeImport();
    start([section('b', true)], importSection);
    await flush();
    head('b').click();
    await flush();
    expect(importSection).toHaveBeenCalledTimes(1);
    expect(body('b').textContent).toBe('body:b');
    head('b').click(); // collapse
    head('b').click(); // expand again
    await flush();
    expect(importSection).toHaveBeenCalledTimes(1);
    expect(mounts.b).toHaveBeenCalledTimes(1);
  });
});

describe('mountSections: toggling', () => {
  it('toggles aria-expanded and body.hidden and reports each change', async () => {
    start([section('a')], makeImport());
    await flush();
    head('a').click();
    expect(head('a').getAttribute('aria-expanded')).toBe('false');
    expect(body('a').hidden).toBe(true);
    expect(onCollapsedChange).toHaveBeenLastCalledWith('a', true);
    head('a').click();
    expect(head('a').getAttribute('aria-expanded')).toBe('true');
    expect(body('a').hidden).toBe(false);
    expect(onCollapsedChange).toHaveBeenLastCalledWith('a', false);
    expect(onCollapsedChange).toHaveBeenCalledTimes(2);
  });

  it('keeps the mounted content when collapsing', async () => {
    start([section('a')], makeImport());
    await flush();
    head('a').click();
    expect(body('a').textContent).toBe('body:a');
  });

  it('only changes the clicked section', async () => {
    start([section('a'), section('b')], makeImport());
    await flush();
    head('a').click();
    expect(head('b').getAttribute('aria-expanded')).toBe('true');
    expect(body('b').hidden).toBe(false);
  });
});

describe('mountSections: errors stay local', () => {
  const expectFailed = (id: string): void => {
    const error = body(id).querySelector('.axi-section-error');
    expect(error?.textContent).toBe('This section failed to load.');
  };

  it('importSection rejecting shows the error and warns with the module id', async () => {
    const importSection = makeImport({ bad: () => Promise.reject(new Error('404')) });
    start([section('bad'), section('good')], importSection);
    await flush();
    expectFailed('bad');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('bad'));
    expect(body('good').textContent).toBe('body:good');
    expect(body('good').querySelector('.axi-section-error')).toBeNull();
  });

  it('a namespace without mountSection shows the error', async () => {
    const importSection = makeImport({ bad: () => Promise.resolve({ other: 1 }) });
    start([section('bad'), section('good')], importSection);
    await flush();
    expectFailed('bad');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('bad'));
    expect(body('good').textContent).toBe('body:good');
  });

  it('a mountSection that throws shows the error', async () => {
    const importSection = makeImport({
      bad: () =>
        Promise.resolve({
          mountSection: () => {
            throw new Error('boom');
          },
        }),
    });
    start([section('bad'), section('good')], importSection);
    await flush();
    expectFailed('bad');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('bad'));
    expect(body('good').textContent).toBe('body:good');
  });

  it('a mountSection that rejects shows the error', async () => {
    const importSection = makeImport({
      bad: () => Promise.resolve({ mountSection: () => Promise.reject(new Error('later')) }),
    });
    start([section('bad'), section('good')], importSection);
    await flush();
    expectFailed('bad');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('bad'));
    expect(body('good').textContent).toBe('body:good');
  });

  it('a failing section keeps its head and can still be collapsed', async () => {
    start([section('bad')], makeImport({ bad: () => Promise.reject(new Error('x')) }));
    await flush();
    expect(head('bad').textContent).toContain('Title bad');
    head('bad').click();
    expect(body('bad').hidden).toBe(true);
  });
});

describe('mountSections: controller', () => {
  it('expand(id) expands a collapsed section, mounts it and reports the change', async () => {
    const importSection = makeImport();
    const controller = start([section('a', true)], importSection);
    await flush();
    await controller.expand('a');
    expect(head('a').getAttribute('aria-expanded')).toBe('true');
    expect(body('a').hidden).toBe(false);
    expect(body('a').textContent).toBe('body:a');
    expect(importSection).toHaveBeenCalledTimes(1);
    expect(onCollapsedChange).toHaveBeenCalledWith('a', false);
  });

  it('expand(id) on an already expanded section does not import again or report', async () => {
    const importSection = makeImport();
    const controller = start([section('a')], importSection);
    await flush();
    await controller.expand('a');
    expect(importSection).toHaveBeenCalledTimes(1);
    expect(onCollapsedChange).not.toHaveBeenCalled();
    expect(head('a').getAttribute('aria-expanded')).toBe('true');
  });

  it('expand(id) on an unknown id is a no-op', async () => {
    const importSection = makeImport();
    const controller = start([section('a', true)], importSection);
    await flush();
    await expect(controller.expand('ghost')).resolves.toBeUndefined();
    expect(importSection).not.toHaveBeenCalled();
    expect(onCollapsedChange).not.toHaveBeenCalled();
  });

  it('scrollTo(id) scrolls that section into view and ignores unknown ids', async () => {
    const controller = start([section('a'), section('b')], makeImport());
    await flush();
    const scroll = vi.fn<() => void>();
    sectionEl('b').scrollIntoView = scroll;
    controller.scrollTo('b');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(() => {
      controller.scrollTo('ghost');
    }).not.toThrow();
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('dispose() stops head clicks from doing anything', async () => {
    const controller = start([section('a')], makeImport());
    await flush();
    controller.dispose();
    head('a').click();
    expect(onCollapsedChange).not.toHaveBeenCalled();
  });
});

describe('mountSections: ctx lifecycle', () => {
  const importWithCleanup = (cleanup: () => void) =>
    makeImport({
      a: () =>
        Promise.resolve({
          mountSection: () => cleanup,
        }),
    });

  it('runs the returned cleanup, then disposes the ctx, on dispose()', async () => {
    const order: string[] = [];
    const cleanup = vi.fn<() => void>(() => {
      order.push('cleanup');
    });
    const controller = start([section('a'), section('b')], importWithCleanup(cleanup));
    await flush();
    const dispose = handles.a?.dispose;
    dispose?.mockImplementation(() => {
      order.push('dispose');
    });
    expect(cleanup).not.toHaveBeenCalled();
    controller.dispose();
    expect(order).toEqual(['cleanup', 'dispose']);
    expect(handles.b?.dispose).toHaveBeenCalledTimes(1);
    controller.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('a throwing cleanup is logged and the ctx is still disposed', async () => {
    const controller = start(
      [section('a')],
      importWithCleanup(() => {
        throw new Error('nope');
      }),
    );
    await flush();
    controller.dispose();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('cleanup threw: nope'));
    expect(handles.a?.dispose).toHaveBeenCalledTimes(1);
  });

  it('releases timers made through the ctx when disposed', async () => {
    const canceller = vi.fn<() => void>();
    vi.spyOn(scheduler, 'schedule').mockReturnValue(canceller);
    const importSection = makeImport({
      a: () =>
        Promise.resolve({
          mountSection: (_body: HTMLElement, ctx: SectionContext) => {
            ctx.schedule(60_000, () => undefined);
          },
        }),
    });
    const controller = start([section('a')], importSection);
    await flush();
    expect(canceller).not.toHaveBeenCalled();
    controller.dispose();
    expect(canceller).toHaveBeenCalledTimes(1);
  });

  it('a mount that throws disposes its ctx and only that section fails', async () => {
    const importSection = makeImport({
      bad: () =>
        Promise.resolve({
          mountSection: () => {
            throw new Error('boom');
          },
        }),
    });
    start([section('bad'), section('good')], importSection);
    await flush();
    expect(handles.bad?.dispose).toHaveBeenCalledTimes(1);
    expect(handles.good?.dispose).not.toHaveBeenCalled();
    expect(body('good').textContent).toBe('body:good');
  });

  it('a createContext that throws fails only that section', async () => {
    const controller = mountSections({
      target,
      sections: [section('bad'), section('good')],
      importSection: makeImport(),
      log,
      onCollapsedChange,
      createContext: (id, overlays) => {
        if (id === 'bad') throw new Error('no ctx');
        return createContext(id, overlays);
      },
    });
    await flush();
    expect(body('bad').querySelector('.axi-section-error')).not.toBeNull();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no ctx'));
    expect(body('good').textContent).toBe('body:good');
    controller.dispose();
  });
});

describe('mountSections: overlay methods of a section ctx', () => {
  it('ctx.openSidebar(id) expands and scrolls to that section; no id means its own', async () => {
    start([section('a'), section('b', true)], makeImport());
    await flush();
    const scroll = vi.fn<() => void>();
    sectionEl('b').scrollIntoView = scroll;
    const ctx = mounts.a?.mock.calls[0]?.[1];
    ctx?.openSidebar('b');
    await flush();
    expect(head('b').getAttribute('aria-expanded')).toBe('true');
    expect(body('b').textContent).toBe('body:b');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(onCollapsedChange).toHaveBeenCalledWith('b', false);
  });

  it('ctx.openPanel() expands and scrolls to the module own section, quietly', async () => {
    start([section('a')], makeImport());
    await flush();
    head('a').click(); // collapse
    expect(head('a').getAttribute('aria-expanded')).toBe('false');
    const scroll = vi.fn<() => void>();
    sectionEl('a').scrollIntoView = scroll;
    mounts.a?.mock.calls[0]?.[1].openPanel('payload');
    await flush();
    expect(head('a').getAttribute('aria-expanded')).toBe('true');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('ctx.closePanel() does nothing', async () => {
    start([section('a')], makeImport());
    await flush();
    expect(() => {
      mounts.a?.mock.calls[0]?.[1].closePanel();
    }).not.toThrow();
    expect(head('a').getAttribute('aria-expanded')).toBe('true');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('an unknown section id is a no-op', async () => {
    start([section('a')], makeImport());
    await flush();
    mounts.a?.mock.calls[0]?.[1].openSidebar('ghost');
    await flush();
    expect(log.error).not.toHaveBeenCalled();
  });
});
