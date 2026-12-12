import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test('the built bar mounts the pack clock and rejects a malformed sibling manifest', async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });

  // Enable the live registry branch without native IPC. The clock's date provider is local.
  await page.addInitScript(() => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {} });
  });

  // Serve the compiled files directly while keeping dist/ and modules/ as browser siblings.
  // Passing an intermediate route.fetch response can race with Playwright's cleanup.
  const builtFile = /\/test-pack\/dist\/(bar\.html|assets\/[\w-][\w.-]*)$/u;
  await page.route(builtFile, async (route) => {
    const file = builtFile.exec(new URL(route.request().url()).pathname)?.[1];
    if (file === undefined) throw new Error('Expected a built bar file');
    await route.fulfill({ path: fileURLToPath(new URL(`../dist/${file}`, import.meta.url)) });
  });
  await page.route('**/test-pack/modules/modules.json', async (route) => {
    await route.fulfill({ json: { modules: ['bad-manifest', 'clock'] } });
  });
  await page.route('**/test-pack/modules/bad-manifest/manifest.json', async (route) => {
    await route.fulfill({ json: { id: 'bad-manifest' } });
  });
  for (const file of ['manifest.json', 'index.js']) {
    const path = fileURLToPath(new URL(`../dist-modules/clock/${file}`, import.meta.url));
    await page.route(`**/test-pack/modules/clock/${file}`, async (route) => {
      await route.fulfill({ path });
    });
  }

  await page.goto('/test-pack/dist/bar.html');
  const slot = page.locator('[data-island="center"] [data-module="clock"]');
  await expect(slot).toBeAttached(); // The registry and manifest loaded.
  const chip = slot.locator('.axi-chip');
  // Distinguish the mounted module from the failure chip.
  await expect(chip).toHaveClass(/\bclock\b/u);
  await expect(chip).toBeVisible();

  await expect(page.locator('[data-module="bad-manifest"]')).toHaveCount(0);
  expect(warnings).toContainEqual(
    expect.stringMatching(/^\[axi\] registry: module "bad-manifest" rejected: invalid manifest: /u),
  );
});
