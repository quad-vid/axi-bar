// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { Bus } from '../bus/bus';
import type { ShellExecResult } from '../runtime/zebar';
import { bootSettings, type BootSettingsDeps } from './boot';
import { SETTINGS_CHANGED_TOPIC, SETTINGS_MIRROR_KEY } from './service';

type LogFn = (message: string) => void;
type FetchResult = Awaited<ReturnType<NonNullable<BootSettingsDeps['fetchText']>>>;

interface ExecCall {
  program: string;
  args: readonly string[];
}

function makeBoot(
  opts: {
    fetchText?: (url: string) => Promise<FetchResult>;
    exitCode?: number | null;
    stderr?: string;
    lock?: BootSettingsDeps['lock'];
  } = {},
) {
  const calls: ExecCall[] = [];
  const urls: string[] = [];
  const emitted: { topic: string; data: unknown }[] = [];
  const store = new Map<string, string>();
  const log: { info: Mock<LogFn>; warn: Mock<LogFn>; error: Mock<LogFn> } = {
    info: vi.fn<LogFn>(),
    warn: vi.fn<LogFn>(),
    error: vi.fn<LogFn>(),
  };
  const bus: Bus = {
    emit: (topic, data) => {
      emitted.push({ topic, data });
    },
    on: () => () => undefined,
    close: () => undefined,
  };
  const port = {
    packDir: () => 'C:\\fake\\axi-bar',
    shellExec: (program: string, args: readonly string[] = []): Promise<ShellExecResult> => {
      calls.push({ program, args });
      return Promise.resolve({
        stdout: '',
        stderr: opts.stderr ?? '',
        exitCode: opts.exitCode === undefined ? 0 : opts.exitCode,
      });
    },
  };
  const fetchText =
    opts.fetchText ??
    ((url: string): Promise<FetchResult> => {
      urls.push(url);
      return Promise.resolve({ status: 404, text: '' });
    });
  const deps: BootSettingsDeps = {
    port,
    bus,
    manifests: [],
    fetchText,
    mirror: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
      },
    },
    log,
    ...(opts.lock ? { lock: opts.lock } : {}),
  };
  return { deps, calls, urls, emitted, store, log };
}

describe('bootSettings', () => {
  it('with persist: false never reads or writes user/, nor warns', async () => {
    const { deps, calls, urls, log } = makeBoot();
    const settings = await bootSettings({ ...deps, persist: false });
    await settings.updateCore((core) => {
      core.sidebar.sections.collapsed.push('x');
    });
    expect(urls).toEqual([]);
    expect(calls).toEqual([]);
    expect(log.warn).not.toHaveBeenCalled();
    expect(settings.core().sidebar.sections.collapsed).toEqual(['x']);
  });

  it('keeps settings in memory when the pack folder is unknown', async () => {
    const { deps, calls, log } = makeBoot();
    const port = {
      ...deps.port,
      packDir: (): string => {
        throw new Error('no htmlPath');
      },
    };
    const settings = await bootSettings({ ...deps, port });
    await settings.updateCore((core) => {
      core.height = 36;
    });
    expect(calls).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no htmlPath'));
  });

  it('loads the file through fetchText and exposes it via core()', async () => {
    const text = JSON.stringify({
      schemaVersion: 1,
      core: { sidebar: { sections: { order: ['a', 'b'] } } },
    });
    const urls: string[] = [];
    const { deps } = makeBoot({
      fetchText: (url) => {
        urls.push(url);
        return Promise.resolve({ status: 200, text });
      },
    });
    const settings = await bootSettings(deps);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^\.\.\/user\/settings\.json\?t=\d+$/);
    expect(settings.core().sidebar.sections.order).toEqual(['a', 'b']);
  });

  it('does not throw when the file cannot be read: logs and keeps the defaults', async () => {
    const { deps, log } = makeBoot({ fetchText: () => Promise.reject(new Error('offline')) });
    const settings = await bootSettings(deps);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('offline'));
    expect(settings.core().disabled).toEqual([]);
    expect(settings.core().sidebar.sections.collapsed).toEqual([]);
  });

  it('falls back to the mirror when the file cannot be read', async () => {
    const { deps, store } = makeBoot({ fetchText: () => Promise.reject(new Error('offline')) });
    store.set(
      SETTINGS_MIRROR_KEY,
      JSON.stringify({ schemaVersion: 1, core: { disabled: ['x'] }, modules: {} }),
    );
    const settings = await bootSettings(deps);
    expect(settings.core().disabled).toEqual(['x']);
  });

  it('writes through port.shellExec("powershell", args) in the pack user folder', async () => {
    const { deps, calls, emitted } = makeBoot();
    const settings = await bootSettings(deps);
    await settings.updateCore((core) => {
      core.sidebar.sections.collapsed.push('clock');
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call.program).toBe('powershell');
    const script = calls[0]?.args[calls[0].args.length - 1] ?? '';
    expect(script).toContain("$d='C:\\fake\\axi-bar\\user'");
    expect(emitted.map((e) => e.topic)).toContain(SETTINGS_CHANGED_TOPIC);
  });

  it('maps a non-zero exit code to a failed write (rejects, logs)', async () => {
    const { deps, log } = makeBoot({ exitCode: 1, stderr: 'denied' });
    const settings = await bootSettings(deps);
    await expect(
      settings.updateCore((core) => {
        core.disabled.push('x');
      }),
    ).rejects.toThrow(/denied/);
    expect(log.error).toHaveBeenCalled();
  });

  it('treats a null exit code (killed by a signal) as a failure', async () => {
    const { deps } = makeBoot({ exitCode: null });
    const settings = await bootSettings(deps);
    await expect(
      settings.updateCore((core) => {
        core.disabled.push('x');
      }),
    ).rejects.toThrow();
  });

  it('runs writes under the provided lock', async () => {
    const names: string[] = [];
    const { deps } = makeBoot({
      lock: async (name, fn) => {
        names.push(name);
        await fn();
      },
    });
    const settings = await bootSettings(deps);
    await settings.updateCore((core) => {
      core.disabled.push('x');
    });
    // One write for the initial load (no file yet: defaults are persisted) and one for the update.
    expect(names.length).toBeGreaterThanOrEqual(1);
    expect(new Set(names)).toEqual(new Set(['axi-bar-settings']));
  });
});
