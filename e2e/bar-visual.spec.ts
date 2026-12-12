// M2 visual acceptance: the built bar must match artboard 01 island by island.
//
// Reference: design/axi-bar-aurora/01-aurora-native.html rendered at test time (no baseline PNG).
// Candidate: dist/bar.html with the five M2 modules that have an artboard counterpart, fed by the
// deterministic Zebar fake in e2e/fixtures/zebar-ipc.ts.
//
// Thresholds (user decision, final): max share of differing pixels per island.
// Accepted M2 deviations, excluded on BOTH sides:
//   - modules absent from M2: Tasks, Launcher, media, tray, weather-x (failed chip), sidebar toggle,
//     and the separators that sit between those groups (the M2 modules draw none);
//   - the text of power-net (SSID, battery %), hidden on BOTH sides: the fake Zebar fixture gives no
//     SSID, so the built chip cannot match the artboard's "MiCasa-5G" width; and its pressed "open"
//     state, which the core does not drive yet (the artboard's `.open` class is removed);
//   - icon glyphs (font icons vs SVG sprite): painted transparent, boxes kept at 13×13;
//   - the date text: the clock formats with en-GB, the artboard is written in Spanish.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { ARTBOARD, installFakeZebar } from './fixtures/zebar-ipc';

const ARTBOARD_PATH = fileURLToPath(
  new URL('../design/axi-bar-aurora/01-aurora-native.html', import.meta.url),
);

const MAX_DIFF_RATIO = { left: 0.01, center: 0.01, right: 0.02 } as const;
type Island = keyof typeof MAX_DIFF_RATIO;
const ISLANDS = Object.keys(MAX_DIFF_RATIO) as Island[];

/** Per-pixel colour tolerance of pixelmatch (its default). Anti-aliased pixels are counted. */
const PIXEL_THRESHOLD = 0.1;
const ICON_BOX = 13;

test.use({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  reducedMotion: 'reduce',
  timezoneId: ARTBOARD.timezone,
  locale: 'es-ES',
});

/** Applied to both pages so that only layout, colour and text are compared. */
const COMMON_CSS = `
  html, body { background: #161824 !important; }
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  /* Icon glyphs differ by design (font vs SVG sprite): mask them, the boxes stay. */
  .axi-icon, svg.i { color: transparent !important; }
  /* Date text differs by design (en-GB vs Spanish): mask it. */
  .date { color: transparent !important; }
`;

/** Built bar only: give each font glyph the same 13×13 box as the SVG sprite icon. */
const BUILT_CSS = `
  .axi-icon { width: ${String(ICON_BOX)}px; flex: none; overflow: hidden; }
  /* power-net now renders its SSID and battery percent: hide them like the artboard side does. */
  .power-net .ssid, .power-net .value { display: none !important; }
  /* Accepted deviation (PRD §10.1 wins over artboard 01): the built volume chip keeps its meter,
     the artboard has none. Hide only that meter; CPU/RAM meters stay compared. */
  .axi-chip[aria-label="Volume"] .axi-meter { display: none !important; }
`;

/** Artboard only: remove everything that is not the bar, plus the chips M2 does not ship. */
const ARTBOARD_CSS = `
  body > :not(#bar):not(svg) { display: none !important; }
  .right .m-tasks, .right .m-launch, .right .m-tray, .right .failed,
  .center .media { display: none !important; }
  /* M2 modules draw no separators between groups; the left one (workspaces | window) is kept. */
  .center .sep, .right .sep { display: none !important; }
  /* power-net text is not compared (see header); the artboard side hides it, BUILT_CSS the built one. */
  .m-net .ssid, .m-net .value { display: none !important; }
`;

async function openBuilt(page: Page): Promise<void> {
  await installFakeZebar(page);
  await page.goto('/test-pack/dist/bar.html');
  await page.addStyleTag({ content: COMMON_CSS + BUILT_CSS });

  const bar = page.locator('header.bar');
  await expect(bar.locator('[data-island="left"] .axi-workspace')).toHaveText([
    ...ARTBOARD.workspaces,
  ]);
  await expect(bar.locator('.axi-workspace.focused')).toHaveText(ARTBOARD.focusedWorkspace);
  await expect(bar.locator('.window-title .process')).toHaveText(ARTBOARD.window.processName);
  await expect(bar.locator('[data-module="clock"] .time')).toHaveText(ARTBOARD.time);
  // power-net also has a `.value` (battery percent); it is asserted below, not compared here.
  const values = bar.locator('[data-island="right"] .axi-chip:not(.power-net) .value');
  await expect(values).toHaveText([
    `${String(ARTBOARD.cpu)}%`,
    `${String(ARTBOARD.memory)}%`,
    `${String(ARTBOARD.volume)}%`,
  ]);
  // power-net: network + battery icons (glyph text is set synchronously by renderIcon).
  await expect(bar.locator('.power-net .axi-icon')).toHaveCount(2);
  await expect(bar.locator('.power-net .value')).toHaveText(`${String(ARTBOARD.battery)}%`);
  await expect(bar.locator('[data-island="right"] .axi-chip:not(.sb-toggle)')).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);

  // Icon boxes must keep their natural height; only the width is normalised by BUILT_CSS.
  const heights = await bar
    .locator('.axi-icon')
    .evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(0);
  for (const height of heights) expect(height).toBe(ICON_BOX);
}

async function openArtboard(page: Page, builtDateText: string): Promise<void> {
  await page.setContent(readFileSync(ARTBOARD_PATH, 'utf8'));
  await page.addStyleTag({ content: COMMON_CSS + ARTBOARD_CSS });
  await page.evaluate((date) => {
    // The core has no pressed state for a chip whose panel is open.
    document.querySelector('.m-net')?.classList.remove('open');
    // Same date width on both sides so the island boxes are comparable; the text itself is masked.
    const label = document.querySelector('.clock .date');
    if (label) label.textContent = date;
  }, builtDateText);
  await expect(page.locator('#bar .island')).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
}

function islandLocator(page: Page, side: 'built' | 'artboard', island: Island): Locator {
  return side === 'built'
    ? page.locator(`header.bar [data-island="${island}"]`)
    : page.locator(`#bar .island.${island}`);
}

const shoot = (locator: Locator): Promise<Buffer> =>
  locator.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' });

interface Comparison {
  ratio: number;
  differing: number;
  total: number;
  diff: Buffer;
}

function compare(island: Island, reference: Buffer, candidate: Buffer): Comparison {
  const a = PNG.sync.read(reference);
  const b = PNG.sync.read(candidate);
  // Different boxes mean different layout: that is a failure, never normalised away. The excluded
  // chips are hidden on both sides before the screenshots, so equal boxes are expected.
  expect({ width: b.width, height: b.height }, `${island} island box (built) vs artboard`).toEqual({
    width: a.width,
    height: a.height,
  });
  const diff = new PNG({ width: a.width, height: a.height });
  const differing = pixelmatch(a.data, b.data, diff.data, a.width, a.height, {
    threshold: PIXEL_THRESHOLD,
    includeAA: true,
  });
  const total = a.width * a.height;
  return { ratio: differing / total, differing, total, diff: PNG.sync.write(diff) };
}

async function attach(
  info: TestInfo,
  island: Island,
  reference: Buffer,
  candidate: Buffer,
  diff: Buffer,
) {
  await info.attach(`${island}-artboard.png`, { body: reference, contentType: 'image/png' });
  await info.attach(`${island}-built.png`, { body: candidate, contentType: 'image/png' });
  await info.attach(`${island}-diff.png`, { body: diff, contentType: 'image/png' });
}

async function openBoth(page: Page): Promise<Page> {
  await openBuilt(page);
  const dateText = (await page.locator('[data-module="clock"] .date').textContent()) ?? '';
  expect(dateText).toMatch(/\S/u);
  const artboard = await page.context().newPage();
  await openArtboard(artboard, dateText);
  return artboard;
}

test.describe('M2 bar vs artboard 01', () => {
  for (const island of ISLANDS) {
    test(`${island} island differs by at most ${String(MAX_DIFF_RATIO[island] * 100)}% of pixels`, async ({
      page,
    }, info) => {
      const artboard = await openBoth(page);
      const reference = await shoot(islandLocator(artboard, 'artboard', island));
      const candidate = await shoot(islandLocator(page, 'built', island));
      const result = compare(island, reference, candidate);
      await attach(info, island, reference, candidate, result.diff);
      expect(
        result.ratio,
        `${island}: ${String(result.differing)} of ${String(result.total)} pixels differ`,
      ).toBeLessThanOrEqual(MAX_DIFF_RATIO[island]);
    });
  }

  // Guards the comparator itself: a visible regression in the built bar must exceed the threshold.
  test('control: a recoloured focused workspace is detected in the left island', async ({
    page,
  }, info) => {
    const artboard = await openBoth(page);
    await page.addStyleTag({
      content: '.axi-workspace.focused { background: #f38ba8 !important; box-shadow: none; }',
    });
    const reference = await shoot(islandLocator(artboard, 'artboard', 'left'));
    const candidate = await shoot(islandLocator(page, 'built', 'left'));
    const result = compare('left', reference, candidate);
    await attach(info, 'left', reference, candidate, result.diff);
    expect(result.ratio).toBeGreaterThan(MAX_DIFF_RATIO.left);
  });
});
