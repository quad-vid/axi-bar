import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../runtime/http';
import { createProviders } from '../runtime/providers';
import { createScheduler } from '../runtime/scheduler';
import type { ExecOutput } from '../runtime/shell';
import { writable } from '../runtime/store';
import { createToaster } from '../runtime/toast';
import { createWindowServices } from '../runtime/window-services';
import { createZebarFake } from '../runtime/zebar.fake';
import { createSecretStore } from '../secrets/store';
import { powerNet, quota } from '../sdk/manifest.fixtures';
import type { Manifest } from '../sdk/types';
import { createModuleContext, type ContextDeps } from './context';

const KEY = 'sk-TOP-SECRET-VALUE';
const ORIGIN = 'http://127.0.0.1:8317';

function make(manifest: Manifest, fetchImpl: FetchLike, withServices = true) {
  const fake = createZebarFake();
  const exec = vi.fn<
    (p: string, a?: readonly string[], o?: { timeoutMs?: number }) => Promise<ExecOutput>
  >((_p, args) =>
    Promise.resolve(
      args?.includes('secret')
        ? { code: 0, stdout: KEY, stderr: '' }
        : { code: 0, stdout: '', stderr: '' },
    ),
  );
  const logs: string[] = [];
  const log = {
    info: (m: string) => logs.push(m),
    warn: (m: string) => logs.push(m),
    error: (m: string) => logs.push(m),
  };
  const packDir = () => fake.packDir();
  const fetchMock = vi.fn(fetchImpl);
  const deps: ContextDeps = {
    entry: { id: manifest.id, manifest, status: 'resolved', baseUrl: `../modules/${manifest.id}/` },
    providers: createProviders(fake),
    shell: { exec } as unknown as ContextDeps['shell'],
    scheduler: createScheduler({ visible: writable(true) }),
    visible: writable(true),
    log,
    ...(withServices
      ? {
          secrets: createSecretStore({ shell: { exec }, packDir, log }),
          fetch: fetchMock,
          toaster: createToaster({ shell: { exec }, packDir, log, storage: undefined }),
        }
      : {}),
  };
  return { ...createModuleContext(deps), exec, fetchMock, logs };
}
const ok: FetchLike = () => Promise.resolve(new Response('{"a":1}', { status: 200 }));

describe('ctx.http wiring', () => {
  it('stays unavailable without injected deps', async () => {
    const h = make(quota, ok, false);
    expect(await h.ctx.http({ url: ORIGIN })).toEqual({
      status: 0,
      ok: false,
      data: null,
      error: 'not_available',
    });
    expect(h.logs.join()).toContain('not available');
  });

  it('forbidden_origin for a module without permissions.http', async () => {
    const h = make(powerNet, ok);
    expect((await h.ctx.http({ url: ORIGIN })).error).toBe('forbidden_origin');
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it('forbidden_secret when the name is not declared; the helper is never run', async () => {
    const h = make(quota, ok);
    expect((await h.ctx.http({ url: `${ORIGIN}/x`, secret: 'other-key' })).error).toBe(
      'forbidden_secret',
    );
    expect(h.exec).not.toHaveBeenCalled();
  });

  it('reads the secret once through the helper, sends it, and never leaks it', async () => {
    const h = make(quota, ok);
    const a = await h.ctx.http({ url: `${ORIGIN}/x`, secret: 'cpa-management-key' });
    await h.ctx.http({ url: `${ORIGIN}/y`, secret: 'cpa-management-key' });
    expect(a).toEqual({ status: 200, ok: true, data: { a: 1 } });
    expect(h.exec).toHaveBeenCalledTimes(1);
    expect(h.exec.mock.calls[0]![1]).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\fake\\axi-bar\\bin\\axi.ps1',
      'secret',
      'get',
      'cpa-management-key',
    ]);
    expect(h.fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(a)).not.toContain(KEY);
    expect(h.logs.join('\n')).not.toContain(KEY);
  });

  it('a failing request does not leak the secret to logs or the response', async () => {
    const h = make(quota, () => Promise.reject(new Error(`Authorization: Bearer ${KEY}`)));
    const out = await h.ctx.http({ url: `${ORIGIN}/x`, secret: 'cpa-management-key' });
    expect(out.error).toBe('network');
    expect(JSON.stringify(out)).not.toContain(KEY);
    expect(h.logs.join('\n')).not.toContain(KEY);
  });
});

describe('ctx.toast wiring', () => {
  it('stays unavailable without a toaster', async () => {
    const h = make(quota, ok, false);
    await h.ctx.toast({ title: 'a', body: 'b' });
    expect(h.logs.join()).toContain('not available');
  });

  it('is a logged no-op without permissions.toast', async () => {
    const h = make({ ...quota, permissions: { ...quota.permissions, toast: false } }, ok);
    await h.ctx.toast({ title: 'a', body: 'b' });
    expect(h.exec).not.toHaveBeenCalled();
    expect(h.logs.join()).toContain('permissions.toast');
    const none = make(powerNet, ok);
    await none.ctx.toast({ title: 'a', body: 'b' });
    expect(none.exec).not.toHaveBeenCalled();
  });

  it('sends `${moduleId}.${tag}` through the helper and limits per tag', async () => {
    const h = make(quota, ok);
    await h.ctx.toast({ title: 'ñ ΛXI', body: 'x', tag: 'critical' });
    await h.ctx.toast({ title: 'ñ ΛXI', body: 'x', tag: 'critical' });
    expect(h.exec).toHaveBeenCalledTimes(1);
    const args = h.exec.mock.calls[0]![1] as string[];
    expect(args.slice(-2)).toEqual(['-Tag', 'quota.critical']);
    expect(args).toContain('w7EgzptYSQ==');
  });
});

describe('createWindowServices', () => {
  it('builds one store and one limiter from the port and shell', async () => {
    const fake = createZebarFake();
    const exec = vi.fn<(p: string, a?: readonly string[]) => Promise<ExecOutput>>(() =>
      Promise.resolve({ code: 0, stdout: 'present\n', stderr: '' }),
    );
    const s = createWindowServices({
      port: fake,
      shell: { exec },
      log: { info: vi.fn(), warn: vi.fn() },
    });
    expect(await s.secrets.status('a')).toBe('present');
    await s.toaster.send('m', { title: 't', body: '' });
    expect(exec).toHaveBeenCalledTimes(2);
    expect(typeof s.fetch).toBe('function');
  });

  it('runs axi.ps1 http with the helper prefix and timeout', async () => {
    const fake = createZebarFake();
    const exec = vi.fn<
      (p: string, a?: readonly string[], o?: { timeoutMs?: number }) => Promise<ExecOutput>
    >(() => Promise.resolve({ code: 0, stdout: '{"status":200,"body":"{}"}', stderr: '' }));
    const s = createWindowServices({
      port: fake,
      shell: { exec },
      log: { info: vi.fn(), warn: vi.fn() },
    });
    await s.helperHttp(['sp-tasks', 'GET', 'http://127.0.0.1:3876/health', '-']);
    const [program, args, opts] = exec.mock.calls[0]!;
    expect(program).toBe('powershell');
    expect(args?.slice(-6)).toEqual([
      `${fake.packDir()}\\bin\\axi.ps1`,
      'http',
      'sp-tasks',
      'GET',
      'http://127.0.0.1:3876/health',
      '-',
    ]);
    expect(opts?.timeoutMs).toBe(15000);
  });
});

describe('ctx.http with permissions.httpNative', () => {
  it('uses the injected helper for native origins', async () => {
    const manifest: Manifest = {
      ...quota,
      id: 'sp-tasks',
      permissions: {
        http: ['http://127.0.0.1:3876'],
        httpNative: ['http://127.0.0.1:3876'],
        secrets: ['sp-api-token'],
      },
    };
    const fake = createZebarFake();
    const helperHttp = vi.fn(() =>
      Promise.resolve({ code: 0, stdout: '{"status":200,"body":"[]"}' }),
    );
    const fetchMock = vi.fn<FetchLike>();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const exec = vi.fn();
    const { ctx } = createModuleContext({
      entry: { id: manifest.id, manifest, status: 'resolved', baseUrl: '../modules/sp-tasks/' },
      providers: createProviders(fake),
      shell: { exec } as unknown as ContextDeps['shell'],
      scheduler: createScheduler({ visible: writable(true) }),
      visible: writable(true),
      log,
      secrets: createSecretStore({ shell: { exec }, packDir: () => fake.packDir(), log }),
      fetch: fetchMock,
      helperHttp,
    });
    expect(await ctx.http({ url: 'http://127.0.0.1:3876/tasks', secret: 'sp-api-token' })).toEqual({
      status: 200,
      ok: true,
      data: [],
    });
    expect(helperHttp).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });
});
