import type { PanelContext } from '../../core/sdk/types';
import { callControl, readMedia, trackLabel, type MediaControl, type MediaSession } from './model';
import { ensureStyles } from './styles';

export type MediaPanelContext = Pick<PanelContext, 'providers' | 'icons' | 'log'>;

function node<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function mountPanel(target: HTMLElement, ctx: MediaPanelContext): () => void {
  const doc = target.ownerDocument;
  ensureStyles(doc);
  let output: unknown;

  function button(
    session: MediaSession,
    action: string,
    control: MediaControl,
    prefix: string,
    icon: string,
  ): HTMLButtonElement {
    const el = node(doc, 'button', 'md-btn');
    el.type = 'button';
    el.dataset.action = action;
    el.setAttribute('aria-label', `${prefix}: ${trackLabel(session)}`);
    el.append(ctx.icons.render(icon));
    el.addEventListener('click', () => {
      callControl(output, control, session.sessionId, ctx.log);
    });
    return el;
  }

  function card(session: MediaSession, isCurrent: boolean): HTMLElement {
    const el = node(doc, 'div', 'md-card');
    el.dataset.session = session.sessionId;
    const title = node(doc, 'div', 'md-title');
    if (isCurrent) {
      const dot = node(doc, 'span', 'md-now');
      dot.title = 'Now playing';
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', 'Now playing');
      title.append(dot);
    }
    title.append(node(doc, 'span', 'md-title-text', session.title ?? 'Unknown track'));
    const info = node(doc, 'div', 'md-info');
    info.append(title);
    if (session.artist) info.append(node(doc, 'div', 'md-artist', session.artist));
    const buttons = node(doc, 'div', 'md-btns');
    buttons.append(
      button(session, 'previous', 'previous', 'Previous track', 'media_prev'),
      session.isPlaying
        ? button(session, 'toggle', 'togglePlayPause', 'Pause', 'media_pause')
        : button(session, 'toggle', 'togglePlayPause', 'Play', 'media_play'),
      button(session, 'next', 'next', 'Next track', 'media_next'),
    );
    el.append(info, buttons);
    return el;
  }

  function render(value: unknown): void {
    output = value;
    const active = doc.activeElement;
    const focused =
      active instanceof HTMLElement && target.contains(active)
        ? {
            id: active.closest<HTMLElement>('.md-card')?.dataset.session,
            action: active.dataset.action,
          }
        : undefined;
    const { sessions, current } = readMedia(value);
    if (sessions.length === 0) {
      target.replaceChildren(node(doc, 'div', 'md-empty', 'Nothing is playing'));
      return;
    }
    target.replaceChildren(
      ...sessions.map((session) => card(session, session.sessionId === current?.sessionId)),
    );
    if (focused) {
      const again = Array.from(target.querySelectorAll<HTMLElement>('.md-card'))
        .find((c) => c.dataset.session === focused.id)
        ?.querySelector<HTMLElement>(`[data-action="${focused.action ?? ''}"]`);
      again?.focus();
    }
  }

  const release = ctx.providers.get('media').subscribe(render);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
    output = undefined;
  };
}
