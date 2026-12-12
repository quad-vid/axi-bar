import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('bar.html shows the logo and has no serious a11y violations', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') problems.push(msg.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));

  await page.goto('/bar.html');
  // Zebar windows are transparent over the desktop; simulate a dark wallpaper for contrast checks.
  await page.addStyleTag({ content: 'body { background: #161824; }' });
  await expect(page.getByRole('button', { name: 'ΛXI, axi menu' })).toBeVisible();
  await expect(page.locator('.logo')).toContainText('ΛXI');
  // Without Zebar the bar boots on the fake port with an empty registry: logo plus three islands.
  await expect(page.locator('.axi-island')).toHaveCount(3);
  await expect(page.locator('[data-island="left"]')).toHaveAttribute('aria-label', 'Workspaces');

  const { violations } = await new AxeBuilder({ page }).analyze();
  const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking).toEqual([]);

  expect(problems).toEqual([]);
});
