// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildReserveArgsRegex } from '../../core/overlays/reserve-script';
import { buildArgsRegex } from '../../core/settings/script';
import { buildZpack } from '../../scripts/lib/deploy-plan.mjs';

interface Widget {
  name: string;
  htmlPath: string;
  zOrder: string;
  focused: boolean;
  transparent: boolean;
  resizable: boolean;
  shownInTaskbar: boolean;
  includeFiles: string[];
  privileges?: { shellCommands?: { program: string; argsRegex: string }[] };
  presets?: {
    name: string;
    width?: string;
    height?: string;
    monitorSelection?: { type: string };
    dockToEdge?: { enabled: boolean };
  }[];
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

function widgets(): Widget[] {
  return (buildZpack(repoRoot).zpack.widgets ?? []) as Widget[];
}

function widget(name: string): Widget {
  const found = widgets().find((w) => w.name === name);
  if (!found) throw new Error(`Missing ${name} widget in the Zebar pack`);
  return found;
}

describe('M3 Zebar pack: panel and sidebar widgets', () => {
  it('ships bar, panel and sidebar', () => {
    expect(widgets().map((w) => w.name)).toEqual(
      expect.arrayContaining(['bar', 'panel', 'sidebar']),
    );
  });

  it.each([
    ['panel', './dist/panel.html'],
    ['sidebar', './dist/sidebar.html'],
  ])('%s points at its built html and is a transparent floating window', (name, htmlPath) => {
    const w = widget(name);
    expect(w.htmlPath).toBe(htmlPath);
    expect(w.transparent).toBe(true);
    expect(w.resizable).toBe(false);
    expect(w.shownInTaskbar).toBe(false);
    expect(w.zOrder).not.toBe('bottom_most');
  });

  it('the panel takes focus (Esc, outside click and idle need it); the sidebar does not', () => {
    expect(widget('panel').focused).toBe(true);
    expect(widget('sidebar').focused).toBe(false);
  });

  it.each(['panel', 'sidebar'])(
    '%s serves dist and modules (module panels are imported)',
    (name) => {
      const { includeFiles } = widget(name);
      expect(includeFiles).toContain('dist/**');
      expect(includeFiles).toContain('modules/**');
    },
  );

  it('panel has no shell privileges', () => {
    const w = widget('panel');
    expect(w.privileges?.shellCommands ?? []).toEqual([]);
    expect(JSON.stringify(w)).not.toContain('shellCommands":[{');
  });

  it.each(['panel', 'sidebar'])('%s declares a preset (Zebar requires one per widget)', (name) => {
    expect(widget(name).presets?.length ?? 0).toBeGreaterThan(0);
  });

  it('the bar widget is unchanged: not focused, still has its shell commands', () => {
    const bar = widget('bar');
    expect(bar.focused).toBe(false);
    expect(bar.privileges?.shellCommands?.length ?? 0).toBeGreaterThan(0);
  });
});

describe('M3 Zebar pack: toggle widget (GlazeWM shortcut relay)', () => {
  it('ships next to bar, panel and sidebar', () => {
    expect(widgets().map((w) => w.name)).toEqual(
      expect.arrayContaining(['bar', 'panel', 'sidebar', 'toggle']),
    );
  });

  it('points at its built html and is a transparent, taskbar-less, unfocused window', () => {
    const w = widget('toggle');
    expect(w.htmlPath).toBe('./dist/toggle.html');
    expect(w.focused).toBe(false);
    expect(w.transparent).toBe(true);
    expect(w.resizable).toBe(false);
    expect(w.shownInTaskbar).toBe(false);
    expect(w.zOrder).not.toBe('bottom_most');
    expect(w.includeFiles).toContain('dist/**');
  });

  it('has no shell privileges', () => {
    const w = widget('toggle');
    expect(w.privileges?.shellCommands ?? []).toEqual([]);
    expect(JSON.stringify(w)).not.toContain('shellCommands":[{');
  });

  it('has a 1x1 px `default` preset on the primary monitor that docks nowhere', () => {
    const preset = widget('toggle').presets?.find((p) => p.name === 'default');
    expect(preset).toBeDefined();
    expect(preset?.width).toBe('1px');
    expect(preset?.height).toBe('1px');
    expect(preset?.monitorSelection).toEqual({ type: 'primary' });
    expect(preset?.dockToEdge?.enabled).toBe(false);
  });
});

describe('M3-4b Zebar pack: settings file I/O privileges', () => {
  const settingsWriters = (): string[] =>
    ['bar', 'sidebar', 'settings'].filter((n) => widgets().some((w) => w.name === n));

  it('bar and sidebar are settings writers', () => {
    expect(settingsWriters()).toEqual(expect.arrayContaining(['bar', 'sidebar']));
  });

  it.each(['bar', 'sidebar', 'settings'])(
    '%s (if declared) serves user/** next to dist/**',
    (name) => {
      if (!widgets().some((w) => w.name === name)) return;
      const { includeFiles } = widget(name);
      expect(includeFiles).toContain('user/**');
      expect(includeFiles).toContain('dist/**');
    },
  );

  it.each(['bar', 'settings'])(
    '%s (if declared) has exactly the settings-write rule, derived from the script template',
    (name) => {
      if (!widgets().some((w) => w.name === name)) return;
      expect(widget(name).privileges?.shellCommands ?? []).toEqual([
        { program: 'powershell', argsRegex: buildArgsRegex() },
      ]);
    },
  );

  it('sidebar has exactly two rules: settings-write and AppBar reserve, both derived from templates', () => {
    expect(widget('sidebar').privileges?.shellCommands ?? []).toEqual([
      { program: 'powershell', argsRegex: buildArgsRegex() },
      { program: 'powershell', argsRegex: buildReserveArgsRegex() },
    ]);
  });

  it.each(['panel', 'toggle'])('%s has no shell privileges and no user/**', (name) => {
    const w = widget(name);
    expect(w.privileges?.shellCommands ?? []).toEqual([]);
    expect(w.includeFiles).not.toContain('user/**');
  });
});

describe('M3-5a Zebar pack: settings widget', () => {
  it('ships next to bar, panel, sidebar and toggle', () => {
    expect(widgets().map((w) => w.name)).toEqual(
      expect.arrayContaining(['bar', 'panel', 'sidebar', 'toggle', 'settings']),
    );
  });

  it('points at its built html and is a transparent, taskbar-less, focused, fixed-size window', () => {
    const w = widget('settings');
    expect(w.htmlPath).toBe('./dist/settings.html');
    expect(w.focused).toBe(true);
    expect(w.transparent).toBe(true);
    expect(w.resizable).toBe(false);
    expect(w.shownInTaskbar).toBe(false);
    expect(w.zOrder).not.toBe('bottom_most');
  });

  it('serves dist, modules (manifests are read) and user (settings.json)', () => {
    const { includeFiles } = widget('settings');
    expect(includeFiles).toContain('dist/**');
    expect(includeFiles).toContain('modules/**');
    expect(includeFiles).toContain('user/**');
  });

  it('has exactly the settings-write powershell rule (the sidebar adds the reserve rule on top)', () => {
    const rules = widget('settings').privileges?.shellCommands ?? [];
    expect(rules).toEqual([{ program: 'powershell', argsRegex: buildArgsRegex() }]);
    expect(widget('sidebar').privileges?.shellCommands?.[0]).toEqual(rules[0]);
  });

  it('declares a 1100x720 centred-friendly preset (not docked)', () => {
    const preset = widget('settings').presets?.find((p) => p.name === 'default');
    expect(preset).toBeDefined();
    expect(preset?.width).toBe('1100px');
    expect(preset?.height).toBe('720px');
    expect(preset?.dockToEdge?.enabled).toBe(false);
  });

  it('is not a startup widget', () => {
    const raw = widget('settings') as unknown as Record<string, unknown>;
    expect(raw.startup).toBeUndefined();
    expect(JSON.stringify(buildZpack(repoRoot).zpack)).not.toMatch(/startup/iu);
    const presets = (raw.presets ?? []) as Record<string, unknown>[];
    expect(presets.some((p) => 'startup' in p || 'autostart' in p)).toBe(false);
  });
});
