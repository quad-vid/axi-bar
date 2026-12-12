/**
 * Sidebar sections (docs/modules.md "Sidebar sections"): arranges the modules' sections by the
 * user's preferences and mounts them as collapsible blocks. A collapsed section is not imported
 * until it is expanded, and a failing section only breaks itself.
 */
import { renderIcon } from '../icons/render';
import type { MountCleanup, SectionContext } from '../sdk/types';
import type { OverlayController } from './controller';

export interface SectionItem {
  id: string;
  title: string;
  order: number;
  entry: string;
}

/** `core.sidebar.sections` from settings. Anything malformed is ignored. */
export interface SectionPrefs {
  order?: string[];
  hidden?: string[];
  collapsed?: string[];
}

export interface ArrangedSection {
  id: string;
  title: string;
  entry: string;
  collapsed: boolean;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? (value as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];

const byOrderThenId = (a: SectionItem, b: SectionItem): number =>
  a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Ids in `prefs.order` first, then the rest by manifest `order` then id; hidden ones removed. */
export function arrangeSections(
  items: readonly SectionItem[],
  prefs: SectionPrefs | undefined,
): ArrangedSection[] {
  const raw = typeof prefs === 'object' && prefs !== null && !Array.isArray(prefs) ? prefs : {};
  const hidden = new Set(strings(raw.hidden));
  const collapsed = new Set(strings(raw.collapsed));
  const byId = new Map(items.map((item) => [item.id, item]));

  const sorted: SectionItem[] = [];
  const placed = new Set<string>();
  for (const id of strings(raw.order)) {
    const item = byId.get(id);
    if (!item || placed.has(id)) continue;
    placed.add(id);
    sorted.push(item);
  }
  sorted.push(...items.filter((item) => !placed.has(item.id)).sort(byOrderThenId));

  return sorted
    .filter((item) => !hidden.has(item.id))
    .map((item) => ({
      id: item.id,
      title: item.title,
      entry: item.entry,
      collapsed: collapsed.has(item.id),
    }));
}

/** The overlay methods a section's ctx gets; `mountSections` implements them for this window. */
export type SectionOverlays = Pick<OverlayController, 'openPanel' | 'openSidebar' | 'closePanel'>;

/** What `createContext` returns: the ctx plus the way to release everything it acquired. */
export interface SectionContextHandle {
  ctx: SectionContext;
  dispose(): void;
}

export interface MountSectionsOptions {
  target: HTMLElement;
  sections: readonly ArrangedSection[];
  /** Imports the section file of a module; resolves to the module namespace. */
  importSection: (entry: string, id: string) => Promise<unknown>;
  log: { info?(message: string): void; warn(message: string): void };
  onCollapsedChange: (id: string, collapsed: boolean) => void;
  /** Builds the full ctx (`where: 'sidebar'`) of one section. May throw: only that section fails. */
  createContext: (id: string, overlays: SectionOverlays) => SectionContextHandle;
}

export interface SectionsController {
  expand(id: string): Promise<void>;
  scrollTo(id: string): void;
  dispose(): void;
}

interface Live {
  spec: ArrangedSection;
  root: HTMLElement;
  head: HTMLButtonElement;
  body: HTMLElement;
  collapsed: boolean;
  mounting?: Promise<void>;
  handle?: SectionContextHandle;
  cleanup?: MountCleanup;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function mountSections(options: MountSectionsOptions): SectionsController {
  const { target, importSection, log, onCollapsedChange } = options;
  let disposed = false;
  const live = new Map<string, Live>();
  const cleanups: (() => void)[] = [];

  /** Runs the section's cleanup, then releases its ctx. Never throws. */
  const release = (section: Live): void => {
    const { cleanup, handle } = section;
    delete section.cleanup;
    delete section.handle;
    try {
      cleanup?.();
    } catch (error) {
      log.warn(`section "${section.spec.id}" cleanup threw: ${errorMessage(error)}`);
    }
    handle?.dispose();
  };

  /** Popover and sidebar are never open together: a section's `openPanel` shows its own section. */
  const showSection = async (id: string): Promise<void> => {
    const section = live.get(id);
    if (!section || disposed) return;
    await setCollapsed(section, false);
    if (!disposed) section.root.scrollIntoView({ block: 'start' });
  };
  const overlaysFor = (id: string): SectionOverlays => ({
    openPanel: (): Promise<void> => {
      log.info?.(`${id}: ctx.openPanel shows the module's own section in the sidebar`);
      return showSection(id);
    },
    openSidebar: (sectionId?: string): Promise<void> => showSection(sectionId ?? id),
    closePanel: (): void => undefined,
  });

  const fail = (section: Live, error: unknown): void => {
    log.warn(`section "${section.spec.id}" failed to load: ${errorMessage(error)}`);
    const message = document.createElement('div');
    message.className = 'axi-section-error';
    message.textContent = 'This section failed to load.';
    section.body.replaceChildren(message);
  };

  const load = async (section: Live): Promise<void> => {
    const { id, entry } = section.spec;
    try {
      const ns = await importSection(entry, id);
      const mountSection =
        typeof ns === 'object' && ns !== null
          ? (ns as { mountSection?: unknown }).mountSection
          : undefined;
      if (typeof mountSection !== 'function') {
        throw new Error('the section file does not export mountSection');
      }
      if (disposed) return;
      const handle = options.createContext(id, overlaysFor(id));
      section.handle = handle;
      const result = await (mountSection as (body: HTMLElement, ctx: SectionContext) => unknown)(
        section.body,
        handle.ctx,
      );
      if (typeof result === 'function') section.cleanup = result as MountCleanup;
      // Disposed while the mount was still running: nothing will release it later.
      if (disposed) release(section);
    } catch (error) {
      release(section);
      fail(section, error);
    }
  };

  /** Imports and mounts at most once per section. */
  const ensureMounted = (section: Live): Promise<void> => {
    section.mounting ??= load(section);
    return section.mounting;
  };

  const apply = (section: Live): void => {
    section.head.setAttribute('aria-expanded', String(!section.collapsed));
    section.body.hidden = section.collapsed;
  };

  const setCollapsed = (section: Live, collapsed: boolean): Promise<void> => {
    if (section.collapsed === collapsed) return section.mounting ?? Promise.resolve();
    section.collapsed = collapsed;
    apply(section);
    onCollapsedChange(section.spec.id, collapsed);
    return collapsed ? Promise.resolve() : ensureMounted(section);
  };

  for (const spec of options.sections) {
    const root = document.createElement('section');
    root.dataset.sectionId = spec.id;
    root.id = `section-${spec.id}`;
    root.className = 'axi-section';

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'axi-section-head';
    head.id = `section-${spec.id}-head`;
    head.setAttribute('aria-controls', `section-${spec.id}-body`);
    const title = document.createElement('span');
    title.className = 'axi-section-title';
    title.textContent = spec.title;
    const chevron = renderIcon('chevron_down');
    chevron.classList.add('axi-section-chev');
    head.append(title, chevron);

    const body = document.createElement('div');
    body.className = 'axi-section-body';
    body.id = `section-${spec.id}-body`;
    body.setAttribute('role', 'region');
    body.setAttribute('aria-labelledby', head.id);

    root.append(head, body);
    target.append(root);

    const section: Live = { spec, root, head, body, collapsed: spec.collapsed };
    live.set(spec.id, section);
    apply(section);

    const onClick = (): void => {
      if (disposed) return;
      void setCollapsed(section, !section.collapsed);
    };
    head.addEventListener('click', onClick);
    cleanups.push(() => {
      head.removeEventListener('click', onClick);
    });

    if (!section.collapsed) void ensureMounted(section);
  }

  return {
    async expand(id: string): Promise<void> {
      const section = live.get(id);
      if (!section || disposed) return;
      await setCollapsed(section, false);
    },
    scrollTo(id: string): void {
      live.get(id)?.root.scrollIntoView({ block: 'start' });
    },
    dispose(): void {
      disposed = true;
      for (const cleanup of cleanups) cleanup();
      for (const section of live.values()) release(section);
    },
  };
}
