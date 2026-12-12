import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CORE_DEFAULTS, type CoreSettings } from '../settings/document';
import type { SettingsService } from '../settings/service';
import type { SettingsStore } from '../slots/context';
import type { Manifest } from '../sdk/types';
import type { RegistryEntry } from '../registry/registry';
import { minimal } from '../sdk/manifest.fixtures';
import { exportText, toLayoutSettings } from './layout-edit';
import type { ModuleRow } from './modules';
import SettingsApp from './SettingsApp.svelte';

type FakeService = Pick<SettingsService, 'core' | 'module' | 'updateCore' | 'onCoreChange'>;

const battery: Manifest = {
  ...minimal('ui', 'power-net'),
  name: 'Battery and network',
  version: '1.0.0',
  apiVersion: 1,
  permissions: { shell: ['explorer'], providers: ['battery'], http: ['http://127.0.0.1:8317'] },
  settings: {
    type: 'object',
    properties: {
      showPercent: { type: 'boolean', default: true, title: 'Show percentage' },
      lowThreshold: { type: 'integer', minimum: 5, maximum: 50, default: 20, title: 'Low battery' },
      mode: { type: 'string', enum: ['popover', 'sidebar'], default: 'popover', title: 'Mode' },
      token: { type: 'string', default: '', 'x-axi-secret': 'api-token', title: 'API token' },
    },
  },
};
const plain: Manifest = { ...minimal('ui', 'clock'), name: 'Clock', version: '2.0.1' };

const rows: ModuleRow[] = [
  {
    id: 'power-net',
    name: 'Battery and network',
    version: '1.0.0',
    apiVersion: 1,
    status: 'active',
    permissions: ['shell: explorer', 'provider: battery', 'http: 127.0.0.1:8317'],
  },
  {
    id: 'clock',
    name: 'Clock',
    version: '2.0.1',
    apiVersion: 1,
    status: 'disabled',
    permissions: [],
  },
  {
    id: 'broken',
    name: 'Broken',
    version: '0.1.0',
    apiVersion: 2,
    status: 'rejected',
    reason: 'apiVersion 2 is not supported',
    permissions: [],
  },
];

const layoutEntry = (
  id: string,
  name: string,
  slot: 'left' | 'center' | 'right',
  priority?: number,
): RegistryEntry => ({
  id,
  status: 'resolved',
  baseUrl: `/m/${id}/`,
  manifest: { ...minimal('ui', id), name, slot, ...(priority === undefined ? {} : { priority }) },
});

// left: Clock; center: -; right: Battery and network, Weather
const layoutEntries: RegistryEntry[] = [
  layoutEntry('clock', 'Clock', 'left'),
  layoutEntry('power-net', 'Battery and network', 'right', 30),
  layoutEntry('weather', 'Weather', 'right', 40),
];

let core: CoreSettings;
let setSpy: ReturnType<typeof vi.fn<(value: Record<string, unknown>) => void>>;
let updateCore: ReturnType<typeof vi.fn<FakeService['updateCore']>>;
let onClose: ReturnType<typeof vi.fn<() => void>>;
let coreListeners: ((c: CoreSettings) => void)[];
let values: Record<string, unknown>;

function makeService(): FakeService {
  const store = {
    get: () => structuredClone(values),
    set: (v: Record<string, unknown>) => {
      setSpy(v);
    },
    onChange: () => () => undefined,
  } as unknown as SettingsStore;
  return {
    core: () => structuredClone(core),
    module: () => store,
    updateCore,
    onCoreChange: (cb) => {
      coreListeners.push(cb);
      return () => undefined;
    },
  };
}

function mountApp(
  overrides: { rows?: ModuleRow[]; manifests?: Manifest[]; entries?: RegistryEntry[] } = {},
): void {
  render(SettingsApp, {
    service: makeService(),
    entries: overrides.entries ?? layoutEntries,
    rows: overrides.rows ?? rows,
    manifests: overrides.manifests ?? [battery, plain],
    onClose,
  });
}

const select = async (name: RegExp | string): Promise<void> => {
  await fireEvent.click(screen.getByRole('option', { name }));
};

beforeEach(() => {
  core = structuredClone(CORE_DEFAULTS);
  coreListeners = [];
  values = { showPercent: true, lowThreshold: 20, mode: 'popover' };
  setSpy = vi.fn<(value: Record<string, unknown>) => void>();
  updateCore = vi.fn<FakeService['updateCore']>(() => Promise.resolve());
  onClose = vi.fn<() => void>();
});

describe('SettingsApp shell', () => {
  it('renders the dialog with its accessible name', () => {
    mountApp();
    expect(screen.getByRole('dialog', { name: 'axi-bar settings' })).toBeTruthy();
  });

  it('has a nav with Layout and Modules buttons; Modules is selected by default', () => {
    mountApp();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('button', { name: 'Layout' })).toBeTruthy();
    const modules = within(nav).getByRole('button', { name: 'Modules' });
    expect(modules.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('listbox', { name: 'Installed modules' })).toBeTruthy();
  });

  it('Layout replaces the placeholder with the editor and hides the modules list', async () => {
    mountApp();
    await fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    expect(screen.queryByText('Layout editing arrives soon.')).toBeNull();
    expect(screen.getByRole('group', { name: 'Left' })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Installed modules' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Layout' }).getAttribute('aria-current')).toBe(
      'page',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Modules' }));
    expect(screen.getByRole('listbox', { name: 'Installed modules' })).toBeTruthy();
  });

  it('the page heading follows the page ("Modules" / "Layout")', async () => {
    mountApp();
    expect(screen.getByRole('heading', { level: 2, name: 'Modules' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Layout' })).toBeTruthy();
  });

  it('the close button calls onClose once', async () => {
    mountApp();
    await fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape is handled by the window entry, not the component (no onClose from a keydown)', async () => {
    mountApp();
    await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Modules page: list', () => {
  it('lists one option per row with its name and status pill', () => {
    mountApp();
    const options = within(screen.getByRole('listbox', { name: 'Installed modules' })).getAllByRole(
      'option',
    );
    expect(options).toHaveLength(3);
    expect(options[0]?.textContent).toContain('Battery and network');
    expect(options[0]?.textContent).toContain('active');
    expect(options[1]?.textContent).toContain('Clock');
    expect(options[1]?.textContent).toContain('disabled');
    expect(options[2]?.textContent).toContain('rejected');
  });

  it('a rejected row shows its reason; other rows do not', () => {
    mountApp();
    expect(screen.getByRole('option', { name: /Broken/ }).textContent).toContain(
      'apiVersion 2 is not supported',
    );
    expect(screen.getByRole('option', { name: /Clock/ }).textContent).not.toContain('apiVersion');
  });

  it('the first row is selected initially (aria-selected)', () => {
    mountApp();
    expect(screen.getByRole('option', { name: /Battery/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('option', { name: /Clock/ }).getAttribute('aria-selected')).toBe(
      'false',
    );
  });

  it('selecting an option moves aria-selected and swaps the detail', async () => {
    mountApp();
    await select(/Clock/);
    expect(screen.getByRole('option', { name: /Clock/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('option', { name: /Battery/ }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(screen.getByRole('heading', { level: 3, name: 'clock' })).toBeTruthy();
  });

  it('an empty registry shows an empty listbox and no detail', () => {
    mountApp({ rows: [], manifests: [] });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });
});

describe('Modules page: detail', () => {
  it('shows heading with the id, version chip, api chip and permission chips', async () => {
    mountApp();
    await select(/Battery/);
    expect(screen.getByRole('heading', { level: 3, name: 'power-net' })).toBeTruthy();
    expect(screen.getByText('v1.0.0')).toBeTruthy();
    expect(screen.getByText('api 1')).toBeTruthy();
    expect(screen.getByText('shell: explorer')).toBeTruthy();
    expect(screen.getByText('provider: battery')).toBeTruthy();
    expect(screen.getByText('http: 127.0.0.1:8317')).toBeTruthy();
  });

  it('a module without settings says so', async () => {
    mountApp();
    await select(/Clock/);
    expect(screen.getByText('This module has no settings.')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Show percentage' })).toBeNull();
  });

  it('a rejected module shows the reason in the detail too and no form', async () => {
    mountApp();
    await select(/Broken/);
    expect(screen.getAllByText('apiVersion 2 is not supported').length).toBeGreaterThan(0);
    expect(screen.queryByRole('switch', { name: 'Enabled' })).toBeNull();
  });
});

describe('Modules page: generated form', () => {
  beforeEach(() => {
    mountApp();
  });

  it('switch: role=switch with aria-checked from the current value', () => {
    const sw = screen.getByRole('switch', { name: 'Show percentage' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('switch: clicking calls module(id).set with the full next values', async () => {
    await fireEvent.click(screen.getByRole('switch', { name: 'Show percentage' }));
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith({ showPercent: false, lowThreshold: 20, mode: 'popover' });
  });

  it('switch: reflects the new value after the click', async () => {
    const sw = screen.getByRole('switch', { name: 'Show percentage' });
    await fireEvent.click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });

  it('module(id) is asked for the selected module id', () => {
    const moduleSpy = vi.fn<FakeService['module']>(() => ({
      get: <T>() => ({ ...values }) as T,
      set: (v) => {
        setSpy(v);
      },
      onChange: () => () => undefined,
    }));
    render(SettingsApp, {
      service: { ...makeService(), module: moduleSpy },
      entries: layoutEntries,
      rows,
      manifests: [battery, plain],
      onClose,
    });
    expect(moduleSpy).toHaveBeenCalledWith('power-net');
  });

  it('slider: shows min/max, and an input event sets the integer', async () => {
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: 'Low battery' });
    expect(slider.min).toBe('5');
    expect(slider.max).toBe('50');
    expect(slider.value).toBe('20');
    await fireEvent.input(slider, { target: { value: '35' } });
    expect(setSpy).toHaveBeenLastCalledWith({
      showPercent: true,
      lowThreshold: 35,
      mode: 'popover',
    });
  });

  it('choice: a radiogroup with one radio per option, the current one checked', () => {
    const group = screen.getByRole('radiogroup', { name: 'Mode' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(within(group).getByRole('radio', { name: 'popover' })).toBeTruthy();
  });

  it('choice: picking an option sets it', async () => {
    await fireEvent.click(screen.getByRole('radio', { name: 'sidebar' }));
    expect(setSpy).toHaveBeenLastCalledWith({
      showPercent: true,
      lowThreshold: 20,
      mode: 'sidebar',
    });
  });

  it('secret: password input without a value, disabled save button and the M4 hint', () => {
    const input = screen.getByLabelText<HTMLInputElement>('API token');
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
    const save = screen.getByRole('button', { name: 'Save to Credential Manager' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Secrets arrive with M4.')).toBeTruthy();
  });

  it('secret: typing and clicking save never calls set', async () => {
    const input = screen.getByLabelText('API token');
    await fireEvent.input(input, { target: { value: 'hunter2' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save to Credential Manager' }));
    expect(setSpy).not.toHaveBeenCalled();
  });
});

describe('Modules page: Enabled switch', () => {
  /** Runs the mutator the component passed to updateCore against a core and returns the result. */
  const applied = (from: CoreSettings): CoreSettings => {
    const call = updateCore.mock.calls.at(-1);
    if (!call) throw new Error('updateCore was not called');
    const draft = structuredClone(from);
    call[0](draft);
    return draft;
  };

  it('is on for an active module and turning it off adds the id to core.disabled', async () => {
    mountApp();
    const sw = screen.getByRole('switch', { name: 'Enabled' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(sw);
    expect(updateCore).toHaveBeenCalledTimes(1);
    expect(applied({ ...core, disabled: ['other'] }).disabled).toEqual(['other', 'power-net']);
  });

  it('is off for a disabled module and turning it on removes the id', async () => {
    core = { ...core, disabled: ['clock', 'other'] };
    mountApp();
    await select(/Clock/);
    const sw = screen.getByRole('switch', { name: 'Enabled' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await fireEvent.click(sw);
    expect(applied(core).disabled).toEqual(['other']);
  });

  it('never duplicates an id already in core.disabled', async () => {
    mountApp();
    await fireEvent.click(screen.getByRole('switch', { name: 'Enabled' }));
    expect(applied({ ...core, disabled: ['power-net'] }).disabled).toEqual(['power-net']);
  });

  it('follows onCoreChange (another window toggled it)', async () => {
    mountApp();
    const sw = screen.getByRole('switch', { name: 'Enabled' });
    expect(coreListeners).toHaveLength(1);
    coreListeners[0]?.({ ...core, disabled: ['power-net'] });
    await Promise.resolve();
    expect(await screen.findByRole('switch', { name: 'Enabled' })).toBe(sw);
    await vi.waitFor(() => {
      expect(sw.getAttribute('aria-checked')).toBe('false');
    });
  });

  it('is offered for every non-rejected module, even one without settings', async () => {
    mountApp();
    await select(/Clock/);
    expect(screen.getByRole('switch', { name: 'Enabled' })).toBeTruthy();
  });
});

describe('Layout page', () => {
  /** Unlike the default stub, this updateCore really applies the mutator and notifies listeners. */
  beforeEach(() => {
    updateCore.mockImplementation((mutate) => {
      const draft = structuredClone(core);
      mutate(draft);
      core = draft;
      for (const listener of coreListeners) listener(structuredClone(core));
      return Promise.resolve();
    });
  });

  const openLayout = async (overrides: Parameters<typeof mountApp>[0] = {}): Promise<void> => {
    mountApp(overrides);
    await fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
  };

  const region = (name: string): HTMLElement => screen.getByRole('group', { name });
  const layoutNow = () => core.layout;

  it('Modules stays the default page', () => {
    mountApp();
    expect(screen.queryByRole('group', { name: 'Left' })).toBeNull();
  });

  describe('regions', () => {
    it('shows Left, Center and Right groups with counts in their headings', async () => {
      await openLayout();
      expect(within(region('Left')).getByRole('heading').textContent).toMatch(/Left\D*1/);
      expect(within(region('Center')).getByRole('heading').textContent).toMatch(/Center\D*0/);
      expect(within(region('Right')).getByRole('heading').textContent).toMatch(/Right\D*2/);
    });

    it('lists rows with name and id in computed order', async () => {
      await openLayout();
      const right = within(region('Right'));
      const items = right.getAllByRole('listitem');
      expect(items).toHaveLength(2);
      expect(items[0]?.textContent).toContain('Battery and network');
      expect(items[0]?.textContent).toContain('power-net');
      expect(items[1]?.textContent).toContain('Weather');
      expect(items[1]?.textContent).toContain('weather');
    });

    it('applies the user layout from core.layout', async () => {
      core = { ...core, layout: { left: ['weather'], right: ['clock'] } };
      await openLayout();
      expect(within(region('Left')).getByText('Weather')).toBeTruthy();
      expect(within(region('Right')).getByText('Clock')).toBeTruthy();
    });

    it('hides rejected modules and entries without a slot', async () => {
      const noSlot: Partial<Manifest> = minimal('ui', 'sect');
      delete noSlot.slot;
      await openLayout({
        entries: [
          ...layoutEntries,
          { id: 'sect', manifest: noSlot as Manifest, status: 'resolved', baseUrl: '/m/sect/' },
          { id: 'bad', manifest: minimal('ui', 'bad'), status: 'rejected', baseUrl: '/m/bad/' },
        ],
      });
      expect(screen.queryByText('sect')).toBeNull();
      expect(screen.queryByText('bad')).toBeNull();
    });
  });

  describe('enable switch', () => {
    it('is labelled by the module name and reflects core.disabled', async () => {
      core = { ...core, disabled: ['weather'] };
      await openLayout();
      expect(screen.getByRole('switch', { name: 'Clock' }).getAttribute('aria-checked')).toBe(
        'true',
      );
      expect(screen.getByRole('switch', { name: 'Weather' }).getAttribute('aria-checked')).toBe(
        'false',
      );
    });

    it('turning it off adds the id to core.disabled via updateCore', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('switch', { name: 'Weather' }));
      expect(updateCore).toHaveBeenCalledTimes(1);
      expect(core.disabled).toEqual(['weather']);
    });

    it('turning it on removes the id; a disabled row stays listed', async () => {
      core = { ...core, disabled: ['weather', 'other'] };
      await openLayout();
      expect(within(region('Right')).getByText('Weather')).toBeTruthy();
      await fireEvent.click(screen.getByRole('switch', { name: 'Weather' }));
      expect(core.disabled).toEqual(['other']);
    });
  });

  describe('keyboard reordering', () => {
    it('Move <name> up / down reorders within the column and writes core.layout', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['weather', 'power-net'] });
      expect(
        within(region('Right'))
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual([
        expect.stringContaining('Weather'),
        expect.stringContaining('Battery and network'),
      ]);
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather down' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['power-net', 'weather'] });
    });

    it('the written layout equals toLayoutSettings of the moved columns', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      expect(layoutNow()).toEqual(
        toLayoutSettings({
          left: [{ id: 'clock', name: 'Clock', enabled: true }],
          center: [],
          right: [
            { id: 'weather', name: 'Weather', enabled: true },
            { id: 'power-net', name: 'Battery and network', enabled: true },
          ],
        }),
      );
    });

    it('offers "Move to <column>" only for the other columns', async () => {
      await openLayout();
      expect(screen.queryByRole('button', { name: 'Move Clock to Left' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Move Clock to Center' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Move Clock to Right' })).toBeTruthy();
    });

    it('Move to Left appends to that column and updates counts', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather to Left' }));
      expect(layoutNow()).toEqual({
        left: ['clock', 'weather'],
        center: [],
        right: ['power-net'],
      });
      expect(within(region('Left')).getByRole('heading').textContent).toMatch(/Left\D*2/);
      expect(within(region('Right')).getByRole('heading').textContent).toMatch(/Right\D*1/);
    });

    it('moving a disabled module keeps it listed and in the layout', async () => {
      core = { ...core, disabled: ['clock'] };
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Clock to Center' }));
      expect(layoutNow().center).toEqual(['clock']);
      expect(core.disabled).toEqual(['clock']);
    });
  });

  describe('pointer drag', () => {
    const rect = (top: number, bottom: number, left = 0, right = 100): DOMRect =>
      ({
        top,
        bottom,
        left,
        right,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
      }) as DOMRect;
    const COLUMN_X: Record<string, number> = { Left: 50, Center: 150, Right: 250 };
    let pointerTarget: Element | null = null;

    const stubGeometry = (): void => {
      for (const [name, x] of Object.entries(COLUMN_X)) {
        const col = region(name);
        col.getBoundingClientRect = () => rect(0, 400, x - 50, x + 50);
        within(col)
          .queryAllByRole('listitem')
          .forEach((li, i) => {
            li.getBoundingClientRect = () => rect(40 + i * 40, 76 + i * 40, x - 50, x + 50);
          });
      }
      document.elementFromPoint = () => pointerTarget;
      Element.prototype.setPointerCapture = vi.fn();
      Element.prototype.releasePointerCapture = vi.fn();
    };
    const ptr = (type: string, x: number, y: number, target: Element): Promise<boolean> =>
      fireEvent(target, new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
    const dragTo = async (row: HTMLElement, column: string, y: number): Promise<void> => {
      const x = COLUMN_X[column]!;
      await ptr('pointerdown', 5, 5, row);
      pointerTarget = region(column);
      await ptr('pointermove', x, y, row);
      await ptr('pointerup', x, y, row);
    };

    it('rows are no longer HTML5 draggable', async () => {
      await openLayout();
      for (const li of screen.getAllByRole('listitem')) {
        expect(li.getAttribute('draggable')).toBeNull();
      }
    });

    it('dropping below the rows of another column appends the module', async () => {
      await openLayout();
      stubGeometry();
      await dragTo(within(region('Left')).getByRole('listitem'), 'Right', 300);
      expect(layoutNow()).toEqual({
        left: [],
        center: [],
        right: ['power-net', 'weather', 'clock'],
      });
    });

    it('dropping above a row midpoint inserts before it', async () => {
      await openLayout();
      stubGeometry();
      await dragTo(within(region('Left')).getByRole('listitem'), 'Right', 45);
      expect(layoutNow().right).toEqual(['clock', 'power-net', 'weather']);
    });

    it('dropping into an empty column works', async () => {
      await openLayout();
      stubGeometry();
      await dragTo(within(region('Right')).getAllByRole('listitem')[0]!, 'Center', 100);
      expect(layoutNow()).toEqual({ left: ['clock'], center: ['power-net'], right: ['weather'] });
    });

    it('lifts the row and shows a placeholder while dragging', async () => {
      await openLayout();
      stubGeometry();
      const row = within(region('Left')).getByRole('listitem');
      await ptr('pointerdown', 5, 5, row);
      pointerTarget = region('Right');
      await ptr('pointermove', 250, 300, row);
      expect(row.classList.contains('lifted')).toBe(true);
      expect(within(region('Right')).getByText(/Drop here/)).toBeTruthy();
      await ptr('pointerup', 250, 300, row);
      expect(document.querySelector('.lifted')).toBeNull();
    });

    it('a click without movement does not move anything', async () => {
      await openLayout();
      stubGeometry();
      const row = within(region('Left')).getByRole('listitem');
      await ptr('pointerdown', 5, 5, row);
      await ptr('pointermove', 7, 6, row);
      await ptr('pointerup', 7, 6, row);
      expect(updateCore).not.toHaveBeenCalled();
    });

    it('Escape aborts the drag', async () => {
      await openLayout();
      stubGeometry();
      const row = within(region('Left')).getByRole('listitem');
      await ptr('pointerdown', 5, 5, row);
      pointerTarget = region('Right');
      await ptr('pointermove', 250, 300, row);
      await fireEvent.keyDown(document, { key: 'Escape' });
      await ptr('pointerup', 250, 300, row);
      expect(updateCore).not.toHaveBeenCalled();
      expect(row.classList.contains('lifted')).toBe(false);
    });

    it('pointercancel aborts the drag', async () => {
      await openLayout();
      stubGeometry();
      const row = within(region('Left')).getByRole('listitem');
      await ptr('pointerdown', 5, 5, row);
      pointerTarget = region('Right');
      await ptr('pointermove', 250, 300, row);
      await ptr('pointercancel', 250, 300, row);
      expect(updateCore).not.toHaveBeenCalled();
    });

    it('pressing a row button does not start a drag', async () => {
      await openLayout();
      stubGeometry();
      const row = within(region('Left')).getByRole('listitem');
      const sw = within(row).getByRole('switch');
      await ptr('pointerdown', 5, 5, sw);
      pointerTarget = region('Right');
      await ptr('pointermove', 250, 300, sw);
      await ptr('pointerup', 250, 300, sw);
      expect(row.classList.contains('lifted')).toBe(false);
      expect(updateCore).not.toHaveBeenCalled();
    });
  });

  describe('Undo', () => {
    it('is disabled until a layout change', async () => {
      await openLayout();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(true);
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(false);
    });

    it('reverts the last layout change', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['power-net', 'weather'] });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(true);
    });

    it('keeps at least two levels', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Move Clock to Center' }));
      expect(layoutNow()).toEqual({ left: [], center: ['clock'], right: ['weather', 'power-net'] });

      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['weather', 'power-net'] });
      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['power-net', 'weather'] });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' }).disabled).toBe(true);
    });

    it('does not touch core.disabled', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('switch', { name: 'Clock' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(core.disabled).toEqual(['clock']);
    });
  });

  describe('Export', () => {
    it('copies exportText(core) to the clipboard and says so', async () => {
      const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      core = { ...core, layout: { left: ['clock'] }, disabled: ['weather'] };
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      expect(writeText).toHaveBeenCalledWith(exportText(core));
      expect(await screen.findByText('Copied layout to the clipboard.')).toBeTruthy();
    });
  });

  describe('Import', () => {
    const importBox = (): HTMLTextAreaElement =>
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Import layout' });

    it('is closed until Import is pressed; Cancel closes it without writing', async () => {
      await openLayout();
      expect(screen.queryByRole('textbox', { name: 'Import layout' })).toBeNull();
      await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
      expect(importBox()).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('textbox', { name: 'Import layout' })).toBeNull();
      expect(updateCore).not.toHaveBeenCalled();
    });

    it('Apply with valid JSON writes layout and disabled through updateCore', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
      await fireEvent.input(importBox(), {
        target: {
          value: JSON.stringify({
            layout: { left: ['weather'], center: ['clock'], right: ['power-net'] },
            disabled: ['clock'],
          }),
        },
      });
      await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(updateCore).toHaveBeenCalledTimes(1);
      expect(core.layout).toEqual({ left: ['weather'], center: ['clock'], right: ['power-net'] });
      expect(core.disabled).toEqual(['clock']);
      expect(screen.queryByRole('textbox', { name: 'Import layout' })).toBeNull();
      expect(within(region('Left')).getByText('Weather')).toBeTruthy();
    });

    it('an applied import can be undone', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
      await fireEvent.input(importBox(), {
        target: { value: JSON.stringify({ layout: { left: ['weather'] }, disabled: [] }) },
      });
      await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(layoutNow()).toEqual({ left: ['clock'], center: [], right: ['power-net', 'weather'] });
    });

    it.each(['{nope', '[]', '{"layout":"x","disabled":[]}'])(
      'invalid input %s shows an error and does not call updateCore',
      async (text) => {
        await openLayout();
        await fireEvent.click(screen.getByRole('button', { name: 'Import' }));
        await fireEvent.input(importBox(), { target: { value: text } });
        await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(screen.getByText('That is not a valid layout.')).toBeTruthy();
        expect(updateCore).not.toHaveBeenCalled();
        expect(importBox()).toBeTruthy();
      },
    );
  });

  describe('preview', () => {
    const preview = (): HTMLElement => screen.getByLabelText('Bar preview');

    it('is a .mini element listing enabled items per island in order', async () => {
      await openLayout();
      const el = preview();
      expect(el.classList.contains('mini')).toBe(true);
      const text = el.textContent;
      const order = ['Clock', 'Battery and network', 'Weather'].map((n) => text.indexOf(n));
      expect(order.every((i) => i >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('leaves out disabled modules', async () => {
      core = { ...core, disabled: ['weather'] };
      await openLayout();
      expect(preview().textContent).toContain('Clock');
      expect(preview().textContent).not.toContain('Weather');
    });

    it('follows a move', async () => {
      await openLayout();
      await fireEvent.click(screen.getByRole('button', { name: 'Move Weather up' }));
      const text = preview().textContent;
      expect(text.indexOf('Weather')).toBeLessThan(text.indexOf('Battery and network'));
    });
  });
});
