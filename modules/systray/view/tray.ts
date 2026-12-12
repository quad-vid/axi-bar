// Keyed icon buttons shared by the chip and the panel. One <button><img></button> per icon id,
// reused across emissions; the <img> src only changes when `iconHash` changes.
import { callIcon, type TrayHandler, type TrayIcon, type Warn } from '../model';

const MOVE_THROTTLE_MS = 100;

interface Entry {
  button: HTMLButtonElement;
  img: HTMLImageElement;
  hash: string | undefined;
  lastMove: number;
}

export interface TrayView {
  /** Brings the children of `parent` to exactly `icons` (in order), keeping any `keep` node last. */
  sync(parent: HTMLElement, icons: TrayIcon[], keep?: Node): void;
  /** Removes every listener. DOM removal is up to the owner. */
  dispose(): void;
}

/**
 * Event policy (Windows parity, no invented delays): every native event is forwarded as is.
 * A native double click therefore yields click, click, dblclick -> onLeftClick x2 then
 * onLeftDoubleClick, the same sequence Windows delivers to a tray icon.
 */
export function createTrayView(doc: Document, getOutput: () => unknown, log: Warn): TrayView {
  const entries = new Map<string, Entry>();
  const abort = new AbortController();
  const { signal } = abort;

  function create(id: string): Entry {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'tray-icon';
    button.dataset.id = id;
    const img = doc.createElement('img');
    img.alt = '';
    img.width = 16;
    img.height = 16;
    img.draggable = false;
    button.append(img);
    const entry: Entry = { button, img, hash: undefined, lastMove: 0 };
    const call = (name: TrayHandler): void => callIcon(getOutput(), name, id, log);
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      run: (event: HTMLElementEventMap[K]) => void,
    ): void => button.addEventListener(type, run, { signal });

    on('click', () => call('onLeftClick'));
    on('dblclick', () => call('onLeftDoubleClick'));
    on('contextmenu', (event) => {
      event.preventDefault();
      call('onRightClick');
    });
    on('auxclick', (event) => {
      if (event.button === 1) call('onMiddleClick');
    });
    on('mouseenter', () => call('onHoverEnter'));
    on('mouseleave', () => call('onHoverLeave'));
    on('mousemove', () => {
      const now = Date.now();
      if (now - entry.lastMove < MOVE_THROTTLE_MS) return;
      entry.lastMove = now;
      call('onHoverMove');
    });
    on('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        call('onRightClick');
      } else if (event.key === 'Enter' || event.key === ' ') {
        // Taking over activation also stops the browser's own synthesized click.
        event.preventDefault();
        if (!event.repeat) call('onLeftClick');
      }
    });
    // Space synthesizes its click on keyup in some engines even when keydown was prevented.
    on('keyup', (event) => {
      if (event.key === ' ') event.preventDefault();
    });
    return entry;
  }

  return {
    sync(parent, icons, keep) {
      const live = new Set<string>();
      icons.forEach((icon, index) => {
        live.add(icon.id);
        let entry = entries.get(icon.id);
        if (!entry) {
          entry = create(icon.id);
          entries.set(icon.id, entry);
        }
        if (entry.hash !== icon.hash) {
          entry.hash = icon.hash;
          if (icon.url) entry.img.setAttribute('src', icon.url);
          else entry.img.removeAttribute('src');
        }
        if (entry.button.title !== icon.tooltip) entry.button.title = icon.tooltip;
        if (entry.button.getAttribute('aria-label') !== icon.tooltip) {
          entry.button.setAttribute('aria-label', icon.tooltip);
        }
        const at = parent.children[index] ?? null;
        if (at !== entry.button) parent.insertBefore(entry.button, at);
      });
      for (const [id, entry] of entries) {
        if (live.has(id)) continue;
        entry.button.remove();
        entries.delete(id);
      }
      if (keep && (keep.parentNode !== parent || parent.lastChild !== keep)) parent.append(keep);
    },
    dispose() {
      abort.abort();
      entries.clear();
    },
  };
}
