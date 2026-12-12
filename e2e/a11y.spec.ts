// M3 acceptance: axe without serious violations in popover, sidebar and settings, plus keyboard
// navigation. Serves one synthetic module with a panel, a sidebar section and a settings schema.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { BLANK_PAGE, installBlankPage, installFakeZebar } from './fixtures/zebar-ipc';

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
      label: { type: 'string', default: 'hi', title: 'Label' },
    },
  },
};

const PANEL_JS = `
export function mountPanel(target, ctx) {
  const p = document.createElement('p');
  p.textContent = 'Panel body text';
  const b = document.createElement('button');
  b.textContent = 'Close';
  b.addEventListener('click', () => ctx.close());
  target.replaceChildren(p, b);
}
`;

const SECTION_JS = `
export function mountSection(target) {
  const p = document.createElement('p');
  p.textContent = 'Section body text';
  const b = document.createElement('button');
  b.textContent = 'Section action';
  target.replaceChildren(p, b);
}
`;

async function serveFixtureModule(page: Page): Promise<void> {
  await page.route('**/test-pack/modules/modules.json', async (route) => {
    await route.fulfill({ json: { modules: ['panel-fixture'] } });
  });
  await page.route('**/test-pack/modules/panel-fixture/manifest.json', async (route) => {
    await route.fulfill({ json: MANIFEST });
  });
  for (const [file, body] of [
    ['index.js', 'export function mount() {}'],
    ['panel.js', PANEL_JS],
    ['section.js', SECTION_JS],
  ] as const) {
    await page.route(`**/test-pack/modules/panel-fixture/${file}`, async (route) => {
      await route.fulfill({ contentType: 'text/javascript', body });
    });
  }
}

/** Opens the bar-side bus on a blank page; returns a poster and a hello waiter. */
async function openBus(context: BrowserContext): Promise<{
  show: (data: Record<string, unknown>) => Promise<void>;
}> {
  const bus = await context.newPage();
  await installBlankPage(bus);
  await bus.goto(BLANK_PAGE);
  await bus.evaluate(() => {
    const w = window as unknown as { __bus: BroadcastChannel; __seen: { topic: string }[] };
    w.__seen = [];
    w.__bus = new BroadcastChannel('axi-bus');
    w.__bus.onmessage = (ev: MessageEvent<{ topic: string; data: unknown }>) => {
      w.__seen.push({ topic: ev.data.topic, data: ev.data.data } as never);
    };
  });
  return {
    async show(data) {
      await expect
        .poll(() =>
          bus.evaluate(() =>
            (window as unknown as { __seen: { topic: string }[] }).__seen.some(
              (m) => m.topic === 'axi:overlay:hello',
            ),
          ),
        )
        .toBe(true);
      await bus.evaluate((extra) => {
        const w = window as unknown as {
          __bus: BroadcastChannel;
          __seen: { topic: string; data: { instance: string } }[];
        };
        const hello = w.__seen.find((m) => m.topic === 'axi:overlay:hello')!;
        w.__bus.postMessage({
          v: 1,
          type: 'msg',
          topic: 'axi:overlay:show',
          data: { instance: hello.data.instance, ...extra },
          from: 'test-controller',
        });
      }, data);
    },
  };
}

/** Zebar windows are transparent over the desktop; simulate a dark wallpaper for contrast checks. */
async function expectNoSeriousViolations(page: Page): Promise<void> {
  await page.addStyleTag({ content: 'body { background: #161824; }' });
  const { violations } = await new AxeBuilder({ page }).analyze();
  const blocking = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(' ')),
    }));
  expect(blocking).toEqual([]);
}

async function openPanel(page: Page, context: BrowserContext): Promise<void> {
  const bus = await openBus(context);
  await installFakeZebar(page, { widget: 'panel' });
  await serveFixtureModule(page);
  await page.goto('/test-pack/dist/panel.html');
  await bus.show({ moduleId: 'panel-fixture', payload: {} });
  await expect(page.getByText('Panel body text')).toBeVisible();
}

async function openSidebar(page: Page, context: BrowserContext): Promise<void> {
  const bus = await openBus(context);
  await installFakeZebar(page, { widget: 'sidebar' });
  await serveFixtureModule(page);
  await page.goto('/test-pack/dist/sidebar.html');
  await bus.show({});
  await expect(page.getByText('Section body text')).toBeVisible();
}

async function openSettings(page: Page): Promise<void> {
  await installFakeZebar(page, { widget: 'settings' });
  await serveFixtureModule(page);
  await page.goto('/test-pack/dist/settings.html');
  await expect(page.getByRole('dialog', { name: 'axi-bar settings' })).toBeVisible();
}

/** Tabs until `locator` has focus (bounded); fails the test if it is never reached. */
async function tabTo(page: Page, locator: ReturnType<Page['locator']>, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('element was not reachable with Tab');
}

const focusVisible = (locator: ReturnType<Page['locator']>): Promise<boolean> =>
  locator.evaluate((el) => el.matches(':focus-visible'));

test.describe('popover panel a11y', () => {
  test('has no serious axe violations', async ({ page, context }) => {
    await openPanel(page, context);
    await expectNoSeriousViolations(page);
  });

  test('its content is reachable with Tab and shows focus', async ({ page, context }) => {
    await openPanel(page, context);
    const close = page.locator('[data-axi-panel]').getByRole('button', { name: 'Close' });
    await tabTo(page, close);
    expect(await focusVisible(close)).toBe(true);
  });
});

test.describe('sidebar a11y', () => {
  test('has no serious axe violations (sections expanded)', async ({ page, context }) => {
    await openSidebar(page, context);
    await expectNoSeriousViolations(page);
  });

  test('has no serious axe violations (section collapsed)', async ({ page, context }) => {
    await openSidebar(page, context);
    await page.getByRole('button', { name: 'Fixture section' }).click();
    await expect(page.getByText('Section body text')).toBeHidden();
    await expectNoSeriousViolations(page);
  });

  test('section heads are reachable by Tab and toggle with Enter and Space', async ({
    page,
    context,
  }) => {
    await openSidebar(page, context);
    const head = page.getByRole('button', { name: 'Fixture section' });
    await tabTo(page, head);
    expect(await focusVisible(head)).toBe(true);
    await expect(head).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Enter');
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Section body text')).toBeHidden();
    await page.keyboard.press('Space');
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Section body text')).toBeVisible();

    // The expanded body content is the next tab stop.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Section action' })).toBeFocused();
  });
});

test.describe('settings a11y', () => {
  test('Modules page has no serious axe violations', async ({ page }) => {
    await openSettings(page);
    await page.getByRole('option', { name: /Panel fixture/ }).click();
    await expect(page.getByRole('switch', { name: 'Show percent' })).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('Layout page has no serious axe violations', async ({ page }) => {
    await openSettings(page);
    await page.getByRole('button', { name: 'Layout' }).click();
    await expect(page.getByRole('group', { name: 'Right' })).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('navigation: Tab reaches the nav items and Enter / Space switch pages', async ({ page }) => {
    await openSettings(page);
    const layout = page.getByRole('navigation').getByRole('button', { name: 'Layout' });
    const modules = page.getByRole('navigation').getByRole('button', { name: 'Modules' });
    await expect(modules).toHaveAttribute('aria-current', 'page');

    await tabTo(page, layout);
    expect(await focusVisible(layout)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(layout).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 2, name: 'Layout' })).toBeVisible();

    await page.keyboard.press('Tab');
    await expect(modules).toBeFocused();
    await page.keyboard.press('Space');
    await expect(modules).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 2, name: 'Modules' })).toBeVisible();
  });

  test('module form controls are reachable and operable with the keyboard', async ({ page }) => {
    await openSettings(page);
    const option = page.getByRole('option', { name: /Panel fixture/ });
    await tabTo(page, option);
    expect(await focusVisible(option)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(option).toHaveAttribute('aria-selected', 'true');

    const enabled = page.getByRole('switch', { name: 'Enabled' });
    await tabTo(page, enabled);
    expect(await focusVisible(enabled)).toBe(true);

    const percent = page.getByRole('switch', { name: 'Show percent' });
    await tabTo(page, percent);
    expect(await focusVisible(percent)).toBe(true);
    await page.keyboard.press('Space');
    await expect(percent).toHaveAttribute('aria-checked', 'false');

    const slider = page.getByRole('slider', { name: 'Low threshold' });
    await tabTo(page, slider);
    expect(await focusVisible(slider)).toBe(true);
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('21');

    const popover = page.getByRole('radio', { name: 'popover' });
    const sidebarMode = page.getByRole('radio', { name: 'sidebar' });
    await tabTo(page, popover);
    expect(await focusVisible(popover)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(sidebarMode).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(sidebarMode).toHaveAttribute('aria-checked', 'true');

    const label = page.getByRole('textbox', { name: 'Label' });
    await tabTo(page, label);
    expect(await focusVisible(label)).toBe(true);
    // Tabbing into a text input selects its content; move the caret to the end before typing.
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await expect(label).toHaveValue('hi!');
  });

  test('Layout page: move buttons are reachable and operable with the keyboard', async ({
    page,
  }) => {
    await openSettings(page);
    await page.getByRole('button', { name: 'Layout' }).click();
    const move = page.getByRole('button', { name: 'Move Panel fixture to Left' });
    await tabTo(page, move);
    expect(await focusVisible(move)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('group', { name: 'Left' }).getByText('Panel fixture'),
    ).toBeVisible();
  });
});
