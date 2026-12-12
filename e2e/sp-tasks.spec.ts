// sp-tasks end to end: the built bar and popover against an in-memory Super Productivity that answers
// `axi.ps1 http` through the fake Zebar shell (see fixtures/zebar-ipc.ts). Screenshots are saved
// to test-results/ for review against design/axi-bar-aurora/04-tasks-mvp.html; they are not pixel-compared.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  ARTBOARD,
  BLANK_PAGE,
  COMPARED_MODULES,
  installBlankPage,
  installFakeZebar,
  ipcCalls,
} from './fixtures/zebar-ipc';

const MIN = 60_000;
const NOW = ARTBOARD.now.getTime();
const task = (
  id: string,
  title: string,
  startMin: number,
  estimateMin: number,
  routine = false,
) => ({
  id,
  title,
  isDone: false,
  dueWithTime: NOW + startMin * MIN,
  timeEstimate: estimateMin * MIN,
  ...(routine ? { repeatCfgId: `r-${id}` } : {}),
});
const TASKS = [
  task('earlier', 'Answer the email', -120, 30),
  task('report', 'Quarterly report', -50, 60),
  task('review', 'Review backup PR', 10, 20),
  task('washer', 'Start the washer', 40, 10, true),
  task('cook', 'Cook dinner', 85, 30, true),
];
const MODULES = [...COMPARED_MODULES, 'sp-tasks'];

async function openBus(context: BrowserContext) {
  const bus = await context.newPage();
  await installBlankPage(bus);
  await bus.goto(BLANK_PAGE);
  await bus.evaluate(() => {
    const w = window as unknown as {
      __bus: BroadcastChannel;
      __seen: { topic: string; data: unknown }[];
    };
    w.__seen = [];
    w.__bus = new BroadcastChannel('axi-bus');
    w.__bus.onmessage = (ev: MessageEvent<{ topic: string; data: unknown }>) => {
      w.__seen.push({ topic: ev.data.topic, data: ev.data.data });
    };
  });
  return {
    async show(data: Record<string, unknown>) {
      const seen = () =>
        bus.evaluate(() =>
          (window as unknown as { __seen: { topic: string }[] }).__seen.some(
            (m) => m.topic === 'axi:overlay:hello',
          ),
        );
      await expect.poll(seen).toBe(true);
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

const spRequests = async (page: Page) =>
  (await ipcCalls(page))
    .filter(
      (c) =>
        (c.command === 'shell_exec' || c.command === 'shell_spawn') &&
        (c.args.args as string[]).includes('http'),
    )
    .map((c) => {
      const argv = c.args.args as string[];
      const i = argv.indexOf('http');
      return `${argv[i + 2] ?? ''} ${new URL(argv[i + 3] ?? '').pathname}`;
    });

test('the bar chip shows the current task, elapsed time and countdown, read through axi.ps1 http', async ({
  page,
}, testInfo) => {
  await installFakeZebar(page, { modules: MODULES, spTasks: TASKS });
  await page.goto('/test-pack/dist/bar.html');
  const chip = page.locator('[data-island="center"] [data-module="sp-tasks"] .sp-chip');
  await expect(chip).toContainText('Quarterly report');
  await expect(chip.locator('.sp-el')).toHaveText('50 min');
  await expect(chip.locator('.sp-nx')).toContainText('10 min');
  await expect(chip.locator('.axi-badge')).toHaveText('1');
  await expect(chip).toHaveAttribute('aria-label', 'Tasks, Quarterly report, 50 min, 10 min');
  expect(await spRequests(page)).toEqual(['GET /tasks', 'GET /status']);

  // The token never travels in the arguments: only the secret name or "-".
  const argv = (await ipcCalls(page))
    .filter((c) => c.command === 'shell_exec' || c.command === 'shell_spawn')
    .flatMap((c) => c.args.args as string[]);
  expect(argv).toContain('sp-api-token');
  await page
    .locator('[data-island="center"]')
    .screenshot({ path: testInfo.outputPath('bar-center.png') });
});

test('the popover postpones with the conflict rule, writes to SP and is accessible', async ({
  page,
  context,
}, testInfo) => {
  const bus = await openBus(context);
  await installFakeZebar(page, { widget: 'panel', modules: MODULES, spTasks: TASKS });
  await page.goto('/test-pack/dist/panel.html');
  await bus.show({ moduleId: 'sp-tasks', payload: {} });

  const card = page.locator('[data-card="current"]');
  await expect(card).toContainText('Quarterly report');
  await expect(card).toContainText('Elapsed50 min');
  await expect(card).toContainText('Next in10 min');
  await expect(page.locator('[data-list="unmarked"] .sp-li')).toHaveCount(1);
  await expect(page.locator('[data-list="next"] > button')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath('popover.png') });

  // Zebar windows are transparent over the desktop: a dark wallpaper for the contrast checks.
  await page.addStyleTag({ content: 'body { background: #161824; }' });
  const { violations } = await new AxeBuilder({ page }).analyze();
  const blocking = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target.join(' ')) }));
  expect(blocking).toEqual([]);

  // +10 on the current task collides with the next one: move the next ones.
  await page.locator('button[data-act="extend-10"]').click();
  await expect(page.locator('.sp-conflict')).toContainText('+10 min overlaps «Review backup PR»');
  await page.locator('button[data-act="push"]').click();
  await expect(card).toContainText('min left of 70 min');
  expect(await spRequests(page)).toEqual(
    expect.arrayContaining(['PATCH /tasks/report', 'PATCH /tasks/review']),
  );

  // Postpone a following task from its row.
  await page.locator('[data-list="next"] button[data-id="washer"]').click();
  await page.locator('[data-for="washer"] button[data-act="delay-5"]').click();
  await expect(page.locator('[data-for="washer"]')).toHaveCount(0);
  expect(await spRequests(page)).toContain('PATCH /tasks/washer');

  // Done on the current task.
  await page.locator('[data-card="current"] button[data-act="done"]').click();
  await expect(page.locator('[data-card="next"]')).toContainText('No task right now');
  await page.screenshot({ path: testInfo.outputPath('popover-after.png') });
});
