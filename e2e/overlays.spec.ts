// Panel and sidebar windows, built, against the fake Zebar runtime. A second same-origin page plays
// the bar controller on the BroadcastChannel bus (the real one needs two Zebar windows).
//
// No shipped module has a `panel` yet, so the spec serves a synthetic `panel-fixture` module that
// exports `mountPanel(target, ctx)` (the full PanelContext these tests pin down) and
// declares a `sidebarSection`.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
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
};

const PANEL_JS = `
export function mountPanel(target, ctx) {
  const p = document.createElement('p');
  p.dataset.testid = 'fixture-panel';
  p.textContent = 'payload:' + JSON.stringify(ctx.payload);
  const info = document.createElement('p');
  info.dataset.testid = 'fixture-panel-ctx';
  info.textContent =
    'where:' + ctx.where + ' id:' + ctx.module.id + ' providers.get:' + typeof ctx.providers.get;
  const b = document.createElement('button');
  b.textContent = 'Close';
  b.addEventListener('click', () => ctx.close());
  target.replaceChildren(p, info, b);
  return () => { p.dataset.cleaned = '1'; };
}
`;

// Slotless module that only contributes a sidebar section; its section.js throws on mount.
const SECTION_ONLY_MANIFEST = {
  id: 'section-only',
  name: 'Section only',
  version: '1.0.0',
  apiVersion: 1,
  kind: 'ui',
  entry: 'index.js',
  sidebarSection: { entry: 'section.js', title: 'Section only', order: 1 },
};

const FIXTURE_SECTION_JS = `
export function mountSection(target, ctx) {
  target.textContent =
    'Fixture section body where:' + ctx.where + ' id:' + ctx.module.id +
    ' providers.get:' + typeof ctx.providers.get;
}
`;

const BROKEN_SECTION_JS = `
export function mountSection() {
  throw new Error('section exploded');
}
`;

async function serveFixtureModule(page: Page): Promise<void> {
  await page.route('**/test-pack/modules/modules.json', async (route) => {
    await route.fulfill({ json: { modules: ['panel-fixture', 'section-only'] } });
  });
  await page.route('**/test-pack/modules/section-only/manifest.json', async (route) => {
    await route.fulfill({ json: SECTION_ONLY_MANIFEST });
  });
  for (const [file, body] of [
    ['index.js', 'export function mount() {}'],
    ['section.js', BROKEN_SECTION_JS],
  ] as const) {
    await page.route(`**/test-pack/modules/section-only/${file}`, async (route) => {
      await route.fulfill({ contentType: 'text/javascript', body });
    });
  }
  await page.route('**/test-pack/modules/panel-fixture/manifest.json', async (route) => {
    await route.fulfill({ json: MANIFEST });
  });
  for (const [file, body] of [
    ['index.js', 'export function mount() {}'],
    ['panel.js', PANEL_JS],
    ['section.js', FIXTURE_SECTION_JS],
  ] as const) {
    await page.route(`**/test-pack/modules/panel-fixture/${file}`, async (route) => {
      await route.fulfill({ contentType: 'text/javascript', body });
    });
  }
}

interface BusMessage {
  topic: string;
  data: Record<string, unknown>;
}

/** Opens the bar-side bus on the blank page and records everything on the overlay topics. */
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

async function post(page: Page, topic: string, data: unknown): Promise<void> {
  await page.evaluate(
    ([t, d]) => {
      (window as unknown as { __bus: BroadcastChannel }).__bus.postMessage({
        v: 1,
        type: 'msg',
        topic: t,
        data: d,
        from: 'test-controller',
      });
    },
    [topic, data] as const,
  );
}

async function waitFor(page: Page, topic: string): Promise<BusMessage> {
  await expect.poll(async () => (await seen(page)).some((m) => m.topic === topic)).toBe(true);
  return (await seen(page)).find((m) => m.topic === topic)!;
}

test.describe('panel window', () => {
  test('says hello, renders the module panel in a 360 px island, closes on Escape', async ({
    page,
    context,
  }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'panel' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/panel.html');

    const hello = await waitFor(bus, 'axi:overlay:hello');
    expect(hello.data.kind).toBe('panel');
    const instance = hello.data.instance as string;
    expect(instance).toBeTruthy();

    await post(bus, 'axi:overlay:show', {
      instance,
      moduleId: 'panel-fixture',
      payload: { x: 1 },
    });
    const island = page.locator('[data-axi-panel] .axi-island');
    await expect(island).toBeVisible();
    await expect(island.getByTestId('fixture-panel')).toHaveText('payload:{"x":1}');
    await expect(island.getByTestId('fixture-panel-ctx')).toHaveText(
      'where:panel id:panel-fixture providers.get:function',
    );
    const box = await island.boundingBox();
    expect(box?.width).toBe(360);
    await expect(island).toHaveCSS('padding', '12px');

    expect(await ipcCalls(page)).not.toContainEqual(
      expect.objectContaining({ command: 'plugin:window|close' }),
    );
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
    const closed = await waitFor(bus, 'axi:overlay:closed');
    expect(closed.data).toEqual({ kind: 'panel', instance });
  });

  test('ignores a show addressed to another instance', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'panel' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/panel.html');
    await waitFor(bus, 'axi:overlay:hello');
    await post(bus, 'axi:overlay:show', { instance: 'someone-else', moduleId: 'panel-fixture' });
    await page.waitForTimeout(300);
    await expect(page.locator('[data-axi-panel] .axi-island')).toHaveCount(0);
  });

  test('an orphan panel (no show within 3 s) closes itself', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'panel' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/panel.html');
    await waitFor(bus, 'axi:overlay:hello');
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'), {
        timeout: 6_000,
      })
      .toHaveLength(1);
  });

  test('closes on axi:panel:close', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'panel' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/panel.html');
    const hello = await waitFor(bus, 'axi:overlay:hello');
    await post(bus, 'axi:overlay:show', {
      instance: hello.data.instance,
      moduleId: 'panel-fixture',
    });
    await expect(page.locator('[data-axi-panel] .axi-island')).toBeVisible();
    await post(bus, 'axi:panel:close', {});
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
  });
});

test.describe('sidebar window', () => {
  test('renders the control centre header and the module sections; Escape does not close', async ({
    page,
    context,
  }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'sidebar' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/sidebar.html');

    const hello = await waitFor(bus, 'axi:overlay:hello');
    expect(hello.data.kind).toBe('sidebar');
    await post(bus, 'axi:overlay:show', {
      instance: hello.data.instance,
      sectionId: 'panel-fixture',
    });

    const root = page.locator('[data-axi-sidebar]');
    await expect(root.getByText('Control center')).toBeVisible();
    await expect(root.getByText('Fixture section', { exact: true })).toBeVisible();
    await expect(root.locator('[data-section-id="panel-fixture"]')).toBeAttached();

    await page.keyboard.press('Escape');
    await page.mouse.click(2, 2);
    await page.waitForTimeout(500);
    expect((await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close')).toHaveLength(
      0,
    );

    await post(bus, 'axi:sidebar:close', {});
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
    const closed = await waitFor(bus, 'axi:overlay:closed');
    expect(closed.data).toEqual({ kind: 'sidebar', instance: hello.data.instance });
  });
});

test.describe('sidebar shell', () => {
  test('mounts the sections before the show; the close and Settings buttons use the bus', async ({
    page,
    context,
  }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'sidebar' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/sidebar.html');
    const hello = await waitFor(bus, 'axi:overlay:hello');

    // No show yet: the frame and the module section are already there and the island is revealed.
    const root = page.locator('[data-axi-sidebar]');
    await expect(root.locator('.axi-side[data-ready]')).toBeAttached();
    await expect(root.getByRole('button', { name: 'Fixture section' })).toBeVisible();
    await expect(root.locator('.axi-side-count')).toHaveText(/^\d+ sections?$/);

    await root.getByRole('button', { name: 'Settings' }).click();
    expect((await waitFor(bus, 'axi:settings:open')).data).toEqual({});

    await post(bus, 'axi:overlay:show', { instance: hello.data.instance });
    await root.getByRole('button', { name: 'Close control center' }).click();
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'plugin:window|close'))
      .toHaveLength(1);
    expect((await waitFor(bus, 'axi:overlay:closed')).data).toEqual({
      kind: 'sidebar',
      instance: hello.data.instance,
    });
  });

  test('a second open paints the last layout as an inert skeleton first', async ({ page }) => {
    await installFakeZebar(page, { widget: 'sidebar' });
    await serveFixtureModule(page);
    await page.addInitScript(() => {
      localStorage.setItem(
        'axi-bar:sidebar-layout',
        JSON.stringify([{ id: 'cached', title: 'Cached section', collapsed: false }]),
      );
    });
    await page.route('**/modules/modules.json', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fallback();
    });
    await page.goto('/test-pack/dist/sidebar.html');
    const skeleton = page.locator('.axi-section-skeleton');
    await expect(skeleton.locator('.axi-section-title')).toHaveText('Cached section');
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    // The real sections replace it and the layout is stored for the next open.
    await expect(page.getByRole('button', { name: 'Fixture section' })).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    const stored = await page.evaluate(() => localStorage.getItem('axi-bar:sidebar-layout'));
    expect(JSON.parse(stored ?? '[]')).toContainEqual({
      id: 'panel-fixture',
      title: 'Fixture section',
      collapsed: false,
    });
  });
});

test.describe('sidebar sections', () => {
  async function openSidebar(page: Page, context: BrowserContext): Promise<void> {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'sidebar' });
    await serveFixtureModule(page);
    await page.goto('/test-pack/dist/sidebar.html');
    const hello = await waitFor(bus, 'axi:overlay:hello');
    await post(bus, 'axi:overlay:show', { instance: hello.data.instance });
  }

  test('mounts the module section under an expanded head; clicking the head collapses it', async ({
    page,
    context,
  }) => {
    await openSidebar(page, context);
    const root = page.locator('[data-axi-sidebar]');
    const section = root.locator('[data-section-id="panel-fixture"]');
    const head = section.getByRole('button', { name: 'Fixture section' });
    await expect(head).toBeVisible();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    const body = section.getByRole('region');
    await expect(body).toHaveText(
      'Fixture section body where:sidebar id:panel-fixture providers.get:function',
    );

    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(body).toBeHidden();
    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    await expect(body).toBeVisible();
  });

  test('collapsing a section persists it through a PowerShell settings write', async ({
    page,
    context,
  }) => {
    await openSidebar(page, context);
    const section = page.locator('[data-axi-sidebar] [data-section-id="panel-fixture"]');
    await section.getByRole('button', { name: 'Fixture section' }).click();

    // The first write may be the defaults from load(); wait for the one that records the collapse.
    const collapsedLists = async (): Promise<string[][]> =>
      (await ipcCalls(page))
        .filter((c) => c.command === 'shell_exec' && c.args.program === 'powershell')
        .map((c) => (c.args.args as string[]).join(' '))
        // The sidebar also runs the AppBar reserve script; only settings writes carry `$b=`.
        .filter((script) => script.includes("$b='"))
        .map((script) => {
          const base64 = /\$b='([^']*)'/.exec(script)?.[1] ?? '';
          const doc = JSON.parse(Buffer.from(base64, 'base64').toString('utf8')) as {
            core: { sidebar: { sections: { collapsed: string[] } } };
          };
          return doc.core.sidebar.sections.collapsed;
        });
    await expect.poll(async () => (await collapsedLists()).at(-1)).toContain('panel-fixture');
  });

  test('user/settings.json decides the section order', async ({ page, context }) => {
    const bus = await context.newPage();
    await openBus(bus);
    await installFakeZebar(page, { widget: 'sidebar' });
    await serveFixtureModule(page);
    await page.route('**/test-pack/user/settings.json*', async (route) => {
      await route.fulfill({
        json: {
          schemaVersion: 1,
          core: { sidebar: { sections: { order: ['panel-fixture', 'section-only'] } } },
        },
      });
    });
    await page.goto('/test-pack/dist/sidebar.html');
    const hello = await waitFor(bus, 'axi:overlay:hello');
    await post(bus, 'axi:overlay:show', { instance: hello.data.instance });

    const sections = page.locator('[data-axi-sidebar] section[data-section-id]');
    await expect(sections).toHaveCount(2);
    await expect(sections.first()).toHaveAttribute('data-section-id', 'panel-fixture');
  });

  test('a failing section stays local: it is listed first, shows an error, others still render', async ({
    page,
    context,
  }) => {
    await openSidebar(page, context);
    const root = page.locator('[data-axi-sidebar]');
    await expect(root.locator('section[data-section-id]')).toHaveCount(2);
    await expect(root.locator('section[data-section-id]').first()).toHaveAttribute(
      'data-section-id',
      'section-only',
    );
    await expect(root.getByRole('button', { name: 'Section only' })).toBeVisible();
    await expect(root.locator('[data-section-id="section-only"] .axi-section-error')).toHaveText(
      'This section failed to load.',
    );
    await expect(root.locator('[data-section-id="panel-fixture"]').getByRole('region')).toHaveText(
      'Fixture section body where:sidebar id:panel-fixture providers.get:function',
    );
  });
});

test.describe('sidebar toggle button in the bar', () => {
  test('is shown unpressed and a click asks Zebar to start the sidebar widget', async ({
    page,
  }) => {
    await installFakeZebar(page, { widget: 'bar' });
    await page.goto('/test-pack/dist/bar.html');

    const button = page.getByRole('button', { name: 'Toggle control center' });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(button).toHaveAttribute('title', 'Control center');
    await expect(page.locator('[data-island="right"]').locator('.sb-toggle')).toHaveCount(1);

    expect((await ipcCalls(page)).filter((c) => c.command === 'start_widget')).toHaveLength(0);
    await button.click();
    // The fake answers `start_widget` with an "unmocked" rejection; the call is still recorded.
    await expect
      .poll(async () => (await ipcCalls(page)).filter((c) => c.command === 'start_widget'))
      .toEqual([
        expect.objectContaining({
          args: expect.objectContaining({ packId: 'axi-bar', widgetName: 'sidebar' }),
        }),
      ]);
  });
});
