// Settings window, built, against the fake Zebar runtime. The window boots on its own (it does
// not wait for `axi:overlay:show`) but still says hello so the bar controller can adopt it.
//
// Serves the synthetic `panel-fixture` module of overlays.spec.ts with a `settings` schema.
import { expect, test, type Page } from '@playwright/test';
import { BLANK_PAGE, installBlankPage, installFakeZebar, ipcCalls } from './fixtures/zebar-ipc';

const MANIFEST = {
  id: 'panel-fixture',
  name: 'Panel fixture',
  version: '1.0.0',
  apiVersion: 1,
  kind: 'ui',
  slot: 'right',
  entry: 'index.js',
  panel: 'panel.js',
  sidebarSection: { entry: 'section.js', title: 'Fixture section', order: 5 },
  settings: {
    type: 'object',
    properties: {
      showPercent: { type: 'boolean', default: true, title: 'Show percent' },
      lowThreshold: {
        type: 'integer',
        minimum: 5,
        maximum: 50,
        default: 20,
        title: 'Low threshold',
      },
      mode: { type: 'string', enum: ['popover', 'sidebar'], default: 'popover', title: 'Mode' },
    },
  },
};

async function serveFixtureModule(page: Page): Promise<void> {
  await page.route('**/test-pack/modules/modules.json', async (route) => {
    await route.fulfill({ json: { modules: ['panel-fixture'] } });
  });
  await page.route('**/test-pack/modules/panel-fixture/manifest.json', async (route) => {
    await route.fulfill({ json: MANIFEST });
  });
  for (const file of ['index.js', 'panel.js', 'section.js']) {
    await page.route(`**/test-pack/modules/panel-fixture/${file}`, async (route) => {
      await route.fulfill({ contentType: 'text/javascript', body: 'export function mount() {}' });
    });
  }
}

interface BusMessage {
  topic: string;
  data: Record<string, unknown>;
}

async function openBus(page: Page): Promise<void> {
  await installBlankPage(page);
  await page.goto(BLANK_PAGE);
  await page.evaluate(() => {
    const w = window as unknown as { __bus: BroadcastChannel; __seen: unknown[] };
    w.__seen = [];
    w.__bus = new BroadcastChannel('axi-bus');
    w.__bus.onmessage = (ev: MessageEvent<{ topic: string; data: unknown }>) => {
      w.__seen.push({ topic: ev.data.topic, data: ev.data.data });
    };
  });
}

const seen = (page: Page): Promise<BusMessage[]> =>
  page.evaluate(() => (window as unknown as { __seen: BusMessage[] }).__seen);

async function waitFor(page: Page, topic: string): Promise<BusMessage> {
  await expect.poll(async () => (await seen(page)).some((m) => m.topic === topic)).toBe(true);
  return (await seen(page)).find((m) => m.topic === topic)!;
}

/** Decoded settings documents written through PowerShell so far, oldest first. */
async function writtenDocs(
  page: Page,
): Promise<{ modules: Record<string, Record<string, unknown>> }[]> {
  return (await ipcCalls(page))
    .filter((c) => c.command === 'shell_exec' && c.args.program === 'powershell')
    .map((c) => {
      const script = (c.args.args as string[]).join(' ');
      const base64 = /\$b='([^']*)'/.exec(script)?.[1] ?? '';
      return JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as {
        modules: Record<string, Record<string, unknown>>;
      };
    });
}

async function openSettings(page: Page): Promise<void> {
  await installFakeZebar(page, { widget: 'settings' });
  await serveFixtureModule(page);
  await page.goto('/test-pack/dist/settings.html');
}

test.describe('settings window', () => {
  test('boots without waiting for show, saying hello with kind settings', async ({
    page,
    context,
  }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await openSettings(page);

    const hello = await waitFor(bus, 'axi:overlay:hello');
    expect(hello.data.kind).toBe('settings');
    expect(hello.data.instance).toBeTruthy();

    const dialog = page.getByRole('dialog', { name: 'axi-bar settings' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('listbox', { name: 'Installed modules' })).toBeVisible();
    await expect(dialog.getByRole('option', { name: /Panel fixture/ })).toBeVisible();
  });

  test('does not close itself as an orphan when no show ever arrives', async ({ page }) => {
    await openSettings(page);
    await expect(page.getByRole('dialog', { name: 'axi-bar settings' })).toBeVisible();
    await page.waitForTimeout(3500);
    expect((await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close')).toHaveLength(
      0,
    );
  });

  test('Modules page shows the module detail and its generated form', async ({ page }) => {
    await openSettings(page);
    await page.getByRole('option', { name: /Panel fixture/ }).click();
    await expect(page.getByRole('heading', { level: 3, name: 'panel-fixture' })).toBeVisible();
    await expect(page.getByText('v1.0.0')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Show percent' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('slider', { name: 'Low threshold' })).toHaveValue('20');
    await expect(page.getByRole('radiogroup', { name: 'Mode' })).toBeVisible();
  });

  test('toggling "Show percent" persists it through a PowerShell settings write', async ({
    page,
  }) => {
    await openSettings(page);
    await page.getByRole('option', { name: /Panel fixture/ }).click();
    await page.getByRole('switch', { name: 'Show percent' }).click();
    await expect(page.getByRole('switch', { name: 'Show percent' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // The first write may be the defaults from load(); wait for the one carrying the change.
    await expect
      .poll(async () => (await writtenDocs(page)).at(-1)?.modules['panel-fixture']?.showPercent)
      .toBe(false);
  });

  test('Layout page: moving a module writes core.layout through PowerShell', async ({ page }) => {
    await openSettings(page);
    await page.getByRole('button', { name: 'Layout' }).click();
    await expect(page.getByText('Layout editing arrives soon.')).toHaveCount(0);
    await expect(
      page.getByRole('group', { name: 'Right' }).getByText('Panel fixture'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Move Panel fixture to Left' }).click();
    await expect(
      page.getByRole('group', { name: 'Left' }).getByText('Panel fixture'),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const doc = (await writtenDocs(page)).at(-1) as
          { core?: { layout?: { left?: string[] } } } | undefined;
        return doc?.core?.layout?.left ?? [];
      })
      .toContain('panel-fixture');
  });

  test('Escape announces closed (kind settings) and closes the window', async ({
    page,
    context,
  }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await openSettings(page);
    const hello = await waitFor(bus, 'axi:overlay:hello');
    await expect(page.getByRole('dialog', { name: 'axi-bar settings' })).toBeVisible();

    expect(await ipcCalls(page)).not.toContainEqual(
      expect.objectContaining({ command: 'plugin:window|close' }),
    );
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
    const closed = await waitFor(bus, 'axi:overlay:closed');
    expect(closed.data).toEqual({ kind: 'settings', instance: hello.data.instance });
  });

  test('the close button closes the window too', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await openSettings(page);
    await page.getByRole('button', { name: 'Close settings' }).click();
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
    expect((await waitFor(bus, 'axi:overlay:closed')).data.kind).toBe('settings');
  });

  test('an outside click does not close it', async ({ page }) => {
    await openSettings(page);
    await expect(page.getByRole('dialog', { name: 'axi-bar settings' })).toBeVisible();
    await page.mouse.click(1, 1);
    await page.waitForTimeout(500);
    expect((await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close')).toHaveLength(
      0,
    );
  });

  test('closes on axi:settings:close', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await openSettings(page);
    await waitFor(bus, 'axi:overlay:hello');
    await bus.evaluate(() => {
      (window as unknown as { __bus: BroadcastChannel }).__bus.postMessage({
        v: 1,
        type: 'msg',
        topic: 'axi:settings:close',
        data: {},
        from: 'test-controller',
      });
    });
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
  });
});
