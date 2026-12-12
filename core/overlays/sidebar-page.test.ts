import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { MonitorInfo } from '../runtime/zebar';
import { createZebarFake } from '../runtime/zebar.fake';
import { ARGS_PREFIX } from '../settings/script';
import { buildReserveScript } from './reserve-script';
import {
  SIDEBAR_PAGE_CLASS,
  fitSidebarBelowBar,
  markSidebarPage,
  reserveSidebarSpace,
} from './sidebar-page';

const log = { warn: vi.fn<(m: string) => void>() };

function monitor(overrides: Partial<MonitorInfo> = {}): MonitorInfo {
  return {
    name: 'DISPLAY1',
    position: { x: 0, y: 0 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    workArea: { x: 0, y: 40, width: 1920, height: 1040 },
    ...overrides,
  };
}

describe('markSidebarPage', () => {
  it('tags the root element so the sidebar-only CSS applies', () => {
    const doc = document.implementation.createHTMLDocument('x');
    markSidebarPage(doc);
    expect(doc.documentElement.classList.contains(SIDEBAR_PAGE_CLASS)).toBe(true);
  });
});

describe('sections.css sidebar page rules', () => {
  const css = readFileSync(join(process.cwd(), 'core/styles/sections.css'), 'utf8');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(
    (m) => ({
      selectors: (m[1] ?? '').split(',').map((s) => s.trim()),
      body: m[2] ?? '',
    }),
  );
  const fullHeight = rules.filter((r) => /(^|;|\s)height:\s*100%/.test(r.body));

  it.each(['', ' body', ' #app', ' [data-axi-sidebar]'])(
    'gives html%s a 100% height under the page class',
    (tail) => {
      const selector = `html.${SIDEBAR_PAGE_CLASS}${tail}`;
      expect(fullHeight.some((r) => r.selectors.includes(selector))).toBe(true);
    },
  );

  it('keeps the translucent island background (the user prefers it over a solid fill)', () => {
    const solid = rules.filter((r) => r.body.includes('--axi-bg-solid'));
    expect(solid.flatMap((r) => r.selectors).filter((s) => s.includes(SIDEBAR_PAGE_CLASS))).toEqual(
      [],
    );
  });

  it('never sets a full height outside the sidebar page class (panel stays content-sized)', () => {
    for (const rule of fullHeight) {
      for (const selector of rule.selectors) {
        if (selector.startsWith('.axi-section') || selector.startsWith('.axi-')) continue;
        expect(selector.startsWith(`html.${SIDEBAR_PAGE_CLASS}`)).toBe(true);
      }
    }
  });
});

describe('fitSidebarBelowBar', () => {
  it('moves the window top to the monitor work-area top', async () => {
    const zebar = createZebarFake();
    zebar.setMonitor(monitor());
    await fitSidebarBelowBar({ port: zebar, log });
    expect(zebar.selfTops).toEqual([40]);
  });

  it('uses the physical work-area top on a scaled monitor', async () => {
    const zebar = createZebarFake();
    zebar.setMonitor(
      monitor({ scaleFactor: 1.25, workArea: { x: 0, y: 50, width: 1920, height: 1030 } }),
    );
    await fitSidebarBelowBar({ port: zebar, log });
    expect(zebar.selfTops).toEqual([50]);
  });

  it('does nothing when no monitor is known', async () => {
    const zebar = createZebarFake();
    await fitSidebarBelowBar({ port: zebar, log });
    expect(zebar.selfTops).toEqual([]);
  });

  it('degrades to a warning when the window API fails', async () => {
    const warn = vi.fn<(m: string) => void>();
    const zebar = createZebarFake();
    zebar.setMonitor(monitor());
    zebar.failSetSelfTop('denied');
    await expect(fitSidebarBelowBar({ port: zebar, log: { warn } })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('denied'));
  });
});

describe('reserveSidebarSpace', () => {
  const HELPER = 'C:\\fake\\axi-bar\\bin\\axi-appbar.exe';

  it('runs the native helper for this pack (one call)', async () => {
    const zebar = createZebarFake();
    await reserveSidebarSpace({ port: zebar, log });
    expect(zebar.calls).toHaveLength(1);
    expect(zebar.calls[0]?.program).toBe(HELPER);
    expect(zebar.calls[0]?.args).toEqual(['reserve', 'axi-bar']);
  });

  it('falls back to the PowerShell script when Zebar cannot start the helper', async () => {
    const info = vi.fn<(m: string) => void>();
    const warn = vi.fn<(m: string) => void>();
    const zebar = createZebarFake();
    const exec = zebar.shellExec.bind(zebar);
    zebar.shellExec = (program, args, options) =>
      program === HELPER
        ? Promise.reject(new Error("No shell privileges found for program 'x'."))
        : exec(program, args, options);
    await reserveSidebarSpace({ port: zebar, log: { info, warn } });
    expect(zebar.calls).toHaveLength(1);
    expect(zebar.calls[0]?.program).toBe('powershell');
    expect(zebar.calls[0]?.args).toEqual([...ARGS_PREFIX, buildReserveScript('axi-bar')]);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('No shell privileges'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not warn on exit code 0', async () => {
    const warn = vi.fn<(m: string) => void>();
    await reserveSidebarSpace({ port: createZebarFake(), log: { warn } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns with the code and trimmed, capped stderr on a non-zero exit, without retrying', async () => {
    const warn = vi.fn<(m: string) => void>();
    const zebar = createZebarFake();
    zebar.queueShellResult({
      exitCode: 6,
      stderr: `  the work area did not shrink${'x'.repeat(300)}\n`,
    });
    await expect(reserveSidebarSpace({ port: zebar, log: { warn } })).resolves.toBeUndefined();
    expect(zebar.calls).toHaveLength(1);
    const message = warn.mock.calls[0]?.[0] ?? '';
    expect(message).toContain('exit 6');
    expect(message).toContain('the work area did not shrink');
    expect(message.endsWith('\n')).toBe(false);
    expect(message.length).toBeLessThan(300);
  });

  it('warns instead of throwing when the helper and PowerShell both reject', async () => {
    const warn = vi.fn<(m: string) => void>();
    const zebar = createZebarFake();
    zebar.shellExec = () => Promise.reject(new Error('denied'));
    await expect(reserveSidebarSpace({ port: zebar, log: { warn } })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('denied'));
  });

  it('warns instead of throwing when the pack id is invalid, and runs nothing', async () => {
    const warn = vi.fn<(m: string) => void>();
    const zebar = createZebarFake();
    zebar.packId = () => "bad'id";
    await expect(reserveSidebarSpace({ port: zebar, log: { warn } })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('invalid pack id'));
    expect(zebar.calls).toEqual([]);
  });
});
