import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from '../../core/runtime/store';
import { validateManifest, type ModuleContext } from '../../core/sdk';

type Context = Pick<ModuleContext, 'providers' | 'glazewm'>;

// Keep missing files as per-test failures during the test-first run.
const entry = import.meta.glob<{
  mount(el: HTMLElement, ctx: Context): void;
  unmount(): void;
}>('./index.ts', { eager: true })['./index.ts'];
const manifest = import.meta.glob('./manifest.json', { eager: true, import: 'default' })[
  './manifest.json'
];

// Fields from Zebar 3.3.1's GlazeWmOutput and its glazewm Workspace type.
const workspace = (name: string, displayName = name, hasFocus = false, isDisplayed = hasFocus) => ({
  id: `workspace-${name}`,
  name,
  displayName,
  hasFocus,
  isDisplayed,
});

const first = workspace('1', 'Code');
const second = workspace('2', 'Notes', true);
const third = workspace('3');
const remote = workspace('9', 'Other monitor', false, true);
const localOutput = {
  currentWorkspaces: [first, second, third],
  allWorkspaces: [first, remote, second, third],
  focusedWorkspace: second,
  displayedWorkspace: second,
};

function mount(initial: unknown = localOutput) {
  const el = document.createElement('div');
  const output = writable(initial);
  const release = vi.fn();
  const get = vi.fn<Context['providers']['get']>(() => ({
    subscribe(run) {
      const off = output.subscribe(run);
      return () => {
        off();
        release();
      };
    },
  }));
  const glazewm = vi.fn<Context['glazewm']>().mockResolvedValue(undefined);
  expect(entry, 'workspaces UI entry').toBeDefined();
  entry!.mount(el, { providers: { get }, glazewm });
  return { el, output, release, get, glazewm };
}

const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll('button'));

function wheel(target: HTMLElement, deltaY: number) {
  target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }));
}

const secondDisplayed = { ...second, hasFocus: false };
const remoteFocused = { ...remote, hasFocus: true };
const remoteFocusOutput = {
  currentWorkspaces: [first, secondDisplayed, third],
  allWorkspaces: [first, remoteFocused, secondDisplayed, third],
  focusedWorkspace: remoteFocused,
  displayedWorkspace: secondDisplayed,
};

describe('Aurora workspaces', () => {
  afterEach(() => entry?.unmount());

  it('has a valid left-slot UI manifest ordered before focused-window with only GlazeWM access', () => {
    expect(manifest, 'workspaces manifest').toBeDefined();
    const result = validateManifest(manifest);
    expect(result).toMatchObject({
      ok: true,
      manifest: { id: 'workspaces', apiVersion: 1, kind: 'ui', slot: 'left', entry: 'index.js' },
    });
    expect(result.ok && result.manifest.permissions).toEqual({ providers: ['glazewm'] });
    expect(manifest).toHaveProperty('priority', expect.any(Number));
    expect((manifest as { priority: number }).priority).toBeLessThan(60);
  });

  it('renders only current-monitor workspaces with the Aurora gradient and current marker on focus', () => {
    const { el, get } = mount();
    expect(get).toHaveBeenCalledExactlyOnceWith('glazewm');
    const rendered = buttons(el);
    expect(rendered.map((button) => button.textContent)).toEqual(['Code', 'Notes', '3']);
    // The shared Aurora piece applies --axi-focused to .axi-workspace.focused.
    expect(Array.from(el.querySelectorAll('.axi-workspace.focused'))).toEqual([rendered[1]]);
    expect(Array.from(el.querySelectorAll('[aria-current="true"]'))).toEqual([rendered[1]]);
  });

  it('updates when focus moves off-monitor without mistaking the displayed workspace for focus', () => {
    const { el, output } = mount();
    output.set(remoteFocusOutput);
    expect(buttons(el).map((button) => button.textContent)).toEqual(['Code', 'Notes', '3']);
    expect(el.querySelector('.axi-workspace.displayed')?.textContent).toBe('Notes');
    expect(el.querySelector('.axi-workspace.focused, [aria-current="true"]')).toBeNull();
  });

  it('focuses the clicked workspace by its command name, not its display name', () => {
    const { el, glazewm } = mount();
    const [firstButton] = buttons(el);
    if (!firstButton) throw new Error('Expected the first workspace button');
    firstButton.click();
    expect(glazewm).toHaveBeenCalledExactlyOnceWith('focus --workspace 1');
  });

  it('scrolls to neighbors of the displayed workspace on this monitor via ctx.glazewm', () => {
    const { el, glazewm } = mount(remoteFocusOutput);
    const [, displayedButton] = buttons(el);
    if (!displayedButton) throw new Error('Expected the displayed workspace button');
    wheel(displayedButton, -120);
    wheel(displayedButton, 120);
    wheel(displayedButton, 0);
    expect(glazewm.mock.calls).toEqual([['focus --workspace 1'], ['focus --workspace 3']]);
  });

  it('renders no workspaces with null output or an empty current-monitor list', () => {
    const { el, output, glazewm } = mount(null);
    expect(buttons(el)).toEqual([]);
    output.set(localOutput);
    expect(buttons(el)).toHaveLength(3);
    output.set({ ...localOutput, currentWorkspaces: [] });
    expect(buttons(el)).toEqual([]);
    wheel(el, 120);
    expect(glazewm).not.toHaveBeenCalled();
  });

  it('releases its provider subscription and removes its UI on unmount', () => {
    const { el, output, release } = mount();
    entry!.unmount();
    expect(release).toHaveBeenCalledTimes(1);
    expect(el.childElementCount).toBe(0);
    output.set(remoteFocusOutput);
    expect(el.childElementCount).toBe(0);
  });
});
