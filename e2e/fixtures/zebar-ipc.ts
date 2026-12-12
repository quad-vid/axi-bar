// Deterministic stand-in for the Zebar/Tauri runtime, used by the visual acceptance test.
//
// Without `__TAURI_INTERNALS__` the bar boots on `createZebarFake()` but loads no modules, so it
// cannot render the M2 chips. This fixture defines `__TAURI_INTERNALS__` (like bar-modules.spec.ts)
// and answers the IPC that the real `zebar` package issues, so the shipped adapter, providers and
// modules run unchanged. GlazeWM talks over a WebSocket, which is mocked with `routeWebSocket`.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

/** Values shown by artboard 01 (design/axi-bar-aurora/01-aurora-native.html). */
export const ARTBOARD = {
  /** Wed 18 Nov 2026, 21:42 in Europe/Madrid (UTC+1). */
  now: new Date('2026-11-18T21:42:00+01:00'),
  timezone: 'Europe/Madrid',
  workspaces: ['1', '2', '3', '9'],
  focusedWorkspace: '1',
  displayedWorkspaces: ['2', '3'],
  window: { processName: 'WindowsTerminal', title: 'pi' },
  time: '21:42',
  cpu: 23,
  memory: 61,
  volume: 70,
  battery: 64,
} as const;

/** The M2 modules that have an artboard counterpart. `gpu-temp` and `hello` have none. */
export const COMPARED_MODULES = ['clock', 'workspaces', 'focused-window', 'system', 'power-net'];

const GLAZEWM_PORT = 6123;

function glazewmReply(message: string): unknown {
  const workspaces = ARTBOARD.workspaces.map((name) => ({
    id: `ws-${name}`,
    type: 'workspace',
    parentId: 'monitor-1',
    childFocusOrder: [],
    children: [],
    hasFocus: name === ARTBOARD.focusedWorkspace,
    isDisplayed:
      name === ARTBOARD.focusedWorkspace ||
      (ARTBOARD.displayedWorkspaces as readonly string[]).includes(name),
    name,
    displayName: name,
    tilingDirection: 'horizontal',
    width: 1920,
    height: 1000,
    x: 0,
    y: 0,
  }));
  const monitor = {
    id: 'monitor-1',
    type: 'monitor',
    parentId: 'root',
    childFocusOrder: [],
    children: workspaces,
    hasFocus: true,
    dpi: 96,
    scaleFactor: 1,
    width: 1920,
    height: 1080,
    x: 0,
    y: 0,
  };
  const focusedWindow = {
    id: 'window-1',
    type: 'window',
    parentId: 'ws-1',
    hasFocus: true,
    ...ARTBOARD.window,
  };
  if (message === 'query monitors') return { monitors: [monitor] };
  if (message === 'query windows') return { windows: [focusedWindow] };
  if (message === 'query focused') return { focused: focusedWindow };
  if (message === 'query binding-modes') return { bindingModes: [] };
  if (message === 'query tiling-direction') return { tilingDirection: 'horizontal' };
  if (message === 'query paused') return { paused: false };
  if (message.startsWith('sub ')) return { subscriptionId: 'sub-1' };
  if (message.startsWith('unsub ')) return {};
  throw new Error(`unmocked GlazeWM message: ${message}`);
}

/** Provider outputs for the zebar providers that use Tauri events (everything but `date`/`glazewm`). */
const PROVIDER_OUTPUTS: Record<string, unknown> = {
  cpu: { usage: ARTBOARD.cpu },
  memory: { usage: ARTBOARD.memory },
  audio: { defaultPlaybackDevice: { volume: ARTBOARD.volume, isMuted: false } },
  // The M2 power-net module paints the battery green only while charging.
  battery: { chargePercent: ARTBOARD.battery, isCharging: true },
  network: { defaultInterface: { type: 'wifi' }, defaultGateway: { signalStrength: 75 } },
};

export interface FakeZebarOptions {
  /** Widget this page plays (`currentWidget().name`). Default `bar`. */
  widget?: 'bar' | 'panel' | 'sidebar' | 'toggle' | 'settings';
  /** Modules to serve from `dist-modules/` (default: the compared ones). */
  modules?: readonly string[];
  /**
   * Tasks of a fake Super Productivity: `shell_exec` of `axi.ps1 http` then answers GET /tasks, GET /status
   * and PATCH /tasks/:id like SP's local API, and keeps the patches in `window.__SP_TASKS`.
   */
  spTasks?: readonly Record<string, unknown>[];
}

/** One IPC command seen by the fake runtime (`window.__AXI_IPC_CALLS`). */
export interface IpcCall {
  command: string;
  args: Record<string, unknown>;
}

/** Every IPC command the page issued so far, in order. */
export function ipcCalls(page: Page): Promise<IpcCall[]> {
  return page.evaluate(
    () => (window as unknown as { __AXI_IPC_CALLS: IpcCall[] }).__AXI_IPC_CALLS ?? [],
  );
}

/** Same-origin page with nothing in it: plays the bar controller side of the bus in overlay tests. */
export const BLANK_PAGE = '/test-pack/blank.html';

/** Installs the route for {@link BLANK_PAGE}. */
export async function installBlankPage(page: Page): Promise<void> {
  await page.route('**/test-pack/blank.html', async (route) => {
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bus</title>' });
  });
}

/**
 * Serves the built bar (or panel/sidebar) and the five compared modules under `/test-pack/` and
 * installs the fake Zebar runtime. Call before `page.goto('/test-pack/dist/<widget>.html')`.
 * `plugin:window|close` (what `closeSelf` issues) is recorded in `window.__AXI_IPC_CALLS`, and
 * `plugin:event|listen` (what `onFocusChanged` issues) is answered. `shell_exec` is answered with
 * exit code 0 (settings writes run PowerShell) and recorded; `user/settings.json` is 404 by default.
 */
export async function installFakeZebar(page: Page, options: FakeZebarOptions = {}): Promise<void> {
  const widget = options.widget ?? 'bar';
  const modules = options.modules ?? COMPARED_MODULES;
  // Date.now() is frozen; timers keep running. Zebar's `date` provider reads the clock via luxon.
  await page.clock.setFixedTime(ARTBOARD.now);

  await page.addInitScript(
    ({
      outputs,
      widget: widgetName,
      spTasks,
    }: {
      outputs: Record<string, unknown>;
      widget: string;
      spTasks: Record<string, unknown>[] | null;
    }) => {
      const w = window as unknown as {
        __AXI_IPC_CALLS: { command: string; args: Record<string, unknown> }[];
        __ZEBAR_STATE: Record<string, unknown>;
        __SP_TASKS: Record<string, unknown>[] | null;
      };
      w.__AXI_IPC_CALLS = [];
      w.__SP_TASKS = spTasks;
      // `axi.ps1 http <module> <method> <url> <secret|-> [body64]` against an in-memory SP.
      const spAnswer = (argv: string[]): string | null => {
        const i = argv.indexOf('http');
        if (w.__SP_TASKS === null || i < 0) return null;
        const [method, url, , body64] = argv.slice(i + 2);
        const path = new URL(url ?? '', 'http://127.0.0.1:3876').pathname;
        const ok = (data: unknown) =>
          JSON.stringify({ status: 200, body: JSON.stringify({ ok: true, data }) });
        if (path === '/status') return ok({ todayStr: null });
        if (path === '/tasks') return ok(w.__SP_TASKS);
        const task = w.__SP_TASKS.find(
          (t) => t.id === decodeURIComponent(path.slice('/tasks/'.length)),
        );
        if (method === 'PATCH' && task && body64) {
          Object.assign(task, JSON.parse(atob(body64)) as Record<string, unknown>);
          return ok(task);
        }
        return JSON.stringify({
          status: 404,
          body: '{"ok":false,"error":{"code":"TASK_NOT_FOUND"}}',
        });
      };
      w.__ZEBAR_STATE = {
        id: `${widgetName}-1`,
        name: widgetName,
        packId: 'axi-bar',
        configPath: '',
        htmlPath: '',
        isPreview: false,
      };
      const callbacks = new Map<number, (event: unknown) => void>();
      const listeners = new Map<string, number[]>();
      let nextCallback = 1;
      let nextEvent = 1;
      let nextPid = 1000;
      const monitor = {
        name: 'fake',
        scaleFactor: 1,
        position: { x: 0, y: 0 },
        size: { width: 1920, height: 1080 },
        workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 } },
      };
      const internals = {
        metadata: {
          currentWindow: { label: 'bar' },
          currentWebview: { windowLabel: 'bar', label: 'bar' },
        },
        transformCallback(callback: (event: unknown) => void) {
          const id = nextCallback++;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
          w.__AXI_IPC_CALLS.push({ command, args });
          switch (command) {
            case 'shell_exec': {
              const sp = spAnswer((args.args as string[] | undefined) ?? []);
              return Promise.resolve({ code: 0, signal: null, stdout: sp ?? '', stderr: '' });
            }
            case 'shell_spawn': {
              // Only the fake SP runs as a child (the core's exec spawns): one stdout line, then exit 0.
              const sp = spAnswer((args.args as string[] | undefined) ?? []);
              if (sp === null)
                return Promise.reject(new Error('unmocked IPC command: shell_spawn'));
              const pid = nextPid++;
              setTimeout(() => {
                for (const event of [
                  { type: 'stdout', data: sp },
                  { type: 'terminated', data: { code: 0, signal: null } },
                ]) {
                  for (const handler of listeners.get('shell-emit') ?? []) {
                    callbacks.get(handler)?.({
                      event: 'shell-emit',
                      id: 0,
                      payload: { pid, event },
                    });
                  }
                }
              }, 0);
              return Promise.resolve(pid);
            }
            case 'shell_kill':
              return Promise.resolve(null);
            case 'plugin:window|close':
            case 'start_widget':
            case 'start_widget_preset':
              return Promise.resolve(null);
            case 'plugin:event|listen': {
              const event = args.event as string;
              listeners.set(event, [...(listeners.get(event) ?? []), args.handler as number]);
              return Promise.resolve(nextEvent++);
            }
            case 'plugin:event|unlisten':
            case 'unlisten_provider':
              return Promise.resolve();
            case 'plugin:window|current_monitor':
            case 'plugin:window|primary_monitor':
              return Promise.resolve(monitor);
            case 'plugin:window|available_monitors':
              return Promise.resolve([monitor]);
            case 'listen_provider': {
              const { configHash, config } = args as {
                configHash: string;
                config: { type: string };
              };
              if (!(config.type in outputs)) {
                return Promise.reject(new Error(`unmocked provider: ${config.type}`));
              }
              setTimeout(() => {
                for (const handler of listeners.get('provider-emit') ?? []) {
                  callbacks.get(handler)?.({
                    event: 'provider-emit',
                    id: 0,
                    payload: { configHash, result: { output: outputs[config.type] } },
                  });
                }
              }, 0);
              return Promise.resolve();
            }
            default:
              return Promise.reject(new Error(`unmocked IPC command: ${command}`));
          }
        },
      };
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: internals });
    },
    { outputs: PROVIDER_OUTPUTS, widget, spTasks: options.spTasks ? [...options.spTasks] : null },
  );

  await page.routeWebSocket(new RegExp(`^ws://localhost:${String(GLAZEWM_PORT)}/?$`, 'u'), (ws) => {
    ws.onMessage((raw) => {
      const message = String(raw);
      let reply: { data?: unknown; error?: string };
      try {
        reply = { data: glazewmReply(message) };
      } catch (error) {
        reply = { error: error instanceof Error ? error.message : String(error) };
      }
      ws.send(
        JSON.stringify({
          messageType: 'client_response',
          clientMessage: message,
          success: reply.error === undefined,
          data: reply.data ?? null,
          error: reply.error ?? null,
        }),
      );
    });
  });

  // Vite preview serves dist at /. Keep dist/ and modules/ as siblings in the browser, as in the pack.
  await page.route(
    /\/test-pack\/dist\/(?:bar\.html|panel\.html|sidebar\.html|settings\.html|toggle\.html|assets\/.+)$/u,
    async (route) => {
      const url = new URL(route.request().url());
      url.pathname = url.pathname.replace('/test-pack/dist/', '/');
      await route.fulfill({ response: await route.fetch({ url: url.href }) });
    },
  );
  // No user settings by default; tests register their own route afterwards (the last one wins).
  await page.route('**/test-pack/user/settings.json*', async (route) => {
    await route.fulfill({ status: 404, body: '' });
  });
  await page.route('**/test-pack/modules/modules.json', async (route) => {
    await route.fulfill({ json: { modules } });
  });
  for (const id of modules) {
    // Every shipped file: a module may import its own helpers (e.g. power-net's model.js).
    const dir = fileURLToPath(new URL(`../../dist-modules/${id}/`, import.meta.url));
    let files: string[];
    try {
      files = readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    } catch {
      throw new Error(`dist-modules/${id} missing: run pnpm build:modules first`);
    }
    for (const file of files) {
      const path = `${dir}${file}`;
      await page.route(`**/test-pack/modules/${id}/${file}`, async (route) => {
        await route.fulfill({ path });
      });
    }
  }
}
