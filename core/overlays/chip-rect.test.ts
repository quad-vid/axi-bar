import { afterEach, describe, expect, it, vi } from 'vitest';
import { chipRect } from './chip-rect';

interface Box {
  left: number;
  right: number;
  bottom: number;
  width?: number;
  height?: number;
}

function boxed(el: Element, box: Box): void {
  const width = box.width ?? box.right - box.left;
  const height = box.height ?? box.bottom;
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: box.left,
    right: box.right,
    bottom: box.bottom,
    top: box.bottom - height,
    width,
    height,
    x: box.left,
    y: box.bottom - height,
    toJSON: () => ({}),
  });
}

function contents(el: HTMLElement): void {
  el.style.display = 'contents';
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('chipRect', () => {
  it('returns null when the module is not in the bar', () => {
    expect(chipRect(document, 'media')).toBeNull();
  });

  it('ignores descendants that overflow the chip (a scrolling title)', () => {
    document.body.innerHTML = `
      <div data-module-id="media" style="display: contents">
        <div class="axi-host" style="display: contents">
          <span class="chip"><button class="track"><span class="mq">long title</span></button></span>
        </div>
      </div>`;
    const root = document.querySelector('[data-module-id="media"]')!;
    contents(root as HTMLElement);
    contents(document.querySelector('.axi-host')!);
    boxed(document.querySelector('.chip')!, { left: 883, right: 1172, bottom: 36 });
    boxed(document.querySelector('.track')!, { left: 908, right: 1168, bottom: 34 });
    boxed(document.querySelector('.mq')!, { left: 515, right: 1337, bottom: 34 });
    expect(chipRect(document, 'media')).toEqual({ left: 883, right: 1172, bottom: 36 });
  });

  it('reports the island the chip sits in', () => {
    document.body.innerHTML = `
      <div data-island="center"><span data-module-id="media"><span class="chip"></span></span></div>`;
    contents(document.querySelector('[data-module-id="media"]')!);
    boxed(document.querySelector('.chip')!, { left: 883, right: 1172, bottom: 36 });
    expect(chipRect(document, 'media')).toEqual({
      left: 883,
      right: 1172,
      bottom: 36,
      island: 'center',
    });
  });

  it('unions several top-level chips of the same module', () => {
    document.body.innerHTML = `
      <div data-module-id="power-net"><span class="a"></span><span class="b"></span></div>`;
    contents(document.querySelector('[data-module-id="power-net"]')!);
    boxed(document.querySelector('.a')!, { left: 1700, right: 1760, bottom: 36 });
    boxed(document.querySelector('.b')!, { left: 1764, right: 1840, bottom: 38 });
    expect(chipRect(document, 'power-net')).toEqual({ left: 1700, right: 1840, bottom: 38 });
  });

  it('skips hidden (zero-size) top-level elements', () => {
    document.body.innerHTML = `
      <div data-module-id="m"><span class="hidden"></span><span class="chip"></span></div>`;
    contents(document.querySelector('[data-module-id="m"]')!);
    boxed(document.querySelector('.hidden')!, {
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
    });
    boxed(document.querySelector('.chip')!, { left: 10, right: 50, bottom: 30 });
    expect(chipRect(document, 'm')).toEqual({ left: 10, right: 50, bottom: 30 });
  });

  it('measures a failed module by its button, not the hidden host or the tooltip', () => {
    document.body.innerHTML = `
      <div data-module-id="m">
        <div class="axi-host hidden" style="display: none"><span class="inner"></span></div>
        <button class="axi-chip failed"><span class="tip"></span></button>
      </div>`;
    contents(document.querySelector('[data-module-id="m"]')!);
    boxed(document.querySelector('.axi-host')!, {
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
    });
    boxed(document.querySelector('.failed')!, { left: 100, right: 130, bottom: 36 });
    boxed(document.querySelector('.tip')!, { left: 40, right: 130, bottom: 90 });
    expect(chipRect(document, 'm')).toEqual({ left: 100, right: 130, bottom: 36 });
  });

  it('looks inside a boxless wrapper whose children have boxes', () => {
    document.body.innerHTML = `
      <div data-module-id="m"><span class="wrap"><span class="chip"></span></span></div>`;
    contents(document.querySelector('[data-module-id="m"]')!);
    boxed(document.querySelector('.wrap')!, { left: 0, right: 0, bottom: 0, width: 0, height: 0 });
    boxed(document.querySelector('.chip')!, { left: 200, right: 260, bottom: 34 });
    expect(chipRect(document, 'm')).toEqual({ left: 200, right: 260, bottom: 34 });
  });

  it('returns null when nothing has a box', () => {
    document.body.innerHTML = `<div data-module-id="m"><span class="x"></span></div>`;
    contents(document.querySelector('[data-module-id="m"]')!);
    boxed(document.querySelector('.x')!, { left: 0, right: 0, bottom: 0, width: 0, height: 0 });
    expect(chipRect(document, 'm')).toBeNull();
  });
});
