import type { ModuleContext } from '../../core/sdk';

type Context = Pick<ModuleContext, 'providers' | 'glazewm'>;

interface Workspace {
  id: string;
  name: string;
  displayName: string | null;
  hasFocus?: boolean;
  isDisplayed?: boolean;
}

// The SDK exposes unknown snapshots. Read only the Zebar fields this module uses.
function readWorkspaces(output: unknown): Workspace[] {
  if (
    typeof output !== 'object' ||
    output === null ||
    !('currentWorkspaces' in output) ||
    !Array.isArray(output.currentWorkspaces)
  ) {
    return [];
  }
  const current: unknown[] = output.currentWorkspaces;
  return current.flatMap((value): Workspace[] => {
    if (
      typeof value !== 'object' ||
      value === null ||
      !('id' in value) ||
      typeof value.id !== 'string' ||
      !('name' in value) ||
      typeof value.name !== 'string'
    ) {
      return [];
    }
    return [
      {
        id: value.id,
        name: value.name,
        displayName:
          'displayName' in value &&
          typeof value.displayName === 'string' &&
          value.displayName.trim()
            ? value.displayName
            : null,
        hasFocus: 'hasFocus' in value && value.hasFocus === true,
        isDisplayed: 'isDisplayed' in value && value.isDisplayed === true,
      },
    ];
  });
}

let cleanup: (() => void) | undefined;

export function mount(el: HTMLElement, ctx: Context): void {
  unmount();
  const doc = el.ownerDocument;
  const group = doc.createElement('div');
  group.className = 'workspaces';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Workspaces');
  group.style.cssText = 'display: flex; align-items: center; gap: 3px; padding: 0 2px';

  let workspaces: Workspace[] = [];
  const buttons = new Map<string, HTMLButtonElement>();
  const focus = (name: string): void => {
    const argument = /^[\w.][\w.-]*$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`;
    // A workspace can disappear before GlazeWM processes the command.
    void ctx.glazewm(`focus --workspace ${argument}`).catch(() => undefined);
  };
  const onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) return;
    // Global focus may be on another monitor. Start from this monitor's displayed workspace.
    const displayed = workspaces.findIndex((workspace) => workspace.isDisplayed);
    if (displayed < 0) return;
    const next = workspaces[displayed + Math.sign(event.deltaY)];
    if (!next) return;
    event.preventDefault();
    focus(next.name);
  };
  group.addEventListener('wheel', onWheel, { passive: false });

  const release = ctx.providers.get('glazewm').subscribe((output) => {
    workspaces = readWorkspaces(output);
    const currentIds = new Set(workspaces.map(({ id }) => id));
    for (const [id, button] of buttons) {
      if (currentIds.has(id)) continue;
      button.onclick = null;
      button.remove();
      buttons.delete(id);
    }
    if (workspaces.length === 0) {
      group.remove();
      return;
    }

    // Keep existing buttons in place where possible so provider updates preserve keyboard focus.
    let position = group.firstElementChild;
    for (const workspace of workspaces) {
      let button = buttons.get(workspace.id);
      if (!button) {
        button = doc.createElement('button');
        button.type = 'button';
        button.className = 'axi-workspace';
        buttons.set(workspace.id, button);
      }
      button.textContent = workspace.displayName ?? workspace.name;
      button.classList.toggle('focused', workspace.hasFocus === true);
      const displayed = workspace.isDisplayed === true && !workspace.hasFocus;
      button.classList.toggle('displayed', displayed);
      button.style.color = displayed ? 'var(--axi-text)' : '';
      button.style.background = displayed
        ? 'color-mix(in srgb, var(--axi-text) 10%, transparent)'
        : '';
      if (workspace.hasFocus) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
      button.onclick = () => focus(workspace.name);
      if (button !== position) group.insertBefore(button, position);
      position = button.nextElementSibling;
    }
    if (group.parentNode !== el) el.append(group);
  });

  cleanup = () => {
    try {
      release();
    } finally {
      group.removeEventListener('wheel', onWheel);
      for (const button of buttons.values()) button.onclick = null;
      group.remove();
    }
  };
}

export function unmount(): void {
  const dispose = cleanup;
  cleanup = undefined;
  dispose?.();
}
