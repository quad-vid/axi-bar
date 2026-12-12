import { afterEach, describe, expect, it, vi } from 'vitest';
import { createZebarFake } from './zebar.fake';
import { createWindowRuntime } from './window-runtime';

const log = {
  info: (): void => undefined,
  warn: (): void => undefined,
  error: (): void => undefined,
};

function setup() {
  const fake = createZebarFake();
  const target = new EventTarget();
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
  }) as unknown as Document;
  const runtime = createWindowRuntime({ port: fake, log, target, doc });
  return { fake, target, doc, runtime };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createWindowRuntime', () => {
  it('builds its own visibility, scheduler, providers and shell', () => {
    const { runtime } = setup();
    expect(runtime.visibility.get()).toBe(true);
    expect(typeof runtime.scheduler.schedule).toBe('function');
    expect(typeof runtime.providers.get('battery').subscribe).toBe('function');
    expect(runtime.shell.tracked()).toEqual([]);
    expect(typeof runtime.services.secrets.get).toBe('function');
    expect(typeof runtime.services.toaster.send).toBe('function');
  });

  it('visible follows the document', () => {
    const { doc, runtime } = setup();
    (doc as { visibilityState: string }).visibilityState = 'hidden';
    (doc as unknown as EventTarget).dispatchEvent(new Event('visibilitychange'));
    expect(runtime.visibility.get()).toBe(false);
  });

  it('pagehide stops providers and kills tracked children', async () => {
    const { fake, target, runtime } = setup();
    runtime.providers.get('battery').subscribe(() => undefined);
    expect(fake.providers).toHaveLength(1);
    await runtime.shell.spawn('tool', [], { onLine: () => undefined });
    expect(runtime.shell.tracked()).toHaveLength(1);

    target.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
    expect(fake.providers[0]?.stopped).toBe(true);
    await expect.poll(() => fake.killed.length).toBe(1);
  });

  it('dispose is idempotent and detaches the pagehide listener', () => {
    const { fake, target, runtime } = setup();
    runtime.providers.get('battery').subscribe(() => undefined);
    runtime.dispose();
    runtime.dispose();
    expect(fake.providers[0]?.stopped).toBe(true);
    // No throw on a late pagehide.
    expect(() => target.dispatchEvent(new Event('pagehide'))).not.toThrow();
  });

  it('dispose stops the scheduler', () => {
    vi.useFakeTimers();
    const { runtime } = setup();
    let runs = 0;
    runtime.scheduler.schedule(1000, () => {
      runs++;
    });
    vi.advanceTimersByTime(1000);
    expect(runs).toBe(1);
    runtime.dispose();
    vi.advanceTimersByTime(5000);
    expect(runs).toBe(1);
  });
});
