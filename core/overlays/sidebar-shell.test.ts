import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SIDEBAR_LAYOUT_KEY,
  buildSidebarShell,
  clearSkeleton,
  paintSkeleton,
  readSidebarLayout,
  writeSidebarLayout,
} from './sidebar-shell';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => {
      data.clear();
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
});

describe('buildSidebarShell', () => {
  const build = () => {
    const onClose = vi.fn();
    const onOpenSettings = vi.fn();
    const shell = buildSidebarShell({ doc: document, onClose, onOpenSettings });
    return { shell, onClose, onOpenSettings };
  };

  it('renders the island with head, list and foot inside the [data-axi-sidebar] root', () => {
    const { shell } = build();
    expect(shell.root.parentElement?.id).toBe('app');
    expect(shell.root.hasAttribute('data-axi-sidebar')).toBe(true);
    const island = shell.root.querySelector('aside.axi-island.axi-side');
    expect(island?.getAttribute('aria-label')).toBe('Control center');
    expect(island?.querySelector('.axi-side-title')?.textContent).toBe('Control center');
    expect(island?.querySelector('.axi-side-body')).toBe(shell.list);
    expect(island?.querySelector('footer.axi-side-foot')).not.toBeNull();
  });

  it('reuses an existing root instead of adding a second one', () => {
    document.body.innerHTML = '<div id="app"><div data-axi-sidebar></div></div>';
    build();
    expect(document.querySelectorAll('[data-axi-sidebar]')).toHaveLength(1);
    expect(document.querySelectorAll('.axi-side')).toHaveLength(1);
  });

  it('the close and settings buttons call their handlers', () => {
    const { shell, onClose, onOpenSettings } = build();
    shell.root.querySelector<HTMLButtonElement>('[aria-label="Close control center"]')?.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    const settings = [...shell.root.querySelectorAll('button')].find((b) =>
      b.textContent?.endsWith('Settings'),
    );
    settings?.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('stays hidden (no data-ready) until reveal, which is idempotent', () => {
    const { shell } = build();
    const island = shell.root.querySelector('.axi-side')!;
    expect(island.hasAttribute('data-ready')).toBe(false);
    shell.reveal();
    shell.reveal();
    expect(island.hasAttribute('data-ready')).toBe(true);
  });

  it('setCount writes the count and shows the empty state at 0', () => {
    const { shell } = build();
    const count = shell.root.querySelector('.axi-side-count')!;
    shell.setCount(1);
    expect(count.textContent).toBe('1 section');
    shell.setCount(3);
    expect(count.textContent).toBe('3 sections');
    expect(shell.list.querySelector('.axi-side-empty')).toBeNull();
    shell.setCount(0);
    expect(count.textContent).toBe('0 sections');
    expect(shell.list.querySelector('.axi-side-empty')?.textContent).toBe(
      'No module adds a section yet.',
    );
  });
});

describe('sidebar layout storage', () => {
  it('round-trips the layout, keeping only id, title and collapsed', () => {
    const storage = memoryStorage();
    writeSidebarLayout(storage, [
      { id: 'system', title: 'System', collapsed: false, entry: 'x.js' } as never,
      { id: 'power-net', title: 'Power', collapsed: true },
    ]);
    expect(JSON.parse(storage.getItem(SIDEBAR_LAYOUT_KEY)!)).toEqual([
      { id: 'system', title: 'System', collapsed: false },
      { id: 'power-net', title: 'Power', collapsed: true },
    ]);
    expect(readSidebarLayout(storage)).toEqual([
      { id: 'system', title: 'System', collapsed: false },
      { id: 'power-net', title: 'Power', collapsed: true },
    ]);
  });

  it.each([
    ['missing', undefined],
    ['not JSON', '{oops'],
    ['not an array', '{"id":"x"}'],
  ])('reads [] when the value is %s', (_name, value) => {
    const storage = memoryStorage(value === undefined ? {} : { [SIDEBAR_LAYOUT_KEY]: value });
    expect(readSidebarLayout(storage)).toEqual([]);
  });

  it('drops malformed entries', () => {
    const storage = memoryStorage({
      [SIDEBAR_LAYOUT_KEY]: JSON.stringify([
        { id: 'a', title: 'A', collapsed: false },
        { id: 1, title: 'B', collapsed: false },
        null,
        { id: 'c', title: 'C' },
      ]),
    });
    expect(readSidebarLayout(storage)).toEqual([{ id: 'a', title: 'A', collapsed: false }]);
  });

  it('never throws when storage is unavailable or full', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readSidebarLayout(throwing)).toEqual([]);
    expect(readSidebarLayout(undefined)).toEqual([]);
    expect(() => {
      writeSidebarLayout(throwing, [{ id: 'a', title: 'A', collapsed: false }]);
    }).not.toThrow();
  });
});

describe('paintSkeleton / clearSkeleton', () => {
  it('paints inert cards with a placeholder body only when expanded, and marks the list busy', () => {
    const list = document.createElement('div');
    paintSkeleton(list, [
      { id: 'a', title: 'Alpha', collapsed: false },
      { id: 'b', title: 'Beta', collapsed: true },
    ]);
    const cards = [...list.querySelectorAll('section.axi-section-skeleton')];
    expect(cards).toHaveLength(2);
    expect(cards.every((c) => c.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(cards.map((c) => c.querySelector('.axi-section-title')?.textContent)).toEqual([
      'Alpha',
      'Beta',
    ]);
    expect(cards[0]?.querySelector('.axi-section-placeholder')).not.toBeNull();
    expect(cards[1]?.querySelector('.axi-section-body')).toBeNull();
    expect(list.querySelector('button')).toBeNull();
    expect(list.getAttribute('aria-busy')).toBe('true');

    clearSkeleton(list);
    expect(list.children).toHaveLength(0);
    expect(list.hasAttribute('aria-busy')).toBe(false);
  });

  it('paints nothing for an empty layout', () => {
    const list = document.createElement('div');
    paintSkeleton(list, []);
    expect(list.children).toHaveLength(0);
    expect(list.hasAttribute('aria-busy')).toBe(false);
  });
});
