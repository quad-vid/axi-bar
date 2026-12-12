// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildZpack, planDeploy } from '../../scripts/lib/deploy-plan.mjs';
import { execArgsRegex } from '../../core/runtime/exec-template';
import { validateManifest } from '../../core/sdk/validate';

interface ShellRule {
  program: string;
  argsRegex: string;
}
interface Widget {
  name: string;
  includeFiles: string[];
  privileges: { shellCommands: ShellRule[] };
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

function barWidget(pack: Record<string, unknown>): Widget {
  const widget = (pack.widgets as Widget[]).find(({ name }) => name === 'bar');
  if (!widget) throw new Error('Missing bar widget in the Zebar pack');
  return widget;
}

const shippedCommands = [
  {
    id: 'gpu-temp',
    program: 'nvidia-smi',
    args: ['--query-gpu=temperature.gpu', '--format=csv,noheader'],
    alteredArgs: [
      ['--query-gpu=temperatureXgpu', '--format=csv,noheader'],
      ['--query-gpu=name', '--format=csv,noheader'],
      ['--query-gpu=temperature.gpu', '--format=csv'],
    ],
  },
  {
    id: 'hello',
    program: 'cmd',
    args: ['/d', '/c', 'echo', 'Hello'],
    alteredArgs: [['/d', '/c', 'echo', 'Goodbye']],
  },
];

describe('M2 Zebar pack configuration', () => {
  it('serves nested module manifests and entries from the bar widget', () => {
    const { zpack } = buildZpack(repoRoot);
    expect(barWidget(zpack).includeFiles).toContain('modules/**');
  });

  it('does not let Zebar cache live API responses for a week', () => {
    const { zpack } = buildZpack(repoRoot);
    expect(barWidget(zpack)).toMatchObject({ caching: { defaultDuration: 0, rules: [] } });
  });

  it('lets the panel and sidebar cache only the hashed build assets', () => {
    const { zpack } = buildZpack(repoRoot);
    const widgets = zpack.widgets as {
      name: string;
      caching: { defaultDuration: number; rules: { urlRegex: string; duration: number }[] };
    }[];
    for (const name of ['panel', 'sidebar']) {
      const caching = widgets.find((w) => w.name === name)?.caching;
      expect(caching?.defaultDuration).toBe(0);
      expect(caching?.rules).toHaveLength(1);
      const pattern = new RegExp(caching?.rules[0]?.urlRegex ?? '^$');
      for (const url of [
        'http://127.0.0.1:6124/axi-bar/dist/assets/zebar-D-RdqkZN.js',
        'http://127.0.0.1:6124/axi-bar/dist/assets/sidebar-Bxrae5xl.css',
        'http://127.0.0.1:6124/axi-bar/dist/assets/axi-icons-CZxRx0Ft.woff2',
      ]) {
        expect(pattern.test(url), url).toBe(true);
      }
      for (const url of [
        'http://127.0.0.1:6124/axi-bar/dist/sidebar.html',
        'http://127.0.0.1:6124/axi-bar/modules/system/section.js',
        'http://127.0.0.1:6124/axi-bar/user/settings.json?t=1',
        'http://127.0.0.1:8317/v0/management/usage',
      ]) {
        expect(pattern.test(url), url).toBe(false);
      }
    }
  });

  it('ships a base with no module rules (they come from `axi.ps1 sync`)', () => {
    const { zpack } = buildZpack(repoRoot);
    const programs = barWidget(zpack).privileges.shellCommands.map((rule) => rule.program);
    expect(programs).toEqual(['powershell']);
  });

  it('shipped gpu-temp/hello commands produce exactly these anchored regexes and reject altered args', () => {
    for (const { id, program, args, alteredArgs } of shippedCommands) {
      const result = validateManifest(
        JSON.parse(readFileSync(join(repoRoot, 'modules', id, 'manifest.json'), 'utf8')),
      );
      if (!result.ok) throw new Error(`${id}: ${result.errors.join('; ')}`);
      const command = result.manifest.command;
      expect(command, id).toMatchObject({ program, args });
      expect(result.manifest.permissions?.shell, id).toEqual([program]);
      if (!command) throw new Error(`${id}: no command`);
      const argsRegex = execArgsRegex({ program: command.program, args: command.args });
      const literalArgs = args.join(' ').replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      expect(argsRegex, id).toBe(`^${literalArgs}$`);
      // Zebar matches against the argument vector joined by spaces.
      const regex = new RegExp(argsRegex, 'u');
      expect(regex.test(args.join(' ')), id).toBe(true);
      for (const changed of [...alteredArgs, ['extra', ...args], [...args, 'extra']]) {
        expect(regex.test(changed.join(' ')), `${id}: ${changed.join(' ')}`).toBe(false);
      }
    }
  });

  it('does not derive shell privileges from an installed user module manifest', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'axi-m2-pack-'));
    try {
      const repo = join(tmp, 'repo');
      const target = join(tmp, 'fixture-pack');
      mkdirSync(join(repo, 'dist'), { recursive: true });
      writeFileSync(join(repo, 'dist', 'bar.html'), '<html></html>');
      for (const file of ['zpack.base.json', 'package.json']) {
        copyFileSync(join(repoRoot, file), join(repo, file));
      }

      const options = { repoRoot: repo, target, explicit: true };
      const plannedBar = () =>
        barWidget(JSON.parse(planDeploy(options).zpackJson) as Record<string, unknown>);
      const freshRules = plannedBar().privileges.shellCommands;
      expect(freshRules.map((rule) => rule.program)).toEqual(['powershell']);

      const moduleId = 'custom-lookup';
      const modulesDir = join(target, 'modules');
      mkdirSync(join(modulesDir, moduleId), { recursive: true });
      writeFileSync(join(target, 'zpack.json'), JSON.stringify({ name: 'axi-bar' }));
      writeFileSync(join(modulesDir, 'modules.json'), JSON.stringify({ modules: [moduleId] }));
      writeFileSync(
        join(modulesDir, moduleId, 'manifest.json'),
        JSON.stringify({
          id: moduleId,
          name: 'Custom Lookup',
          version: '1.0.0',
          apiVersion: 1,
          kind: 'script',
          slot: 'right',
          command: { program: 'where', args: ['notepad.exe'], interval: 60000, output: 'text' },
          permissions: { shell: ['where'] },
        }),
      );

      expect(plannedBar().privileges.shellCommands).toEqual(freshRules);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
