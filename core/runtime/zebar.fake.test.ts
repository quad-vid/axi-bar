import { describe, expect, it, vi } from 'vitest';
import type { MonitorInfo, WidgetPlacement } from './zebar';
import { createStore, createZebarFake } from './zebar.fake';

describe('createStore', () => {
  it('notifies on subscribe and on set, and stops after unsubscribe', () => {
    const store = createStore(1);
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);
    store.set(2);
    unsubscribe();
    store.set(3);
    expect(seen.mock.calls).toEqual([[1], [2]]);
    expect(store.value).toBe(3);
  });
});

describe('createZebarFake', () => {
  it('creates one store per provider', () => {
    const fake = createZebarFake();
    const group = fake.createProviderGroup({ cpu: {}, memory: {} });
    expect(Object.keys(group.stores)).toEqual(['cpu', 'memory']);
    expect(group.stores.cpu?.value).toBeNull();
  });

  it('records shellExec calls and returns queued results in order', async () => {
    const fake = createZebarFake();
    fake.queueShellResult({ stdout: 'ok' });
    const first = await fake.shellExec('pwsh', ['-c', 'x']);
    const second = await fake.shellExec('pwsh');
    expect(first).toEqual({ stdout: 'ok', stderr: '', exitCode: 0 });
    expect(second.stdout).toBe('');
    expect(fake.calls).toEqual([
      { program: 'pwsh', args: ['-c', 'x'] },
      { program: 'pwsh', args: [] },
    ]);
  });

  it('records started widgets and their placement', async () => {
    const fake = createZebarFake();
    const placement: WidgetPlacement = {
      anchor: 'top_right',
      offsetX: '0px',
      offsetY: '40px',
      width: '400px',
      height: 'calc(100% - 40px)',
      monitorSelection: { type: 'name', match: 'M1' },
      dockToEdge: { enabled: true, edge: 'right', windowMargin: '0px' },
    };
    await fake.startWidget('sidebar', placement);
    expect(fake.widgets).toEqual([{ name: 'sidebar', placement }]);
  });

  it('counts closeSelf calls', async () => {
    const fake = createZebarFake();
    expect(fake.closed).toBe(0);
    await fake.closeSelf();
    await fake.closeSelf();
    expect(fake.closed).toBe(2);
  });

  it('emitFocus reaches every registered focus callback until unlistened', async () => {
    const fake = createZebarFake();
    const a = vi.fn();
    const b = vi.fn();
    const stopA = await fake.onFocusChanged(a);
    await fake.onFocusChanged(b);
    fake.emitFocus(false);
    stopA();
    fake.emitFocus(true);
    expect(a.mock.calls).toEqual([[false]]);
    expect(b.mock.calls).toEqual([[false], [true]]);
  });

  it('emitFocus without listeners is a no-op', () => {
    expect(() => {
      createZebarFake().emitFocus(true);
    }).not.toThrow();
  });

  it('returns the monitor set through setMonitor, including its work area', async () => {
    const fake = createZebarFake();
    const monitor: MonitorInfo = {
      name: 'M1',
      position: { x: 0, y: 0 },
      size: { width: 1920, height: 1080 },
      scaleFactor: 1,
      workArea: { x: 0, y: 40, width: 1920, height: 1040 },
    };
    fake.setMonitor(monitor);
    await expect(fake.currentMonitor()).resolves.toEqual(monitor);
  });
});
