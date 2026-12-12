/**
 * The control-center shell (head, scrolling section list, foot) and a skeleton of the sections
 * painted from the last session's layout. Both are drawn before Zebar, the registry or settings
 * load, so the window shows its frame right away instead of an empty box.
 */
import { renderIcon } from '../icons/render';

/** `localStorage` key of the last mounted layout (ids, titles, collapsed). Per pack origin. */
export const SIDEBAR_LAYOUT_KEY = 'axi-bar:sidebar-layout';

export interface SidebarLayoutEntry {
  id: string;
  title: string;
  collapsed: boolean;
}

export interface SidebarShellOptions {
  doc: Document;
  onClose: () => void;
  onOpenSettings: () => void;
}

export interface SidebarShell {
  /** The `[data-axi-sidebar]` root the overlay window renders into. */
  root: HTMLElement;
  /** Where the sections go (skeleton first, then the real ones). */
  list: HTMLElement;
  /** Shows the section count in the foot, or the empty state when it is 0. */
  setCount: (count: number) => void;
  /** Marks the shell ready: it fades and slides in. Idempotent. */
  reveal: () => void;
}

const MAX_ENTRIES = 64;

export function buildSidebarShell({
  doc,
  onClose,
  onOpenSettings,
}: SidebarShellOptions): SidebarShell {
  let root = doc.querySelector<HTMLElement>('[data-axi-sidebar]');
  if (!root) {
    root = doc.createElement('div');
    root.setAttribute('data-axi-sidebar', '');
    (doc.getElementById('app') ?? doc.body).append(root);
  }

  const island = doc.createElement('aside');
  island.className = 'axi-island axi-side';
  island.setAttribute('aria-label', 'Control center');

  const head = doc.createElement('header');
  head.className = 'axi-side-head';
  const title = doc.createElement('span');
  title.className = 'axi-side-title';
  title.textContent = 'Control center';
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'axi-chip axi-side-close';
  close.setAttribute('aria-label', 'Close control center');
  close.title = 'Close';
  close.append(renderIcon('close'));
  close.addEventListener('click', () => {
    onClose();
  });
  head.append(title, close);

  const list = doc.createElement('div');
  list.className = 'axi-side-body';

  const foot = doc.createElement('footer');
  foot.className = 'axi-side-foot';
  const settings = doc.createElement('button');
  settings.type = 'button';
  settings.className = 'axi-chip';
  settings.append(renderIcon('settings_gear'), doc.createTextNode('Settings'));
  settings.addEventListener('click', () => {
    onOpenSettings();
  });
  const count = doc.createElement('span');
  count.className = 'axi-side-count';
  foot.append(settings, count);

  island.append(head, list, foot);
  root.replaceChildren(island);

  return {
    root,
    list,
    setCount(n) {
      count.textContent = n === 1 ? '1 section' : `${String(n)} sections`;
      if (n > 0) return;
      const empty = doc.createElement('p');
      empty.className = 'axi-side-empty';
      empty.textContent = 'No module adds a section yet.';
      list.replaceChildren(empty);
    },
    reveal() {
      island.setAttribute('data-ready', '');
    },
  };
}

const isEntry = (x: unknown): x is SidebarLayoutEntry => {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.id === 'string' && typeof r.title === 'string' && typeof r.collapsed === 'boolean'
  );
};

/** The stored layout, or `[]` when it is missing, malformed or storage is unavailable. */
export function readSidebarLayout(
  storage: Pick<Storage, 'getItem'> | undefined,
): SidebarLayoutEntry[] {
  try {
    const raw = storage?.getItem(SIDEBAR_LAYOUT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

/** Stores the layout for the next open. Never throws (a full or blocked storage is ignored). */
export function writeSidebarLayout(
  storage: Pick<Storage, 'setItem'> | undefined,
  entries: readonly SidebarLayoutEntry[],
): void {
  try {
    const plain = entries
      .slice(0, MAX_ENTRIES)
      .map(({ id, title, collapsed }) => ({ id, title, collapsed }));
    storage?.setItem(SIDEBAR_LAYOUT_KEY, JSON.stringify(plain));
  } catch {
    // Only a startup hint: the real layout always comes from settings and the registry.
  }
}

/** Paints inert placeholder cards (hidden from assistive tech) and marks the list busy. */
export function paintSkeleton(list: HTMLElement, entries: readonly SidebarLayoutEntry[]): void {
  if (entries.length === 0) return;
  const doc = list.ownerDocument;
  const cards = entries.map((entry) => {
    const card = doc.createElement('section');
    card.className = 'axi-section axi-section-skeleton';
    card.setAttribute('aria-hidden', 'true');
    const head = doc.createElement('div');
    head.className = 'axi-section-head';
    head.setAttribute('aria-expanded', String(!entry.collapsed));
    const title = doc.createElement('span');
    title.className = 'axi-section-title';
    title.textContent = entry.title;
    const chevron = renderIcon('chevron_down');
    chevron.classList.add('axi-section-chev');
    head.append(title, chevron);
    card.append(head);
    if (!entry.collapsed) {
      const body = doc.createElement('div');
      body.className = 'axi-section-body';
      const placeholder = doc.createElement('div');
      placeholder.className = 'axi-section-placeholder';
      body.append(placeholder);
      card.append(body);
    }
    return card;
  });
  list.replaceChildren(...cards);
  list.setAttribute('aria-busy', 'true');
}

/** Removes the skeleton before the real sections mount. */
export function clearSkeleton(list: HTMLElement): void {
  list.replaceChildren();
  list.removeAttribute('aria-busy');
}
