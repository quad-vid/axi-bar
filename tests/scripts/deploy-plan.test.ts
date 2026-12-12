// @vitest-environment node
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertTarget,
  executePlan,
  listFiles,
  planDeploy,
  resolveTarget,
  runInstall,
  runSync,
  summarize,
} from '../../scripts/lib/deploy-plan.mjs';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, copyFileSync: vi.fn(fs.copyFileSync) };
});

const realFs = await vi.importActual<typeof import('node:fs')>('node:fs');

let tmp: string;
let repo: string;
let target: string;

/** Writes a file, creating folders. */
function put(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'axi-deploy-'));
  repo = join(tmp, 'repo');
  target = join(tmp, 'install');
  put(join(repo, 'package.json'), JSON.stringify({ name: 'axi-bar', version: '1.2.3' }));
  put(
    join(repo, 'zpack.base.json'),
    JSON.stringify({ name: 'axi-bar', version: '0.0.0', widgets: [] }),
  );
  put(join(repo, 'dist', 'bar.html'), '<html></html>');
  put(join(repo, 'dist', 'assets', 'a.js'), 'a');
  put(join(repo, 'bin', 'axi.ps1'), 'ps');
});

afterEach(() => {
  vi.mocked(copyFileSync).mockReset();
  rmSync(tmp, { recursive: true, force: true });
});

describe('deploy-plan', () => {
  it('copies dist, bin and zpack.json with the version from package.json', () => {
    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    executePlan(plan);
    expect(listFiles(join(target, 'dist'))).toEqual(['assets/a.js', 'bar.html']);
    expect(listFiles(join(target, 'bin'))).toEqual(['axi.ps1']);
    const zpack = JSON.parse(readFileSync(join(target, 'zpack.json'), 'utf8')) as {
      version: string;
    };
    expect(zpack.version).toBe('1.2.3');
    const base = JSON.parse(readFileSync(join(target, 'zpack.base.json'), 'utf8')) as {
      version: string;
    };
    expect(base).toEqual(zpack);
    expect(base.version).toBe('1.2.3');
    expect(existsSync(join(target, 'modules'))).toBe(true);
    expect(existsSync(join(target, 'user'))).toBe(true);
  });

  it('keeps an existing zpack.json (module rules) and still refreshes zpack.base.json', () => {
    executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));
    const synced = JSON.stringify({ name: 'axi-bar', version: '0.0.1', widgets: ['module-rule'] });
    put(join(target, 'zpack.json'), synced);
    put(join(repo, 'package.json'), JSON.stringify({ name: 'axi-bar', version: '2.0.0' }));

    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    executePlan(plan);

    expect(readFileSync(join(target, 'zpack.json'), 'utf8')).toBe(synced);
    const base = JSON.parse(readFileSync(join(target, 'zpack.base.json'), 'utf8')) as {
      version: string;
    };
    expect(base.version).toBe('2.0.0');
    expect(summarize(plan).join('\n')).toContain('zpack.json: kept');
  });

  it('writes zpack.json from the base when it is absent', () => {
    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    expect(summarize(plan).join('\n')).toContain('zpack.json: written from base');
    executePlan(plan);
    expect(readFileSync(join(target, 'zpack.json'), 'utf8')).toBe(
      readFileSync(join(target, 'zpack.base.json'), 'utf8'),
    );
  });

  it('keeps modules/ and user/ and removes stale files from dist/ and bin/', () => {
    executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));
    put(join(target, 'modules', 'm', 'manifest.json'), 'mine');
    put(join(target, 'user', 'settings.json'), 'mine');
    put(join(target, 'dist', 'assets', 'old.js'), 'stale');
    put(join(target, 'bin', 'old.ps1'), 'stale');
    put(join(repo, 'dist', 'assets', 'a.js'), 'a2');

    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    expect(plan.removals).toHaveLength(2);
    executePlan(plan);

    expect(readFileSync(join(target, 'modules', 'm', 'manifest.json'), 'utf8')).toBe('mine');
    expect(readFileSync(join(target, 'user', 'settings.json'), 'utf8')).toBe('mine');
    expect(listFiles(join(target, 'dist'))).toEqual(['assets/a.js', 'bar.html']);
    expect(readFileSync(join(target, 'dist', 'assets', 'a.js'), 'utf8')).toBe('a2');
    expect(listFiles(join(target, 'bin'))).toEqual(['axi.ps1']);
  });

  it('keeps the helpers that `axi.ps1 sync` compiled into bin/ (a running one is locked)', () => {
    executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));
    put(join(target, 'bin', 'axi-appbar.exe'), 'built by sync');
    put(join(target, 'bin', 'axi-audio.exe'), 'built by sync');

    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    expect(plan.removals).toEqual([]);
    executePlan(plan);
    expect(readFileSync(join(target, 'bin', 'axi-appbar.exe'), 'utf8')).toBe('built by sync');
    expect(readFileSync(join(target, 'bin', 'axi-audio.exe'), 'utf8')).toBe('built by sync');
  });

  describe('shipped modules', () => {
    beforeEach(() => {
      const shipped = join(repo, 'dist-modules');
      put(join(shipped, 'modules.json'), JSON.stringify({ modules: ['clock', 'workspaces'] }));
      for (const id of ['clock', 'workspaces']) {
        put(
          join(shipped, id, 'manifest.json'),
          JSON.stringify({
            id,
            name: id,
            version: '1.0.0',
            apiVersion: 1,
            kind: 'ui',
            slot: 'left',
            entry: 'index.js',
          }),
        );
        put(join(shipped, id, 'index.js'), `export const id = '${id}';`);
      }
    });

    it('seeds a fresh pack from dist-modules and creates the installed index', () => {
      const plan = planDeploy({ repoRoot: repo, target, explicit: true });
      expect(existsSync(target)).toBe(false);
      executePlan(plan);

      const installed = join(target, 'modules');
      expect(JSON.parse(readFileSync(join(installed, 'modules.json'), 'utf8'))).toEqual({
        modules: ['clock', 'workspaces'],
      });
      for (const id of ['clock', 'workspaces']) {
        const dir = join(installed, id);
        expect(listFiles(dir)).toEqual(['index.js', 'manifest.json']);
        for (const file of ['index.js', 'manifest.json']) {
          expect(readFileSync(join(dir, file))).toEqual(
            readFileSync(join(repo, 'dist-modules', id, file)),
          );
        }
      }
      expect(listFiles(join(target, 'user'))).toEqual([]);
    });

    it("seeds a module's fonts subfolder with the module", () => {
      put(join(repo, 'dist-modules', 'clock', 'fonts', 'face.woff2'), 'wOF2-bytes');
      executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));
      expect(readFileSync(join(target, 'modules', 'clock', 'fonts', 'face.woff2'), 'utf8')).toBe(
        'wOF2-bytes',
      );
    });

    it('skips an existing module folder, appends only missing IDs, and preserves user files', () => {
      const installed = join(target, 'modules');
      const indexPath = join(installed, 'modules.json');
      const clock = join(installed, 'clock');
      const settingsPath = join(target, 'user', 'settings.json');
      put(join(target, 'zpack.json'), JSON.stringify({ name: 'axi-bar' }));
      put(indexPath, JSON.stringify({ modules: ['zulu-custom', 'clock', 'alpha-custom'] }));
      put(join(clock, 'index.js'), '// User-owned sentinel\n');
      put(settingsPath, '{ "theme": "custom" }\n');

      executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));

      expect(listFiles(clock)).toEqual(['index.js']);
      expect(readFileSync(join(clock, 'index.js'), 'utf8')).toBe('// User-owned sentinel\n');
      expect(readFileSync(join(installed, 'workspaces', 'index.js'), 'utf8')).toBe(
        "export const id = 'workspaces';",
      );
      expect(JSON.parse(readFileSync(indexPath, 'utf8'))).toEqual({
        modules: ['zulu-custom', 'clock', 'alpha-custom', 'workspaces'],
      });
      expect(listFiles(join(target, 'user'))).toEqual(['settings.json']);
      expect(readFileSync(settingsPath, 'utf8')).toBe('{ "theme": "custom" }\n');
    });

    it('revalidates a malformed shipped index before changing an existing pack', () => {
      put(join(target, 'zpack.json'), '{ "name": "axi-bar" }\n');
      const oldBar = join(target, 'dist', 'bar.html');
      const installedIndex = join(target, 'modules', 'modules.json');
      put(oldBar, 'existing bar');
      put(installedIndex, '{"modules":["custom"]}\n');
      const before = listFiles(target);
      const plan = planDeploy({ repoRoot: repo, target, explicit: true });
      put(join(repo, 'dist-modules', 'modules.json'), '{"modules":["clock","../user"]}');

      expect(() => executePlan(plan)).toThrow(/dist-modules.*modules\.json/);
      expect(listFiles(target)).toEqual(before);
      expect(readFileSync(oldBar, 'utf8')).toBe('existing bar');
      expect(readFileSync(installedIndex, 'utf8')).toBe('{"modules":["custom"]}\n');
    });

    it('leaves an already-complete installed index byte-for-byte intact on repeat', () => {
      executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));
      const indexPath = join(target, 'modules', 'modules.json');
      const customBytes = Buffer.from('{ "modules" : ["workspaces", "custom", "clock"] }\r\n');
      writeFileSync(indexPath, customBytes);

      executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));

      expect(readFileSync(indexPath)).toEqual(customBytes);
    });

    it('leaves a symlink at a shipped module destination untouched', () => {
      put(join(target, 'zpack.json'), '{ "name": "axi-bar" }\n');
      const owner = join(target, 'user', 'custom-clock');
      put(join(owner, 'settings.json'), 'user-owned');
      const installed = join(target, 'modules');
      mkdirSync(installed);
      const clock = join(installed, 'clock');
      symlinkSync(owner, clock, 'junction');

      executePlan(planDeploy({ repoRoot: repo, target, explicit: true }));

      expect(lstatSync(clock).isSymbolicLink()).toBe(true);
      expect(readdirSync(owner)).toEqual(['settings.json']);
      expect(readFileSync(join(owner, 'settings.json'), 'utf8')).toBe('user-owned');
      expect(listFiles(join(installed, 'workspaces'))).toEqual(['index.js', 'manifest.json']);
    });

    it('rejects a symlinked modules root without writing into its target', () => {
      put(join(target, 'zpack.json'), '{ "name": "axi-bar" }\n');
      const owner = join(target, 'user');
      put(join(owner, 'modules.json'), '{ "modules": [] }\n');
      symlinkSync(owner, join(target, 'modules'), 'junction');

      expect(() => planDeploy({ repoRoot: repo, target, explicit: true })).toThrow(/symlinks/);
      expect(readdirSync(owner)).toEqual(['modules.json']);
      expect(readFileSync(join(owner, 'modules.json'), 'utf8')).toBe('{ "modules": [] }\n');
      expect(existsSync(join(target, 'dist'))).toBe(false);
    });

    it('does not publish or retain an incomplete module after a copy error', () => {
      const plan = planDeploy({ repoRoot: repo, target, explicit: true });
      const installed = join(target, 'modules');
      const clock = join(installed, 'clock');
      const sourceClock = join(repo, 'dist-modules', 'clock');
      const publishedDuringCopy: boolean[] = [];
      let clockCopies = 0;
      vi.mocked(copyFileSync).mockImplementation((from, to, flags) => {
        if (join(String(from), '..') === sourceClock) {
          publishedDuringCopy.push(existsSync(clock));
          if (++clockCopies === 2) throw new Error('simulated module copy failure');
        }
        realFs.copyFileSync(from, to, flags);
      });

      expect(() => executePlan(plan)).toThrow('simulated module copy failure');
      expect(readdirSync(installed)).toEqual([]);
      expect(publishedDuringCopy).toEqual([false, false]);
    });

    it('does not overwrite a module folder created while its shipped files are copied', () => {
      const plan = planDeploy({ repoRoot: repo, target, explicit: true });
      const clock = join(target, 'modules', 'clock');
      const sentinel = join(clock, 'mine.txt');
      const sourceClock = join(repo, 'dist-modules', 'clock');
      vi.mocked(copyFileSync).mockImplementation((from, to, flags) => {
        if (join(String(from), '..') === sourceClock) put(sentinel, 'user-owned');
        realFs.copyFileSync(from, to, flags);
      });

      executePlan(plan);

      expect(readdirSync(clock)).toEqual(['mine.txt']);
      expect(readFileSync(sentinel, 'utf8')).toBe('user-owned');
    });

    describe('--update-modules', () => {
      const installed = () => join(target, 'modules');
      const when = new Date(2026, 10, 19, 0, 12);
      const backups = () => join(installed(), '.backup');
      const prepare = (): void => {
        put(join(target, 'zpack.json'), '{ "name": "axi-bar" }\n');
        put(join(installed(), 'modules.json'), '{"modules":["clock","workspaces","custom"]}\n');
        for (const id of ['clock', 'workspaces']) put(join(installed(), id, 'index.js'), 'old');
        put(join(installed(), 'clock', 'extra.txt'), 'old-extra');
        put(join(installed(), 'custom', 'index.js'), 'third-party');
        put(join(target, 'user', 'settings.json'), 'mine');
      };
      const run = (updateModules?: string[]) =>
        executePlan(
          planDeploy({ repoRoot: repo, target, explicit: true, updateModules, now: when }),
        );
      const snapshot = () =>
        listFiles(target).map((f) => [f, readFileSync(join(target, f), 'utf8')]);
      const leftovers = () => readdirSync(installed()).filter((n) => n.startsWith('.module-'));

      it('default run leaves an installed module untouched and creates no backup', () => {
        prepare();
        run();
        expect(readFileSync(join(installed(), 'clock', 'index.js'), 'utf8')).toBe('old');
        expect(existsSync(backups())).toBe(false);
      });

      it('replaces only the listed ids and backs up the old folder', () => {
        prepare();
        const plan = planDeploy({
          repoRoot: repo,
          target,
          explicit: true,
          updateModules: ['clock'],
          now: when,
        });
        expect(summarize(plan).join('\n')).toContain(
          'modules/: 1 shipped folders to update (backup in modules/.backup/)',
        );
        executePlan(plan);

        expect(listFiles(join(installed(), 'clock'))).toEqual(['index.js', 'manifest.json']);
        expect(readFileSync(join(installed(), 'clock', 'index.js'), 'utf8')).toBe(
          "export const id = 'clock';",
        );
        const backup = join(backups(), 'clock-20261119-0012');
        expect(listFiles(backup)).toEqual(['extra.txt', 'index.js']);
        expect(readFileSync(join(backup, 'index.js'), 'utf8')).toBe('old');
        expect(readFileSync(join(installed(), 'workspaces', 'index.js'), 'utf8')).toBe('old');
        expect(readFileSync(join(installed(), 'custom', 'index.js'), 'utf8')).toBe('third-party');
        expect(readdirSync(backups())).toEqual(['clock-20261119-0012']);
        expect(leftovers()).toEqual([]);
      });

      it('with no ids updates every shipped module, never third-party ones', () => {
        prepare();
        run([]);
        for (const id of ['clock', 'workspaces']) {
          expect(readFileSync(join(installed(), id, 'index.js'), 'utf8')).toBe(
            `export const id = '${id}';`,
          );
        }
        expect(readdirSync(backups()).sort()).toEqual([
          'clock-20261119-0012',
          'workspaces-20261119-0012',
        ]);
        expect(readFileSync(join(installed(), 'custom', 'index.js'), 'utf8')).toBe('third-party');
      });

      it('seeds a missing folder without a backup and picks a free name on collision', () => {
        prepare();
        put(join(backups(), 'clock-20261119-0012', 'keep.txt'), 'earlier');
        run(['clock']);
        expect(readFileSync(join(backups(), 'clock-20261119-0012', 'keep.txt'), 'utf8')).toBe(
          'earlier',
        );
        expect(readdirSync(backups())).toHaveLength(2);

        rmSync(join(installed(), 'workspaces'), { recursive: true });
        run(['workspaces']);
        expect(listFiles(join(installed(), 'workspaces'))).toEqual(['index.js', 'manifest.json']);
        expect(readdirSync(backups())).toHaveLength(2);
      });

      it.each([[['ghost']], [['custom']], [['clock', 'ghost']]])(
        'rejects unknown or third-party ids %j and changes nothing',
        (ids) => {
          prepare();
          const before = snapshot();
          expect(() => run(ids)).toThrow(/ghost|custom/);
          expect(snapshot()).toEqual(before);
          expect(existsSync(backups())).toBe(false);
        },
      );

      it('rejects a symlinked installed module and changes nothing', () => {
        prepare();
        const owner = join(target, 'user', 'custom-clock');
        put(join(owner, 'settings.json'), 'user-owned');
        rmSync(join(installed(), 'clock'), { recursive: true });
        symlinkSync(owner, join(installed(), 'clock'), 'junction');
        expect(() => run(['clock'])).toThrow(/clock/);
        expect(lstatSync(join(installed(), 'clock')).isSymbolicLink()).toBe(true);
        expect(readFileSync(join(owner, 'settings.json'), 'utf8')).toBe('user-owned');
        expect(readFileSync(join(installed(), 'workspaces', 'index.js'), 'utf8')).toBe('old');
        expect(existsSync(backups())).toBe(false);
      });

      it('rejects an installed module that is a regular file', () => {
        prepare();
        rmSync(join(installed(), 'clock'), { recursive: true });
        put(join(installed(), 'clock'), 'file');
        expect(() => run(['clock'])).toThrow(/clock/);
        expect(readFileSync(join(installed(), 'clock'), 'utf8')).toBe('file');
      });

      it('keeps user/ untouched and merges missing ids into the index', () => {
        prepare();
        put(join(installed(), 'modules.json'), '{"modules":["custom","clock"]}\n');
        run([]);
        expect(readFileSync(join(target, 'user', 'settings.json'), 'utf8')).toBe('mine');
        expect(listFiles(join(target, 'user'))).toEqual(['settings.json']);
        expect(JSON.parse(readFileSync(join(installed(), 'modules.json'), 'utf8'))).toEqual({
          modules: ['custom', 'clock', 'workspaces'],
        });
      });

      it('leaves the old folder in place when staging the copy fails', () => {
        prepare();
        vi.mocked(copyFileSync).mockImplementation((from, to, flags) => {
          if (String(from).endsWith(join('dist-modules', 'clock', 'manifest.json'))) {
            throw new Error('simulated copy failure');
          }
          realFs.copyFileSync(from, to, flags);
        });
        expect(() => run(['clock'])).toThrow('simulated copy failure');
        expect(listFiles(join(installed(), 'clock'))).toEqual(['extra.txt', 'index.js']);
        expect(existsSync(backups())).toBe(false);
        expect(leftovers()).toEqual([]);
      });
    });

    it.each([
      ['invalid JSON', '{"modules":'],
      ['invalid entry', '{"modules":["clock",42]}'],
    ])('rejects an existing index with %s without changing the pack', (_reason, index) => {
      const files = {
        'zpack.json': '{ "name": "axi-bar" }\n',
        'dist/bar.html': '<html>Existing pack</html>',
        'modules/modules.json': index,
        'modules/clock/index.js': '// User-owned sentinel\n',
        'user/settings.json': '{ "theme": "custom" }\n',
      };
      for (const [file, content] of Object.entries(files)) put(join(target, file), content);

      expect(() => executePlan(planDeploy({ repoRoot: repo, target, explicit: true }))).toThrow(
        /modules\.json/,
      );
      expect(listFiles(target)).toEqual(Object.keys(files).sort());
      for (const [file, content] of Object.entries(files)) {
        expect(readFileSync(join(target, file), 'utf8')).toBe(content);
      }
    });
  });

  it('skips bin/ if it does not exist in the repo', () => {
    rmSync(join(repo, 'bin'), { recursive: true });
    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    expect(plan.copiedDirs).toEqual(['dist']);
  });

  it('rejects if dist/bar.html is missing', () => {
    rmSync(join(repo, 'dist', 'bar.html'));
    expect(() => planDeploy({ repoRoot: repo, target, explicit: true })).toThrow(/dist\/bar\.html/);
  });

  it('rejects non-explicit targets that do not end in .glzr/zebar/axi-bar', () => {
    expect(() => planDeploy({ repoRoot: repo, target })).toThrow(/Rejected/);
    expect(() => assertTarget('/mnt/c/Users/x/.glzr/zebar/axi-bar', false)).not.toThrow();
    expect(() => assertTarget('/tmp/other', true)).not.toThrow();
  });

  it('rejects a non-empty explicit target that is not an axi-bar pack and deletes nothing', () => {
    put(join(target, 'bin', 'ls'), 'foreign');
    put(join(target, 'dist', 'x.js'), 'foreign');
    expect(() => planDeploy({ repoRoot: repo, target, explicit: true })).toThrow(/Rejected/);
    put(join(target, 'zpack.json'), JSON.stringify({ name: 'other' }));
    expect(() => planDeploy({ repoRoot: repo, target, explicit: true })).toThrow(/axi-bar/);
    put(join(target, 'zpack.json'), 'no json');
    expect(() => planDeploy({ repoRoot: repo, target, explicit: true })).toThrow(/JSON/);
    expect(readFileSync(join(target, 'bin', 'ls'), 'utf8')).toBe('foreign');
    expect(readFileSync(join(target, 'dist', 'x.js'), 'utf8')).toBe('foreign');
  });

  it('applies the zpack check to non-explicit targets too', () => {
    const winTarget = join(tmp, 'Users', '.glzr', 'zebar', 'axi-bar');
    put(join(winTarget, 'bin', 'ls'), 'foreign');
    expect(() => assertTarget(winTarget, false)).toThrow(/Rejected/);
  });

  it('accepts an empty target or an existing axi-bar pack', () => {
    mkdirSync(target, { recursive: true });
    expect(() => assertTarget(target, true)).not.toThrow();
    put(join(target, 'zpack.json'), JSON.stringify({ name: 'axi-bar' }));
    put(join(target, 'bin', 'old.ps1'), 'stale');
    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    expect(plan.removals).toEqual([join(target, 'bin', 'old.ps1')]);
  });

  it('executePlan denies deletions outside dist/ and bin/', () => {
    const plan = planDeploy({ repoRoot: repo, target, explicit: true });
    plan.removals.push(join(target, 'modules', 'x.json'));
    expect(() => executePlan(plan)).toThrow(/denied/);
  });

  it('resolveTarget uses AXI_ZEBAR_DIR and otherwise cmd.exe + wslpath', () => {
    expect(resolveTarget({ env: { AXI_ZEBAR_DIR: target } })).toEqual({ target, explicit: true });
    const calls: string[] = [];
    const res = resolveTarget({
      env: {},
      runner: (cmd, args, opts) => {
        calls.push(`${cmd}:${opts.cwd ?? ''}`);
        return cmd === 'cmd.exe' ? 'C:\\Users\\user\r\n' : '/mnt/c/Users/user\n';
      },
    });
    expect(res).toEqual({ target: '/mnt/c/Users/user/.glzr/zebar/axi-bar', explicit: false });
    expect(calls[0]).toBe('cmd.exe:/mnt/c');
    expect(() => resolveTarget({ env: {}, runner: () => '%USERPROFILE%' })).toThrow(/USERPROFILE/);
  });

  describe('runSync', () => {
    const wslpath = (p: string): string => `C:\\win\\${p.split('/').pop()}`;
    type Spawn = NonNullable<NonNullable<Parameters<typeof runSync>[1]>['spawn']>;
    const spawner = (result: object): Spawn => vi.fn(() => result) as unknown as Spawn;

    it('runs sync then install on the converted path from /mnt/c', () => {
      const spawn = vi.fn(() => ({ status: 0 }));
      runSync('/t', { spawn: spawn as unknown as Spawn, wslpath });
      expect(spawn).toHaveBeenCalledTimes(2);
      const calls = spawn.mock.calls as unknown as [string, string[], { cwd: string }][];
      for (const [cmd, args, opts] of calls) {
        expect(cmd).toBe('powershell.exe');
        expect(args.slice(0, 5)).toEqual([
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
        ]);
        expect(args).toContain('C:\\win\\axi.ps1');
        expect(opts.cwd).toBe('/mnt/c');
      }
      expect(calls[0]?.[1].at(-1)).toBe('sync');
      expect(calls[1]?.[1].at(-1)).toBe('install');
    });

    it('warns but does not throw when install fails', () => {
      const warn = vi.fn();
      const spawn = vi.fn((_cmd: string, args: string[]) => ({
        status: args.at(-1) === 'install' ? 4 : 0,
      }));
      expect(() =>
        runSync('/t', { spawn: spawn as unknown as Spawn, wslpath, warn }),
      ).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('axi.ps1 install exited with 4');
    });

    it('does not run install when sync fails', () => {
      const spawn = vi.fn(() => ({ status: 3 }));
      expect(() => runSync('/t', { spawn: spawn as unknown as Spawn, wslpath })).toThrow(
        'axi.ps1 sync exited with 3',
      );
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it('runInstall reports a missing powershell as a warning with the manual command', () => {
      const warn = vi.fn();
      const error = Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' });
      expect(runInstall('/t', { spawn: spawner({ error }), wslpath, warn })).toBe(false);
      expect(warn.mock.calls[0]?.[0]).toMatch(/bin\\axi\.ps1 install/);
    });

    it('throws with the exit code on a non-zero exit', () => {
      expect(() => runSync('/t', { spawn: spawner({ status: 3 }), wslpath })).toThrow(
        'axi.ps1 sync exited with 3',
      );
    });

    it('tells to run bin\\axi.ps1 sync when powershell is missing', () => {
      const error = Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' });
      expect(() => runSync('/t', { spawn: spawner({ error }), wslpath })).toThrow(
        /bin\\axi\.ps1 sync/,
      );
    });
  });

  it('summarize is in English and says to reload', () => {
    const text = summarize(planDeploy({ repoRoot: repo, target, explicit: true })).join('\n');
    expect(text).toContain('deployed to');
    expect(text).toContain('Reload the widget from the Zebar tray');
  });
});
